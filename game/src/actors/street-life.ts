import { BoxGeometry, CircleGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PerspectiveCamera, PlaneGeometry, Quaternion, Scene, SpotLight, Vector3 } from 'three/webgpu'
import { StreetAudio } from '../core/audio'
import { createPhysics, StreetPhysics } from '../physics/street-world'
import { Debris } from '../physics/debris'
import { makePerson } from './models'
import { makeAnimatedPerson } from './people'
import { makeWeapons } from './weapons'
import { AgentKind, StreetCast } from './street-cast'
import { Point, Road, StreetCar, Traffic } from './traffic'
import type { Collider } from '@dimforge/rapier3d-compat'

export interface StreetOptions {
  spawn: Point
  canWalk: (x: number, z: number) => boolean
  roads?: Road[]
  signals?: Point[]
  obstacles?: { x: number; z: number; yaw: number; hw: number; hl: number; hh: number }[]
  onCrime?: (severity: number) => void
  onBlock?: (x: number, z: number) => void
  onMessage?: (text: string) => void
  onDriverFlee?: (id: string, x: number, z: number) => void
  /** Ambient crowd hooks: melee strike, bullet ray (returns hit distance) and car contact (returns hits). */
  onMelee?: (origin: Vector3, dir: Vector3, reach: number) => boolean
  onShot?: (origin: Vector3, dir: Vector3, reach: number) => number
  onVehicle?: (position: Vector3, yaw: number, halfW: number, halfL: number, speed: number) => number
  /** Positions of ambient pedestrians the AI drivers yield to. */
  pedestrians?: () => Vector3[]
  /** Height the feet stand on at (x, z) for a body near height y (terrain, paving, Larcomar's levels). */
  standY?: (x: number, z: number, y: number) => number
  /** Road surface height for vehicles (terrain + asphalt). */
  roadY?: (x: number, z: number) => number
  /** Extra fixed collision triangles (Larcomar). */
  solid?: Float32Array
}

const weapons = ['Puños', 'Pistola', 'Escopeta', 'Subfusil'] as const
const normalZ = new Vector3(0, 0, 1)
const vertical = new Vector3(0, 1, 0)
const axis = new Vector3(), target = new Vector3(), view = new Vector3(), aim = new Vector3()
const origin = new Vector3(), forward = new Vector3()
const rotation = new Quaternion()
/** Loose wrecks roll to a stop with the rear axle locked. */
const wreck = { throttle: 0, brake: 0, steer: 0, handbrake: true }
const gunGeometry = new BoxGeometry(1, 1, 1)
const barrierBlack = new MeshStandardMaterial({color:0x353b37})
const barrierOchre = new MeshStandardMaterial({color:0xeaa961})
const flashGeometry = new CircleGeometry(0.1, 6)
const flashMaterial = new MeshBasicMaterial({ color: 0xffda88, side: DoubleSide })
const markGeometry = new PlaneGeometry(0.105, 0.105)
/** Bullet tracers and impact sparks: brief emissive streaks that make every shot readable. */
const tracerGeometry = new BoxGeometry(1, 1, 1).translate(0, 0, .5)
const tracerMaterial = new MeshBasicMaterial({ color: 0xffe2a0, transparent: true, opacity: .85, depthWrite: false })
const sparkGeometry = new CircleGeometry(.16, 8)
const sparkMaterial = new MeshBasicMaterial({ color: 0xfff0c0, transparent: true, opacity: .9, side: DoubleSide, depthWrite: false })
const markMaterial = new MeshBasicMaterial({ color: 0x544e45, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 })
const gameKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'Space',
  'KeyE', 'KeyR', 'KeyQ', 'KeyX', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

/** Separating-axis test of two oriented car footprints, each grown by margin metres. */
function overlap(pa: Vector3, ya: number, sa: { w: number; l: number }, pb: Vector3, yb: number, sb: { w: number; l: number }, margin: number) {
  const axes = [[Math.cos(ya), -Math.sin(ya)], [Math.sin(ya), Math.cos(ya)], [Math.cos(yb), -Math.sin(yb)], [Math.sin(yb), Math.cos(yb)]]
  const ha = [sa.w / 2 + margin / 2, sa.l / 2 + margin / 2], hb = [sb.w / 2 + margin / 2, sb.l / 2 + margin / 2]
  const d = [pb.x - pa.x, pb.z - pa.z]
  for (const [ax, az] of axes) {
    const ra = ha[0] * Math.abs(axes[0][0] * ax + axes[0][1] * az) + ha[1] * Math.abs(axes[1][0] * ax + axes[1][1] * az)
    const rb = hb[0] * Math.abs(axes[2][0] * ax + axes[2][1] * az) + hb[1] * Math.abs(axes[3][0] * ax + axes[3][1] * az)
    if (Math.abs(d[0] * ax + d[1] * az) > ra + rb) return false
  }
  return true
}

export async function createStreetLife(scene: Scene, camera: PerspectiveCamera, canvas: HTMLCanvasElement, options: StreetOptions) {
  const physics = await createPhysics(options.canWalk)
  return new StreetLife(scene, camera, canvas, options, physics)
}
export class StreetLife {
  // The player: an animated library character (falls back to the procedural one if assets fail).
  private avatar = makeAnimatedPerson(7, { body: 'male', top: '#1f4f5a', bottom: '#22252b', skin: '#c99a74', hair: '#1a1310', hairStyle: 0, sleeves: .62, shorts: false, skirt: false }, false) ?? makePerson(0, true)
  private sound: StreetAudio
  private cast: StreetCast
  readonly traffic: Traffic
  private debris: Debris
  private held = new Set<string>()
  private events = new AbortController()
  private active = false
  private guarding = false
  private firing = false
  private dragging = false
  private dragged = 0
  private velocityY = 0
  private yaw = Math.PI * 0.83
  private pitch = 0.27
  private zoom = 4.25
  private cameraSet = false
  private runSpeed = 0
  private health = 100
  private armor = 40
  private dodge = 0
  private cooldown = 0
  private attackTime = 0
  private combo = 0
  private comboTimeout = 0
  private weapon = 0
  private gun = new Group()
  private models = makeWeapons()
  private flash = new Mesh(flashGeometry, flashMaterial)
  private marks: Mesh[] = []
  private tracers: { mesh: Mesh; spark: Mesh; life: number }[] = []
  private tracerCursor = 0
  private driving?: StreetCar
  private boarding?: { car: StreetCar; timer: number }
  private clock = 0
  private previousTime = 0
  private driverIndex = 0
  private night = false
  private headlights = [new SpotLight(0xffe8b9, 125, 36, 0.36, 0.47), new SpotLight(0xffe3b0, 92, 28, 0.38, 0.5)]
  private pointerX = 0
  private pointerY = 0
  private lastTurn = 0
  private marksCursor = 0
  private barriers = new Map<string,{mesh:Group; collider:Collider}>()
  private velocity = new Vector3()
  private shoulder = 0.55
  private fov = 58
  readonly position = new Vector3()

  constructor(private scene: Scene, private camera: PerspectiveCamera, private canvas: HTMLCanvasElement,
    private options: StreetOptions, private physics: StreetPhysics) {
    this.sound = new StreetAudio(camera)
    this.cast = new StreetCast(scene, physics, (x, z) => this.stand(x, z, 0))
    this.traffic = new Traffic(scene, physics, options.canWalk, options.roadY ?? (() => 0), camera)
    this.debris = new Debris(scene, physics)
    if (options.pedestrians) this.traffic.pedestrians = options.pedestrians
    this.position.set(options.spawn[0], 0, options.spawn[1])
    this.avatar.root.position.copy(this.position)
    this.avatar.root.rotation.y = this.yaw + Math.PI
    scene.add(this.avatar.root)
    for (const light of this.headlights) { light.visible = false; scene.add(light, light.target) }
    this.gun.position.set(0.20, 1.29, 0.51)
    // Modelled pistol, shotgun and submachine gun; the hand holds each by its grip.
    const grips: [number, number][] = [[0, 0], [.036, .048], [.04, .062], [.045, .016]]
    this.models.forEach((m, i) => { if (!m) return; m.group.position.set(0, grips[i][0], grips[i][1]); m.group.visible = false; this.gun.add(m.group) })
    this.flash.visible = false
    this.gun.add(this.flash)
    this.gun.visible = false
    const hand = 'hand' in this.avatar ? this.avatar.hand : undefined
    if (hand) { this.gun.position.set(-.02, .07, .05); this.gun.rotation.set(0, Math.PI / 2, -Math.PI / 2); this.gun.scale.setScalar(.9); hand.add(this.gun) }
    else this.avatar.root.add(this.gun)
    this.physics.addStatics(options.obstacles ?? [])
    if (options.solid) this.physics.addSolid(options.solid)
    this.physics.stream(this.position.x, this.position.z)
    this.setRoads(options.roads ?? [])
    this.bindControls()
  }
  get status() {
    const nearby = this.traffic.nearest(this.position)
    const t = this.driving?.physics.drive?.telemetry
    const interaction = this.boarding ? 'Abriendo puerta…' : this.driving?.rolled ? 'X · Enderezar el vehículo' : this.driving ? 'E · Bajar' : nearby ? 'E · Subir al ' + nearby.model.spec.name.toLowerCase() : ''
    return { health: Math.ceil(this.health), armor: Math.ceil(this.armor), speed: Math.round(this.runSpeed * 3.6),
      vehicle: this.driving?.model.spec.name ?? '', radio: this.sound.radio, weapon: weapons[this.weapon], weaponIndex: this.weapon, interaction,
      gear: t ? (t.gear < 0 ? 'R' : Math.abs(t.speed) < .4 ? 'N' : String(t.ratio)) : '', revs: t?.revs ?? 0, skidding: t?.skidding ?? false }
  }
  /** Floor under the feet (flat 0 when no ground function is given). */
  private stand(x: number, z: number, y: number) { return this.options.standY?.(x, z, y) ?? 0 }
  /** Height of the floor under the player right now. */
  floor = 0
  setRoads(roads: Road[]) { this.traffic.seed(roads, this.options.spawn, this.options.signals) }
  setNight(night: boolean) { this.night = night }
  setBarrier(x:number,z:number,enabled:boolean) {
    const key=x+','+z,existing=this.barriers.get(key)
    if(existing && !enabled){
      this.physics.world.removeCollider(existing.collider,true)
      existing.mesh.removeFromParent()
      this.barriers.delete(key)
    }
    if(existing || !enabled)return
    const mesh=new Group()
    for(let i=0;i<5;i++){
      const block=new Mesh(gunGeometry,i%2?barrierBlack:barrierOchre)
      block.position.set(i*.38-.76,.65,0);block.scale.set(.38,.65,.42);mesh.add(block)
    }
    for(const dx of [-.72,.72]){
      const foot=new Mesh(gunGeometry,barrierBlack)
      foot.position.set(dx,.18,0);foot.scale.set(.19,.36,.7);mesh.add(foot)
    }
    mesh.position.set(x,0,z);this.scene.add(mesh)
    const collider=this.physics.world.createCollider(this.physics.R.ColliderDesc.cuboid(.95,.5,.35).setTranslation(x,.5,z))
    this.barriers.set(key,{mesh,collider})
  }
  private updateHeadlights() {
    let closest: StreetCar | undefined
    let distance = 70 ** 2
    if (this.night) for (const car of this.traffic.cars) {
      if (!car.lane || car === this.driving) continue
      const d = car.model.root.position.distanceToSquared(this.camera.position)
      if (d < distance) { closest = car; distance = d }
    }
    const lit = [this.driving, closest]
    for (let i = 0; i < this.headlights.length; i++) {
      const light = this.headlights[i], car = lit[i]
      // Visible all night (a changing light count recompiles every shader); unused beams go dark.
      light.visible = this.night
      light.intensity = car && !car.rolled ? (i ? 92 : 125) : 0
      if (!light.visible || !car || car.rolled) continue
      const { root, spec } = car.model
      light.position.set(0, 0.79, spec.l / 2 + 0.08).applyQuaternion(root.quaternion).add(root.position)
      light.target.position.set(0, -0.85, 12).applyQuaternion(root.quaternion).add(light.position)
    }
  }
  setActive(value: boolean) {
    if (this.active === value) return
    this.active = value
    this.held.clear()
    this.guarding = this.dragging = this.firing = false
    this.cameraSet = false
    this.sound.pause(!value)
  }
  teleport(x: number, z: number) {
    this.boarding = undefined
    if (this.driving) this.exitCar()
    this.position.set(x, this.floor = this.stand(x, z, .5), z)
    this.avatar.root.position.copy(this.position)
    this.velocityY = 0
    this.cameraSet = false
    this.physics.stream(x, z)
  }
  damage(amount: number) {
    if (this.dodge > 0 || amount <= 0) return
    const damage = amount * (this.guarding && !this.driving ? 0.25 : 1)
    const absorbed = Math.min(damage, this.armor)
    this.armor -= absorbed
    this.health = Math.max(0, this.health - damage + absorbed)
    if (this.health === 0) {
      this.health = 100
      this.teleport(...this.options.spawn)
      this.options.onMessage?.('De vuelta en el parque')
    }
  }
  upsertAgent(id: string, x: number, z: number, heading: number, kind: AgentKind = 'pedestrian') { this.cast.upsert(id, x, z, heading, kind) }
  removeAgent(id: string) { this.cast.remove(id) }
  private bindControls() {
    const opts = { signal: this.events.signal }
    const captured = (e: KeyboardEvent) => this.active && gameKeys.has(e.code) &&
      !((e.target as HTMLElement | null)?.closest?.('input, select, textarea, [contenteditable="true"]'))
    window.addEventListener('keydown', e => {
      if (!captured(e)) return
      e.preventDefault()
      this.held.add(e.code)
      if (e.repeat) return
      this.sound.unlock()
      if (e.code === 'KeyE') this.enterOrLeave()
      if (e.code === 'KeyR' && this.driving) {
        const station = this.sound.cycleRadio()
        this.options.onMessage?.(station)
      }
      if (e.code === 'KeyQ' && !this.driving && this.cooldown <= 0) { this.dodge = 0.34; this.cooldown = 0.72; if ('roll' in this.avatar) this.avatar.roll() }
      if (e.code === 'KeyX' && this.driving?.rolled) {
        // Capsized: put the car back on its wheels.
        this.driving.physics.drive?.rightUp(); this.driving.rolled = false
        this.driving.physics.body.setEnabledRotations(true, true, true, true)
      } else if (e.code === 'KeyX' && this.driving && !this.driving.rolled) {
        const car = this.driving
        car.physics.body.setEnabledRotations(true, true, true, true)
        const rollAxis = forward.set(0, 0, 1).applyQuaternion(car.model.root.quaternion)
        car.physics.body.setAngvel({ x: rollAxis.x * 5.8, y: 0, z: rollAxis.z * 5.8 }, true)
        car.physics.body.applyImpulse({ x: 0, y: car.physics.body.mass() * 2.2, z: 0 }, true)
      }
      if (e.code === 'Space' && !this.driving && this.position.y <= this.floor + 0.02) this.velocityY = 5
      if (e.code.startsWith('Digit')) {
        this.weapon = Number(e.code.slice(5)) - 1
        this.options.onMessage?.(weapons[this.weapon] + (this.weapon ? ' · clic para disparar, clic derecho para apuntar' : ' · clic para golpear'))
        this.gun.visible = this.weapon > 0
        this.models.forEach((m, i) => { if (m) m.group.visible = i === this.weapon })
        const model = this.models[this.weapon]
        if (model) this.flash.position.set(0, model.group.position.y + .048, model.group.position.z + model.muzzle + .01)
      }
    }, opts)
    window.addEventListener('keyup', e => { this.held.delete(e.code) }, opts)
    window.addEventListener('blur', () => { this.held.clear(); this.guarding = this.dragging = this.firing = false }, opts)
    this.canvas.addEventListener('contextmenu', e => { if (this.active) e.preventDefault() }, opts)
    this.canvas.addEventListener('pointerdown', e => {
      if (!this.active) return
      this.sound.unlock()
      // First click captures the mouse (mouse-look); Esc releases it and opens the menu.
      const locked = document.pointerLockElement === this.canvas
      if (!locked && e.button === 0 && e.pointerType === 'mouse') void this.canvas.requestPointerLock?.()?.catch?.(() => {})
      // setPointerCapture throws while the pointer is locked (that used to abort every attack).
      if (!locked) try { this.canvas.setPointerCapture(e.pointerId) } catch { /* not capturable */ }
      this.pointerX = e.clientX; this.pointerY = e.clientY
      this.dragging = true; this.dragged = 0
      this.press(e.button, locked)
    }, opts)
    this.canvas.addEventListener('pointermove', e => {
      if (!this.active) return
      // A second button pressed while one is held arrives as a "chorded" pointermove, not pointerdown
      // (hold right to aim, click left to shoot).
      if (e.button === 0 || e.button === 2) {
        if (e.buttons & (e.button === 0 ? 1 : 2)) this.press(e.button, document.pointerLockElement === this.canvas)
        else if (e.button === 2) this.guarding = false
        else this.firing = false
      }
      if (!this.dragging && document.pointerLockElement !== this.canvas) return
      const locked = document.pointerLockElement === this.canvas
      const dx = locked ? e.movementX : e.clientX - this.pointerX, dy = locked ? e.movementY : e.clientY - this.pointerY
      this.pointerX = e.clientX; this.pointerY = e.clientY
      this.dragged += Math.abs(dx) + Math.abs(dy)
      const k = locked ? 0.0023 : 0.005
      this.yaw -= dx * k
      this.pitch = Math.max(-0.25, Math.min(1.1, this.pitch + dy * k * 0.85))
      this.lastTurn = this.clock
    }, opts)
    this.canvas.addEventListener('pointerup', e => {
      if (!this.active) return
      if (e.button === 0 && this.dragged < 5 && this.weapon !== 3 && document.pointerLockElement !== this.canvas) this.attack()
      this.dragging = this.firing = this.guarding = false
      if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId)
    }, opts)
    this.canvas.addEventListener('pointercancel', () => { this.dragging = this.firing = this.guarding = false }, opts)
    this.canvas.addEventListener('wheel', e => {
      if (!this.active) return
      e.preventDefault()
      this.zoom = Math.max(2.2, Math.min(9, this.zoom + e.deltaY * 0.008))
    }, { ...opts, passive: false })
  }
  /** Mouse button pressed: right aims or guards, left attacks (held for the submachine gun). */
  private press(button: number, locked: boolean) {
    if (button === 2) this.guarding = true
    if (button === 0 && this.weapon === 3) this.firing = true
    else if (button === 0 && locked) this.attack()
  }
  private enterOrLeave() {
    if (this.boarding) return
    if (this.driving) { this.exitCar(); return }
    const car = this.traffic.nearest(this.position)
    if (!car) { this.options.onMessage?.('Acércate a un vehículo detenido'); return }
    car.lane = undefined
    this.boarding = { car, timer: 0.5 }
    this.avatar.root.rotation.y = Math.atan2(car.model.root.position.x - this.position.x, car.model.root.position.z - this.position.z)
  }
  private takeCar(car: StreetCar) {
    const occupied = car.occupied
    this.driving = car
    this.physics.drive(car.physics, car.model)
    this.avatar.root.visible = car.model.wheels.length === 2
    if (this.avatar.root.visible) this.avatar.ride()
    car.driver?.removeFromParent()
    this.sound.setVehicle(car.model.root)
    if (occupied) {
      const id = 'conductor-' + ++this.driverIndex
      const { x, z } = this.door(car)
      this.cast.upsert(id, x, z, Math.PI + car.model.root.rotation.y, 'pedestrian')
      this.options.onDriverFlee?.(id, x, z)
    }
    car.occupied = false
    this.options.onCrime?.(occupied ? 2 : 1)
    this.options.onMessage?.(occupied ? 'El conductor pide ayuda' : car.model.spec.name)
    forward.copy(normalZ).applyQuaternion(car.model.root.quaternion)
    this.yaw = Math.atan2(forward.x, forward.z) + Math.PI
    this.lastTurn = this.clock
    this.boarding = undefined
    this.cameraSet = false
  }
  private door(car: StreetCar) {
    const p = car.model.root.position
    const yaw = car.model.root.rotation.y
    for (const distance of [car.model.spec.w * 0.5 + 0.9, 3.3, 4.3]) {
      for (const offset of [0, Math.PI, Math.PI * 0.5, -Math.PI * 0.5]) {
        const x = p.x + Math.cos(yaw + offset) * distance, z = p.z - Math.sin(yaw + offset) * distance
        if (this.options.canWalk(x, z)) return { x, z }
      }
    }
    return { x: p.x, z: p.z }
  }
  private exitCar() {
    const car = this.driving!
    const exit = this.door(car)
    this.position.set(exit.x, this.floor = this.stand(exit.x, exit.z, car.model.root.position.y + .5), exit.z)
    this.avatar.root.visible = true
    this.avatar.root.position.copy(this.position)
    this.sound.setVehicle()
    this.driving = undefined
    this.cameraSet = false
    this.runSpeed = 0
    this.velocity.set(0, 0, 0)
    this.camera.fov = this.fov = 58; this.camera.updateProjectionMatrix()
  }
  private attack() {
    if (this.driving || this.boarding || this.cooldown > 0) return
    const shot = this.weapon > 0
    this.attackTime = 0.28
    this.combo = this.comboTimeout > 0 ? (this.combo + 1) % 3 : 0
    this.comboTimeout = 1
    this.cooldown = [this.combo === 2 ? 0.52 : 0.29, 0.27, 0.71, 0.11][this.weapon]
    this.sound.impact(this.avatar.root, shot)
    if (shot) {
      this.options.onCrime?.(1)
      this.avatar.root.rotation.y = this.yaw + Math.PI
      this.avatar.root.updateMatrixWorld(true)
      this.flash.visible = true
      this.camera.getWorldDirection(view)
      const sight = this.physics.ray(this.camera.position, view, 90)
      aim.copy(view).multiplyScalar(sight?.timeOfImpact ?? 90).add(this.camera.position)
      this.flash.getWorldPosition(origin)
      view.copy(aim).sub(origin).normalize()
      this.hitSurface(origin, view, this.weapon === 2 ? 27 : 90)
      if (this.weapon === 2) {
        const lateral = axis.crossVectors(view, vertical).normalize()
        for (let i = 0; i < 5; i++) {
          const arc = i * Math.PI * 2 / 5 + this.combo
          const direction = aim.copy(view).addScaledVector(lateral, Math.cos(arc) * 0.038)
            .addScaledVector(vertical, Math.sin(arc) * 0.038).normalize()
          this.hitSurface(origin, direction, 27)
        }
      }
      this.pitch = Math.min(1, this.pitch + 0.014 * this.weapon)
    } else {
      // Punches go where the camera looks: the body turns that way and the nearest person in front is hit.
      view.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw))
      this.avatar.root.rotation.y = Math.atan2(view.x, view.z)
      origin.copy(this.position); origin.y += 1.06
      const reach = this.combo === 2 ? 2.3 : 1.95
      if (this.cast.melee(origin, view, reach) || this.options.onMelee?.(origin, view, reach)) { this.options.onCrime?.(1); this.sound.impact(this.avatar.root, false); return }
      const hit = this.physics.ray(origin, view, reach)
      if (hit && this.debris.strike(hit.collider.handle, view, this.combo === 2 ? 60 : 35)) this.sound.impact(this.avatar.root, false)
    }
  }
  /** Draws a tracer from the muzzle to where the bullet stopped, with a spark there. */
  private tracer(from: Vector3, direction: Vector3, length: number, impact: boolean) {
    if (this.tracers.length < 8) {
      const mesh = new Mesh(tracerGeometry, tracerMaterial), spark = new Mesh(sparkGeometry, sparkMaterial)
      mesh.renderOrder = spark.renderOrder = 6; this.scene.add(mesh, spark); this.tracers.push({ mesh, spark, life: 0 })
    }
    const t = this.tracers[this.tracerCursor++ % this.tracers.length]
    t.mesh.position.copy(from); t.mesh.lookAt(target.copy(direction).multiplyScalar(length).add(from))
    t.mesh.scale.set(.025, .025, length); t.mesh.visible = true
    t.spark.visible = impact; t.spark.position.copy(target); t.spark.lookAt(this.camera.position)
    t.life = .07
  }
  private hitSurface(from: Vector3, direction: Vector3, reach: number) {
    const hit = this.physics.ray(from, direction, reach)
    // Bodies in the crowd stop the bullet before walls or cars behind them.
    const body = this.options.onShot?.(from, direction, hit ? hit.timeOfImpact : reach) ?? Infinity
    this.tracer(from, direction, Math.min(body, hit ? hit.timeOfImpact : reach), body < Infinity || !!hit)
    if (body < Infinity) { this.options.onCrime?.(2); return }
    if (!hit) return
    if (this.debris.strike(hit.collider.handle, direction, this.weapon === 2 ? 90 : 45)) return
    this.cast.strike(hit.collider.handle, direction)
    if (hit.collider.isSensor()) return
    const mark = this.marks.length < 36 ? new Mesh(markGeometry, markMaterial) : this.marks[this.marksCursor++ % 36]
    if (!mark.parent) { this.marks.push(mark); this.scene.add(mark) }
    mark.position.copy(direction).multiplyScalar(hit.timeOfImpact).add(from).addScaledVector(hit.normal, 0.008)
    mark.quaternion.setFromUnitVectors(normalZ, forward.copy(hit.normal))
  }
  private walk(dt: number) {
    const sideways = Number(this.held.has('KeyD') || this.held.has('ArrowRight')) - Number(this.held.has('KeyA') || this.held.has('ArrowLeft'))
    const ahead = Number(this.held.has('KeyW') || this.held.has('ArrowUp')) - Number(this.held.has('KeyS') || this.held.has('ArrowDown'))
    const crouch = this.held.has('ControlLeft') || this.held.has('ControlRight')
    const sprint = this.held.has('ShiftLeft') || this.held.has('ShiftRight')
    const speed = this.dodge > 0 ? 8.1 : crouch || this.guarding ? 1.3 : sprint ? 5.5 : 2.55
    axis.set(Math.cos(this.yaw) * sideways - Math.sin(this.yaw) * ahead, 0, -Math.sin(this.yaw) * sideways - Math.cos(this.yaw) * ahead)
    if (this.dodge > 0 && axis.lengthSq() === 0) axis.set(1, 0, 0).applyAxisAngle(vertical, this.yaw)
    if (this.boarding) axis.set(0, 0, 0)
    if (axis.lengthSq()) axis.normalize()
    // Inertia: accelerate quickly, stop a little slower; less control in the air.
    const grounded = this.position.y <= this.floor + 0.02
    const response = !grounded ? 1.5 : axis.lengthSq() ? (this.dodge > 0 ? 18 : 9) : 11
    target.copy(axis).multiplyScalar(axis.lengthSq() ? speed : 0)
    this.velocity.lerp(target, 1 - Math.exp(-dt * response))
    this.runSpeed = Math.hypot(this.velocity.x, this.velocity.z)
    if (this.runSpeed > 0.05) {
      const p = this.position
      forward.copy(this.velocity).setY(0).normalize()
      origin.copy(p); origin.y += 0.83
      // A hit at distance ~0 means we start inside a collider (a car drove into us): never block then.
      const hit = this.physics.ray(origin, forward, 0.34 + this.runSpeed * dt, undefined, false)
      const near = hit && hit.timeOfImpact > 0.02 ? hit : undefined
      // Two more rays at the shoulders keep the body out of wall corners (Larcomar's galleries).
      const side = axis.set(forward.z, 0, -forward.x).multiplyScalar(.24)
      const shoulder = (k: number) => { origin.set(p.x + side.x * k, p.y + .83, p.z + side.z * k); const h = this.physics.ray(origin, forward, 0.3 + this.runSpeed * dt, undefined, false); return h && h.timeOfImpact > 0.02 }
      const blockedAhead = near || shoulder(1) || shoulder(-1)
      if (!blockedAhead) {
        const dx = this.velocity.x * dt, dz = this.velocity.z * dt
        // A floor more than a step above the feet is a wall (kerbs and stairs are fine).
        const climb = (x: number, z: number) => this.options.canWalk(x, z) && this.stand(x, z, p.y) <= p.y + .45
        if (climb(p.x + dx, p.z)) p.x += dx; else this.velocity.x *= 0.2
        if (climb(p.x, p.z + dz)) p.z += dz; else this.velocity.z *= 0.2
      } else this.velocity.multiplyScalar(0.3)
      // Face the movement, or the camera while aiming a weapon.
      const aiming = this.weapon > 0 && (this.guarding || this.firing)
      rotation.setFromAxisAngle(vertical, aiming ? this.yaw + Math.PI : Math.atan2(forward.x, forward.z))
      this.avatar.root.quaternion.slerp(rotation, 1 - Math.exp(-dt * (aiming ? 20 : 10)))
    } else if (this.weapon > 0 && this.guarding) {
      rotation.setFromAxisAngle(vertical, this.yaw + Math.PI)
      this.avatar.root.quaternion.slerp(rotation, 1 - Math.exp(-dt * 20))
    }
    // Vertical: gravity towards the floor under the feet; stairs and kerbs going down snap smoothly.
    const floor = this.floor = this.stand(this.position.x, this.position.z, this.position.y)
    this.velocityY -= 12.7 * dt
    let y = this.position.y + this.velocityY * dt
    if (this.velocityY <= 0 && y > floor && y - floor < .4 && this.position.y - floor < .45) y = Math.max(floor, this.position.y - Math.max(.04, 4 * dt))
    if (y <= floor) { y = floor; this.velocityY = 0 }
    this.position.y = y
    this.avatar.root.position.copy(this.position)
    this.avatar.animate(dt, this.runSpeed, crouch, this.guarding || this.weapon > 0,
      this.boarding ? Math.sin(this.boarding.timer * Math.PI * 2) : this.attackTime / 0.28, this.combo, this.weapon, this.position.y > floor + .3)
  }
  /**
   * Crash detection with AI traffic: just before contact (footprints within ~0.7 m and closing faster
   * than 2 m/s) the other car becomes a full physical vehicle, so Rapier resolves a mass-based impact.
   */
  private collideTraffic(car: StreetCar) {
    const a = car.model.root, va = car.physics.body.linvel()
    for (const other of this.traffic.cars) {
      if (other === car || !other.lane) continue
      const b = other.model.root, dx = b.position.x - a.position.x, dz = b.position.z - a.position.z, d = Math.hypot(dx, dz)
      if (d > 9) continue
      const yb = other.lane.yaw, vb = { x: Math.sin(yb) * other.lane.speed, z: Math.cos(yb) * other.lane.speed }
      const closing = ((va.x - vb.x) * dx + (va.z - vb.z) * dz) / (d || 1)
      if (closing < 2) continue
      if (!overlap(a.position, a.rotation.y, car.model.spec, b.position, yb, other.model.spec, .7)) continue
      this.traffic.wreck(other)
      this.options.onCrime?.(1)
      this.sound.impact(b, false)
    }
  }
  /** Pushes the player out of any car footprint (cars never swallow pedestrians). */
  private separate() {
    const p = this.position
    for (const item of this.traffic.cars) {
      const root = item.model.root, { w, l } = item.model.spec
      const dx = p.x - root.position.x, dz = p.z - root.position.z
      if (dx * dx + dz * dz > 49) continue
      const yaw = root.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw)
      // Car local axes: x to the side, z forward.
      const lx = dx * c - dz * s, lz = dx * s + dz * c, hw = w / 2 + .32, hl = l / 2 + .32
      if (Math.abs(lx) >= hw || Math.abs(lz) >= hl) continue
      const px = hw - Math.abs(lx), pz = hl - Math.abs(lz)
      const ox = px < pz ? Math.sign(lx || 1) * hw : lx, oz = px < pz ? lz : Math.sign(lz || 1) * hl
      p.x = root.position.x + ox * c + oz * s; p.z = root.position.z - ox * s + oz * c
      this.avatar.root.position.copy(p)
    }
  }
  private updateCamera(dt: number) {
    const car = this.driving
    if (car && this.runSpeed > 2 && this.clock - this.lastTurn > 1 && !this.dragging) {
      forward.set(0, 0, 1).applyQuaternion(car.model.root.quaternion)
      // Chase camera: behind the car, leaning towards the direction of travel when it slides.
      const v = car.physics.body.linvel(), reversing = (car.physics.drive?.telemetry.speed ?? 1) < 0
      let heading = Math.atan2(forward.x, forward.z)
      if (!reversing && this.runSpeed > 6) {
        const travel = Math.atan2(v.x, v.z), slide = Math.atan2(Math.sin(travel - heading), Math.cos(travel - heading))
        heading += Math.max(-.6, Math.min(.6, slide)) * .45
      }
      const desired = heading + Math.PI
      this.yaw += Math.atan2(Math.sin(desired - this.yaw), Math.cos(desired - this.yaw)) * (1 - Math.exp(-dt * Math.min(3.6, 2.2 + this.runSpeed * .05)))
      this.pitch += (.2 - this.pitch) * (1 - Math.exp(-dt * 1.2))
    }
    target.copy(this.position)
    target.y += car ? car.model.spec.h * 0.72 : 1.45
    const aiming = !car && this.weapon > 0 && (this.guarding || this.firing)
    // Over-the-shoulder on foot (tighter while aiming); centred and further back in a vehicle.
    const shoulder = car ? 0 : aiming ? 0.72 : 0.5
    this.shoulder += (shoulder - this.shoulder) * (1 - Math.exp(-dt * 8))
    const distance = car ? this.zoom * 0.9 + car.model.spec.l * 0.78 + Math.min(2.2, this.runSpeed * 0.05) : aiming ? 2.1 : this.zoom * 0.86
    if (car) {
      forward.set(0, 0, 1).applyQuaternion(car.model.root.quaternion)
      target.addScaledVector(forward, Math.min(3, this.runSpeed * 0.09))
    }
    view.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch))
    axis.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw))
    target.addScaledVector(axis, this.shoulder)
    const hit = this.physics.ray(target, view, distance + 0.15, car?.physics.collider, false)
    const actual = hit ? Math.max(0.38, Math.min(distance, hit.timeOfImpact - 0.18)) : distance
    origin.copy(target).addScaledVector(view, actual)
    origin.y = Math.max((car ? car.model.root.position.y : this.floor) + 0.3, origin.y)
    if (!this.cameraSet || hit) this.camera.position.copy(origin)
    else this.camera.position.lerp(origin, 1 - Math.exp(-dt * (car ? 9 : 14)))
    this.camera.lookAt(target)
    // Speed widens the field of view a little (sprint and driving).
    const sprinting = !car && this.runSpeed > 4
    const fov = 58 + (car ? Math.min(16, this.runSpeed * 0.42) : sprinting ? 5 : aiming ? -12 : 0)
    this.fov += (fov - this.fov) * (1 - Math.exp(-dt * 4))
    if (Math.abs(this.camera.fov - this.fov) > 0.01) { this.camera.fov = this.fov; this.camera.updateProjectionMatrix() }
    this.cameraSet = true
  }
  update(elapsed: number) {
    const dt = Math.max(0, Math.min(elapsed, 0.1))
    this.cast.update(dt, this.camera.position)
    for (const item of this.traffic.cars) item.model.root.visible = item.model.root.position.distanceToSquared(this.camera.position) < 410 ** 2
    this.updateHeadlights()
    if (!this.active) return
    this.clock += dt
    this.cooldown = Math.max(0, this.cooldown - dt)
    this.attackTime = Math.max(0, this.attackTime - dt)
    this.comboTimeout -= dt
    this.dodge -= dt
    this.flash.visible = this.weapon > 0 && this.attackTime > 0.238
    for (const t of this.tracers) if (t.life > 0) { t.life -= dt; if (t.life <= 0) t.mesh.visible = t.spark.visible = false }
    if (this.firing && this.weapon === 3) this.attack()
    if (this.boarding) {
      this.boarding.timer -= dt
      if (this.boarding.timer <= 0) this.takeCar(this.boarding.car)
    }
    if (!this.driving) this.walk(dt)
    const car = this.driving
    const throttle = Number(this.held.has('KeyW') || this.held.has('ArrowUp')), brake = Number(this.held.has('KeyS') || this.held.has('ArrowDown'))
    const turn = Number(this.held.has('KeyA') || this.held.has('ArrowLeft')) - Number(this.held.has('KeyD') || this.held.has('ArrowRight'))
    const input = { throttle, brake, steer: turn, handbrake: this.held.has('Space') }
    this.physics.stream(this.position.x, this.position.z)
    this.traffic.tick(dt, this.position, car)
    if (!this.driving) this.separate()
    if (car) this.collideTraffic(car)
    this.previousTime += dt
    while (this.previousTime >= 1 / 60) {
      for (const item of this.traffic.cars) {
        if (item.physics.controller) this.physics.control(item.physics, item === car ? input : wreck)
      }
      this.physics.world.step()
      this.previousTime -= 1 / 60
    }
    for (const item of this.traffic.cars) {
      if (!item.physics.controller) continue
      this.physics.syncCar(item.physics, item.model, dt)
      const velocity = item.physics.body.linvel()
      const speed = Math.hypot(velocity.x, velocity.z)
      if (item.previousSpeed - speed > 4.2) {
        item.model.roof.scale.z = Math.max(0.91, item.model.roof.scale.z - 0.018)
        if (item === car) this.damage(Math.min(16, item.previousSpeed - speed))
      }
      item.previousSpeed = speed
      if (!item.rolled && axis.copy(vertical).applyQuaternion(item.model.root.quaternion).y < 0.24) {
        item.rolled = true
        this.options.onBlock?.(item.model.root.position.x, item.model.root.position.z)
      }
      // Any loose car (wrecked or driven) runs people over and knocks street furniture.
      if (item !== this.driving && speed > 2.5) {
        const r = item.model.root
        this.options.onVehicle?.(r.position, r.rotation.y, item.model.spec.w / 2, item.model.spec.l / 2, speed)
        this.cast.runOver(r.position, r.rotation.y, item.model.spec.w / 2, item.model.spec.l / 2, speed)
        this.debris.car(r.position, r.rotation.y, item.model.spec.w / 2, item.model.spec.l / 2, axis.set(velocity.x, 0, velocity.z))
      }
      if (item === this.driving) {
        this.runSpeed = speed
        if (this.cast.runOver(item.model.root.position, item.model.root.rotation.y, item.model.spec.w / 2, item.model.spec.l / 2, speed)) this.options.onCrime?.(3)
        const r = item.model.root, hits = this.options.onVehicle?.(r.position, r.rotation.y, item.model.spec.w / 2, item.model.spec.l / 2, speed) ?? 0
        if (hits) { this.options.onCrime?.(3); this.sound.impact(r, false); this.options.onMessage?.('¡Atropello!') }
        // Street furniture: knocked props take some momentum from the car.
        const v = item.physics.body.linvel(), knocked = this.debris.car(r.position, r.rotation.y, item.model.spec.w / 2, item.model.spec.l / 2, axis.set(v.x, 0, v.z))
        if (knocked) {
          const keep = Math.max(.55, 1 - knocked / item.physics.body.mass())
          item.physics.body.setLinvel({ x: v.x * keep, y: v.y, z: v.z * keep }, true)
          this.sound.impact(r, false)
        }
        this.position.copy(item.model.root.position)
        if (this.avatar.root.visible) {
          this.avatar.root.position.copy(item.model.root.position)
          this.avatar.root.quaternion.copy(item.model.root.quaternion)
        }
      }
    }
    this.debris.update(dt, this.position)
    this.sound.update(this.runSpeed, this.driving?.physics.drive?.telemetry)
    this.updateCamera(dt)
  }
  dispose() {
    this.events.abort()
    this.sound.dispose()
    this.cast.dispose()
    this.avatar.root.removeFromParent()
    for (const car of this.traffic.cars) car.model.root.removeFromParent()
    for (const mark of this.marks) mark.removeFromParent()
    for (const t of this.tracers) { t.mesh.removeFromParent(); t.spark.removeFromParent() }
    for (const light of this.headlights) { light.removeFromParent(); light.target.removeFromParent(); light.dispose() }
    this.physics.dispose()
  }
}
