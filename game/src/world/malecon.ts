import earcut from 'earcut'
import { BufferGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, IcosahedronGeometry, InstancedMesh, Mesh, MeshStandardMaterial, MeshStandardNodeMaterial, Object3D, SphereGeometry, ConeGeometry } from 'three/webgpu'
import { abs, float, fract, max, mix, positionWorld, smoothstep, step, uv, vec2, vec3, vec4 } from 'three/tsl'
import type { Point } from './geography'
import { noise2 } from '../render/noise'
import { surfaceNight } from '../render/surfaces'
import { CLIFF_DROP } from './cliff'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any
const night: N = surfaceNight
const SEA = -CLIFF_DROP - .3

// --- Geometry helpers --------------------------------------------------------------------------
/** Triangle soup with metre uvs: walls use (along, height), caps use (x, z). */
class Mesher {
  pos: number[] = []; uvs: number[] = []
  tri(a: number[], b: number[], c: number[], ua: number[], ub: number[], uc: number[]) { this.pos.push(...a, ...b, ...c); this.uvs.push(...ua, ...ub, ...uc) }
  quad(a: number[], b: number[], c: number[], d: number[], ua: number[], ub: number[], uc: number[], ud: number[]) { this.tri(a, b, c, ua, ub, uc); this.tri(a, c, d, ua, uc, ud) }
  /** Vertical wall from p to q between y0 and y1; u starts at u0. Double-sided materials make winding irrelevant. */
  wall(p: Point, q: Point, y0: number, y1: number, u0 = 0, v0 = 0) {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1])
    this.quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], [u0, v0], [u0 + l, v0], [u0 + l, v0 + y1 - y0], [u0, v0 + y1 - y0])
    return l
  }
  cap(ring: Point[], y: number) {
    const ids = earcut(ring.flat())
    for (let i = 0; i < ids.length; i += 3) {
      const [a, b, c] = [ring[ids[i]], ring[ids[i + 1]], ring[ids[i + 2]]]
      this.tri([a[0], y, a[1]], [c[0], y, c[1]], [b[0], y, b[1]], a, c, b)
    }
  }
  mesh(m: MeshStandardMaterial | MeshStandardNodeMaterial, shadow = true) {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3)); g.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2))
    g.computeVertexNormals(); g.computeBoundingSphere()
    const mesh = new Mesh(g, m); mesh.castShadow = shadow; mesh.receiveShadow = true
    return mesh
  }
}
/** Sutherland–Hodgman against one curved half-space f(p) <= 0, refined by bisection. */
function clip(poly: Point[], f: (p: Point) => number) {
  const out: Point[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], fa = f(a), fb = f(b)
    if (fa <= 0) out.push(a)
    if ((fa <= 0) !== (fb <= 0)) {
      let lo = 0, hi = 1
      for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2, p: Point = [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m]; if ((f(p) <= 0) === (fa <= 0)) lo = m; else hi = m }
      out.push([a[0] + (b[0] - a[0]) * lo, a[1] + (b[1] - a[1]) * lo])
    }
  }
  return out
}
/** Oriented bounding box: centre, length along the main axis, width, yaw of the main axis. */
function obb(ring: Point[]) {
  let best = { cx: 0, cz: 0, l: 0, w: 0, yaw: 0 }, area = Infinity
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length], yaw = Math.atan2(bx - ax, bz - az), c = Math.cos(yaw), s = Math.sin(yaw)
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
    for (const [x, z] of ring) { const u = x * s + z * c, v = x * c - z * s; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v) }
    const A = (u1 - u0) * (v1 - v0)
    if (A < area) { area = A; const um = (u0 + u1) / 2, vm = (v0 + v1) / 2; best = { cx: um * s + vm * c, cz: um * c - vm * s, l: u1 - u0, w: v1 - v0, yaw } }
  }
  if (best.w > best.l) best = { ...best, l: best.w, w: best.l, yaw: best.yaw + Math.PI / 2 }
  return best
}
function pointIn([x, z]: Point, ring: Point[]) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [a, b] = ring[i], [c, d] = ring[j]; if ((b > z) !== (d > z) && x < (c - a) * (z - b) / (d - b) + a) hit = !hit }
  return hit
}

// --- Materials ---------------------------------------------------------------------------------
const P: N = positionWorld
function node(color: N, rough: N, extra: Partial<MeshStandardNodeMaterial> = {}, emissive?: N, metal?: N) {
  const m = new MeshStandardNodeMaterial({ side: DoubleSide, ...extra })
  m.colorNode = vec4(color, 1); m.roughnessNode = rough
  if (emissive) m.emissiveNode = emissive
  if (metal) m.metalnessNode = metal
  return m
}
/** Victorian siding of La Rosa Náutica: cream boards, white-framed sash windows lit warm at night. */
function siding() {
  const u: N = uv().x, v: N = uv().y
  const boards = step(fract(v.div(.18)), .1).mul(.07)
  const bx = fract(u.div(2.3)), by = fract(v.div(3.5))
  const win = step(.3, bx).mul(step(bx, .7)).mul(step(.25, by)).mul(step(by, .8))
  const frame = step(.27, bx).mul(step(bx, .73)).mul(step(.22, by)).mul(step(by, .83)).sub(win).max(0)
  const glass = win.mul(float(1).sub(step(abs(bx.sub(.5)), .015)))
  const c = mix(mix(vec3(.93, .9, .8).mul(float(1).sub(boards)), vec3(.97, .97, .95), frame), vec3(.1, .12, .13), glass)
  return node(c, mix(float(.75), float(.08), glass), {}, vec3(1, .76, .48).mul(glass).mul(night.mul(1.3).add(.03)))
}
/** Fish-scale slate in the restaurant's signature blue. */
function slate() {
  const q: N = vec2(uv().x.div(.3).add(step(.5, fract(uv().y.div(.5))).mul(.5)), uv().y.div(.25))
  const r: N = vec2(fract(q.x).sub(.5), fract(q.y)).length()
  const edge = smoothstep(.42, .5, r).mul(.35)
  return node(mix(vec3(.2, .38, .66), vec3(.28, .48, .78), noise2(q.floor(), 1, 1)).mul(float(1).sub(edge)), float(.45))
}
/** White lattice (X pattern) railings, alpha-tested; uv in metres. */
function lattice() {
  const m = new MeshStandardNodeMaterial({ side: DoubleSide })
  const u: N = uv().x, v: N = uv().y
  const a = fract(u.add(v).div(.45)), b = fract(u.sub(v).div(.45))
  const bars = step(a, .12).max(step(b, .12)).max(step(v, .06)).max(step(.94, v.div(1.05))).max(step(fract(u.div(1.8)), .04))
  m.opacityNode = bars.mul(step(v, 1.05)); m.alphaTest = .5
  m.colorNode = vec4(.96, .96, .93, 1); m.roughnessNode = float(.5)
  return m
}
function planks() { return node(mix(vec3(.36, .3, .24), vec3(.46, .4, .32), noise2(vec2(P.x.add(P.z).mul(4).floor(), P.z.sub(P.x).mul(.3)), 1, 2)).mul(float(1).sub(step(fract(P.x.add(P.z).mul(4.2)), .08).mul(.25))), float(.85)) }
function rockMaterial() { return node(mix(vec3(.2, .19, .18), vec3(.36, .34, .31), noise2(P.xz.add(P.y), 1.7, 2)).mul(smoothstep(SEA - .3, SEA + 1.2, P.y).mul(.35).add(.65)), float(.92)) }

export type Sign = [number, number, number, number, number, string, string]

/** Frustum roof from a rectangle (local frame) to a smaller one: mansard / hip / pyramid. */
function frustum(m: Mesher, cx: number, cz: number, yaw: number, l: number, w: number, y0: number, h: number, inset: number) {
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const at = (u: number, v: number, y: number): number[] => [cx + u * s + v * c, y, cz + u * c - v * s]
  const lo = [[-l / 2, -w / 2], [l / 2, -w / 2], [l / 2, w / 2], [-l / 2, w / 2]], li = Math.max(0, l / 2 - inset), wi = Math.max(0, w / 2 - inset)
  const hi = [[-li, -wi], [li, -wi], [li, wi], [-li, wi]]
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4, run = Math.hypot(inset, h), len = Math.hypot(lo[j][0] - lo[i][0], lo[j][1] - lo[i][1])
    m.quad(at(lo[i][0], lo[i][1], y0), at(lo[j][0], lo[j][1], y0), at(hi[j][0], hi[j][1], y0 + h), at(hi[i][0], hi[i][1], y0 + h), [0, 0], [len, 0], [len, run], [0, run])
  }
  if (li > 0 && wi > 0) m.quad(at(-li, -wi, y0 + h), at(li, -wi, y0 + h), at(li, wi, y0 + h), at(-li, wi, y0 + h), [0, 0], [li * 2, 0], [li * 2, wi * 2], [0, wi * 2])
}
/** n-sided prism walls (radius r) and a cone roof; `walls` receives the sides, `roof` the cone. */
function octagon(walls: Mesher, roof: Mesher, cx: number, cz: number, r: number, y0: number, y1: number, roofH: number, n = 8) {
  for (let i = 0; i < n; i++) {
    const a0 = i / n * Math.PI * 2 + Math.PI / n, a1 = (i + 1) / n * Math.PI * 2 + Math.PI / n
    const p: Point = [cx + Math.cos(a0) * r, cz + Math.sin(a0) * r], q: Point = [cx + Math.cos(a1) * r, cz + Math.sin(a1) * r]
    walls.wall(p, q, y0, y1, i * 2 * r * Math.sin(Math.PI / n))
    const R = r * 1.15, e0 = [cx + Math.cos(a0) * R, y1, cz + Math.sin(a0) * R], e1 = [cx + Math.cos(a1) * R, y1, cz + Math.sin(a1) * R], top = [cx, y1 + roofH, cz]
    const side = Math.hypot(R, roofH)
    roof.tri(e0, e1, top, [0, 0], [2 * R * Math.sin(Math.PI / n), 0], [R * Math.sin(Math.PI / n), side])
  }
}

/**
 * La Rosa Náutica (1983): a Victorian-style restaurant on timber piles beside the rock jetty off
 * Playa Makaha. Footprint, pier and jetty come from OSM; the massing follows photographs.
 */
function buildRosaNautica(rosa: Point[], pier: Point[], jetty: Point[] | undefined, groundY: (x: number, z: number) => number, group: Group) {
  const deckY = SEA + 2.9
  const dummy = new Object3D()
  // Rock jetty (espigón): boulders on a jittered grid inside the coastline loop.
  if (jetty && jetty.length > 3) {
    const xs = jetty.map(p => p[0]), zs = jetty.map(p => p[1]), rocks: number[][] = []
    for (let x = Math.min(...xs); x < Math.max(...xs); x += 1.7) for (let z = Math.min(...zs); z < Math.max(...zs); z += 1.7) {
      const h = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1
      const p: Point = [x + (h - .5) * 1.2, z + ((h * 7) % 1 - .5) * 1.2]
      if (!pointIn(p, jetty) && !pointIn(p, pier)) continue
      const under = pointIn(p, pier)
      rocks.push([p[0], under ? SEA + 1.1 : SEA + .9 + h * 1.4, p[1], .9 + h * 1.1, h * 6.3])
    }
    const geos = [0, 1, 2].map(k => { const g = new IcosahedronGeometry(1, 0); const a = g.getAttribute('position'); for (let i = 0; i < a.count; i++) { const f = .75 + Math.abs(Math.sin(i * 3.1 + k * 7.7)) * .45; a.setXYZ(i, a.getX(i) * f, a.getY(i) * f * .7, a.getZ(i) * f) } g.computeVertexNormals(); return g })
    const mat = rockMaterial()
    geos.forEach((g, k) => {
      const list = rocks.filter((_, i) => i % 3 === k), mesh = new InstancedMesh(g, mat, Math.max(1, list.length)); mesh.count = list.length
      list.forEach((r, i) => { dummy.position.set(r[0], r[1], r[2]); dummy.rotation.set(r[4] * .3, r[4], r[4] * .2); dummy.scale.setScalar(r[3]); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix) })
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.computeBoundingSphere(); group.add(mesh)
    })
  }
  // Pier deck with white lattice railings, lamps and kiosks with blue pyramid roofs.
  const deck = new Mesher(), rails = new Mesher(), sideM = new Mesher(), roofM = new Mesher()
  deck.cap(pier, deckY)
  const onRosa = (p: Point) => rosa.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < .2)
  const lampPts: Point[] = []
  for (let i = 0; i < pier.length; i++) {
    const p = pier[i], q = pier[(i + 1) % pier.length]
    if (onRosa(p) && onRosa(q)) continue
    const l = rails.wall(p, q, deckY, deckY + 1.05)
    for (let s = 6; s < l - 3; s += 12) lampPts.push([p[0] + (q[0] - p[0]) * s / l, p[1] + (q[1] - p[1]) * s / l])
  }
  const lampPost = new CylinderGeometry(.06, .08, 3.4, 8).translate(0, 1.7, 0), lantern = new SphereGeometry(.2, 10, 8).translate(0, 3.55, 0)
  const white = new MeshStandardMaterial({ color: '#f2f1ec', roughness: .6 })
  const lampGlow = new MeshStandardNodeMaterial(); lampGlow.colorNode = vec4(.96, .95, .9, 1); lampGlow.emissiveNode = vec3(1, .86, .62).mul(night.mul(4).add(.03))
  for (const [g, m] of [[lampPost, white], [lantern, lampGlow]] as const) {
    const mesh = new InstancedMesh(g, m, Math.max(1, lampPts.length)); mesh.count = lampPts.length
    lampPts.forEach(([x, z], i) => { dummy.position.set(x, deckY, z); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix) })
    mesh.computeBoundingSphere(); group.add(mesh)
  }
  // Walkway axis: the pier's long direction; kiosks line it on the shore side of the restaurant.
  const pb = obb(pier), ux = Math.sin(pb.yaw), uz = Math.cos(pb.yaw), rb = obb(rosa)
  const shoreSign = Math.sign((pb.cx - rb.cx) * ux + (pb.cz - rb.cz) * uz) || 1
  // Kiosks sit on the pier's axis towards the shore, on the side away from the restaurant.
  const pc = Math.cos(pb.yaw), ps = Math.sin(pb.yaw)
  const ra = (rb.cx - pb.cx) * ps + (rb.cz - pb.cz) * pc, rl = (rb.cx - pb.cx) * pc - (rb.cz - pb.cz) * ps
  const lateral = -(Math.sign(rl) || 1) * Math.max(0, pb.w / 2 - 2.4)
  for (let k = 0; k < 5; k++) {
    const t = ra + shoreSign * (rb.l / 2 + 5 + k * 8), kx = pb.cx + ps * t + pc * lateral, kz = pb.cz + pc * t - ps * lateral
    if (!pointIn([kx, kz], pier)) continue
    frustum(roofM, kx, kz, pb.yaw, 3.4, 3.4, deckY + 2.6, 2.1, 1.7)
    const corner = (u: number, v: number): Point => [kx + u * ps + v * pc, kz + u * pc - v * ps]
    const ring = [corner(-1.4, -1.4), corner(1.4, -1.4), corner(1.4, 1.4), corner(-1.4, 1.4)]
    for (let i = 0; i < 4; i++) sideM.wall(ring[i], ring[(i + 1) % 4], deckY, deckY + 2.6)
  }  // Restaurant: main hall with a mansard roof and dormers, a spire tower and the octagonal pavilion.
  const { cx, cz, l, w, yaw } = rb
  const c = Math.cos(yaw), s = Math.sin(yaw), at = (u: number, v: number): Point => [cx + u * s + v * c, cz + u * c - v * s]
  const seaEnd = -shoreSign
  const hall = { u: -seaEnd * l * .14, l: l * .62, w: w * .78 }
  const corners = [at(hall.u - hall.l / 2, -hall.w / 2), at(hall.u + hall.l / 2, -hall.w / 2), at(hall.u + hall.l / 2, hall.w / 2), at(hall.u - hall.l / 2, hall.w / 2)]
  const y1 = deckY + 3.6, y2 = y1 + 3.2
  for (let i = 0; i < 4; i++) sideM.wall(corners[i], corners[(i + 1) % 4], deckY, y2)
  const [hx, hz] = at(hall.u, 0)
  frustum(roofM, hx, hz, yaw, hall.l + .6, hall.w + .6, y2, 2.6, 1.6)
  // Dormers: small cream boxes with a window on each long slope.
  for (const side of [-1, 1]) for (let k = -2; k <= 2; k++) {
    const [dx, dz] = at(hall.u + k * hall.l / 5.5, side * (hall.w / 2 - .4))
    frustum(roofM, dx, dz, yaw, 1.3, 1.2, y2 + 1.6, .7, .6)
    const r2 = [at(hall.u + k * hall.l / 5.5 - .55, side * (hall.w / 2 - .4) - .5), at(hall.u + k * hall.l / 5.5 + .55, side * (hall.w / 2 - .4) - .5), at(hall.u + k * hall.l / 5.5 + .55, side * (hall.w / 2 - .4) + .5), at(hall.u + k * hall.l / 5.5 - .55, side * (hall.w / 2 - .4) + .5)]
    for (let i = 0; i < 4; i++) sideM.wall(r2[i], r2[(i + 1) % 4], y2 + .6, y2 + 1.6, 0, 1)
  }
  // Square tower with a tall pointed roof near the middle of the hall.
  const [tx, tz] = at(hall.u + seaEnd * hall.l * .18, -hall.w * .2)
  const tr = [at(hall.u + seaEnd * hall.l * .18 - 1.6, -hall.w * .2 - 1.6), at(hall.u + seaEnd * hall.l * .18 + 1.6, -hall.w * .2 - 1.6), at(hall.u + seaEnd * hall.l * .18 + 1.6, -hall.w * .2 + 1.6), at(hall.u + seaEnd * hall.l * .18 - 1.6, -hall.w * .2 + 1.6)]
  for (let i = 0; i < 4; i++) sideM.wall(tr[i], tr[(i + 1) % 4], y2, y2 + 3.2)
  frustum(roofM, tx, tz, yaw, 3.6, 3.6, y2 + 3.2, 4.5, 1.8)
  // Octagonal pavilion at the sea end, two storeys of galleries, a conical roof and a lantern.
  const orad = Math.min(w * .62, 10), [ox, oz] = at(seaEnd * (l / 2 - orad * .6), 0)
  octagon(sideM, roofM, ox, oz, orad, deckY, y2, 3)
  octagon(sideM, roofM, ox, oz, orad * .28, y2 + 3, y2 + 4.2, 1.6)
  octagon(rails, rails, ox, oz, orad + .9, deckY, deckY + 1.05, 0)
  octagon(rails, rails, ox, oz, orad + .9, y1, y1 + 1.05, 0)
  // Gallery railings around the hall at both floors.
  for (const y of [deckY, y1]) for (let i = 0; i < 4; i++) rails.wall(corners[i], corners[(i + 1) % 4], y, y + 1.05)
  group.add(deck.mesh(planks()), rails.mesh(lattice(), false), sideM.mesh(siding()), roofM.mesh(slate()))
  // Timber piles under the restaurant and the deck beyond the rocks.
  const piles: Point[] = []
  const xs = rosa.map(p => p[0]), zs = rosa.map(p => p[1])
  for (let x = Math.min(...xs) - 3; x < Math.max(...xs) + 3; x += 2.6) for (let z = Math.min(...zs) - 3; z < Math.max(...zs) + 3; z += 2.6)
    if (pointIn([x, z], rosa) || Math.hypot(x - ox, z - oz) < orad + 1) piles.push([x, z])
  const pile = new CylinderGeometry(.16, .2, deckY - SEA + 1.2, 7).translate(0, (deckY - SEA + 1.2) / 2 - 1.2, 0)
  const pm = new InstancedMesh(pile, new MeshStandardMaterial({ color: '#2b241d', roughness: .9 }), Math.max(1, piles.length)); pm.count = piles.length
  piles.forEach(([x, z], i) => { dummy.position.set(x, SEA, z); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix(); pm.setMatrixAt(i, dummy.matrix) })
  pm.castShadow = true; pm.computeBoundingSphere(); group.add(pm)
  void groundY
}

/** Builds La Rosa Náutica and the rock jetties (Larcomar lives in larcomar.ts). */
export function buildMalecon(data: { rosa: Point[]; pier: Point[]; jetties: Point[][] } | undefined, groundY: (x: number, z: number) => number) {
  const group = new Group()
  if (!data) return { group }
  if (data.rosa.length > 3 && data.pier.length > 3) {
    const jetty = data.jetties.find(j => j.some(p => pointIn(p, data.pier)) || data.pier.some(p => pointIn(p, j)))
    buildRosaNautica(data.rosa, data.pier, jetty, groundY, group)
  }
  // Other espigones along the Costa Verde: plain rock jetties.
  for (const j of data.jetties) if (!(data.pier.some(p => pointIn(p, j)))) buildRosaNauticaRocks(j, group)
  return { group }
}
function buildRosaNauticaRocks(jetty: Point[], group: Group) {
  const xs = jetty.map(p => p[0]), zs = jetty.map(p => p[1]), rocks: number[][] = [], dummy = new Object3D()
  for (let x = Math.min(...xs); x < Math.max(...xs); x += 1.8) for (let z = Math.min(...zs); z < Math.max(...zs); z += 1.8) {
    const h = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1
    const p: Point = [x + (h - .5) * 1.2, z + ((h * 7) % 1 - .5) * 1.2]
    if (pointIn(p, jetty)) rocks.push([p[0], SEA + .7 + h * 1.3, p[1], .9 + h * 1.1, h * 6.3])
  }
  const g = new IcosahedronGeometry(1, 0), mesh = new InstancedMesh(g, rockMaterial(), Math.max(1, rocks.length)); mesh.count = rocks.length
  rocks.forEach((r, i) => { dummy.position.set(r[0], r[1], r[2]); dummy.rotation.set(r[4] * .3, r[4], 0); dummy.scale.set(r[3], r[3] * .7, r[3]); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix) })
  mesh.castShadow = true; mesh.computeBoundingSphere(); group.add(mesh)
}
