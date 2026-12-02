import type Rapier from '@dimforge/rapier3d-compat'
import type { Collider, DynamicRayCastVehicleController, RigidBody, World } from '@dimforge/rapier3d-compat'

/**
 * Arcade driving model on top of Rapier's ray-cast vehicle (no three.js, so tools can simulate it).
 *
 * Rapier treats a wheel's brake as the largest impulse per step the wheel may use to stop rolling,
 * so brakes are expressed as decelerations (m/s²) and converted with mass·a·dt / wheels. An automatic
 * gearbox turns the brake pedal into reverse once the car is (almost) stopped, and the throttle into
 * a brake while reversing, so direction changes take a fraction of a second. A yaw assist steers the
 * body towards the bicycle-model yaw rate (v·tanδ / wheelbase) for a precise, readable feel; the
 * handbrake loosens the rear axle and the assist to let the car drift.
 */
export interface CarShape { name: string; w: number; l: number; h: number }
export interface DriveInput { throttle: number; brake: number; steer: number; handbrake: boolean }
export interface Tuning {
  mass: number
  /** Launch acceleration (m/s²), top speed (m/s) and the same for reverse. */
  accel: number; top: number; reverseAccel: number; reverseTop: number
  /** Service brake and handbrake decelerations (m/s²); coasting drag at standstill and per (m/s)². */
  brake: number; handbrake: number; coast: number; drag: number
  /** Lateral grip (m/s²) used to limit the steering angle at speed; full lock at parking speed (rad). */
  grip: number; lock: number
  /** Tyre friction (friction circle, ~g) front and rear. */
  frictionFront: number; frictionRear: number
}

const TUNINGS: Record<string, Partial<Tuning>> = {
  Deportivo: { accel: 9.2, top: 56, grip: 17, frictionFront: 2.3, frictionRear: 2.15 },
  SUV: { accel: 7.4, top: 48 },
  Pickup: { accel: 6.4, top: 44, grip: 13.5 },
  'Pickup grande': { accel: 5.9, top: 42, grip: 13 },
  'Camioneta de carga': { accel: 5.6, top: 40, grip: 12.5 },
  'Taxi compacto': { accel: 6.2, top: 40, grip: 14 },
  Combi: { accel: 5, top: 34, grip: 11.5, lock: .55 },
  'Bus urbano': { accel: 3.6, top: 27, grip: 9.5, lock: .5 },
  Moto: { accel: 8.4, top: 44, grip: 15, lock: .5 },
}
export function tuningFor(shape: CarShape): Tuning {
  const mass = shape.name === 'Moto' ? 220 : shape.name === 'Bus urbano' ? 6500 : shape.l > 5 ? 2350 : 1150
  return {
    mass, accel: 6.8, top: 45, reverseAccel: 4.6, reverseTop: 8.6,
    brake: 11, handbrake: 7.5, coast: .55, drag: .00042,
    grip: 14.5, lock: .62, frictionFront: 2.1, frictionRear: 2.0,
    ...TUNINGS[shape.name],
  }
}

export interface Telemetry {
  /** Signed forward speed (m/s), gear (1 drive, -1 reverse), engine revs in [0,1] and virtual gear number. */
  speed: number; gear: 1 | -1; revs: number; ratio: number
  /** Lateral slip speed (m/s) and whether the tyres are screeching or the brakes locked. */
  slip: number; skidding: boolean; braking: boolean; grounded: number
}

const GEARS = [0, 7.5, 13.5, 20, 27.5, 36, 1e9]

export class CarDrive {
  readonly tune: Tuning
  gear: 1 | -1 = 1
  private steerAngle = 0
  private rearGrip = 1
  private readonly wheelbase: number
  private readonly inertiaY: number
  readonly telemetry: Telemetry = { speed: 0, gear: 1, revs: 0, ratio: 1, slip: 0, skidding: false, braking: false, grounded: 0 }

  constructor(private R: typeof Rapier, private world: World, readonly body: RigidBody, readonly collider: Collider,
    readonly controller: DynamicRayCastVehicleController, shape: CarShape, wheelZ: number[]) {
    this.tune = tuningFor(shape)
    const front = Math.max(...wheelZ), rear = Math.min(...wheelZ)
    this.wheelbase = Math.max(1.2, front - rear)
    this.inertiaY = this.tune.mass / 12 * (shape.w * shape.w + shape.l * shape.l)
  }

  /** One fixed physics step of control (dt = world timestep), before world.step(). */
  update(input: DriveInput, dt: number) {
    const { controller, body, tune } = this
    const n = controller.numWheels()
    const v = controller.currentVehicleSpeed(), speed = Math.abs(v)
    let grounded = 0
    for (let i = 0; i < n; i++) if (controller.wheelIsInContact(i)) grounded++

    // --- Automatic gearbox: the pedal that opposes the motion brakes; near standstill it engages.
    if (this.gear === 1 && input.brake > 0 && input.throttle === 0 && v < 1.1) this.gear = -1
    else if (this.gear === -1 && input.throttle > 0 && input.brake === 0 && v > -1.1) this.gear = 1
    const pedal = this.gear === 1 ? input.throttle : input.brake
    const opposing = this.gear === 1 ? input.brake : input.throttle
    const along = v * this.gear
    const top = this.gear === 1 ? tune.top : tune.reverseTop, launch = this.gear === 1 ? tune.accel : tune.reverseAccel
    // Torque fades towards the top speed; a little extra bite from standstill.
    const curve = Math.max(0, 1 - Math.pow(Math.max(0, along) / top, 2.1)) * (along < 4 ? 1.12 : 1)
    const engine = pedal * this.gear * tune.mass * launch * curve / n

    // --- Steering: full lock when parking, limited at speed by the grip the tyres can deliver.
    const limit = Math.atan(this.wheelbase * tune.grip * 1.2 / Math.max(1, v * v))
    const lock = Math.min(tune.lock, Math.max(.06, limit))
    const wanted = input.steer * lock
    const returning = Math.abs(wanted) < Math.abs(this.steerAngle) || wanted * this.steerAngle < 0
    const rate = (returning ? 4.2 : 2.6) * (speed < 3 ? 1.4 : 1)
    this.steerAngle += Math.max(-rate * dt, Math.min(rate * dt, wanted - this.steerAngle))

    // Handbrake: rear axle slides; grip comes back progressively after release.
    this.rearGrip += ((input.handbrake ? .3 : 1) - this.rearGrip) * Math.min(1, dt * (input.handbrake ? 9 : 2.4))
    const coasting = pedal === 0 && opposing === 0
    const perWheel = tune.mass * dt / n
    for (let i = 0; i < n; i++) {
      const front = n === 2 ? i === 0 : i < n / 2
      controller.setWheelSteering(i, front ? this.steerAngle : 0)
      let force = engine, brake = 0
      if (opposing > 0) { force = 0; brake = opposing * tune.brake * perWheel * (front ? 1.15 : .85) }
      else if (coasting) {
        force = 0
        // Engine braking and rolling resistance; a holding brake below walking pace.
        brake = (speed < .35 ? tune.brake * .5 : tune.coast + 1.1 * Math.min(1, speed / 14)) * perWheel
      }
      if (input.handbrake && !front) { force = 0; brake = Math.max(brake, tune.handbrake * perWheel * 2) }
      controller.setWheelEngineForce(i, force)
      controller.setWheelBrake(i, brake)
      controller.setWheelFrictionSlip(i, front ? tune.frictionFront : tune.frictionRear * (.45 + .55 * this.rearGrip))
      controller.setWheelSideFrictionStiffness(i, front ? 1 : this.rearGrip)
    }

    // --- Aerodynamic drag and a light downforce.
    const lin = body.linvel()
    const drag = tune.drag * tune.mass * speed * dt
    body.applyImpulse({ x: -lin.x * drag, y: -tune.mass * speed * .00075, z: -lin.z * drag }, true)

    // --- Assists, only with tyres on the ground.
    const q = body.rotation()
    const up = rotate(q, 0, 1, 0), fwd = rotate(q, 0, 0, 1), right = rotate(q, 1, 0, 0)
    const w = body.angvel()
    if (grounded >= 2 && n > 2) {
      // Yaw towards the bicycle-model rate; weaker on the handbrake so the tail can step out.
      const yawRate = w.x * up.x + w.y * up.y + w.z * up.z
      const target = v * Math.tan(this.steerAngle) / this.wheelbase * (input.handbrake ? 1.5 : 1)
      const fade = Math.min(1, speed / 2.5)
      const k = (input.handbrake ? 1.4 : 5.5) * fade
      const impulse = this.inertiaY * (target - yawRate) * Math.min(1, k * dt)
      body.applyTorqueImpulse({ x: up.x * impulse, y: up.y * impulse, z: up.z * impulse }, true)
      // Anti-roll: damp roll and pitch rates so the body leans without wobbling or tipping.
      const roll = w.x * fwd.x + w.y * fwd.y + w.z * fwd.z, pitch = w.x * right.x + w.y * right.y + w.z * right.z
      const lean = Math.asin(Math.max(-1, Math.min(1, right.y)))
      const rollImpulse = -(roll * 2.2 + lean * 9) * this.inertiaY * .35 * dt
      const pitchImpulse = -pitch * 1.6 * this.inertiaY * .3 * dt
      body.applyTorqueImpulse({
        x: fwd.x * rollImpulse + right.x * pitchImpulse,
        y: fwd.y * rollImpulse + right.y * pitchImpulse,
        z: fwd.z * rollImpulse + right.z * pitchImpulse,
      }, true)
    } else if (grounded === 0) {
      // Airborne: slowly level out so jumps land on the wheels.
      const damp = Math.min(1, dt * 1.5)
      body.setAngvel({ x: w.x * (1 - damp), y: w.y, z: w.z * (1 - damp) }, true)
    }
    controller.updateVehicle(dt, this.R.QueryFilterFlags.EXCLUDE_SENSORS, undefined, c => c.handle !== this.collider.handle)

    // --- Telemetry for the HUD, the engine sound and tyre effects.
    const lateral = lin.x * right.x + lin.y * right.y + lin.z * right.z
    let ratio = 1
    while (ratio < GEARS.length - 1 && speed > GEARS[ratio] * (tune.top / 45)) ratio++
    const lo = GEARS[ratio - 1] * (tune.top / 45), hi = Math.min(GEARS[ratio] * (tune.top / 45), tune.top)
    const t = this.telemetry
    t.speed = v; t.gear = this.gear; t.grounded = grounded
    t.ratio = this.gear === -1 ? 0 : ratio
    t.revs = Math.min(1, .12 + (pedal > 0 ? .1 : 0) + Math.max(0, (speed - lo) / Math.max(1, hi - lo)) * .8)
    t.slip = Math.abs(lateral)
    t.braking = opposing > 0 && speed > 1
    t.skidding = grounded > 0 && (t.slip > 2.6 || (input.handbrake && speed > 4) || (opposing > .5 && speed > 9 && (this.rearGrip < .8)))
  }

  /** Puts a capsized car back on its wheels, facing the way it was heading. */
  rightUp() {
    const q = this.body.rotation(), f = rotate(q, 0, 0, 1)
    const yaw = Math.atan2(f.x, f.z), t = this.body.translation()
    this.body.setTranslation({ x: t.x, y: t.y + 1.2, z: t.z }, true)
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true)
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true); this.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    this.gear = 1; this.steerAngle = 0
  }
  get steering() { return this.steerAngle }
}

function rotate(q: { x: number; y: number; z: number; w: number }, x: number, y: number, z: number) {
  // v' = v + 2w(q×v) + 2 q×(q×v)
  const cx = q.y * z - q.z * y, cy = q.z * x - q.x * z, cz = q.x * y - q.y * x
  const dx = q.y * cz - q.z * cy, dy = q.z * cx - q.x * cz, dz = q.x * cy - q.y * cx
  return { x: x + 2 * (q.w * cx + dx), y: y + 2 * (q.w * cy + dy), z: z + 2 * (q.w * cz + dz) }
}

/**
 * Chassis box for a car model. It starts kinematic (traffic poses it); `makeController` turns it into a
 * driven vehicle. Low centre of mass (engine and floor pan) so cars lean in corners instead of tipping.
 */
export function createChassis(R: typeof Rapier, world: World, shape: CarShape, wheelRadius: number, x: number, z: number, yaw: number) {
  const offset = wheelRadius + 0.27
  const body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, offset, z)
    .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
    .setLinearDamping(0.05).setAngularDamping(0.9))
  const halfHeight = Math.max(0.15, (shape.h - 0.38) * 0.48)
  const { mass } = tuningFor(shape), { w, l } = shape, h = halfHeight * 2
  const collider = world.createCollider(R.ColliderDesc.cuboid(w * 0.49, halfHeight, l * 0.49)
    .setTranslation(0, halfHeight + 0.38 - offset, 0).setFriction(0.45).setRestitution(.05)
    .setMassProperties(mass, { x: 0, y: -halfHeight * 0.9, z: l * 0.03 },
      { x: mass / 12 * (h * h + l * l) * 1.3, y: mass / 12 * (w * w + l * l), z: mass / 12 * (w * w + h * h) * 1.3 },
      { x: 0, y: 0, z: 0, w: 1 }), body)
  return { body, collider, offset }
}

/** Dynamic chassis + ray-cast wheels with the suspension used by every drivable model. */
export function makeController(R: typeof Rapier, world: World, body: RigidBody, wheels: [number, number, number][], radius: number, mass: number) {
  const controller = world.createVehicleController(body)
  controller.indexUpAxis = 1
  controller.setIndexForwardAxis = 2
  for (const [x, , z] of wheels) {
    controller.addWheel({ x, y: 0.055, z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, 0.29, radius)
    const index = controller.numWheels() - 1
    controller.setWheelSuspensionStiffness(index, 34)
    controller.setWheelSuspensionCompression(index, 4.4)
    controller.setWheelSuspensionRelaxation(index, 5.1)
    controller.setWheelMaxSuspensionTravel(index, 0.2)
    controller.setWheelFrictionSlip(index, 2.1)
    // Rapier caps each spring at 6 kN by default: heavy pickups and buses would bottom out.
    controller.setWheelMaxSuspensionForce(index, mass * 9.81 * 2.2 / Math.max(2, wheels.length) * 2)
  }
  return controller
}
