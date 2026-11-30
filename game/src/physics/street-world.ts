import type Rapier from '@dimforge/rapier3d-compat'
import type { Collider, DynamicRayCastVehicleController, RigidBody } from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three/webgpu'
import type { Group } from 'three/webgpu'

type Library = typeof Rapier
/** Procedural (actors/models.ts) and imported (actors/vehicles.ts) cars share this shape. */
export type CarModel = { root: Group; roof: Group; wheels: Group[]; wheelPositions: [number, number, number][]; wheelRadius: number; spec: { name: string; w: number; l: number; h: number }; lod?: (far: boolean) => void }
export type VehicleBody = { body: RigidBody; collider: Collider; controller?: DynamicRayCastVehicleController; offset: number }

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
    const offset = model.wheelRadius + 0.27
    const desc = this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, offset, z)
      .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
      .setLinearDamping(0.12).setAngularDamping(1.1)
    const body = this.world.createRigidBody(desc)
    const halfHeight = Math.max(0.15, (model.spec.h - 0.38) * 0.48)
    const mass = model.spec.name === 'Moto' ? 220 : model.spec.l > 5 ? 2350 : 1150
    const { w, l } = model.spec, h = halfHeight * 2
    // Low centre of mass (engine and floor pan) so cars lean in corners instead of tipping over.
    const collider = this.world.createCollider(this.R.ColliderDesc.cuboid(w * 0.49, halfHeight, l * 0.49)
      .setTranslation(0, halfHeight + 0.38 - offset, 0).setFriction(0.53)
      .setMassProperties(mass, { x: 0, y: -halfHeight * 0.85, z: l * 0.04 },
        { x: mass / 12 * (h * h + l * l) * 1.3, y: mass / 12 * (w * w + l * l), z: mass / 12 * (w * w + h * h) * 1.3 },
        { x: 0, y: 0, z: 0, w: 1 }), body)
    return { body, collider, offset }
  }

  drive(car: VehicleBody, model: CarModel) {
    if (car.controller) return
    car.body.setBodyType(this.R.RigidBodyType.Dynamic, true)
    car.body.enableCcd(true)
    // Two-wheeled vehicles balance while the rider is aboard.
    if (model.wheels.length === 2) car.body.setEnabledRotations(false, true, false, true)
    const controller = this.world.createVehicleController(car.body)
    controller.indexUpAxis = 1
    controller.setIndexForwardAxis = 2
    for (const [x, , z] of model.wheelPositions) {
      controller.addWheel({ x, y: 0.055, z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, 0.29, model.wheelRadius)
      const index = controller.numWheels() - 1
      controller.setWheelSuspensionStiffness(index, 38)
      controller.setWheelSuspensionCompression(index, 4.6)
      controller.setWheelSuspensionRelaxation(index, 5.3)
      controller.setWheelMaxSuspensionTravel(index, 0.18)
      controller.setWheelFrictionSlip(index, 2.45)
    }
    car.controller = controller
  }
  /** gas ∈ [-1,1]: pressing back while rolling forward brakes first, then reverses. */
  control(car: VehicleBody, gas: number, steer: number, skid: boolean) {
    const controller = car.controller
    if (!controller) return
    const count = controller.numWheels()
    const signed = controller.currentVehicleSpeed(), speed = Math.abs(signed)
    const braking = gas !== 0 && signed * gas < -0.8
    const mass = car.body.mass()
    // Torque falls off towards the top speed (~150 km/h forward, ~35 km/h in reverse).
    const top = gas < 0 ? 10 : 42
    const drive = braking ? 0 : gas * mass * 7.2 * Math.max(0, 1 - Math.pow(speed / top, 2)) / count
    for (let i = 0; i < count; i++) {
      const front = i < count / 2
      controller.setWheelSteering(i, front ? steer * (0.55 / (1 + speed / 16)) : 0)
      controller.setWheelEngineForce(i, drive)
      controller.setWheelBrake(i, braking ? (front ? 1.6 : 1.1) : skid && !front ? 6 : gas === 0 ? 0.12 : 0)
      controller.setWheelFrictionSlip(i, skid && !front ? 0.9 : front ? 2.9 : 2.6)
      controller.setWheelSideFrictionStiffness(i, skid && !front ? 0.55 : 1)
    }
    // Light downforce keeps the car planted at speed.
    car.body.applyImpulse({ x: 0, y: -mass * speed * 0.0009, z: 0 }, true)
    controller.updateVehicle(1 / 60, this.R.QueryFilterFlags.EXCLUDE_SENSORS, undefined,
      collider => collider.handle !== car.collider.handle)
  }
  syncCar(car: VehicleBody, model: CarModel) {
    const t = car.body.translation()
    const q = car.body.rotation()
    model.root.quaternion.set(q.x, q.y, q.z, q.w)
    model.root.position.set(0, -car.offset, 0).applyQuaternion(model.root.quaternion)
    model.root.position.add(new Vector3(t.x, t.y, t.z))
    for (let i = 0; i < model.wheels.length && car.controller; i++) {
      const wheel = model.wheels[i]
      wheel.rotation.y = car.controller.wheelSteering(i) ?? 0
      wheel.children[0].rotation.x = car.controller.wheelRotation(i) ?? 0
      wheel.position.y = car.offset + 0.055 - (car.controller.wheelSuspensionLength(i) ?? 0.29)
    }
  }
  poseCar(car: VehicleBody, x: number, z: number, yaw: number) {
    car.body.setNextKinematicTranslation({ x, y: car.offset, z })
    car.body.setNextKinematicRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
  }
  ray(origin: Vector3, direction: Vector3, length: number, omit?: Collider, sensors = true) {
    return this.world.castRayAndGetNormal(new this.R.Ray(origin, direction), length, true,
      sensors ? undefined : this.R.QueryFilterFlags.EXCLUDE_SENSORS, undefined, omit)
  }
  characterHitbox(x: number, z: number) {
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 0.88, z))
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
