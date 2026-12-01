import { Frustum, Matrix4, Sphere, Vector3, type PerspectiveCamera, type Scene } from 'three/webgpu'
import { makeAnimatedPerson, type AnimatedPerson } from './people'

type Point = [number, number]
interface Street { points: Point[]; width: number; drive: boolean; sidewalk: number; kind: string }
/**
 * A directed walking lane: kerb-side sidewalks of streets, centre of park paths and pedestrian ways,
 * and Larcomar's galleries and stairs (those carry their own heights `ya`, `yb`).
 */
interface Walk { a: Point; b: Point; len: number; ux: number; uz: number; offset: number; out: Walk[]; rev?: Walk; ya?: number; yb?: number; from: string; to: string }
export type WalkerState = 'camina' | 'pausa' | 'huye' | 'caído'
export interface Walker {
  person: AnimatedPerson; walk: Walk; s: number; speed: number; pause: number; yaw: number; down: number; slide: Vector3; panic: number
  /** Planned lanes after the current one (A* on the sidewalk graph) and where they lead. */
  route: Walk[]; goal?: [number, number, number]; expanded: number; snap: boolean
  /** Sidestep across the lane (metres) and how long the player has blocked the way. */
  side: number; blocked: number; goalWalk?: Walk
}
export interface CrowdOptions {
  camera: PerspectiveCamera
  /** Feet height on the terrain and paving at (x, z). */
  stand: (x: number, z: number) => number
  /** Larcomar's own walk graph (3D segments). */
  walks: [number, number, number, number, number, number][]
  /** Street lanes over these points are left out (Larcomar draws its own floors there). */
  skip: (x: number, z: number) => boolean
}

const key = (p: Point, y?: number) => p[0].toFixed(1) + ',' + p[1].toFixed(1) + (y === undefined ? '' : ',' + y.toFixed(1))
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const tmp = new Vector3(), tmp2 = new Vector3(), sphere = new Sphere(), frustum = new Frustum(), view = new Matrix4()

/** Binary heap keyed by f for the A* open list. */
class Heap<T> {
  private items: { f: number; v: T }[] = []
  get size() { return this.items.length }
  push(v: T, f: number) {
    const a = this.items; a.push({ f, v }); let i = a.length - 1
    while (i > 0) { const p = (i - 1) >> 1; if (a[p].f <= a[i].f) break;[a[p], a[i]] = [a[i], a[p]]; i = p }
  }
  pop(): T {
    const a = this.items, top = a[0].v, last = a.pop()!
    if (a.length) {
      a[0] = last; let i = 0
      for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < a.length && a[l].f < a[m].f) m = l; if (r < a.length && a[r].f < a[m].f) m = r; if (m === i) break;[a[m], a[i]] = [a[i], a[m]]; i = m }
    }
    return top
  }
}

/**
 * Ambient pedestrians. Like the mobs of a voxel sandbox, each one picks a place to go, plans the way
 * there with A* over the sidewalk graph (F3 shows the plan) and walks it, pausing to talk or check the
 * phone; panic makes them run. The pool is recycled around the player, always out of the camera's
 * sight, and distant walkers animate at a lower rate.
 */
export class Crowd {
  private walks: Walk[] = []
  private byNode = new Map<string, Walk[]>()
  /** Lanes by 40 m cell of their start, to pick destinations near a walker. */
  private cells = new Map<string, Walk[]>()
  walkers: Walker[] = []
  enabled = true
  private frame = 0
  private planned = 0
  constructor(private scene: Scene, streets: Street[], private options: CrowdOptions, private size = 28) {
    const add = (a: Point, b: Point, offset: number, ya?: number, yb?: number) => {
      const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz)
      if (len < .5) return undefined
      const w: Walk = { a, b, len, ux: dx / len, uz: dz / len, offset, out: [], ya, yb, from: key(a, ya), to: key(b, yb) }
      this.walks.push(w)
      let l = this.byNode.get(w.from); if (!l) this.byNode.set(w.from, l = []); l.push(w)
      return w
    }
    for (const r of streets) {
      if (r.kind === 'service' || r.kind === 'steps') continue
      const offset = r.drive ? r.width / 2 + Math.max(1.1, r.sidewalk * .6) : 0
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1], b = r.points[i], mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
        if (options.skip(...a) || options.skip(...b) || options.skip(...mid)) continue
        const f = add(a, b, offset), g = add(b, a, offset)
        if (f && g) { f.rev = g; g.rev = f }
      }
    }
    for (const [ax, ay, az, bx, by, bz] of options.walks) {
      const f = add([ax, az], [bx, bz], 0, ay, by), g = add([bx, bz], [ax, az], 0, by, ay)
      if (f && g) { f.rev = g; g.rev = f }
    }
    for (const w of this.walks) {
      w.out = this.byNode.get(w.to) ?? []
      const c = Math.floor(w.a[0] / 40) + ',' + Math.floor(w.a[1] / 40)
      let l = this.cells.get(c); if (!l) this.cells.set(c, l = []); l.push(w)
    }
  }
  private pose(w: Walk, s: number, side = 0): [number, number, number] {
    const x = w.a[0] + w.ux * s - w.uz * (w.offset + side), z = w.a[1] + w.uz * s + w.ux * (w.offset + side)
    return [x, w.ya === undefined ? this.options.stand(x, z) : w.ya + (w.yb! - w.ya) * s / w.len, z]
  }
  /** True when a body at this point would be inside the camera's view (or very close). */
  private seen(x: number, y: number, z: number, camera: Vector3) {
    if ((x - camera.x) ** 2 + (z - camera.z) ** 2 < 18 * 18) return true
    sphere.center.set(x, y + .9, z); sphere.radius = 1.2
    return frustum.intersectsSphere(sphere)
  }
  private pick(p: Vector3, near: number, far: number, camera: Vector3, hidden: boolean) {
    for (let i = 0; i < 60; i++) {
      const w = this.walks[Math.floor(Math.random() * this.walks.length)]
      const s = Math.random() * w.len, [x, y, z] = this.pose(w, s), d = Math.hypot(x - p.x, z - p.z)
      if (d < near || d > far || Math.abs(y - p.y) > 40) continue
      if (hidden && this.seen(x, y, z, camera)) continue
      return { w, s }
    }
    return undefined
  }
  /** A* over lane ends from the end of `from` to the start of `target` (budgeted). */
  private astar(from: Walk, target: Walk, budget = 2500, avoid?: Walk) {
    const goal = target.from, [gx, gz] = target.a, gy = target.ya ?? 0
    const h = (w: Walk) => Math.hypot(w.b[0] - gx, w.b[1] - gz, ((w.yb ?? 0) - gy) * 2)
    const open = new Heap<Walk>(), g = new Map<Walk, number>(), parent = new Map<Walk, Walk | undefined>()
    g.set(from, 0); parent.set(from, undefined); open.push(from, h(from))
    let expanded = 0
    while (open.size && expanded < budget) {
      const w = open.pop(); expanded++
      if (w.to === goal) {
        const route: Walk[] = []
        for (let c: Walk | undefined = w; c && c !== from; c = parent.get(c)) route.unshift(c)
        return { route, expanded }
      }
      const base = g.get(w)!
      for (const n of w.out) {
        if (n === w.rev || n === avoid || n.rev === avoid) continue
        const cost = base + n.len + Math.abs((n.yb ?? 0) - (n.ya ?? 0)) * 2
        if (cost < (g.get(n) ?? Infinity)) { g.set(n, cost); parent.set(n, w); open.push(n, cost + h(n)) }
      }
    }
    return { route: undefined, expanded }
  }
  /** Chooses a destination 30–140 m away and plans the lanes to it; wanders when no path is found. */
  private plan(k: Walker) {
    const [x, y, z] = this.pose(k.walk, k.walk.len)
    for (let tries = 0; tries < 6; tries++) {
      // A random spot 40–130 m away, then a lane starting in that 40 m cell.
      const angle = Math.random() * Math.PI * 2, r = 40 + Math.random() * 90
      const cell = this.cells.get(Math.floor((x + Math.cos(angle) * r) / 40) + ',' + Math.floor((z + Math.sin(angle) * r) / 40))
      if (!cell?.length) continue
      const t = cell[Math.floor(Math.random() * cell.length)]
      const d = Math.hypot(t.a[0] - x, t.a[1] - z)
      if (d < 30 || d > 140 || Math.abs((t.ya ?? y) - y) > 20) continue
      const { route, expanded } = this.astar(k.walk, t)
      if (route?.length) { k.route = route; k.expanded = expanded; k.goal = this.pose(t, 0); k.goalWalk = t; return }
    }
    // No destination reachable within budget: wander a few lanes, preferring to go straight.
    const route: Walk[] = []
    let w = k.walk
    for (let i = 0; i < 6; i++) {
      const options = w.out.filter(n => n !== w.rev)
      if (!options.length) break
      const heading = Math.atan2(w.ux, w.uz), weights = options.map(n => Math.exp(-Math.abs(wrap(Math.atan2(n.ux, n.uz) - heading)) * 1.4))
      let r = Math.random() * weights.reduce((a, b) => a + b, 0), next = options[0]
      for (let j = 0; j < options.length; j++) { r -= weights[j]; if (r <= 0) { next = options[j]; break } }
      route.push(next); w = next
    }
    k.route = route; k.expanded = 0; k.goal = route.length ? this.pose(route[route.length - 1], route[route.length - 1].len) : undefined; k.goalWalk = undefined
  }
  /**
   * The player stands in the way: turn round and plan again to the same destination without the
   * blocked lane (F3 shows the new route).
   */
  private detour(k: Walker) {
    const back = k.walk.rev
    if (!back) return
    const blocked = k.walk
    k.walk = back; k.s = Math.max(0, back.len - k.s); k.blocked = -3
    const target = k.goalWalk
    const found = target ? this.astar(back, target, 2500, blocked) : undefined
    if (found?.route?.length) { k.route = found.route; k.expanded = found.expanded }
    else { k.route = []; this.plan(k) }
  }
  /** Points of a walker's remaining plan: its feet, the end of the current lane, then each lane end. */
  upcoming(k: Walker) {
    const pts: [number, number, number][] = [[k.person.root.position.x, k.person.root.position.y, k.person.root.position.z], this.pose(k.walk, k.walk.len)]
    for (const w of k.route) pts.push(this.pose(w, w.len))
    return pts
  }
  state(k: Walker): WalkerState { return k.down > 0 ? 'caído' : k.panic > 0 ? 'huye' : k.pause > 0 ? 'pausa' : 'camina' }
  /** Knocks a walker down; nearby people panic and run. */
  private knock(k: Walker, push: Vector3) {
    k.person.knock(); k.down = 6 + Math.random() * 3; k.slide.copy(push).setY(0)
    for (const o of this.walkers) if (o !== k && o.down <= 0 && o.person.root.position.distanceToSquared(k.person.root.position) < 26 ** 2) o.panic = 5 + Math.random() * 4
  }
  /** Melee strike from `origin` along `dir` (unit). Returns true when someone was hit. */
  melee(origin: Vector3, dir: Vector3, reach: number) {
    for (const k of this.walkers) {
      if (k.down > 0 || !k.person.root.visible) continue
      const d = tmp.copy(k.person.root.position).sub(origin), dy = d.y
      d.setY(0)
      const dist = d.length()
      if (dist < reach + .45 && Math.abs(dy + 1) < 1.3 && d.normalize().dot(tmp2.copy(dir).setY(0).normalize()) > .35) { this.knock(k, tmp2.multiplyScalar(2.5)); return true }
    }
    return false
  }
  /** Bullet ray: distance to the nearest body it crosses (and knocks it), or Infinity. */
  shoot(origin: Vector3, dir: Vector3, reach: number) {
    let best = Infinity, hit: Walker | undefined
    for (const k of this.walkers) {
      if (k.down > 0 || !k.person.root.visible) continue
      const p = k.person.root.position, t = tmp.set(p.x - origin.x, p.y + 1.1 - origin.y, p.z - origin.z).dot(dir)
      if (t < 0 || t > reach || t > best) continue
      const q = tmp2.copy(dir).multiplyScalar(t).add(origin)
      if (Math.hypot(q.x - p.x, q.z - p.z) < .38 && q.y > p.y + .1 && q.y < p.y + 1.85) { best = t; hit = k }
    }
    if (hit) this.knock(hit, tmp.copy(dir).multiplyScalar(1.5))
    return best
  }
  /** Car contact: above ~9 km/h people are run over and thrown; slower cars just push them aside. */
  vehicle(position: Vector3, yaw: number, halfW: number, halfL: number, speed: number) {
    let hits = 0
    const c = Math.cos(yaw), s = Math.sin(yaw)
    for (const k of this.walkers) {
      if (k.down > 0) continue
      const p = k.person.root.position, dx = p.x - position.x, dz = p.z - position.z
      if (dx * dx + dz * dz > 64 || Math.abs(p.y - position.y) > 2.5) continue
      const lx = dx * c - dz * s, lz = dx * s + dz * c
      if (Math.abs(lx) > halfW + .35 || Math.abs(lz) > halfL + .35) continue
      if (speed > 2.5) {
        const fwd = tmp.set(Math.sin(yaw), 0, Math.cos(yaw)).multiplyScalar(Math.min(14, speed * .9)).addScaledVector(tmp2.set(dx, 0, dz).normalize(), 2)
        this.knock(k, fwd); hits++
      } else { k.panic = 3; p.x += Math.sign(lx || 1) * c * .1; p.z -= Math.sign(lx || 1) * s * .1 }
    }
    return hits
  }
  update(dt: number, player: Vector3, camera: Vector3) {
    this.frame++
    if (!this.walks.length || !this.enabled) return
    const cam = this.options.camera
    view.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); frustum.setFromProjectionMatrix(view)
    while (this.walkers.length < this.size) {
      // The first fill happens behind the menu; later arrivals only appear where the camera is not looking.
      const at = this.pick(player, 6, 120, camera, this.frame > 2), person = at && makeAnimatedPerson(Math.floor(Math.random() * 1e6))
      if (!at || !person) return
      this.scene.add(person.root)
      const k: Walker = { person, walk: at.w, s: at.s, speed: 1.1 + Math.random() * .5, pause: Math.random() < .3 ? 4 + Math.random() * 10 : 0, yaw: Math.atan2(at.w.ux, at.w.uz), down: 0, slide: new Vector3(), panic: 0, route: [], expanded: 0, snap: true, side: 0, blocked: 0 }
      this.walkers.push(k)
    }
    this.planned = 0
    this.walkers.forEach((k, i) => {
      const root = k.person.root
      // Knocked down: slide with friction, lie there, then get up and rejoin the sidewalk.
      if (k.down > 0) {
        k.down -= dt
        root.position.addScaledVector(k.slide, dt); k.slide.multiplyScalar(Math.exp(-dt * 3.5))
        if (k.walk.ya === undefined) root.position.y = this.options.stand(root.position.x, root.position.z)
        k.person.animate(dt, 0)
        if (k.down <= 0) { k.person.getUp(); k.pause = 1.5; k.panic = 6 }
        return
      }
      // Far behind the player: reappear somewhere around them, out of the camera's sight.
      if (root.position.distanceToSquared(player) > 150 ** 2 && this.frame % 30 === i % 30) {
        const at = this.pick(player, 45, 130, camera, true)
        if (at) { k.walk = at.w; k.s = at.s; k.route = []; k.goal = undefined; k.snap = true }
      }
      let moving = k.panic > 0 ? 4.6 : k.speed
      // Local avoidance: someone (the player) ahead on the lane makes the walker step aside and slow
      // down; if the way stays blocked, it turns round and replans.
      {
        const dx = player.x - root.position.x, dz = player.z - root.position.z
        const along = dx * k.walk.ux + dz * k.walk.uz, across = dx * -k.walk.uz + dz * k.walk.ux - k.side
        let want = 0
        if (along > -.4 && along < 4.5 && Math.abs(across) < 1.25 && Math.abs(player.y - root.position.y) < 1.5) {
          want = across > 0 ? -1 : 1
          if (along < 1.4 && Math.abs(across) < .75) { moving = Math.min(moving, .25); k.blocked += dt } else k.blocked = Math.max(0, k.blocked - dt)
        } else k.blocked = Math.max(Math.min(0, k.blocked + dt), k.blocked - dt)
        const limit = k.walk.offset > 0 ? .85 : 1.1
        k.side += (Math.max(-limit, Math.min(limit, want * 1.15)) - k.side) * (1 - Math.exp(-dt * 3.5))
        if (k.blocked > 1.1 && k.panic <= 0) this.detour(k)
      }
      if (k.panic > 0) { k.panic -= dt; k.pause = 0 }
      if (k.pause > 0) { k.pause -= dt; moving = 0 }
      else if (Math.random() < dt / 40) k.pause = 3 + Math.random() * 9
      k.s += moving * dt
      // Plan ahead (at most two searches per frame across the whole crowd).
      if (!k.route.length && this.planned < 2) { this.planned++; this.plan(k) }
      if (k.s >= k.walk.len) {
        let next = k.route.shift()
        if (!next || next.from !== k.walk.to) {
          const options = k.walk.out.filter(n => n !== k.walk.rev)
          next = options.length ? options[Math.floor(Math.random() * options.length)] : k.walk.rev
          k.route = []
        }
        if (next) { k.s -= k.walk.len; k.walk = next } else { k.pause = 2; k.s = k.walk.len }
      }
      const [x, y, z] = this.pose(k.walk, Math.min(k.s, k.walk.len), k.side)
      // After a fall the body may be off the lane: walk back to it smoothly (a recycled walker jumps).
      const near = k.snap ? 1 : 1 - Math.exp(-dt * 8)
      k.snap = false
      root.position.x += (x - root.position.x) * near; root.position.z += (z - root.position.z) * near; root.position.y = y
      k.yaw += wrap(Math.atan2(k.walk.ux, k.walk.uz) - k.yaw) * (1 - Math.exp(-dt * 6))
      root.rotation.y = k.yaw
      const d2 = root.position.distanceToSquared(camera)
      // Hysteresis so walkers at the edge of the range do not flicker in and out.
      root.visible = d2 < (root.visible ? 150 : 140) ** 2
      // Animation LOD: every frame nearby, every 3rd frame beyond 50 m, none when hidden.
      if (!root.visible) return
      k.person.shadows(d2 < 35 ** 2)
      const step = d2 < 50 ** 2 ? 1 : 3
      if (this.frame % step === i % step) k.person.animate(dt * step, moving)
    })
  }
}
