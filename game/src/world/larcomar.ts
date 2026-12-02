import earcut from 'earcut'
import { BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Mesh, MeshStandardMaterial, MeshStandardNodeMaterial, Object3D, SphereGeometry, type Material } from 'three/webgpu'
import { abs, attribute, float, fract, max, mix, positionWorld, smoothstep, step, uv, vec2, vec3, vec4 } from 'three/tsl'
import type { Point } from './geography'
import { BAND, CIRCLE, LEVEL_Y, type LarcomarPlan } from './larcomar-plan'
import { noise2 } from '../render/noise'
import { promenadeMaterial, surfaceNight } from '../render/surfaces'
import type { Sign } from './signs'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any
const night: N = surfaceNight
const P: N = positionWorld
/** OSM business inside the mall: x, z, OSM level (0, -1, -2, -3), name, category. */
export type MallShop = [number, number, number, string, string]
/** A walkable 3D segment for the ambient crowd: [ax, ay, az, bx, by, bz]. */
export type Walk3 = [number, number, number, number, number, number]

const L = LEVEL_Y, SLAB = .45, RAIL = 1.1, tintColor = new Color()
const FLOOR = { l0: .104, l1: L[1] + .03, l2: L[2] + .03, l3: L[3] + .05 }

// --- Geometry ---------------------------------------------------------------------------------
/** Triangle soup with metre uvs; optional per-vertex tint; mirrored into the collision soup. */
class Soup {
  pos: number[] = []; uvs: number[] = []; tint: number[] = []
  constructor(private solid?: number[], private color: [number, number, number] = [1, 1, 1]) {}
  paint(c: [number, number, number]) { this.color = c; return this }
  tri(a: number[], b: number[], c: number[], ua: number[], ub: number[], uc: number[]) {
    this.pos.push(...a, ...b, ...c); this.uvs.push(...ua, ...ub, ...uc)
    for (let i = 0; i < 3; i++) this.tint.push(...this.color)
    this.solid?.push(...a, ...b, ...c)
  }
  quad(a: number[], b: number[], c: number[], d: number[], ua = [0, 0], ub = [1, 0], uc = [1, 1], ud = [0, 1]) { this.tri(a, b, c, ua, ub, uc); this.tri(a, c, d, ua, uc, ud) }
  /** Vertical wall p→q between y0 and y1; uv = (metres along from u0, metres up from v0). */
  wall(p: Point, q: Point, y0: number, y1: number, u0 = 0, v0 = 0) {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1])
    this.quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], [u0, v0], [u0 + l, v0], [u0 + l, v0 + y1 - y0], [u0, v0 + y1 - y0])
    return l
  }
  /** Sloped wall: bottom follows y0a→y0b, top y1a→y1b. */
  skew(p: Point, q: Point, y0a: number, y0b: number, y1a: number, y1b: number) {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1])
    this.quad([p[0], y0a, p[1]], [q[0], y0b, q[1]], [q[0], y1b, q[1]], [p[0], y1a, p[1]], [0, 0], [l, 0], [l, y1b - y0b], [0, y1a - y0a])
  }
  /** Horizontal polygon at y (uv = world x, z). */
  cap(ring: Point[], y: number) {
    const ids = earcut(ring.flat())
    for (let i = 0; i < ids.length; i += 3) {
      const [a, b, c] = [ring[ids[i]], ring[ids[i + 1]], ring[ids[i + 2]]]
      this.tri([a[0], y, a[1]], [c[0], y, c[1]], [b[0], y, b[1]], a, c, b)
    }
  }
  mesh(m: Material, shadow = true) {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3)); g.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2))
    g.setAttribute('_tint', new Float32BufferAttribute(this.tint, 3))
    g.computeVertexNormals(); g.computeBoundingSphere()
    const mesh = new Mesh(g, m); mesh.castShadow = shadow; mesh.receiveShadow = true
    return mesh
  }
}

// --- Materials ------------------------------------------------------------------------------------
function node(color: N, rough: N, extra: Partial<MeshStandardNodeMaterial> = {}, emissive?: N, metal?: N) {
  const m = new MeshStandardNodeMaterial({ side: DoubleSide, ...extra })
  m.colorNode = vec4(color, 1); m.roughnessNode = rough
  if (emissive) m.emissiveNode = emissive
  if (metal) m.metalnessNode = metal
  return m
}
/** Larcomar's warm white render: large panels with fine reveals and a little grime near the floors. */
function render() {
  const n = noise2(P.xz.add(P.y.mul(.7)), .35, 1)
  const reveal = step(fract(P.y.div(1.5)), .012).max(step(fract(P.x.add(P.z).div(3.6)), .004))
  const grime = smoothstep(.9, 0, fract(P.y.sub(L[3]).div(4.5))).mul(.05)
  return node(vec3(.9, .885, .85).mul(n.mul(.05).add(.96)).sub(reveal.mul(.07)).sub(grime), float(.78))
}
/** Polished porcelain tiles of the galleries (60 cm). */
function tiles() {
  const t: N = P.xz.div(.6), j = step(fract(t.x), .02).max(step(fract(t.y), .02))
  const tone = mix(vec3(.5, .46, .41), vec3(.59, .55, .49), noise2(t.floor(), 1, 2)).mul(noise2(P.xz, .15, 3).mul(.12).add(.94))
  return node(tone.mul(float(1).sub(j.mul(.2))), mix(float(.55), float(.75), j), { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -3 })
}
/** Rose-grey stone pavers in running bond: the round plaza and the sea terrace. */
function pavers() {
  const b: N = P.xz.div(vec2(.4, .2)), row = b.y.floor(), cell = vec2(b.x.add(row.mul(.5)), b.y)
  const j = step(fract(cell.x), .04).max(step(fract(cell.y), .08))
  const tone = mix(vec3(.58, .5, .47), vec3(.68, .61, .57), noise2(cell.floor(), 1, 1)).mul(noise2(P.xz, .1, 3).mul(.08).add(.95))
  return node(tone.mul(float(1).sub(j.mul(.22))), float(.7), { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -3 })
}
/** Teak decking of the lowest terrace. */
function decking() {
  const q: N = vec2(P.x.add(P.z).mul(6.5), P.z.sub(P.x).mul(.35)), j = step(fract(q.x), .1)
  return node(mix(vec3(.38, .27, .18), vec3(.5, .37, .25), noise2(q.floor(), 1, 2)).mul(float(1).sub(j.mul(.4))), float(.7), { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -3 })
}
/** Ceilings: white soffit with recessed downlights, lit day and night. */
function soffit() {
  const c: N = P.xz.div(2.4), d = vec2(fract(c.x).sub(.5), fract(c.y).sub(.5)).length()
  const lamp = smoothstep(.09, .05, d)
  return node(mix(vec3(.86, .85, .82), vec3(1, .97, .9), lamp), float(.8), {}, vec3(1, .9, .74).mul(lamp).mul(night.mul(1.1).add(.7)))
}
/** Shop interiors: back walls and partitions in each brand's colour, softly lit. */
function interior() {
  const t: N = attribute('_tint', 'vec3'), v: N = uv().y
  const shelf = step(fract(v.div(.55)), .08).mul(step(v, 2.4)).mul(.35)
  const c = t.mul(float(1).sub(shelf)).mul(smoothstep(-.2, 3.2, v).mul(.3).add(.62))
  return node(c, float(.7), {}, c.mul(vec3(1, .9, .78)).mul(night.mul(.2).add(.14)))
}
/** Storefront glazing: clear, faintly blue and reflective. */
function glazing(opacity = .2) { return new MeshStandardMaterial({ color: '#a9c4cb', roughness: .05, metalness: 0, transparent: true, opacity, side: DoubleSide, depthWrite: false }) }
/** Artificial-turf roofs in broad stripes along the slope (the green roofs seen from the park). */
function turfRoof() {
  const u: N = uv().x, band = step(.5, fract(u.div(2.6))), grey = step(.86, fract(u.div(7.8)))
  const c = mix(mix(vec3(.16, .3, .13), vec3(.25, .4, .19), band), vec3(.45, .47, .44), grey).mul(noise2(P.xz, 3, 2).mul(.12).add(.93))
  return node(c, float(.95))
}
function redRoof() {
  const seam = step(fract(uv().x.div(.5)), .06)
  return node(mix(vec3(.66, .17, .12), vec3(.45, .1, .08), seam).mul(noise2(P.xz, .8, 1).mul(.1).add(.95)), float(.45), {}, undefined, float(.35))
}
/** Board-formed concrete of the foundations and retaining walls over the cliff. */
function boardConcrete() {
  const v: N = P.y.div(.3), board = noise2(vec2(P.x.add(P.z).div(2.4).floor(), v.floor()), 1, 1).mul(.06)
  const c = mix(vec3(.56, .53, .48), vec3(.66, .63, .57), noise2(vec2(P.x.add(P.z), P.y), .25, 2)).sub(board).mul(float(1).sub(step(fract(v), .05).mul(.12)))
  return node(c, float(.92))
}
/** Planter soil with low shrubs (seen from above). */
function planting() {
  const leaves = noise2(P.xz, 4, 2), bloom = step(.78, noise2(P.xz, 9, 3))
  return node(mix(mix(vec3(.05, .14, .04), vec3(.12, .24, .07), leaves), vec3(.75, .16, .42), bloom.mul(.8)), float(.9))
}

// --- Builder -------------------------------------------------------------------------------------
export interface Larcomar {
  group: Group
  /** Walkable height at (x, z) for a body whose feet are near y; undefined outside the mall. */
  floorAt(x: number, z: number, y: number): number | undefined
  /** Solid triangles (walls, rails, floors, ceilings) for the physics world. */
  solid: Float32Array
  walks: Walk3[]
  /** Lit points for night glow pools. */
  lights: Point[]
  /** Palms in planters on the promenade (drawn by the vegetation system). */
  palms: Point[]
}

export function buildLarcomar(plan: LarcomarPlan, shops: MallShop[], groundY: (x: number, z: number) => number, signs: Sign[]): Larcomar {
  const sp = plan.spine, S = sp.length, W = (s: number, d: number): Point => sp.at(s, d)
  const V = (s: number, d: number, y: number): number[] => { const [x, z] = W(s, d); return [x, y, z] }
  const solid: number[] = [], group = new Group()
  const inner = (s: number) => plan.inner(s)
  const { c: C, wall: RW, drum: RD } = CIRCLE
  const blockAt = (s: number) => plan.blocks.find(b => s >= b.s0 && s <= b.s1)
  const se = plan.southEast
  const l0Flights = plan.flights.filter(f => f.top === L[0]), l1Flights = plan.flights.filter(f => f.top === L[1]), l2Flight = plan.flights.find(f => f.top === L[2])!
  const inFlight = (list: typeof plan.flights, s: number, before = 0, after = 0) => list.find(f => s >= f.s0 - before && s <= f.s1 + after)
  /** L1 storefront line (moved back where a stair from the park lands). */
  const l1Line = (s: number) => inFlight(l0Flights, s, .5, 1.5) ? BAND.l1Front + 2.8 : inner(s)
  const l2Line = (s: number) => inFlight(l1Flights, s, .5, 1.5) ? BAND.l1Rail + .2 : BAND.l2Front
  const l3Line = (s: number) => blockAt(s)?.sea ?? 0

  // Grand stair round the drum: from the park on the inland side down to the plaza on the west.
  const [cTx, cTz] = sp.tangent(plan.circle.s), aN = Math.atan2(-cTx, cTz), aW = Math.atan2(-cTz, -cTx)
  let sweep = aW - aN; while (sweep > Math.PI) sweep -= Math.PI * 2; while (sweep < -Math.PI) sweep += Math.PI * 2
  const LANDING = .14 * Math.sign(sweep)
  const angleOf = (x: number, z: number) => Math.atan2(z - C[1], x - C[0])
  /** Progress t ∈ [0,1] along the grand stair for a world point, or undefined off its sector. */
  function stairT(x: number, z: number) {
    const r = Math.hypot(x - C[0], z - C[1]); if (r < RD - .05 || r > RW + .05) return undefined
    let a = angleOf(x, z) - aN; while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2
    const t = a / sweep
    return t >= -.02 && t <= 1.0 ? t : undefined
  }
  const stairY = (t: number) => { const k = Math.abs(LANDING / sweep); return t <= k ? FLOOR.l0 : FLOOR.l0 + (FLOOR.l1 - FLOOR.l0) * Math.min(1, (t - k) / (1 - k)) }

  // --- Floors --------------------------------------------------------------------------------------
  const deck = new Soup(solid), gallery = new Soup(solid), plaza = new Soup(solid), wood = new Soup(solid), lawnless = new Soup(solid)
  /** Sample positions from s0 to s1 every `step`, plus both sides of each jump in a stepped line. */
  const cuts = [...plan.blocks.flatMap(b => [b.s0, b.s1]), ...plan.flights.flatMap(f => [f.s0 - .5, f.s0, f.s1, f.s1 + 1.5, f.s0 + 1.5]), se.s0, se.s1]
  const samples = (s0: number, s1: number, step: number) => {
    const out: number[] = []
    for (let s = s0; s < s1; s += step) out.push(s)
    for (const c of cuts) if (c > s0 + .01 && c < s1 - .01) out.push(c - .002, c + .002)
    out.push(s1)
    return [...new Set(out)].sort((a, b) => a - b)
  }
  const strip = (soup: Soup, s0: number, s1: number, d0: (s: number) => number, d1: (s: number) => number, y: number, step = 1.5) => {
    const ss = samples(s0, s1, step)
    for (let i = 1; i < ss.length; i++) {
      const s = ss[i - 1], t = ss[i]
      if (d1(s) - d0(s) < .02 && d1(t) - d0(t) < .02) continue
      soup.quad(V(s, d0(s), y), V(t, d0(t), y), V(t, Math.max(d0(t), d1(t)), y), V(s, Math.max(d0(s), d1(s)), y))
    }
  }
  // L0: promenade over the shops, with a gap over each stair from the park.
  const deckFrom = (s: number) => { const f = inFlight(l0Flights, s); return f && s > f.s0 + 1.5 && s < f.s1 ? f.d1 : inner(s) }
  const cs = plan.circle.s, sA = cs - RW, sB = cs + RW, inCircleS = (s: number) => Math.abs(s - cs) < RW + .5
  strip(deck, 0, sA, deckFrom, s => plan.land(s), FLOOR.l0, 1)
  strip(deck, sB, S, deckFrom, s => plan.land(s), FLOOR.l0, 1)
  // Round the plaza the deck starts at its wall (sampled by angle, from the -s side to the +s side).
  const arcPts: Point[] = []
  for (let k = 0; k <= 48; k++) { const a = aN - Math.PI / 2 + k / 48 * Math.PI; arcPts.push([C[0] + Math.cos(a) * RW, C[1] + Math.sin(a) * RW]) }
  if (sp.local(...arcPts[0]).s > sp.local(...arcPts[arcPts.length - 1]).s) arcPts.reverse()
  for (let i = 1; i < arcPts.length; i++) {
    const p = arcPts[i - 1], q = arcPts[i], sp0 = sp.local(...p).s, sq = sp.local(...q).s
    deck.quad([p[0], FLOOR.l0, p[1]], [q[0], FLOOR.l0, q[1]], V(sq, plan.land(sq), FLOOR.l0), V(sp0, plan.land(sp0), FLOOR.l0))
  }
  // L1: open gallery from the planter rail to the storefronts (the round plaza is drawn apart).
  strip(gallery, 0, S, () => BAND.l1Rail, s => inCircleS(s) ? BAND.l1Front : l1Line(s), FLOOR.l1, 1)
  // The round plaza floor: the circle minus the drum and the stair sector, in pavers.
  {
    const ring: Point[] = []
    for (let k = 0; k <= 48; k++) { const a = aN + Math.PI + k / 48 * Math.PI * 2; ring.push([C[0] + Math.cos(a) * (RW + .4), C[1] + Math.sin(a) * (RW + .4)]) }
    // Fan from the drum edge outwards, skipping the stair sector.
    for (let k = 0; k < 96; k++) {
      const a0 = k / 96 * Math.PI * 2, a1 = (k + 1) / 96 * Math.PI * 2, mid = (a0 + a1) / 2
      const [mx, mz] = [C[0] + Math.cos(mid) * 12.6, C[1] + Math.sin(mid) * 12.6]
      if (stairT(mx, mz) !== undefined) continue
      const p = (a: number, r: number): number[] => [C[0] + Math.cos(a) * r, FLOOR.l1, C[1] + Math.sin(a) * r]
      // Out to the gallery's seaward edge or the plaza wall, whichever is closer along the ray.
      const reach = (a: number) => { for (let r = RD; r < RW + 6; r += .2) { const q = sp.local(C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r); if (q.d < BAND.l1Front || q.d > inner(q.s) + .02) return r } return RW + 6 }
      const r0 = reach(a0), r1 = reach(a1)
      if (r0 > RD + .05 || r1 > RD + .05) plaza.quad(p(a0, RD), p(a1, RD), p(a1, r1), p(a0, r0))
    }
    void ring
  }
  // L2: sea terrace (through the blocks' halls), and the floors of the shops under the gallery.
  strip(plaza, 0, S, s => blockAt(s) ? blockAt(s)!.sea + .3 : 0, s => l2Line(s), FLOOR.l2, 1)
  strip(lawnless, 0, S, s => l2Line(s), () => BAND.l1Front, FLOOR.l2, 1.5)
  strip(lawnless, 0, S, s => l1Line(s), s => l1Line(s) + BAND.shopDepth - 2, FLOOR.l1, 1.5)
  // L3: the south-east terrace on its bastion.
  strip(wood, se.s0, se.s1, () => se.sea, () => 0, FLOOR.l3, 1)
  group.add(deck.mesh(promenadeMaterial(), false), gallery.mesh(tiles(), false), plaza.mesh(pavers(), false), wood.mesh(decking(), false), lawnless.mesh(tiles(), false))

  // --- Walls, storefronts and rails ------------------------------------------------------------
  const white = new Soup(solid), glass = new Soup(solid), clear = new Soup(solid), base = new Soup(solid), inside = new Soup(), ceiling = new Soup(solid)
  const mullions: number[][] = []
  /** Polyline at an (s → d) line between s0 and s1. */
  const line = (s0: number, s1: number, d: (s: number) => number, step = 1): Point[] => samples(s0, s1, step).map(s => W(s, d(s)))
  /** Storefront run along a polyline: glass up to 3.6 m, fascia to the slab, interior behind (depth). */
  type Front = { pts: Point[]; y: number; top: number; depth: number; level: number; plain?: (i: number) => boolean }
  const fronts: Front[] = []
  function storefront(f: Front) {
    const { pts, y, top, depth } = f
    const glassTop = Math.min(top - .5, y + 3.6)
    let u = 0
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i], l = Math.hypot(q[0] - p[0], q[1] - p[1])
      if (l < .01) continue
      // Inland normal: the shop lies behind the glass.
      const nx = (q[1] - p[1]) / l, nz = -(q[0] - p[0]) / l
      const back = (r: Point): Point => [r[0] + nx * depth, r[1] + nz * depth]
      if (f.plain?.(i)) { white.wall(p, q, y, top, u); u += l; continue }
      glass.wall(p, q, y, glassTop, u)
      white.wall(p, q, glassTop, top, u, glassTop - y)
      for (let m = Math.ceil(u / 2.4) * 2.4; m < u + l; m += 2.4) { const t = (m - u) / l; mullions.push([p[0] + (q[0] - p[0]) * t, y, p[1] + (q[1] - p[1]) * t, glassTop - y]) }
      inside.wall(back(p), back(q), y, top - .02, u)
      ceiling.quad([p[0], top - .01, p[1]], [q[0], top - .01, q[1]], [...back(q).slice(0, 1), top - .01, back(q)[1]], [back(p)[0], top - .01, back(p)[1]])
      u += l
    }
    fronts.push(f)
  }
  // L1 storefronts: straight runs either side of the round plaza, then the plaza's wall.
  for (const [a, b] of [[.5, sA], [sB, S - .5]] as const) if (b - a > 2)
    storefront({ pts: line(a, b, l1Line, 1), y: L[1], top: -SLAB, depth: BAND.shopDepth - 2, level: 1 })
  // Side walls of the plaza (from the straight line out to the circle), then the arc.
  {
    const wallPts = [W(sA, l1Line(sA)), ...arcPts, W(sB, l1Line(sB))]
    storefront({ pts: wallPts, y: L[1], top: -SLAB, depth: 8, level: 1, plain: i => { const [x, z] = wallPts[i], [px, pz] = wallPts[i - 1]; return stairT((x + px) / 2, (z + pz) / 2) !== undefined || stairT(x, z) !== undefined } })
  }
  // L2 storefronts under the gallery, L3 restaurants under the terrace (facing the sea).
  storefront({ pts: line(.5, S - .5, l2Line, 1), y: L[2], top: L[1] - SLAB, depth: BAND.l1Front - BAND.l2Front - 1, level: 2 })
  storefront({ pts: line(.5, S - .5, l3Line, 1), y: L[3], top: L[2] - SLAB, depth: 12, level: 3 })
  // Slab edges (white bands seen from the sea) and the planter strip in front of the gallery.
  const green = new Soup(solid)
  for (let s = 0; s < S - .01; s += 1) {
    const t = Math.min(S, s + 1)
    // L2 slab edge over the L3 front, L1 slab over the L2 shops, L0 slab over the L1 shops.
    white.quad(V(s, l3Line(s), L[2] - SLAB), V(t, l3Line(t), L[2] - SLAB), V(t, l3Line(t), FLOOR.l2), V(s, l3Line(s), FLOOR.l2))
    if (!inFlight(l1Flights, s, .5, .5)) {
      white.quad(V(s, BAND.l2Front, L[1] - SLAB), V(t, BAND.l2Front, L[1] - SLAB), V(t, BAND.l2Front, L[1] + .55), V(s, BAND.l2Front, L[1] + .55))
      white.quad(V(s, BAND.l1Rail, FLOOR.l1), V(t, BAND.l1Rail, FLOOR.l1), V(t, BAND.l1Rail, L[1] + .55), V(s, BAND.l1Rail, L[1] + .55))
      green.quad(V(s, BAND.l2Front, L[1] + .5), V(t, BAND.l2Front, L[1] + .5), V(t, BAND.l1Rail, L[1] + .5), V(s, BAND.l1Rail, L[1] + .5))
    }
    if (!inCircleS(s)) white.quad(V(s, l1Line(s), -SLAB), V(t, l1Line(t), -SLAB), V(t, l1Line(t), FLOOR.l0), V(s, l1Line(s), FLOOR.l0))
  }
  // The plaza wall's coping at park level.
  for (let i = 1; i < arcPts.length; i++) { const [p, q] = [arcPts[i - 1], arcPts[i]]; white.wall(p, q, -SLAB, FLOOR.l0) }
  group.add(green.mesh(planting(), false))
  // Foundations: from the lowest floor down into the cliff along the seaward faces.
  /** Ground just outside a seaward face (the plateau height would be read exactly on it). */
  const below = (p: Point) => { const q = sp.local(...p), [x, z] = W(q.s, q.d - .8); return Math.min(L[3] - 1, groundY(x, z)) - 1.5 }
  const footing = (pts: Point[], from: number) => { for (let i = 1; i < pts.length; i++) { const [p, q] = [pts[i - 1], pts[i]]; base.skew(p, q, below(p), below(q), from, from) } }
  footing(line(0, S, l3Line, 1).filter(p => { const s = sp.local(...p).s; return s < se.s0 - 11 || s > se.s1 }), L[3])
  // End walls closing the crescent.
  for (const s of [0, S]) {
    const ring = [W(s, Math.min(-1.5, l3Line(s))), W(s, inner(s) + BAND.shopDepth + .5)]
    base.skew(ring[0], ring[1], below(ring[0]), L[1], FLOOR.l0, FLOOR.l0)
  }

  // Glass balustrades with a steel handrail.
  const rails: number[][] = []
  const balustrade = (pts: Point[], y: (p: Point) => number) => {
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i], ya = y(p), yb = y(q)
      clear.skew(p, q, ya, yb, ya + RAIL, yb + RAIL)
      rails.push([p[0], ya + RAIL, p[1], q[0], yb + RAIL, q[1]])
    }
  }
  const runs = (s0: number, s1: number, d: (s: number) => number, skip: (s: number) => boolean, step = 1) => {
    let cur: Point[] = []
    const out: Point[][] = []
    for (let s = s0; s <= s1 + 1e-6; s += step) { if (skip(s)) { if (cur.length > 1) out.push(cur); cur = [] } else cur.push(W(s, d(s))) }
    if (cur.length > 1) out.push(cur)
    return out
  }
  // L0 edge (not over the round plaza), the stairwell edges and the plaza circle.
  for (const r of runs(0, S, s => BAND.l1Front + .3, inCircleS, .5)) balustrade(r, () => FLOOR.l0)
  for (const f of l0Flights) {
    balustrade([W(f.s0 + 1.5, f.d1), W(f.s1, f.d1), W(f.s1, f.d0)], () => FLOOR.l0)
    // Rail on the gallery side of the flight, following its slope down.
    balustrade(line(f.s0 + 1.5, f.s1 - 3, () => f.d0 - .05, .5), p => { const s = sp.local(...p).s; return FLOOR.l0 + (FLOOR.l1 - FLOOR.l0) * (s - f.s0 - 1.5) / (f.s1 - f.s0 - 1.5) })
  }
  {
    const pts: Point[] = []
    for (let k = 0; k <= 60; k++) { const a = aN - Math.PI / 2 + k / 60 * Math.PI, q: Point = [C[0] + Math.cos(a) * (RW + .25), C[1] + Math.sin(a) * (RW + .25)]; if (stairT(C[0] + Math.cos(a) * (RW - .4), C[1] + Math.sin(a) * (RW - .4)) !== undefined && Math.abs((a - aN) / sweep) < Math.abs(LANDING / sweep) + .01) { if (pts.length > 1) balustrade(pts.splice(0), () => FLOOR.l0); else pts.length = 0; continue } pts.push(q) }
    if (pts.length > 1) balustrade(pts, () => FLOOR.l0)
  }
  // L1 gallery edge, open at the top of each stair down to the terrace.
  for (const r of runs(0, S, () => BAND.l1Rail - .1, s => l1Flights.some(f => s > f.s0 - .2 && s < f.s0 + 1.4), .5)) balustrade(r, () => FLOOR.l1)
  for (const f of l1Flights) balustrade(line(f.s0, f.s1 - 3.5, () => f.d0 + .05, .5), p => { const s = sp.local(...p).s; return FLOOR.l1 + (FLOOR.l2 - FLOOR.l1) * Math.max(0, s - f.s0 - 1.2) / (f.s1 - f.s0 - 1.2) })
  // L2 terrace edge (the blocks' halls are glazed instead), open at the stair to the south-east terrace.
  for (const r of runs(0, S, () => .2, s => !!blockAt(s) || (s > l2Flight.s0 - .2 && s < l2Flight.s0 + 1.4), .5)) balustrade(r, () => FLOOR.l2)
  balustrade(line(l2Flight.s0 + 1.4, l2Flight.s1, () => l2Flight.d0 - .05, .5), p => { const s = sp.local(...p).s; return FLOOR.l2 + (FLOOR.l3 - FLOOR.l2) * Math.max(0, s - l2Flight.s0 - 1.2) / (l2Flight.s1 - l2Flight.s0 - 1.2) })
  // L3 south-east terrace: rail round its edge, bastion below.
  balustrade([W(se.s0, -.2), W(se.s0, se.sea), ...line(se.s0, se.s1, () => se.sea, 1).slice(1), W(se.s1, -.2)], () => FLOOR.l3)
  {
    const edge = line(se.s0, se.s1, () => se.sea, 1)
    for (let i = 1; i < edge.length; i++) base.skew(edge[i - 1], edge[i], below(edge[i - 1]), below(edge[i]), FLOOR.l3, FLOOR.l3)
    for (const s of [se.s0, se.s1]) { const p = W(s, se.sea), q = W(s, 0); base.skew(p, q, below(p), below(q), FLOOR.l3, FLOOR.l3) }
    // The flight down from the terrace rests on a wall.
    const fl = line(l2Flight.s0, l2Flight.s1, () => l2Flight.d0, 1)
    for (let i = 1; i < fl.length; i++) { const ya = FLOOR.l2 + (FLOOR.l3 - FLOOR.l2) * (i - 1) / (fl.length - 1), yb = FLOOR.l2 + (FLOOR.l3 - FLOOR.l2) * i / (fl.length - 1); base.skew(fl[i - 1], fl[i], below(fl[i - 1]), below(fl[i]), ya, yb) }
  }

  // --- Stairs ------------------------------------------------------------------------------------
  const treads = new Soup(), rampSoup = new Soup(solid)
  for (const f of plan.flights) {
    const start = f.top === L[0] ? f.s0 + 1.5 : f.top === L[1] ? f.s0 + 1.2 : f.s0 + 1.2
    const yTop = f.top === L[0] ? FLOOR.l0 : f.top === L[1] ? FLOOR.l1 : FLOOR.l2
    const yBot = f.top === L[0] ? FLOOR.l1 : f.top === L[1] ? FLOOR.l2 : FLOOR.l3
    const n = Math.round((yTop - yBot) / .17), run = (f.s1 - start) / n
    // Top landing.
    treads.quad(V(f.s0, f.d0, yTop), V(start, f.d0, yTop), V(start, f.d1, yTop), V(f.s0, f.d1, yTop))
    for (let i = 0; i < n; i++) {
      const s0 = start + i * run, s1 = s0 + run, y = yTop - (i + 1) * (yTop - yBot) / n
      treads.quad(V(s0, f.d0, y), V(s1, f.d0, y), V(s1, f.d1, y), V(s0, f.d1, y))
      treads.quad(V(s0, f.d0, y + (yTop - yBot) / n), V(s0, f.d1, y + (yTop - yBot) / n), V(s0, f.d1, y), V(s0, f.d0, y))
    }
    rampSoup.quad(V(start, f.d0, yTop), V(f.s1, f.d0, yBot), V(f.s1, f.d1, yBot), V(start, f.d1, yTop))
    // Landing at the bottom joins the floor below.
    treads.quad(V(f.s1, f.d0, yBot), V(f.s1 + 1.5, f.d0, yBot), V(f.s1 + 1.5, f.d1, yBot), V(f.s1, f.d1, yBot))
  }
  // Grand stair: 30 curved treads round the drum.
  {
    const k = Math.abs(LANDING / sweep), n = 30
    const sector = (t0: number, t1: number, y: number, r0 = RD + .05, r1 = RW - .05) => {
      const a0 = aN + sweep * t0, a1 = aN + sweep * t1, segs = Math.max(1, Math.ceil(Math.abs(a1 - a0) / .05))
      for (let j = 0; j < segs; j++) {
        const b0 = a0 + (a1 - a0) * j / segs, b1 = a0 + (a1 - a0) * (j + 1) / segs
        const p = (a: number, r: number) => [C[0] + Math.cos(a) * r, y, C[1] + Math.sin(a) * r]
        treads.quad(p(b0, r0), p(b1, r0), p(b1, r1), p(b0, r1))
      }
    }
    sector(-.02, k, FLOOR.l0, RD + .05, RW - .05)
    for (let i = 0; i < n; i++) {
      const t0 = k + (1 - k) * i / n, t1 = k + (1 - k) * (i + 1) / n, y = stairY(t1), a = aN + sweep * t0
      sector(t0, t1, y)
      const rise = (FLOOR.l0 - FLOOR.l1) / n
      treads.quad([C[0] + Math.cos(a) * RD, y + rise, C[1] + Math.sin(a) * RD], [C[0] + Math.cos(a) * RW, y + rise, C[1] + Math.sin(a) * RW], [C[0] + Math.cos(a) * RW, y, C[1] + Math.sin(a) * RW], [C[0] + Math.cos(a) * RD, y, C[1] + Math.sin(a) * RD])
    }
  }
  group.add(treads.mesh(render(), false))

  // --- The drum (rotunda) -------------------------------------------------------------------------
  const drumGlass = new Soup(solid), drumRoof = new Soup(solid), ringLawn = new Soup()
  const drumPts: Point[] = []
  for (let k = 0; k <= 64; k++) { const a = k / 64 * Math.PI * 2; drumPts.push([C[0] + Math.cos(a) * RD, C[1] + Math.sin(a) * RD]) }
  for (let i = 1; i < drumPts.length; i++) {
    const p = drumPts[i - 1], q = drumPts[i], mid: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
    // Facing the stair the drum is a plain wall; elsewhere shops.
    if (stairT(...[C[0] + (mid[0] - C[0]) * 1.2, C[1] + (mid[1] - C[1]) * 1.2] as Point) !== undefined) white.wall(p, q, FLOOR.l1, FLOOR.l0)
    else { drumGlass.wall(p, q, FLOOR.l1, L[1] + 3.4); white.wall(p, q, L[1] + 3.4, FLOOR.l0 + .3); if (i % 2) mullions.push([p[0], FLOOR.l1, p[1], 3.4]) }
  }
  {
    const outer = drumPts.slice(0, -1), lawn: Point[] = outer.map(([x, z]) => [C[0] + (x - C[0]) * .62, C[1] + (z - C[1]) * .62])
    for (let i = 0; i < outer.length; i++) {
      const j = (i + 1) % outer.length
      ringLawn.quad([outer[i][0], .34, outer[i][1]], [outer[j][0], .34, outer[j][1]], [lawn[j][0], .34, lawn[j][1]], [lawn[i][0], .34, lawn[i][1]])
    }
    drumRoof.cap(lawn.slice().reverse(), .3)
    balustrade([...drumPts], () => .3)
  }
  {
    const r0 = RD - 5.5, drumFloor = new Soup(solid), core: Point[] = drumPts.map(([x, z]) => [C[0] + (x - C[0]) * r0 / RD, C[1] + (z - C[1]) * r0 / RD])
    inside.paint([.78, .7, .6])
    for (let i = 1; i < core.length; i++) {
      inside.wall(core[i - 1], core[i], FLOOR.l1, -.45)
      const [p, q, a, b] = [drumPts[i - 1], drumPts[i], core[i - 1], core[i]]
      ceiling.quad([p[0], -.45, p[1]], [q[0], -.45, q[1]], [b[0], -.45, b[1]], [a[0], -.45, a[1]])
      drumFloor.quad([p[0], FLOOR.l1, p[1]], [q[0], FLOOR.l1, q[1]], [b[0], FLOOR.l1, b[1]], [a[0], FLOOR.l1, a[1]])
    }
    inside.paint([1, 1, 1])
    group.add(drumFloor.mesh(tiles(), false))
  }
  group.add(drumGlass.mesh(glazing(), false), drumRoof.mesh(tiles(), false), ringLawn.mesh(planting(), false))
  // Pergola over the drum: radial slats on eight posts.
  const pergola = new Soup(), steelMat = new MeshStandardMaterial({ color: '#2b3033', roughness: .45, metalness: .7 })
  for (let k = 0; k < 36; k++) {
    const a = k / 36 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a)
    pergola.quad([C[0] + c * 1.2 - s * .09, 3.2, C[1] + s * 1.2 + c * .09], [C[0] + c * 6.3 - s * .09, 3.2, C[1] + s * 6.3 + c * .09], [C[0] + c * 6.3 + s * .09, 3.2, C[1] + s * 6.3 - c * .09], [C[0] + c * 1.2 + s * .09, 3.2, C[1] + s * 1.2 - c * .09])
  }
  for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2, x = C[0] + Math.cos(a) * 5.6, z = C[1] + Math.sin(a) * 5.6; pergola.wall([x - .12, z], [x + .12, z], .3, 3.2); pergola.wall([x, z - .12], [x, z + .12], .3, 3.2) }
  group.add(pergola.mesh(steelMat))

  // --- Blocks with sloped roofs over the terrace -----------------------------------------------
  const turf = new Soup(solid), red = new Soup(solid)
  for (const b of plan.blocks) {
    const eave = L[2] + 5.4, ridge = L[1] + 3.6, roof = b.roof === 'turf' ? turf : red
    const yAt = (d: number) => eave + (ridge - eave) * (d - (b.sea - .6)) / (b.land - (b.sea - .6))
    for (let s = b.s0; s < b.s1 - .01; s += 1) {
      const t = Math.min(b.s1, s + 1)
      roof.quad(V(s - .4, b.sea - .6, yAt(b.sea - .6)), V(t + .4, b.sea - .6, yAt(b.sea - .6)), V(t + .4, b.land, ridge), V(s - .4, b.land, ridge), [s - b.s0, 0], [t - b.s0, 0], [t - b.s0, b.land - b.sea], [s - b.s0, b.land - b.sea])
      // Glazed sea front of the hall, white L3 front below it.
      glass.wall(W(s, b.sea), W(t, b.sea), FLOOR.l2, eave - .3)
      white.wall(W(s, b.sea), W(t, b.sea), eave - .3, yAt(b.sea))
      white.quad(V(s, b.sea - .6, yAt(b.sea - .6) - .35), V(t, b.sea - .6, yAt(b.sea - .6) - .35), V(t, b.sea - .6, yAt(b.sea - .6)), V(s, b.sea - .6, yAt(b.sea - .6)))
    }
    for (const s of [b.s0, b.s1]) {
      // Solid sides over the cliff; above the terrace only the gable, so the walk passes underneath.
      white.skew(W(s, b.sea), W(s, 0), L[3], L[3], yAt(b.sea), yAt(0))
      white.skew(W(s, 0), W(s, b.land), L[1] - .4, L[1] - .4, yAt(0), ridge)
    }
    footing(line(b.s0, b.s1, () => b.sea, 1), L[3])
    for (const s of [b.s0, b.s1]) { const p = W(s, b.sea), q = W(s, 0); base.skew(p, q, below(p), below(q), L[3], L[3]) }
    // Hall floor at L3 under the block (restaurant), seen through the glass below.
    const [x, z] = W((b.s0 + b.s1) / 2, b.sea - .8), [tx, tz] = sp.tangent((b.s0 + b.s1) / 2)
    signs.push([x, z, Math.atan2(-tz, tx), Math.min(9, b.s1 - b.s0 - 3), eave + .55, b.name, 'amenity:restaurant'])
  }
  group.add(turf.mesh(turfRoof()), red.mesh(redRoof()))

  // --- Shops: OSM businesses on their level's storefronts ------------------------------------------
  type Slot = { pts: Point[]; y: number; top: number; level: number; mid: Point; s: number; used?: boolean }
  const slots: Slot[] = []
  for (const f of fronts) {
    const lengths = [0]
    for (let i = 1; i < f.pts.length; i++) lengths.push(lengths[i - 1] + Math.hypot(f.pts[i][0] - f.pts[i - 1][0], f.pts[i][1] - f.pts[i - 1][1]))
    const total = lengths[lengths.length - 1], width = f.level === 3 ? 11 : 8, n = Math.floor(total / width)
    const at = (u: number): Point => { let i = 1; while (i < lengths.length - 1 && lengths[i] < u) i++; const t = (u - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1); return [f.pts[i - 1][0] + (f.pts[i][0] - f.pts[i - 1][0]) * t, f.pts[i - 1][1] + (f.pts[i][1] - f.pts[i - 1][1]) * t] }
    for (let k = 0; k < n; k++) {
      const u0 = k * total / n, u1 = (k + 1) * total / n, pts = [at(u0)]
      for (let i = 1; i < lengths.length; i++) if (lengths[i] > u0 && lengths[i] < u1) pts.push(f.pts[i])
      pts.push(at(u1))
      const mid = at((u0 + u1) / 2), ii = Math.min(f.pts.length - 1, Math.max(1, lengths.findIndex(l => l >= (u0 + u1) / 2)))
      if (f.plain?.(ii)) continue
      slots.push({ pts, y: f.y, top: f.top, level: f.level, mid, s: sp.local(...mid).s })
      // Partition between neighbouring shops.
      const p = pts[0], q = pts[1] ?? at(u1), l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, nx = (q[1] - p[1]) / l, nz = -(q[0] - p[0]) / l
      inside.paint([.86, .85, .82]).wall(p, [p[0] + nx * (f.level === 3 ? 12 : 8), p[1] + nz * (f.level === 3 ? 12 : 8)], f.y, f.top)
    }
  }
  const palette: [number, number, number][] = [[.92, .9, .86], [.83, .74, .62], [.2, .22, .26], [.74, .56, .45], [.88, .86, .8], [.55, .62, .66], [.95, .93, .9], [.62, .2, .18]]
  const rng = (n: number) => { const s = Math.sin(n * 91.7) * 43758.5; return s - Math.floor(s) }
  const levelOf = (osm: number) => Math.max(1, Math.min(3, -osm || 1))
  const pending = shops.filter(([, , , name]) => !/^(Larcomar|Coney Park)$/.test(name))
  // Real names first, at the slot of their level closest to their OSM position.
  for (const [x, z, lv, name, cat] of pending) {
    const level = levelOf(lv), s = sp.local(x, z).s
    let best: Slot | undefined, bd = Infinity
    for (const sl of slots) if (!sl.used && sl.level === level) { const d = Math.abs(sl.s - s); if (d < bd) { bd = d; best = sl } }
    if (!best) for (const sl of slots) if (!sl.used) { const d = Math.abs(sl.s - s) + 30; if (d < bd) { bd = d; best = sl } }
    if (!best) break
    best.used = true
    const [p, q] = [best.pts[0], best.pts[best.pts.length - 1]], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
    const nx = -(q[1] - p[1]) / l, nz = (q[0] - p[0]) / l
    signs.push([best.mid[0] + nx * .16, best.mid[1] + nz * .16, Math.atan2(nx, nz), Math.min(5.5, Math.max(3, name.length * .32)), Math.min(best.top - .45, best.y + 4.15), name.slice(0, 30), cat])
    inside.paint(palette[Math.floor(rng(name.length * 7 + name.charCodeAt(0)) * palette.length)])
    // Tint the back wall of that slot (re-draw a coloured panel just in front of it).
    const depth = best.level === 3 ? 11.9 : 7.9
    for (let i = 1; i < best.pts.length; i++) {
      const a = best.pts[i - 1], b = best.pts[i], ll = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, mx = (b[1] - a[1]) / ll, mz = -(b[0] - a[0]) / ll
      inside.wall([a[0] + mx * depth, a[1] + mz * depth], [b[0] + mx * depth, b[1] + mz * depth], best.y, best.top - .05)
    }
  }
  // Merchandise behind the glass: racks along the walls and display tables, lit warm.
  const goods: number[][] = []
  for (const sl of slots) {
    const [p, q] = [sl.pts[0], sl.pts[sl.pts.length - 1]], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
    const ux = (q[0] - p[0]) / l, uz = (q[1] - p[1]) / l, nx = uz, nz = -ux, seed = Math.floor(sl.s * 13 + sl.level)
    const tint = palette[Math.floor(rng(seed) * palette.length)]
    for (let k = 0; k < 3; k++) {
      const along = l * (.22 + .28 * k), deep = 2.2 + rng(seed + k) * 3.5
      goods.push([p[0] + ux * along + nx * deep, sl.y, p[1] + uz * along + nz * deep, Math.atan2(ux, uz), .8 + rng(seed * 3 + k) * .6, ...tint])
    }
    goods.push([p[0] + ux * l * .5 + nx * 6.6, sl.y, p[1] + uz * l * .5 + nz * 6.6, Math.atan2(ux, uz), 2.1, ...tint])
  }
  if (goods.length) {
    const mesh = new InstancedMesh(new BoxGeometry(1.6, 1, .7).translate(0, .5, 0), new MeshStandardMaterial({ roughness: .6 }), goods.length)
    const o = new Object3D()
    goods.forEach(([x, y, z, yaw, h, r, g, b], i) => { o.position.set(x, y, z); o.rotation.set(0, yaw, 0); o.scale.set(1, h, 1); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix); mesh.setColorAt(i, tintColor.setRGB(r * .8, g * .8, b * .8)) })
    mesh.computeBoundingSphere(); group.add(mesh)
  }
  group.add(white.mesh(render()), base.mesh(boardConcrete()), glass.mesh(glazing(), false), clear.mesh(glazing(.16), false), inside.mesh(interior(), false), ceiling.mesh(soffit(), false))

  // --- Small furniture: mullions, handrails, umbrellas, tables, planters, palms -------------------------
  const dummy = new Object3D(), steel = steelMat
  const instanced = (geo: BufferGeometry, mat: Material, list: number[][], place: (e: number[]) => void, shadow = true) => {
    if (!list.length) return
    const mesh = new InstancedMesh(geo, mat, list.length)
    list.forEach((e, i) => { dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); place(e); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix) })
    mesh.castShadow = shadow; mesh.receiveShadow = true; mesh.computeBoundingSphere(); group.add(mesh)
  }
  instanced(new BoxGeometry(.045, 1, .06).translate(0, .5, 0), new MeshStandardMaterial({ color: '#8a9094', roughness: .35, metalness: .8 }), mullions, ([x, y, z, h]) => { dummy.position.set(x, y, z); dummy.scale.set(1, h, 1) }, false)
  const bar = new CylinderGeometry(.03, .03, 1, 6).rotateX(Math.PI / 2)
  instanced(bar, steel, rails, ([ax, ay, az, bx, by, bz]) => { dummy.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2); dummy.lookAt(bx, by, bz); dummy.scale.set(1, 1, Math.hypot(bx - ax, by - ay, bz - az)) }, false)
  // Restaurant tables with umbrellas on the sea terrace in front of the L2 restaurants and the SE deck.
  const umbrellas: number[][] = []
  for (let s = 3; s < S - 3; s += 5.2) if (!blockAt(s) && !inFlight(plan.flights, s, 1, 2) && rng(s) < .55) umbrellas.push([...V(s, 3.1, FLOOR.l2)])
  for (let s = se.s0 + 3; s < se.s1 - 2; s += 4.6) for (const d of [-3.2, -7.6]) umbrellas.push([...V(s + (d < -5 ? 2.3 : 0), d, FLOOR.l3)])
  const white2 = new MeshStandardMaterial({ color: '#f3f1ea', roughness: .75, side: DoubleSide })
  instanced(new CylinderGeometry(.04, .04, 2.4, 6).translate(0, 1.2, 0), steel, umbrellas, ([x, y, z]) => dummy.position.set(x, y, z))
  instanced(new ConeGeometry(1.45, .5, 12, 1, true).translate(0, 2.45, 0), white2, umbrellas, ([x, y, z]) => dummy.position.set(x, y, z))
  instanced(new CylinderGeometry(.42, .42, .05, 14).translate(0, .74, 0), white2, umbrellas, ([x, y, z]) => dummy.position.set(x, y, z))
  const chairs = umbrellas.flatMap(([x, y, z], i) => [0, 1, 2, 3].map(k => [x + Math.cos(k * 1.57 + i) * .85, y, z + Math.sin(k * 1.57 + i) * .85, k * 1.57 + i]))
  instanced(new BoxGeometry(.44, .45, .44).translate(0, .225, 0), new MeshStandardMaterial({ color: '#5b4a3a', roughness: .8 }), chairs, ([x, y, z, a]) => { dummy.position.set(x, y, z); dummy.rotation.y = a })
  // Palms in round planters along the park promenade, shrubs on the planter strip.
  const palms: number[][] = []
  for (let s = 6; s < S - 6; s += 13) { const d = inner(s) + 6.5; if (!inFlight(l0Flights, s, 3, 3)) palms.push([...V(s, d, FLOOR.l0), 6 + rng(s) * 3]) }
  instanced(new CylinderGeometry(.9, .8, .6, 14).translate(0, .3, 0), new MeshStandardMaterial({ color: '#d9d4c8', roughness: .85 }), palms, ([x, y, z]) => dummy.position.set(x, y, z))

  const shrubs: number[][] = []
  for (let s = 1.5; s < S - 1; s += 2.3) if (!inFlight(l1Flights, s, 1, 1)) shrubs.push([...V(s, (BAND.l2Front + BAND.l1Rail) / 2, L[1] + .5), .5 + rng(s * 3) * .4])
  instanced(new SphereGeometry(1, 8, 6), new MeshStandardMaterial({ color: '#2f5a26', roughness: .9 }), shrubs, ([x, y, z, r]) => { dummy.position.set(x, y + r * .4, z); dummy.scale.set(r, r * .7, r) }, false)

  // --- Glass chimneys of Parque Salazar (OSM: man_made=chimney, 18 m, glass) ----------------------
  // Placed by the builder's caller (they stand outside the owned region); see buildChimneys.

  // --- Floor query ---------------------------------------------------------------------------------
  function floorAt(x: number, z: number, y: number) {
    if (!plan.inOwned(x, z)) return undefined
    const { s, d } = sp.local(x, z), cand: number[] = []
    const rDrum = Math.hypot(x - C[0], z - C[1])
    if (rDrum < RD) cand.push(.3)
    const st = stairT(x, z)
    if (st !== undefined) cand.push(stairY(Math.max(0, st)))
    for (const f of plan.flights) {
      if (s < f.s0 || s > f.s1 + .2 || d < f.d0 - .15 || d > f.d1 + .15) continue
      const yTop = f.top === L[0] ? FLOOR.l0 : f.top === L[1] ? FLOOR.l1 : FLOOR.l2, yBot = f.top === L[0] ? FLOOR.l1 : f.top === L[1] ? FLOOR.l2 : FLOOR.l3
      const start = f.top === L[0] ? f.s0 + 1.5 : f.s0 + 1.2
      cand.push(s <= start ? yTop : yTop + (yBot - yTop) * Math.min(1, (s - start) / (f.s1 - start)))
    }
    const stairwell = inFlight(l0Flights, s) && d > BAND.l1Front + .2 && d < BAND.l1Front + 2.8 && s > (inFlight(l0Flights, s)!.s0 + 1.5)
    if (d >= inner(s) - .05 && !stairwell && st === undefined) cand.push(FLOOR.l0)
    if (d >= BAND.l1Rail - .1 && d <= inner(s) + BAND.shopDepth && rDrum >= RD && st === undefined) cand.push(FLOOR.l1)
    if (d >= BAND.l2Front && d < BAND.l1Rail && !inFlight(l1Flights, s, .5, .5)) cand.push(L[1] + .5)
    const sea = blockAt(s)?.sea ?? 0
    if (d >= sea && d <= BAND.l1Front && !(inFlight(l1Flights, s) && d > BAND.l2Front - .5 && d < BAND.l1Rail)) cand.push(FLOOR.l2)
    if (d >= Math.min(sea, s >= se.s0 && s <= se.s1 ? se.sea : 0) && d <= BAND.l1Front) cand.push(FLOOR.l3)
    if (!cand.length) return undefined
    let best = -Infinity
    for (const c of cand) if (c <= y + .6 && c > best) best = c
    return best > -Infinity ? best : Math.min(...cand)
  }

  // --- Walk graph for shoppers ---------------------------------------------------------------------
  const walks: Walk3[] = []
  const path = (pts: number[][]) => { for (let i = 1; i < pts.length; i++) walks.push([...pts[i - 1], ...pts[i]] as Walk3) }
  const along = (s0: number, s1: number, d: (s: number) => number, y: number, step = 4) => { const out: number[][] = []; for (let s = s0; s < s1; s += step) out.push(V(s, d(s), y)); out.push(V(s1, d(s1), y)); return out }
  {
    const deckPath = along(2, sA - 2, () => BAND.l1Front + 3.2, FLOOR.l0)
    for (const [x, z] of arcPts) { const r = Math.hypot(x - C[0], z - C[1]) || 1; deckPath.push([C[0] + (x - C[0]) * (RW + 3.2) / r, FLOOR.l0, C[1] + (z - C[1]) * (RW + 3.2) / r]) }
    deckPath.push(...along(sB + 2, S - 2, () => BAND.l1Front + 3.2, FLOOR.l0))
    path(deckPath)
  }
  // Gallery: keeps to the seaward side of the drum.
  path(along(1.5, S - 1.5, s => inCircleS(s) ? BAND.l1Rail + 2.4 : (BAND.l1Rail + l1Line(s)) / 2, FLOOR.l1))
  path(along(1.5, S - 1.5, () => 2.8, FLOOR.l2))
  path(along(se.s0 + 1, se.s1 - 1, () => -5.5, FLOOR.l3))
  for (const f of plan.flights) {
    const yTop = f.top === L[0] ? FLOOR.l0 : f.top === L[1] ? FLOOR.l1 : FLOOR.l2, yBot = f.top === L[0] ? FLOOR.l1 : f.top === L[1] ? FLOOR.l2 : FLOOR.l3
    const mid = (f.d0 + f.d1) / 2, topD = f.top === L[0] ? inner(f.s0) + 3.2 : f.top === L[1] ? (BAND.l1Rail + l1Line(f.s0)) / 2 : 2.8
    const botD = f.top === L[0] ? (BAND.l1Rail + l1Line(f.s1)) / 2 : f.top === L[1] ? 2.8 : -5.5
    path([V(f.s0 - .5, topD, yTop), V(f.s0 + .6, mid, yTop), V(f.s1, mid, yBot), V(f.s1 + 1.2, mid, yBot), V(f.s1 + 2, botD, yBot)])
  }
  {
    // Grand stair: from the promenade above the plaza, round the drum, to the gallery.
    const k = Math.abs(LANDING / sweep), pts: number[][] = [], r = (RD + RW) / 2
    const [ox, oz] = [C[0] + Math.cos(aN) * (RW + 3.2), C[1] + Math.sin(aN) * (RW + 3.2)]
    pts.push([ox, FLOOR.l0, oz])
    for (let i = 0; i <= 10; i++) { const t = k * .5 + (1 - k * .5) * i / 10, a = aN + sweep * t; pts.push([C[0] + Math.cos(a) * r, stairY(t), C[1] + Math.sin(a) * r]) }
    const end = pts[pts.length - 1], q = sp.local(end[0], end[2])
    pts.push(V(q.s, BAND.l1Rail + 2.4, FLOOR.l1))
    path(pts)
  }

  // Night glow points: the galleries and the terrace.
  const lights: Point[] = []
  for (let s = 8; s < S - 4; s += 24) lights.push(W(s, BAND.l1Rail + 3), W(s + 12, 3))
  return { group, floorAt, solid: new Float32Array(solid), walks, lights, palms: palms.map(([x, , z]) => [x, z] as Point) }
}

/** The three glass chimneys of the mall's ventilation, standing in Parque Salazar (18 m). */
export function buildChimneys(rings: Point[][]) {
  const group = new Group(), glassSoup = new Soup(), frame = new Soup()
  for (const ring of rings) {
    const pts = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length]
      glassSoup.wall(p, q, 0, 18)
      frame.wall([p[0] - .06, p[1]], [p[0] + .06, p[1]], 0, 18.1); frame.wall([p[0], p[1] - .06], [p[0], p[1] + .06], 0, 18.1)
    }
    glassSoup.cap(pts, 18)
    for (let y = 3; y < 18; y += 3) for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; frame.quad([p[0], y, p[1]], [q[0], y, q[1]], [q[0], y + .08, q[1]], [p[0], y + .08, p[1]]) }
  }
  const glass = new MeshStandardNodeMaterial({ transparent: true, side: DoubleSide, depthWrite: false })
  const v: N = uv().y
  glass.colorNode = vec4(mix(vec3(.38, .62, .8), vec3(.62, .8, .92), smoothstep(0, 18, v)), mix(float(.55), float(.32), smoothstep(0, 18, v)))
  glass.roughnessNode = float(.08); glass.metalnessNode = float(.05)
  glass.emissiveNode = vec3(.12, .2, .26).add(vec3(.3, .55, .8).mul(night.mul(.5)))
  group.add(glassSoup.mesh(glass, false), frame.mesh(new MeshStandardMaterial({ color: '#d8dcdc', roughness: .4, metalness: .6 })))
  void abs; void max
  return group
}
