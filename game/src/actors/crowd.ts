import { Scene, Vector3 } from 'three/webgpu'
import { makeAnimatedPerson, type AnimatedPerson } from './people'

type Point = [number, number]
interface Street { points: Point[]; width: number; drive: boolean; sidewalk: number; kind: string }
/** A directed walking lane: kerb-side sidewalks of streets, centre of park paths and pedestrian ways. */
interface Walk { a: Point; b: Point; len: number; ux: number; uz: number; offset: number; out: Walk[]; rev?: Walk }
interface Walker { person: AnimatedPerson; walk: Walk; s: number; speed: number; pause: number; yaw: number }

const key = (p: Point) => p[0].toFixed(1) + ',' + p[1].toFixed(1)
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/**
 * Ambient pedestrians that fill the streets without the pathfinding engine: they follow sidewalks
 * and park paths, turn at corners and sometimes stop to talk or check their phone. The pool is
 * recycled around the player; distant walkers animate at a lower rate.
 */
export class Crowd {
  private walks: Walk[] = []
  walkers: Walker[] = []
  enabled = true
  private frame = 0
  constructor(private scene: Scene, streets: Street[], private size = 28) {
    const out = new Map<string, Walk[]>()
    for (const r of streets) {
      if (r.kind === 'service' || r.kind === 'steps') continue
      const offset = r.drive ? r.width / 2 + Math.max(1.1, r.sidewalk * .6) : 0
      for (let i = 1; i < r.points.length; i++) {
        const pair: Walk[] = []
        for (const [a, b] of [[r.points[i - 1], r.points[i]], [r.points[i], r.points[i - 1]]]) {
          const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz)
          if (len < .8) continue
          const w: Walk = { a, b, len, ux: dx / len, uz: dz / len, offset, out: [] }
          this.walks.push(w); pair.push(w)
          let l = out.get(key(a)); if (!l) out.set(key(a), l = []); l.push(w)
        }
        if (pair.length === 2) { pair[0].rev = pair[1]; pair[1].rev = pair[0] }
      }
    }
    for (const w of this.walks) w.out = out.get(key(w.b)) ?? []
  }
  private pose(w: Walk, s: number): Point { return [w.a[0] + w.ux * s - w.uz * w.offset, w.a[1] + w.uz * s + w.ux * w.offset] }
  private pick(p: Vector3, near: number, far: number) {
    for (let i = 0; i < 50; i++) {
      const w = this.walks[Math.floor(Math.random() * this.walks.length)]
      const s = Math.random() * w.len, [x, z] = this.pose(w, s), d = Math.hypot(x - p.x, z - p.z)
      if (d > near && d < far) return { w, s }
    }
    return undefined
  }
  update(dt: number, player: Vector3, camera: Vector3) {
    this.frame++
    if (!this.walks.length || !this.enabled) return
    while (this.walkers.length < this.size) {
      const at = this.pick(player, 6, 120), person = at && makeAnimatedPerson(Math.floor(Math.random() * 1e6))
      if (!at || !person) return
      this.scene.add(person.root)
      this.walkers.push({ person, walk: at.w, s: at.s, speed: 1.1 + Math.random() * .5, pause: Math.random() < .3 ? 4 + Math.random() * 10 : 0, yaw: Math.atan2(at.w.ux, at.w.uz) })
    }
    this.walkers.forEach((k, i) => {
      const root = k.person.root
      if (root.position.distanceToSquared(player) > 150 ** 2 && this.frame % 30 === i % 30) {
        const at = this.pick(player, 60, 130)
        if (at) { k.walk = at.w; k.s = at.s }
      }
      let moving = k.speed
      if (k.pause > 0) { k.pause -= dt; moving = 0 }
      else if (Math.random() < dt / 40) k.pause = 3 + Math.random() * 9
      k.s += moving * dt
      if (k.s >= k.walk.len) {
        const options = k.walk.out.filter(n => Math.hypot(n.b[0] - k.walk.a[0], n.b[1] - k.walk.a[1]) > .5)
        const next = (options.length ? options : k.walk.out)[Math.floor(Math.random() * Math.max(1, (options.length || k.walk.out.length)))]
        if (next) { k.s -= k.walk.len; k.walk = next } else { k.pause = 2; k.walk = k.walk.rev ?? k.walk; k.s = 0 }
      }
      const [x, z] = this.pose(k.walk, Math.min(k.s, k.walk.len))
      const near = root.position.lengthSq() > 0 ? 1 - Math.exp(-dt * 8) : 1
      root.position.x += (x - root.position.x) * near; root.position.z += (z - root.position.z) * near; root.position.y = 0
      k.yaw += wrap(Math.atan2(k.walk.ux, k.walk.uz) - k.yaw) * (1 - Math.exp(-dt * 6))
      root.rotation.y = k.yaw
      const d2 = root.position.distanceToSquared(camera)
      root.visible = d2 < 140 ** 2
      // Animation LOD: every frame nearby, every 3rd frame beyond 50 m, none when hidden.
      if (!root.visible) return
      k.person.shadows(d2 < 35 ** 2)
      const step = d2 < 50 ** 2 ? 1 : 3
      if (this.frame % step === i % step) k.person.animate(dt * step, moving)
    })
  }
}
