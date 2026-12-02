import type { Point } from './geography'

/**
 * Larcomar's plan, shared by the terrain (cliff cut, masked ground), the collision layers and the
 * builder. The mall is a terraced crescent dug into the top of the cliff under Parque Salazar:
 *
 *   L0  y = 0      park and promenade (the mall's roof)
 *   L1  y = -5     OSM level -1, "Pasillo Central": open walkway, shops under the park, the round plaza
 *   L2  y = -9.5   OSM level -2: sea terrace, shops under L1, Plaza Gourmet
 *   L3  y = -14    OSM level -3: restaurants, bowling and the theatre; the south-east terrace
 *
 * Distances across the crescent are measured from the spine (the seaward face) along its inland
 * normal: `d` grows towards the park, negative `d` is out over the cliff.
 */
export const LEVEL_Y = [0, -5, -9.5, -14] as const
/** Band limits across the crescent (metres inland from the seaward face). */
export const BAND = { terrace: 0, l2Front: 6, l1Rail: 8, l1Front: 16, shopDepth: 10 } as const

/**
 * Seaward face, from the OSM cliff line and the mall outline (2026-11 snapshot): the real line steps
 * ~35 m seaward twice (the central blocks and the south-east terrace); the spine runs a smooth
 * crescent through the three volumes and the protruding parts are modelled on top of it.
 */
const CONTROL: Point[] = [[-162, 1151], [-125, 1172], [-95, 1196], [-70, 1222], [-45, 1243], [-20, 1265], [5, 1285], [26, 1300]]
/** The round plaza: drum (OSM way 1493719394) inside the sunken circle (way 1011809886). */
export const CIRCLE = { c: [-58.6, 1196.6] as Point, wall: 15, drum: 10.3 }

export class Spine {
  readonly x: number[] = []; readonly z: number[] = []; readonly tx: number[] = []; readonly tz: number[] = []
  readonly length: number
  constructor(control: Point[]) {
    // Catmull–Rom through the control points, then resampled every metre of arc.
    const dense: Point[] = []
    for (let i = 0; i < control.length - 1; i++) {
      const p0 = control[Math.max(0, i - 1)], p1 = control[i], p2 = control[i + 1], p3 = control[Math.min(control.length - 1, i + 2)]
      for (let k = 0; k < 80; k++) {
        const t = k / 80, t2 = t * t, t3 = t2 * t
        const f = (a: number, b: number, c: number, d: number) => .5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
        dense.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])])
      }
    }
    dense.push(control[control.length - 1])
    let acc = 0, next = 0
    for (let i = 1; i < dense.length; i++) {
      const [ax, az] = dense[i - 1], [bx, bz] = dense[i], l = Math.hypot(bx - ax, bz - az)
      while (next <= acc + l) { const t = (next - acc) / (l || 1); this.x.push(ax + (bx - ax) * t); this.z.push(az + (bz - az) * t); next++ }
      acc += l
    }
    this.length = this.x.length - 1
    for (let i = 0; i <= this.length; i++) {
      const a = Math.max(0, i - 2), b = Math.min(this.length, i + 2), dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a], l = Math.hypot(dx, dz) || 1
      this.tx.push(dx / l); this.tz.push(dz / l)
    }
  }
  private lerp(arr: number[], s: number) { const c = Math.max(0, Math.min(this.length, s)), i = Math.min(this.length - 1, Math.floor(c)), f = c - i; return arr[i] + (arr[i + 1] - arr[i]) * f }
  /** World point at arc length s, d metres inland (inland normal = tangent turned left: (tz, -tx)). */
  at(s: number, d: number): Point {
    const tx = this.lerp(this.tx, s), tz = this.lerp(this.tz, s), l = Math.hypot(tx, tz) || 1
    // Beyond the ends the line continues straight.
    const extra = s < 0 ? s : s > this.length ? s - this.length : 0
    return [this.lerp(this.x, s) + tx / l * extra + tz / l * d, this.lerp(this.z, s) + tz / l * extra - tx / l * d]
  }
  tangent(s: number): Point { const tx = this.lerp(this.tx, s), tz = this.lerp(this.tz, s), l = Math.hypot(tx, tz) || 1; return [tx / l, tz / l] }
  /** Arc length and inland distance of a world point (Newton steps from the nearest sample). */
  local(x: number, z: number) {
    let best = 0, bd = Infinity
    for (let i = 0; i <= this.length; i += 3) { const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2; if (d < bd) { bd = d; best = i } }
    let s = best
    for (let k = 0; k < 4; k++) {
      const [px, pz] = this.at(s, 0), [tx, tz] = this.tangent(s)
      s += (x - px) * tx + (z - pz) * tz
    }
    const [px, pz] = this.at(s, 0), [tx, tz] = this.tangent(s)
    return { s, d: (x - px) * tz - (z - pz) * tx }
  }
  /** Seaward-face z at world x (the spine is monotonic in x). */
  zAt(x: number) {
    if (x <= this.x[0]) return this.z[0] + (x - this.x[0]) * this.tz[0] / (this.tx[0] || 1)
    if (x >= this.x[this.length]) return this.z[this.length] + (x - this.x[this.length]) * this.tz[this.length] / (this.tx[this.length] || 1)
    let lo = 0, hi = this.length
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.x[m] <= x) lo = m; else hi = m }
    const f = (x - this.x[lo]) / (this.x[hi] - this.x[lo] || 1)
    return this.z[lo] + (this.z[hi] - this.z[lo]) * f
  }
}

export interface Block { s0: number; s1: number; sea: number; land: number; roof: 'turf' | 'red'; name: string }
export interface Flight { s0: number; s1: number; d0: number; d1: number; top: number; bottom: number }

/** Everything about the mall that other systems need before (and without) building its meshes. */
export class LarcomarPlan {
  readonly spine = new Spine(CONTROL)
  readonly circle: { s: number; d: number }
  /** Volumes protruding over the cliff with sloped roofs (OSM ways 452786705, 452786728, 452786706). */
  readonly blocks: Block[]
  /** South-east terrace at L3 (OSM way 1497546137). */
  readonly southEast: { s0: number; s1: number; sea: number }
  /** Straight stair flights, descending towards +s, in (s, d) bands. */
  readonly flights: Flight[]
  /** Owned region: inside it the mall draws every surface; the generic ground, park and props stay out. */
  readonly owned: Point[]
  readonly box: [number, number, number, number]
  /** Seaward reach of the lowest face beyond the spine, by world x (metres of z), for the cliff cut. */
  private reach: { x0: number; z: number[] }
  constructor(private edge: (x: number) => number) {
    const sp = this.spine, s = (x: number, z: number) => sp.local(x, z).s
    this.circle = sp.local(...CIRCLE.c)
    const block = (x: number, z: number, width: number, sea: number, roof: Block['roof'], name: string): Block => { const c = s(x, z); return { s0: c - width / 2, s1: c + width / 2, sea, land: BAND.l1Rail + .3, roof, name } }
    this.blocks = [block(-79, 1213, 24, -8, 'turf', 'Mangos'), block(-50.5, 1225, 9, -4, 'red', 'La Bonbonniere'), block(-36.5, 1234, 17, -7, 'turf', 'Tanta')]
    const se0 = s(-11, 1281), se1 = s(19, 1300)
    this.southEast = { s0: se0, s1: Math.min(se1, sp.length - 3), sea: -12 }
    const L = LEVEL_Y
    const l0 = (x: number, z: number): Flight => { const a = s(x, z); return { s0: a, s1: a + 11.5, d0: BAND.l1Front + .3, d1: BAND.l1Front + 2.8, top: L[0], bottom: L[1] } }
    const l1 = (x: number, z: number): Flight => { const a = s(x, z); return { s0: a, s1: a + 11, d0: BAND.l2Front - .4, d1: BAND.l1Rail, top: L[1], bottom: L[2] } }
    this.flights = [l0(-121, 1160), l0(4, 1262), l1(-138, 1155), l1(-68.5, 1216), l1(-12, 1259),
      { s0: se0 - 11, s1: se0, d0: -2.6, d1: -.2, top: L[2], bottom: L[3] }]
    // Owned outline: seaward of the face (and of the real cliff line), inland past the shops.
    const sea: Point[] = [], land: Point[] = []
    for (let k = 0; k <= sp.length; k += 2) {
      const [x, z] = sp.at(k, 0), real = (z - edge(x)) * Math.abs(sp.tangent(k)[0])
      const protrude = Math.min(...this.blocks.filter(b => k >= b.s0 - 1 && k <= b.s1 + 1).map(b => b.sea), k >= se0 - 12 && k <= this.southEast.s1 + 1 ? this.southEast.sea : 0)
      sea.push(sp.at(k, Math.min(-1.5, real - 1.5, protrude - 1.5)))
      land.push(sp.at(k, this.land(k)))
    }
    this.owned = [...sea, ...land.reverse()]
    const x0 = Math.floor(sp.x[0]) - 2, reach = new Array<number>(Math.ceil(sp.x[sp.length]) + 3 - x0).fill(0)
    for (let k = 0; k <= sp.length; k += .5) {
      const out = -Math.min(0, ...this.blocks.filter(b => k >= b.s0 && k <= b.s1).map(b => b.sea), k >= se0 && k <= this.southEast.s1 ? this.southEast.sea : 0)
      if (!out) continue
      const [x, z] = sp.at(k, -out), i = Math.round(x) - x0
      if (i >= 0 && i < reach.length) reach[i] = Math.max(reach[i], z - sp.zAt(x))
    }
    this.reach = { x0, z: reach }
    const xs = this.owned.map(p => p[0]), zs = this.owned.map(p => p[1])
    this.box = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]
  }
  /** L1 storefront line (back of the open walkway / plaza); bulges along the round plaza's wall. */
  inner(s: number) {
    const { s: cs, d: cd } = this.circle, R = CIRCLE.wall, ds = s - cs
    return Math.abs(ds) < R ? Math.max(BAND.l1Front, cd + Math.sqrt(R * R - ds * ds)) : BAND.l1Front
  }
  /** Inland limit of the mall's own surfaces: past the shops, rounding the plaza smoothly. */
  land(s: number) {
    const base = BAND.l1Front + BAND.shopDepth + .5, R = CIRCLE.wall + BAND.shopDepth + .5, ds = s - this.circle.s
    if (Math.abs(ds) >= R) return base
    return base + (this.circle.d + CIRCLE.wall + BAND.shopDepth + .5 - base) * Math.sqrt(1 - (ds / R) ** 2)
  }
  inOwned(x: number, z: number) {
    const [x0, z0, x1, z1] = this.box
    if (x < x0 || x > x1 || z < z0 || z > z1) return false
    let hit = false
    const r = this.owned
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [ax, az] = r[i], [bx, bz] = r[j]
      if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) hit = !hit
    }
    return hit
  }
  /** Cliff top used by the terrain: the mall's seaward face across its span, blended into the real line. */
  top(x: number) {
    const e = this.edge(x), sp = this.spine, x0 = sp.x[0], x1 = sp.x[sp.length]
    if (x < x0 - 18 || x > x1 + 18) return e
    const w = Math.min(1, Math.max(0, Math.min(x - (x0 - 18), (x1 + 18) - x) / 18)), k = w * w * (3 - 2 * w)
    return e + (sp.zAt(x) - e) * k
  }
  /** How far (in z) the mall's lowest face stands out beyond the spine at x. */
  faceOut(x: number) { const i = Math.round(x) - this.reach.x0; return i >= 0 && i < this.reach.z.length ? this.reach.z[i] : 0 }
  /** Weight of the mall's steep cut at x (1 across the mall, 0 beyond its ends). */
  cutWeight(x: number) {
    const sp = this.spine, x0 = sp.x[0], x1 = sp.x[sp.length]
    const w = Math.min(1, Math.max(0, Math.min(x - (x0 - 18), (x1 + 18) - x) / 18))
    return w * w * (3 - 2 * w)
  }
}

/** The owned region as a coverage raster (1 inside), for masking generic ground materials. */
export function ownedRaster(plan: LarcomarPlan, res = .25) {
  const [bx0, bz0, bx1, bz1] = plan.box, x0 = bx0 - 2, z0 = bz0 - 2
  const w = Math.ceil((bx1 - bx0 + 4) / res), h = Math.ceil((bz1 - bz0 + 4) / res), data = new Uint8Array(w * h * 4)
  const ring = plan.owned, xs: number[] = []
  for (let r = 0; r < h; r++) {
    const z = z0 + (r + .5) * res
    xs.length = 0
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, az] = ring[i], [bx, bz] = ring[j]
      if ((az > z) !== (bz > z)) xs.push(ax + (z - az) * (bx - ax) / (bz - az))
    }
    xs.sort((a, b) => a - b)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k] - x0) / res - .5)), c1 = Math.min(w - 1, Math.floor((xs[k + 1] - x0) / res - .5))
      for (let c = c0; c <= c1; c++) data[(r * w + c) * 4] = data[(r * w + c) * 4 + 3] = 255
    }
  }
  return { data, w, h, x0, z0, size: [w * res, h * res] as [number, number] }
}
