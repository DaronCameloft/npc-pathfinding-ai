import type Rapier from '@dimforge/rapier3d-compat'
import type { Collider, DynamicRayCastVehicleController, RigidBody } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three/webgpu'
import type { Group } from 'three/webgpu'
import { CarDrive, createChassis, makeController, type DriveInput } from './drive'

const scratch = new Vector3()

type Library = typeof Rapier
/** Procedural (actors/models.ts) and imported (actors/vehicles.ts) cars share this shape. */
export type CarModel = { root: Group; roof: Group; wheels: Group[]; wheelPositions: [number, number, number][]; wheelRadius: number; spec: { name: string; w: number; l: number; h: number }; lod?: (far: boolean) => void }
export type VehicleBody = { body: RigidBody; collider: Collider; controller?: DynamicRayCastVehicleController; drive?: CarDrive; offset: number; lastSpeed?: number }

export async function createPhysics(canWalk: (x: number, z: number) => boolean) {
  const R = (await import('@dimforge/rapier3d-compat')).default
  await R.init()
  return new StreetPhysics(R, canWalk)
}

export class StreetPhysics {
  readonly world
  private readonly floor
  private readonly tiles = new Map<string, RigidBody>()
  private readonly statics = new Map<string, { x: number; z: number; yaw: number; hw: number; hl: number; hh: number; id?: number }[]>()
  private readonly staticCollider = new Map<number, Collider>()
  private readonly colliderStatic = new Map<number, number>()
  private readonly tileStatics = new Map<string, number[]>()
  private readonly removed = new Set<number>()
  private center = ''

  constructor(readonly R: Library, private canWalk: (x: number, z: number) => boolean) {
    this.world = new R.World({ x: 0, y: -9.81, z: 0 })
    this.world.timestep = 1 / 60
    this.floor = this.world.createCollider(R.ColliderDesc.cuboid(5000, 0.2, 5000).setTranslation(0, -0.2, 0).setFriction(0.95))
  }

  /** Fixed triangle soup (walls, rails, floors and ceilings of a modelled landmark). */
  addSolid(vertices: Float32Array) {
    if (vertices.length < 9) return
    const indices = new Uint32Array(vertices.length / 3)
    for (let i = 0; i < indices.length; i++) indices[i] = i
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed())
    const desc = this.R.ColliderDesc.trimesh(vertices, indices)
    if (desc) this.world.createCollider(desc.setFriction(.8), body)
  }
  /** Static boxes (parked cars) created with the streamed tiles they fall in. */
  addStatics(boxes: { x: number; z: number; yaw: number; hw: number; hl: number; hh: number; id?: number }[]) {
    for (const b of boxes) {
      const k = Math.floor(b.x / 24) + ',' + Math.floor(b.z / 24)
      let l = this.statics.get(k); if (!l) this.statics.set(k, l = []); l.push(b)
    }
  }

  // A small moving patch of colliders around the player, built from the game's collision layer
  // (sampled at 1 m) plus static obstacles. Adjacent solid samples merge into one box per run.
  stream(x: number, z: number) {
    const tx = Math.floor(x / 24), tz = Math.floor(z / 24)
    const center = tx + ',' + tz
    if (this.center === center) return
    this.center = center
    const keep = new Set<string>()
    for (let j = tz - 2; j <= tz + 2; j++) for (let i = tx - 2; i <= tx + 2; i++) {
      const key = i + ',' + j
      keep.add(key)
      if (this.tiles.has(key)) continue
      const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed())
      for (let row = 0; row < 24; row++) {
        const cellZ = j * 24 + row + .5
        let start = -1
        for (let col = 0; col <= 24; col++) {
          const blocked = col < 24 && !this.canWalk(i * 24 + col + .5, cellZ)
          if (blocked && start < 0) start = col
          if (!blocked && start >= 0) {
            this.world.createCollider(this.R.ColliderDesc.cuboid((col - start) / 2, 3, .5)
              .setTranslation(i * 24 + (col + start) / 2, 3, cellZ), body)
            start = -1
          }
        }
      }
      const ids: number[] = []
      for (const b of this.statics.get(key) ?? []) {
        if (b.id !== undefined && this.removed.has(b.id)) continue
        const collider = this.world.createCollider(this.R.ColliderDesc.cuboid(b.hw, b.hh, b.hl).setTranslation(b.x, b.hh, b.z)
          .setRotation({ x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) }).setFriction(.6), body)
        if (b.id !== undefined) { this.staticCollider.set(b.id, collider); this.colliderStatic.set(collider.handle, b.id); ids.push(b.id) }
      }
      this.tileStatics.set(key, ids)
      this.tiles.set(key, body)
    }
    for (const [key, body] of this.tiles) {
      if (!keep.has(key)) {
        for (const id of this.tileStatics.get(key) ?? []) { const col = this.staticCollider.get(id); if (col) this.colliderStatic.delete(col.handle); this.staticCollider.delete(id) }
        this.tileStatics.delete(key); this.world.removeRigidBody(body); this.tiles.delete(key)
      }
    }
  }
  /** Breakable props: drop / bring back the static collider of an obstacle id. */
  removeStatic(id: number) {
    this.removed.add(id)
    const col = this.staticCollider.get(id)
    if (col) { this.colliderStatic.delete(col.handle); this.world.removeCollider(col, false); this.staticCollider.delete(id) }
  }
  restoreStatic(id: number) {
    this.removed.delete(id)
    for (const [key, list] of this.statics) {
      const b = list.find(s => s.id === id), body = this.tiles.get(key)
      if (!b || !body) continue
      const collider = this.world.createCollider(this.R.ColliderDesc.cuboid(b.hw, b.hh, b.hl).setTranslation(b.x, b.hh, b.z)
        .setRotation({ x: 0, y: Math.sin(b.yaw / 2), z: 0, w: Math.cos(b.yaw / 2) }).setFriction(.6), body)
      this.staticCollider.set(id, collider); this.colliderStatic.set(collider.handle, id); this.tileStatics.get(key)?.push(id)
    }
  }
  staticId(colliderHandle: number) { return this.colliderStatic.get(colliderHandle) }

  carBody(model: CarModel, x: number, z: number, yaw: number): VehicleBody {
    return createChassis(this.R, this.world, model.spec, model.wheelRadius, x, z, yaw)
  }

  /** Turns a parked or wrecked car into a driven physical vehicle (idempotent). */
  drive(car: VehicleBody, model: CarModel) {
    if (car.controller) return car.drive!
    car.body.setBodyType(this.R.RigidBodyType.Dynamic, true)
    car.body.enableCcd(true)
    // Two-wheeled vehicles balance while the rider is aboard.
    if (model.wheels.length === 2) car.body.setEnabledRotations(false, true, false, true)
    const controller = makeController(this.R, this.world, car.body, model.wheelPositions, model.wheelRadius, car.body.mass())
    car.controller = controller
    car.drive = new CarDrive(this.R, this.world, car.body, car.collider, controller, model.spec, model.wheelPositions.map(p => p[2]))
    return car.drive
  }
  /** Back to a kinematic body posed by the traffic (towed wrecks). */
  park(car: VehicleBody) {
    if (car.controller) this.world.removeVehicleController(car.controller)
    car.controller = undefined; car.drive = undefined
    car.body.setBodyType(this.R.RigidBodyType.KinematicPositionBased, true)
  }
  /** One fixed step of driver input for a physical car (wrecks get no throttle and a locked rear axle). */
  control(car: VehicleBody, input: DriveInput) {
    car.drive?.update(input, this.world.timestep)
  }
  /** Copies the body pose to the model, with cosmetic squat, dive and lean from the accelerations. */
  syncCar(car: VehicleBody, model: CarModel, dt = 1 / 60) {
    const t = car.body.translation()
    const q = car.body.rotation()
    model.root.quaternion.set(q.x, q.y, q.z, q.w)
    model.root.position.set(0, -car.offset, 0).applyQuaternion(model.root.quaternion)
    model.root.position.add(scratch.set(t.x, t.y, t.z))
    const drive = car.drive
    if (drive && dt > 0) {
      const v = car.body.linvel(), w = car.body.angvel()
      const forward = scratch.set(0, 0, 1).applyQuaternion(model.root.quaternion)
      const speed = v.x * forward.x + v.z * forward.z
      const accel = (speed - (car.lastSpeed ?? speed)) / dt
      car.lastSpeed = speed
      // Lateral acceleration ≈ speed · yaw rate; smoothed so the body settles like it has springs.
      const pitch = Math.max(-.05, Math.min(.05, -accel * .0042)), roll = Math.max(-.065, Math.min(.065, speed * w.y * .0033))
      const k = 1 - Math.exp(-dt * 7)
      model.roof.rotation.x += (pitch - model.roof.rotation.x) * k
      model.roof.rotation.z += (roll - model.roof.rotation.z) * k
    }
    for (let i = 0; i < model.wheels.length && car.controller; i++) {
      const wheel = model.wheels[i]
      wheel.rotation.y = car.controller.wheelSteering(i) ?? 0
      wheel.children[0].rotation.x = car.controller.wheelRotation(i) ?? 0
      wheel.position.y = car.offset + 0.055 - (car.controller.wheelSuspensionLength(i) ?? 0.29)
    }
  }
  poseCar(car: VehicleBody, x: number, z: number, yaw: number, y = 0) {
    car.body.setNextKinematicTranslation({ x, y: car.offset + y, z })
    car.body.setNextKinematicRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
  }
  ray(origin: Vector3, direction: Vector3, length: number, omit?: Collider, sensors = true) {
    return this.world.castRayAndGetNormal(new this.R.Ray(origin, direction), length, true,
      sensors ? undefined : this.R.QueryFilterFlags.EXCLUDE_SENSORS, undefined, omit)
  }
  characterHitbox(x: number, z: number, y = 0) {
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y + 0.88, z))
    const collider = this.world.createCollider(this.R.ColliderDesc.capsule(0.6, 0.285).setSensor(true), body)
    return { body, collider }
  }
  fall(x: number, z: number, dir: Vector3) {
    const upper = this.world.createRigidBody(this.R.RigidBodyDesc.dynamic().setTranslation(x, 1.22, z))
    const lower = this.world.createRigidBody(this.R.RigidBodyDesc.dynamic().setTranslation(x, 0.57, z))
    this.world.createCollider(this.R.ColliderDesc.capsule(0.21, 0.19).setMass(12), upper)
    this.world.createCollider(this.R.ColliderDesc.capsule(0.2, 0.155).setMass(9), lower)
    this.world.createImpulseJoint(this.R.JointData.spherical({ x: 0, y: -0.31, z: 0 }, { x: 0, y: 0.34, z: 0 }), upper, lower, true)
    upper.applyImpulse({ x: dir.x * 23, y: 2, z: dir.z * 23 }, true)
    return { upper, lower, age: 0, heading: new Quaternion() }
  }
  dispose() { this.world.free() }
}
