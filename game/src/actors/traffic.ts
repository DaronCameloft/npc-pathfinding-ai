import { BoxGeometry, Frustum, Group, Matrix4, Mesh, MeshStandardMaterial, Object3D, Scene, Sphere, Vector3, type PerspectiveCamera } from 'three/webgpu'
import { makeCar, makeDriver } from './models'
import { IMPORTED, importedCar, PAINTS } from './vehicles'
import { signalClock } from '../world/street-props'
import type { CarModel, StreetPhysics, VehicleBody } from '../physics/street-world'

export type Point = [number, number]
/** Minimal street description the traffic needs (see world/city-index.ts). */
export interface Road { points: Point[]; width: number; kind: string; oneWay: boolean; lanes: number }

/** One directed lane segment of the road graph. */
interface Edge { a: Point; b: Point; to: string; len: number; ux: number; uz: number; offset: number; speed: number; out: Edge[]; half: number; oneWay: boolean }
interface Lane { edge: Edge; s: number; speed: number; factor: number; yaw: number; next?: Edge[]; pitch?: number }
export type StreetCar = { model: CarModel; physics: VehicleBody; lane?: Lane; driver?: Object3D; occupied: boolean; rolled: boolean; previousSpeed: number; wrecked?: boolean }

const prototypes = new Map<string, CarModel>()
const driverModels = new Map<number, Object3D>()
/** Types 0-5 are the procedural models; 6+ index IMPORTED (real models), with a sedan fallback. */
export const IMPORTED_BASE = 6
/** Street mix: mostly SUVs and pickups from the imported set, plus combis, buses and motorbikes. */
export const FLEET = [6, 6, 6, 6, 7, 7, 8, 8, 9, 10, 10, 1, 5, 4]
const TAXI = '#e2b13c', PNP = '#1e5b3b'
const lightbarRed = new MeshStandardMaterial({ color: '#ff2a2a', emissive: '#ff1010', emissiveIntensity: 2 })
const lightbarBlue = new MeshStandardMaterial({ color: '#2a5bff', emissive: '#1040ff', emissiveIntensity: 2 })
const barGeometry = new BoxGeometry(1, 1, 1)
export function carInstance(type: number, police = false): CarModel {
  if (police || type >= IMPORTED_BASE) {
    const id = police ? 'pickup' : IMPORTED[type - IMPORTED_BASE]
    const paint = police ? PNP : type === IMPORTED_BASE && Math.random() < .3 ? TAXI : PAINTS[Math.floor(Math.random() * PAINTS.length)]
    const car = id ? importedCar(id, paint) : undefined
    if (car) {
      if (police) for (const [x, m] of [[-.32, lightbarRed], [.32, lightbarBlue]] as const) {
        const bar = new Mesh(barGeometry, m); bar.scale.set(.6, .14, .28); bar.position.set(x, car.spec.h + .05, -.1); car.roof.add(bar)
      }
      return car
    }
    if (!police) type = 2
  }
  const key = type + '-' + police
  if (!prototypes.has(key)) prototypes.set(key, makeCar(type, police))
  const model = prototypes.get(key)!
  const root = model.root.clone(true)
  return { ...model, root, roof: root.children.at(-1) as Group, wheels: root.children.slice(0, -1) as Group[] }
}
const key = (p: Point) => p[0].toFixed(1) + ',' + p[1].toFixed(1)
const SPEED: Record<string, number> = { trunk: 14, primary: 13, secondary: 11.5, tertiary: 10, residential: 8.3, unclassified: 8, living_street: 5, service: 5 }
const speedOf = (kind: string) => SPEED[kind.replace('_link', '')] ?? 8
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/**
 * Lane-following traffic on the OSM road graph. Cars keep right (Peru), respect one-way streets,
 * turn at junctions, keep a gap to the car ahead and stop at red lights. The pool is recycled
 * around the player so the street life stays dense where it is seen.
 */
export class Traffic {
  cars: StreetCar[] = []
  private edges: Edge[] = []
  private signals = new Map<string, number>()
  private initialized = false
  private clock = 0
  private moving = 30
  private frustum = new Frustum()
  constructor(private scene: Scene, private physics: StreetPhysics, private canWalk: (x: number, z: number) => boolean,
    private roadY: (x: number, z: number) => number = () => 0, private camera?: PerspectiveCamera) {}
  /** Whether a car at (x, z) would be in the camera's view (or very close to it). */
  private seen(x: number, z: number) {
    if (!this.camera) return false
    const c = this.camera.position
    if ((x - c.x) ** 2 + (z - c.z) ** 2 < 30 * 30) return true
    sight.center.set(x, this.roadY(x, z) + 1, z); sight.radius = 3
    return this.frustum.intersectsSphere(sight)
  }

  add(type: number, x: number, z: number, yaw: number, lane?: Lane) {
    const model = carInstance(type)
    this.scene.add(model.root)
    model.root.position.set(x, this.roadY(x, z), z)
    model.root.rotation.y = yaw
    const physics = this.physics.carBody(model, x, z, yaw)
    let driver: Object3D | undefined
    if (lane) {
      const look = type >= IMPORTED_BASE ? 2 : type
      if (!driverModels.has(look)) driverModels.set(look, makeDriver(look))
      driver = driverModels.get(type >= IMPORTED_BASE ? 2 : type)!.clone(true)
      model.root.add(driver)
    }
    const car = { model, physics, lane, driver, occupied: !!lane, rolled: false, previousSpeed: 0 }
    this.cars.push(car)
    return car
  }

  private build(roads: Road[], signals: Point[]) {
    const outgoing = new Map<string, Edge[]>()
    const push = (e: Edge, from: string) => { let l = outgoing.get(from); if (!l) outgoing.set(from, l = []); l.push(e) }
    for (const r of roads) {
      const laneW = r.width / Math.max(1, r.lanes)
      // Two-way lanes keep at least 2.5 m between opposite cars, even on narrow streets.
      const offset = r.oneWay ? Math.max(0, r.width / 2 - laneW / 2) : Math.max(1.25, Math.min(laneW / 2, r.width / 4))
      for (let i = 1; i < r.points.length; i++) {
        for (const [a, b] of r.oneWay ? [[r.points[i - 1], r.points[i]]] : [[r.points[i - 1], r.points[i]], [r.points[i], r.points[i - 1]]]) {
          const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz)
          if (len < .5) continue
          const e: Edge = { a, b, to: key(b), len, ux: dx / len, uz: dz / len, offset, speed: speedOf(r.kind), out: [], half: r.width / 2, oneWay: r.oneWay }
          this.edges.push(e); push(e, key(a))
        }
      }
    }
    for (const e of this.edges) e.out = outgoing.get(e.to) ?? []
    // A junction node within 18 m of an OSM traffic signal is signal-controlled.
    for (const e of this.edges) {
      if (e.out.length < 2 || this.signals.has(e.to)) continue
      for (const [sx, sz] of signals) if (Math.hypot(sx - e.b[0], sz - e.b[1]) < 18) { this.signals.set(e.to, (sx * 7 + sz * 3) % 23); break }
    }
  }

  private place(car: StreetCar, edge: Edge, s: number) {
    const lane = car.lane!
    lane.edge = edge; lane.s = s; lane.speed = edge.speed * .6
    lane.yaw = Math.atan2(edge.ux, edge.uz)
    const [x, z] = this.pose(edge, s), y = this.roadY(x, z)
    lane.next = []
    car.model.root.position.set(x, y, z); car.model.root.rotation.set(0, lane.yaw, 0, 'YXZ')
    this.physics.poseCar(car.physics, x, z, lane.yaw, y)
  }
  /** Next lane at the end of `e`: straight on is likelier, turns still common. */
  private choose(e: Edge) {
    const options = e.out.filter(n => Math.hypot(n.b[0] - e.a[0], n.b[1] - e.a[1]) > 1)
    const pool = options.length ? options : e.out
    if (!pool.length) return undefined
    const heading = Math.atan2(e.ux, e.uz)
    const weights = pool.map(n => Math.exp(-Math.abs(wrap(Math.atan2(n.ux, n.uz) - heading)) * 1.6))
    let r = Math.random() * weights.reduce((a, b) => a + b, 0), next = pool[0]
    for (let i = 0; i < pool.length; i++) { r -= weights[i]; if (r <= 0) { next = pool[i]; break } }
    return next
  }
  /** The driver decides the next three turns ahead of time (F3 shows them). */
  private plan(lane: Lane) {
    lane.next ??= []
    let last = lane.next.length ? lane.next[lane.next.length - 1] : lane.edge
    while (lane.next.length < 3) { const n = this.choose(last); if (!n) break; lane.next.push(n); last = n }
  }
  /** World points of a car's planned path: its position, the end of the lane, then each next lane end. */
  upcoming(car: StreetCar): [number, number, number][] {
    const lane = car.lane, p = car.model.root.position
    if (!lane) return []
    const pts: [number, number, number][] = [[p.x, p.y, p.z]]
    for (const e of [lane.edge, ...(lane.next ?? [])]) { const [x, z] = this.pose(e, e.len); pts.push([x, this.roadY(x, z), z]) }
    return pts
  }
  private pose(e: Edge, s: number): Point {
    return [e.a[0] + e.ux * s - e.uz * e.offset, e.a[1] + e.uz * s + e.ux * e.offset]
  }
  /** Random lane edge whose midpoint lies between `near` and `far` metres from `p`. */
  private pick(p: Vector3, near: number, far: number, hidden = false) {
    for (let i = 0; i < 80; i++) {
      const e = this.edges[Math.floor(Math.random() * this.edges.length)]
      if (e.len < 12) continue
      const d = Math.hypot((e.a[0] + e.b[0]) / 2 - p.x, (e.a[1] + e.b[1]) / 2 - p.z)
      if (d < near || d > far) continue
      const s = e.len * (.2 + Math.random() * .6), [x, z] = this.pose(e, s)
      if (this.cars.some(c => Math.hypot(c.model.root.position.x - x, c.model.root.position.z - z) < 14)) continue
      // New cars come into being where nobody is looking.
      if (hidden && this.seen(x, z)) continue
      return { e, s }
    }
    return undefined
  }

  seed(roads: Road[], spawn: Point, signals: Point[] = []) {
    if (this.initialized || !roads.length) return
    this.build(roads, signals)
    const origin = new Vector3(spawn[0], 0, spawn[1])
    for (let n = 0; n < this.moving; n++) {
      const at = this.pick(origin, 25, 240); if (!at) continue
      const type = FLEET[n % FLEET.length], car = this.add(type, 0, 0, 0, { edge: at.e, s: at.s, speed: 0, factor: .85 + Math.random() * .3, yaw: 0 })
      this.place(car, at.e, at.s)
    }
    // A few cars parked at the kerb near the start, ready to be borrowed.
    for (let n = 0, tries = 0; n < 6 && tries < 40; tries++) {
      const at = this.pick(origin, 12, 110); if (!at) continue
      const e = at.e
      // The parking lane: free side of one-way streets, outer lane of wide avenues.
      if (!(e.oneWay ? e.half * 2 >= 6 : e.half * 2 >= 9.5)) continue
      const side = e.oneWay ? -(e.half - 1.05) : e.half - 1.05
      const x = e.a[0] + e.ux * at.s - e.uz * side, z = e.a[1] + e.uz * at.s + e.ux * side
      if (!this.canWalk(x, z)) continue
      this.add([6, 7, 10, 4, 8, 6][n], x, z, Math.atan2(e.ux, e.uz)); n++
    }
    this.initialized = this.cars.length > 0
  }

  /** Pedestrian positions the AI drivers must yield to (ambient crowd). */
  pedestrians: () => Vector3[] = () => []
  /** A crash turns an AI car into a full physical vehicle carrying its current velocity. */
  wreck(car: StreetCar) {
    if (!car.lane) return
    const speed = car.lane.speed, yaw = car.lane.yaw
    car.lane = undefined; car.wrecked = true
    car.model.roof.scale.z = Math.min(car.model.roof.scale.z, .95)
    car.model.lod?.(false)
    this.physics.drive(car.physics, car.model)
    car.physics.body.setLinvel({ x: Math.sin(yaw) * speed, y: 0, z: Math.cos(yaw) * speed }, true)
    car.previousSpeed = speed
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

  private red(e: Edge) {
    const phase = this.signals.get(e.to)
    if (phase === undefined) return false
    const ns = Math.abs(e.uz) > Math.abs(e.ux)
    return (Math.floor((this.clock + phase) / 16) % 2 === 0) === ns
  }

  tick(dt: number, player: Vector3, driving?: StreetCar) {
    this.clock += dt
    if (this.camera) { frame.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse); this.frustum.setFromProjectionMatrix(frame) }
    signalClock.value = this.clock
    for (const car of this.cars) car.model.lod?.(car !== driving && car.model.root.position.distanceToSquared(player) > 70 ** 2)
    // Wrecks far behind the player are towed away: repaired and put back on a lane.
    for (const car of this.cars) if (car.wrecked && car !== driving && car.model.root.position.distanceToSquared(player) > 200 ** 2) {
      const at = this.pick(player, 140, 260, true); if (!at) continue
      this.physics.park(car.physics)
      car.model.roof.scale.z = 1; car.rolled = false; car.wrecked = false
      car.lane = { edge: at.e, s: at.s, speed: 0, factor: .85 + Math.random() * .3, yaw: 0 }
      this.place(car, at.e, at.s)
    }
    const active = this.cars.filter(c => c.lane && c !== driving)
    const walkers = this.pedestrians()
    for (const car of active) {
      const lane = car.lane!, e = lane.edge, pos = car.model.root.position
      // Recycle cars that fell far behind the player.
      if (pos.distanceToSquared(player) > 320 ** 2) {
        const at = this.pick(player, 140, 260, true)
        if (at) { this.place(car, at.e, at.s); continue }
      }
      this.plan(lane)
      let desired = e.speed * lane.factor
      const remaining = e.len - lane.s
      if (e.out.length > 1 && remaining < 14) desired = Math.min(desired, 5.5 + remaining * .25)
      if (this.red(e) && remaining > 2.5 && remaining < 16) desired = Math.min(desired, Math.max(0, (remaining - 6) * .8))
      // Car following: look along this edge and the start of the next ones.
      for (const other of active) {
        if (other === car) continue
        const ol = other.lane!
        let gap = Infinity
        if (ol.edge === e && ol.s > lane.s) gap = ol.s - lane.s
        else if (lane.next?.[0] === ol.edge || (!lane.next?.length && e.out.includes(ol.edge))) gap = remaining + ol.s
        if (gap < 22) desired = Math.min(desired, Math.max(0, (gap - 7) * .9))
      }
      ahead.set(Math.sin(lane.yaw), 0, Math.cos(lane.yaw))
      // Any car in front within the lane's width (other lanes, junctions, parked or wrecked cars, the
      // player's car) is a leader too: no two bodies ever overlap.
      for (const other of this.cars) {
        if (other === car) continue
        const o = other.model.root.position, dx = o.x - pos.x, dz = o.z - pos.z
        if (dx * dx + dz * dz > 30 * 30 || Math.abs(o.y - pos.y) > 3) continue
        const along = dx * ahead.x + dz * ahead.z, across = Math.abs(dx * ahead.z - dz * ahead.x)
        if (along <= 0 || across > (car.model.spec.w + other.model.spec.w) / 2 + .1) continue
        // Oncoming cars keep to their own lane: never wait for them (that would deadlock both).
        if (Math.cos((other.lane?.yaw ?? other.model.root.rotation.y) - lane.yaw) < -.3) continue
        const gap = along - (car.model.spec.l + other.model.spec.l) / 2
        desired = Math.min(desired, Math.max(0, (gap - 2.2) * .9))
      }
      // Yield to people crossing in front (crosswalks and corners).
      for (const p of walkers) {
        const dx = p.x - pos.x, dz = p.z - pos.z, along = dx * ahead.x + dz * ahead.z
        if (along > 0 && along < 11 && Math.abs(dx * ahead.z - dz * ahead.x) < 1.7) desired = Math.min(desired, Math.max(0, (along - 4.5) * .9))
      }
      const toPlayer = player.clone().sub(pos), along = toPlayer.dot(ahead)
      if ((along > 0 && along < 9 && Math.abs(toPlayer.cross(ahead).y) < 2.2) || (driving && driving.model.root.position.distanceToSquared(pos) < 49)) desired = 0
      lane.speed += Math.max(-7 * dt, Math.min(2.6 * dt, desired - lane.speed))
      lane.s += lane.speed * dt
      if (lane.s >= e.len) {
        const planned = lane.next?.shift()
        const next = planned && e.out.includes(planned) ? planned : this.choose(e)
        if (!next) { const at = this.pick(player, 140, 260, true); if (at) this.place(car, at.e, at.s); continue }
        if (next !== planned) lane.next = []
        lane.s -= e.len; lane.edge = next
      }
      const ed = lane.edge, [x, z] = this.pose(ed, Math.min(lane.s, ed.len))
      const k = 1 - Math.exp(-dt * 9)
      const nx = pos.x + (x - pos.x) * k, nz = pos.z + (z - pos.z) * k
      lane.yaw += wrap(Math.atan2(ed.ux, ed.uz) - lane.yaw) * (1 - Math.exp(-dt * 6))
      // Body follows the road: height under the car and pitch between the axles (the cliff roads).
      const half = car.model.spec.l * .4, fx = Math.sin(lane.yaw) * half, fz = Math.cos(lane.yaw) * half
      const yFront = this.roadY(nx + fx, nz + fz), yBack = this.roadY(nx - fx, nz - fz), ny = (yFront + yBack) / 2
      lane.pitch = (lane.pitch ?? 0) + (Math.atan2(yBack - yFront, half * 2) - (lane.pitch ?? 0)) * k
      this.physics.poseCar(car.physics, nx, nz, lane.yaw, ny)
      pos.set(nx, ny, nz)
      car.model.root.rotation.set(lane.pitch, lane.yaw, 0, 'YXZ')
      for (const wheel of car.model.wheels) wheel.children[0].rotation.x += dt * lane.speed / car.model.wheelRadius
    }
  }
}
const ahead = new Vector3(), frame = new Matrix4(), sight = new Sphere()
