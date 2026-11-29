import { Group, Object3D, Scene, Vector3 } from 'three/webgpu'
import { makeCar, makeDriver, vehicleSpecs } from './models'
import type { CarModel, StreetPhysics, VehicleBody } from '../physics/street-world'

export type Point = [number, number]
type Lane = { path: Point[]; segment: number; distance: number; direction: number; stop: number; speed: number }
export type StreetCar = { model: CarModel; physics: VehicleBody; lane?: Lane; driver?: Object3D; occupied: boolean; rolled: boolean; previousSpeed: number }

const prototypes = new Map<string, CarModel>()
const driverModels = new Map<number, Object3D>()
export function carInstance(type: number, police = false): CarModel {
  const key = type + '-' + police
  if (!prototypes.has(key)) prototypes.set(key, makeCar(type, police))
  const model = prototypes.get(key)!
  const root = model.root.clone(true)
  return { ...model, root, roof: root.children.at(-1) as Group, wheels: root.children.slice(0, -1) as Group[] }
}

export class Traffic {
  cars: StreetCar[] = []
  private initialized = false
  constructor(private scene: Scene, private physics: StreetPhysics, private canWalk: (x: number, z: number) => boolean) {}

  add(type: number, x: number, z: number, yaw: number, lane?: Lane) {
    const model = carInstance(type)
    this.scene.add(model.root)
    model.root.position.set(x, 0, z)
    model.root.rotation.y = yaw
    const physics = this.physics.carBody(model, x, z, yaw)
    let driver: Object3D | undefined
    if (lane) {
      if (!driverModels.has(type)) driverModels.set(type, makeDriver(type))
      driver = driverModels.get(type)!.clone(true)
      model.root.add(driver)
    }
    const car = { model, physics, lane, driver, occupied: !!lane, rolled: false, previousSpeed: 0 }
    this.cars.push(car)
    return car
  }

  seed(roads: Point[][], spawn: Point) {
    if (this.initialized || !roads.length) return
    const [sx, sz] = spawn
    // Rank existing road segments against the park spawn. No graph search takes place here.
    const segments: { path: Point[]; index: number; x: number; z: number; yaw: number; d: number; t: number; len: number }[] = []
    for (const path of roads) {
      let nearest: typeof segments[number] | undefined
      for (let i = 1; i < path.length; i++) {
        const [ax, az] = path[i - 1], [bx, bz] = path[i]
        const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz)
        if (len < 5) continue
        const t = Math.max(0.16, Math.min(0.84, ((sx - ax) * dx + (sz - az) * dz) / (len * len)))
        const x = ax + dx * t, z = az + dz * t, d = Math.hypot(x - sx, z - sz)
        if ((!nearest || d < nearest.d) && this.canWalk(x, z)) nearest = { path, index: i - 1, x, z, yaw: Math.atan2(dx, dz), d, t, len }
      }
      if (nearest) segments.push(nearest)
    }
    segments.sort((a, b) => a.d - b.d)
    const near = segments.filter(s => s.d <= 225)
    const farther = segments.filter(s => s.d > 225)
    const distributed = farther.filter((_, i) => i % Math.max(1, Math.floor(farther.length / 50)) === 0)
    for (const s of [...near.slice(0, 37), ...distributed, ...near.slice(37)]) {
      const n = this.cars.length
      if (n >= 60) break
      if (this.cars.some(c => Math.hypot(s.x - c.model.root.position.x, s.z - c.model.root.position.z) < 12)) continue
      const moving = n >= 6 && n % 4 !== 0
      const offset = moving ? 1.55 : 2.25
      const x = s.x - Math.cos(s.yaw) * offset, z = s.z + Math.sin(s.yaw) * offset
      if (!this.canWalk(x, z)) continue
      const lane = moving ? { path: s.path, segment: s.index, distance: s.len * s.t, direction: 1, speed: 4.3 + n % 5, stop: n % 3 } : undefined
      this.add(n % vehicleSpecs.length, x, z, s.yaw, lane)
    }
    this.initialized = this.cars.length > 0
  }

  nearest(position: Vector3, range = 3.9) {
    let nearest: StreetCar | undefined
    let min = range
    for (const car of this.cars) {
      if (car.rolled) continue
      const d = car.model.root.position.distanceTo(position)
      if (d < min) { min = d; nearest = car }
    }
    return nearest
  }

  tick(dt: number, player: Vector3, driving?: StreetCar) {
    for (const car of this.cars) {
      const lane = car.lane
      if (!lane || car === driving) continue
      const pos = car.model.root.position
      if (lane.stop > 0) { lane.stop -= dt; continue }
      if (pos.distanceToSquared(player) < 6.2 ** 2) continue
      const path = lane.path
      const a = path[lane.segment], b = path[lane.segment + 1]
      const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz)
      lane.distance += dt * lane.speed * lane.direction
      if (lane.distance >= length || lane.distance < 0 || length < 0.01) {
        const next = lane.segment + lane.direction
        if (next < 0 || next >= path.length - 1) {
          lane.direction *= -1
          lane.stop = 1.4
          lane.distance = lane.direction === 1 ? 0 : length
        } else {
          lane.segment = next
          const c = path[next], d = path[next + 1]
          lane.distance = lane.direction === 1 ? 0 : Math.hypot(d[0] - c[0], d[1] - c[1])
          if (next % 5 === 0) lane.stop = 0.7
        }
        continue
      }
      const yaw = Math.atan2(dx * lane.direction, dz * lane.direction)
      const x = a[0] + dx * lane.distance / length - Math.cos(yaw) * 1.55
      const z = a[1] + dz * lane.distance / length + Math.sin(yaw) * 1.55
      if (!this.canWalk(x, z)) { lane.direction *= -1; lane.stop = 1.4; continue }
      this.physics.poseCar(car.physics, x, z, yaw)
      pos.set(x, 0, z)
      car.model.root.rotation.y = yaw
      for (const wheel of car.model.wheels) wheel.children[0].rotation.x += dt * lane.speed / car.model.wheelRadius
    }
  }
}
