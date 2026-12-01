/**
 * Driving bench: simulates the player's car model (src/physics/drive.ts) on flat ground with Rapier and
 * prints launch, braking, direction changes and cornering for every drivable model.
 * Usage: npx tsx tools/drive-bench.ts [model name]
 */
import R from '@dimforge/rapier3d-compat'
import { CarDrive, createChassis, makeController, type CarShape, type DriveInput } from '../src/physics/drive'

type Wheels = [number, number, number][]
const quad = (x: number, f: number, r: number, y: number): Wheels => [[-x, y, f], [x, y, f], [-x, y, r], [x, y, r]]
const MODELS: { shape: CarShape; wheels: Wheels; radius: number }[] = [
  { shape: { name: 'SUV', w: 2.251, l: 5.04, h: 1.703 }, wheels: quad(.99, 1.56, -1.55, .35), radius: .35 },
  { shape: { name: 'Pickup', w: 2.384, l: 5.9, h: 2.02 }, wheels: quad(1.05, 2, -1.59, .41), radius: .41 },
  { shape: { name: 'Deportivo', w: 2.013, l: 4.65, h: 1.308 }, wheels: quad(.87, 1.36, -1.32, .3), radius: .3 },
  { shape: { name: 'Camioneta de carga', w: 2.546, l: 6.4, h: 1.918 }, wheels: quad(1.13, 2.19, -1.97, .39), radius: .39 },
  { shape: { name: 'Taxi compacto', w: 1.48, l: 3.36, h: 1.48 }, wheels: quad(.7, 1.1, -1.1, .305), radius: .305 },
  { shape: { name: 'Bus urbano', w: 2.34, l: 8.1, h: 2.75 }, wheels: quad(1.1, 2.64, -2.64, .47), radius: .47 },
]

await R.init()
const DT = 1 / 60
const idle: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false }

function rig(model: typeof MODELS[number]) {
  const world = new R.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = DT
  world.createCollider(R.ColliderDesc.cuboid(5000, .2, 5000).setTranslation(0, -.2, 0).setFriction(.95))
  const { body, collider } = createChassis(R, world, model.shape, model.radius, 0, 0, 0)
  body.setBodyType(R.RigidBodyType.Dynamic, true); body.enableCcd(true)
  const controller = makeController(R, world, body, model.wheels, model.radius, body.mass())
  const car = new CarDrive(R, world, body, collider, controller, model.shape, model.wheels.map(w => w[2]))
  let time = 0, distance = 0
  const step = (input: DriveInput) => {
    const p0 = body.translation()
    car.update(input, DT); world.step(); time += DT
    const p1 = body.translation(); distance += Math.hypot(p1.x - p0.x, p1.z - p0.z)
  }
  const settle = () => { for (let i = 0; i < 60; i++) step(idle) }
  const kmh = () => car.telemetry.speed * 3.6
  const yaw = () => { const q = body.rotation(); return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x)) }
  const tilt = () => { const q = body.rotation(); return Math.acos(Math.min(1, 1 - 2 * (q.x * q.x + q.z * q.z))) * 180 / Math.PI }
  return { car, body, world, step, settle, kmh, yaw, tilt, get time() { return time }, reset() { time = 0; distance = 0 }, get distance() { return distance } }
}
function until(r: ReturnType<typeof rig>, input: DriveInput, done: () => boolean, limit = 30) {
  r.reset()
  while (!done() && r.time < limit) r.step(input)
  return r.time
}
const f = (n: number, d = 1) => n.toFixed(d).padStart(6)

const only = process.argv[2]
for (const model of MODELS.filter(m => !only || m.shape.name === only)) {
  const out: string[] = []
  // 1. Launch to 100 km/h and top speed after 25 s.
  let r = rig(model); r.settle()
  const t100 = until(r, { ...idle, throttle: 1 }, () => r.kmh() >= 100, 20)
  until(r, { ...idle, throttle: 1 }, () => false, 15)
  out.push('0-100 ' + f(t100) + ' s · punta ' + f(r.kmh(), 0) + ' km/h')
  // 2. Brake from 100 km/h.
  r = rig(model); r.settle(); until(r, { ...idle, throttle: 1 }, () => r.kmh() >= 100, 25)
  const tb = until(r, { ...idle, brake: 1 }, () => r.kmh() <= .5, 10)
  out.push('100-0 ' + f(tb) + ' s en ' + f(r.distance) + ' m')
  // 3. Forward at 40 km/h, hold the brake pedal: time to stop and to reach 10 km/h in reverse.
  r = rig(model); r.settle(); until(r, { ...idle, throttle: 1 }, () => r.kmh() >= 40, 10)
  const stop = until(r, { ...idle, brake: 1 }, () => r.kmh() <= 0, 10), st = r.time
  const rev = until(r, { ...idle, brake: 1 }, () => r.kmh() <= -10, 10)
  out.push('40→0 ' + f(stop) + ' s · 0→-10 ' + f(rev) + ' s (total ' + f(st + rev) + ')')
  // 4. Reversing at 20 km/h, hold the throttle: time to reach +10 km/h.
  r = rig(model); r.settle(); until(r, { ...idle, brake: 1 }, () => r.kmh() <= -20, 10)
  const fwd = until(r, { ...idle, throttle: 1 }, () => r.kmh() >= 10, 10)
  out.push('-20→+10 ' + f(fwd) + ' s · reversa máx ' + f(model.shape.name ? r.car.tune.reverseTop * 3.6 : 0, 0) + ' km/h')
  // 5. Steady full lock at 60 km/h for 2 s.
  r = rig(model); r.settle(); until(r, { ...idle, throttle: 1 }, () => r.kmh() >= 60, 10)
  const y0 = r.yaw(); let maxTilt = 0
  r.reset(); while (r.time < 2) { r.step({ ...idle, throttle: .35, steer: 1 }); maxTilt = Math.max(maxTilt, r.tilt()) }
  const turned = (r.yaw() - y0) * 180 / Math.PI
  out.push('giro izq. 60 km/h: ' + f(turned, 0) + '° en 2 s · inclinación máx ' + f(maxTilt) + '° · v ' + f(r.kmh(), 0) + ' · derrape ' + f(r.car.telemetry.slip))
  // 6. Slalom at 90 km/h.
  r = rig(model); r.settle(); until(r, { ...idle, throttle: 1 }, () => r.kmh() >= 90, 15)
  maxTilt = 0; r.reset()
  while (r.time < 6) { r.step({ ...idle, throttle: .5, steer: Math.floor(r.time / .7) % 2 ? -1 : 1 }); maxTilt = Math.max(maxTilt, r.tilt()) }
  out.push('slalom 90 km/h: inclinación máx ' + f(maxTilt) + '° · v final ' + f(r.kmh(), 0))
  // 7. Handbrake turn at 60 km/h.
  r = rig(model); r.settle(); until(r, { ...idle, throttle: 1 }, () => r.kmh() >= 60, 10)
  const h0 = r.yaw(); r.reset(); maxTilt = 0
  while (r.time < 1.2) { r.step({ ...idle, steer: 1, handbrake: true }); maxTilt = Math.max(maxTilt, r.tilt()) }
  let spun = (r.yaw() - h0) * 180 / Math.PI; spun = ((spun + 540) % 360) - 180
  const slipHb = r.car.telemetry.slip
  r.reset(); while (r.time < 2) r.step({ ...idle, throttle: 1 })
  out.push('freno de mano 60 km/h: ' + f(spun, 0) + '° en 1.2 s · derrape ' + f(slipHb) + ' · inclinación ' + f(maxTilt) + '° · recupera a ' + f(r.kmh(), 0) + ' km/h')
  // 8. U-turn circle at 15 km/h (turning radius).
  r = rig(model); r.settle(); until(r, { ...idle, throttle: 1 }, () => r.kmh() >= 15, 10)
  const u0 = r.yaw(); r.reset()
  while (r.time < 1.5) { r.step({ ...idle, throttle: r.kmh() < 15 ? .4 : 0, steer: 1 }) }
  const rate = (r.yaw() - u0) / 1.5, radius = Math.abs(r.car.telemetry.speed / (rate || 1e-6))
  out.push('radio de giro a 15 km/h ' + f(radius) + ' m')
  console.log('\n' + model.shape.name + ' (' + r.car.tune.mass + ' kg)\n  ' + out.join('\n  '))
}
