import { BufferGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, MeshStandardNodeMaterial, Object3D, Vector3 } from 'three/webgpu'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { abs, attribute, cameraPosition, cos, float, fract, mix, normalWorld, positionWorld, sin, smoothstep, step, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'
import { noise2 } from '../render/noise'
import type { Point } from './geography'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any
const p: N = positionWorld
/** Foliage dissolves within ~2 m of the camera so leaves never fill the screen. */
const nearFade: N = smoothstep(1.2, 2.6, cameraPosition.sub(positionWorld).length())

function noise3(x: number, y: number, z: number) {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453
  return s - Math.floor(s)
}
function smoothNoise(v: Vector3) {
  // Value noise with trilinear blend; cheap and deterministic for building geometry.
  const fx = Math.floor(v.x), fy = Math.floor(v.y), fz = Math.floor(v.z)
  const tx = v.x - fx, ty = v.y - fy, tz = v.z - fz
  const s = (t: number) => t * t * (3 - 2 * t)
  let sum = 0
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) {
    const w = (i ? s(tx) : 1 - s(tx)) * (j ? s(ty) : 1 - s(ty)) * (k ? s(tz) : 1 - s(tz))
    sum += w * noise3(fx + i, fy + j, fz + k)
  }
  return sum
}

/**
 * Canopy = a dense inner core (smooth lumpy lobes, `_ao` darkens the inside) plus a shell of
 * alpha-tested leaf cards that breaks the silhouette.
 */
function canopy(seed: number) {
  const lobes: BufferGeometry[] = []
  const spots = [[0, .15, 0, 1], [.7, -.02, .25, .75], [-.62, .05, .4, .72], [.05, .25, -.72, .76]]
  const v = new Vector3(), surface: { p: Vector3, n: Vector3 }[] = []
  for (const [x, y, z, r] of spots) {
    const g = mergeVertices(new IcosahedronGeometry(r * .74, 1))
    const pos = g.getAttribute('position')
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i)
      const n = smoothNoise(v.clone().multiplyScalar(2.3).addScalar(seed * 7)) * .45 + smoothNoise(v.clone().multiplyScalar(5.1).addScalar(seed)) * .18
      v.multiplyScalar(.78 + n)
      if (v.y < 0) v.y *= .6
      pos.setXYZ(i, v.x + x, v.y + y, v.z + z)
      surface.push({ p: new Vector3(v.x + x, v.y + y, v.z + z), n: v.clone().normalize() })
    }
    g.computeVertexNormals()
    lobes.push(g.index ? g.toNonIndexed() : g)
  }
  const core = mergeGeometries(lobes)
  const pos = core.getAttribute('position'), ao: number[] = []
  for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); ao.push(Math.min(1, .3 + v.length() * .4 + v.y * .25)) }
  core.setAttribute('_ao', new Float32BufferAttribute(ao, 1))
  // Leaf cards: one quad per surface sample, pushed slightly outwards and randomly rotated.
  const cp: number[] = [], cu: number[] = [], cn: number[] = [], ca: number[] = [], cr: number[] = []
  const t1 = new Vector3(), t2 = new Vector3(), up = new Vector3(0, 1, 0)
  // Two smaller cards per surface sample: finer foliage and a ragged silhouette.
  surface.flatMap((s, k) => [{ ...s, k, lift: .1 }, { p: s.p.clone().multiplyScalar(.93), n: s.n, k: k + 977, lift: .02 }]).forEach(({ p, n, k, lift }) => {
    const size = .27 + noise3(k, seed, 1) * .14
    const c = p.clone().addScaledVector(n, lift)
    t1.crossVectors(n, Math.abs(n.y) > .9 ? new Vector3(1, 0, 0) : up).normalize()
    t2.crossVectors(n, t1).normalize()
    const a = noise3(k, seed, 2) * Math.PI
    const ax = t1.clone().multiplyScalar(Math.cos(a)).addScaledVector(t2, Math.sin(a)).multiplyScalar(size)
    const ay = t1.clone().multiplyScalar(-Math.sin(a)).addScaledVector(t2, Math.cos(a)).multiplyScalar(size)
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]
    for (const [i, j] of corners) {
      const q = c.clone().addScaledVector(ax, i).addScaledVector(ay, j)
      cp.push(q.x, q.y, q.z); cu.push((i + 1) / 2, (j + 1) / 2)
      const nn = n.clone().addScaledVector(q.clone().sub(c), .6).normalize()
      cn.push(nn.x, nn.y, nn.z); ca.push(Math.min(1, .45 + q.length() * .35 + q.y * .2)); cr.push(noise3(k, seed, 3))
    }
  })
  const cards = new BufferGeometry()
  cards.setAttribute('position', new Float32BufferAttribute(cp, 3))
  cards.setAttribute('uv', new Float32BufferAttribute(cu, 2))
  cards.setAttribute('normal', new Float32BufferAttribute(cn, 3))
  cards.setAttribute('_ao', new Float32BufferAttribute(ca, 1))
  cards.setAttribute('_rnd', new Float32BufferAttribute(cr, 1))
  return { core, cards }
}
/** Feather frond strip: `uv.x` along the rachis, `uv.y` across (-1..1). */
function crown() {
  const fronds: BufferGeometry[] = []
  const count = 18, segs = 9
  for (let f = 0; f < count; f++) {
    const yaw = f / count * Math.PI * 2 + noise3(f, 1, 2) * .4
    const pitch = (f % 3 === 0 ? .55 : f % 3 === 1 ? .15 : -.2) + noise3(f, 3, 4) * .2
    const L = 3.6 + noise3(f, 5, 6) * 1.2, W = .95
    const pos: number[] = [], uvs: number[] = [], idx: number[] = []
    for (let i = 0; i <= segs; i++) {
      const t = i / segs, reach = t * L
      const y = Math.sin(pitch) * reach - .55 * reach * reach / L
      const r = Math.cos(pitch) * reach
      const w = W * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.08)), .6)
      for (const side of [-1, 1]) {
        const lx = r, lz = side * w, ly = y - Math.abs(side * w) * .25
        pos.push(lx * Math.cos(yaw) - lz * Math.sin(yaw), ly, lx * Math.sin(yaw) + lz * Math.cos(yaw))
        uvs.push(t, side)
      }
      if (i) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2) }
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(pos, 3))
    g.setAttribute('uv', new Float32BufferAttribute(uvs, 2))
    g.setIndex(idx); g.computeVertexNormals()
    fronds.push(g)
  }
  return mergeGeometries(fronds)
}

/**
 * Per-tree look from the `_tree` instance attribute: x = green variant (dark ficus → yellow-green tipa),
 * y = bloom amount, z = bloom hue (0 jacaranda lilac, .5 coral tree red, 1 yellow), w = brightness.
 */
function foliageColor(leafHash: N, ao: N) {
  const tree: N = attribute('_tree', 'vec4')
  const tint = noise2(p.xz.add(p.y), .05, 0)
  const dark = mix(vec3(.028, .075, .016), vec3(.07, .16, .03), tint)
  const yellow = vec3(.2, .3, .045)
  const green = mix(dark, yellow, tree.x.mul(leafHash.mul(.4).add(.8)))
  const bloomC = mix(mix(vec3(.3, .2, .58), vec3(.62, .07, .035), step(.25, tree.z)), vec3(.78, .6, .05), step(.75, tree.z))
  const blooming = step(leafHash, tree.y)
  const lit = normalWorld.y.mul(.3).add(.78)
  return mix(green, bloomC, blooming).mul(tree.w).mul(lit).mul(ao.mul(.55).add(.45))
}
function leafMaterial() {
  const m = new MeshStandardNodeMaterial()
  const clumps = noise2(vec2(p.x.add(p.y.mul(.7)), p.z.sub(p.y.mul(.5))), 2.8, 2)
  const tree: N = attribute('_tree', 'vec4')
  // The inner core blooms less than the outer leaves.
  const color: N = foliageColor(clumps.add(tree.y.mul(.35)).min(1), attribute('_ao', 'float')).mul(clumps.mul(.35).add(.7))
  m.colorNode = vec4(color, 1)
  m.emissiveNode = color.mul(foliageDay.mul(.18))
  m.roughnessNode = float(.85)
  m.opacityNode = nearFade; m.alphaTest = .5
  return m
}
function cardMaterial() {
  const m = new MeshStandardNodeMaterial({ side: DoubleSide })
  // 7×7 small elliptical leaves per card, each with its own angle, size and tint. Further away the
  // leaves would shimmer, so each card turns into a ragged clump with its own shade (dappled crown).
  const g: N = uv().mul(7), cell: N = g.floor(), f: N = g.fract().sub(.5)
  const h1: N = fract(sin(cell.x.mul(127.1).add(cell.y.mul(311.7))).mul(43758.5453))
  const h2: N = fract(sin(cell.x.mul(269.5).add(cell.y.mul(183.3))).mul(43758.5453))
  const a: N = h1.mul(6.283), ca = cos(a), sa = sin(a)
  const lx: N = f.x.mul(ca).sub(f.y.mul(sa)), ly: N = f.x.mul(sa).add(f.y.mul(ca))
  const leaf: N = lx.div(.46).pow(2).add(ly.div(h2.mul(.1).add(.2)).pow(2))
  const round: N = uv().sub(.5).length()
  const far: N = smoothstep(14, 40, cameraPosition.sub(positionWorld).length())
  const rnd: N = attribute('_rnd', 'float')
  // Far mask: 3×3 ragged leaf clusters per card.
  const cg: N = uv().mul(3), cf: N = cg.fract().sub(.5)
  const cr: N = fract(sin(cg.floor().x.mul(91.3).add(cg.floor().y.mul(47.9)).add(rnd.mul(13))).mul(43758.5453))
  const clump: N = step(cf.length(), noise2(uv().mul(4).add(rnd.mul(7)), 1, 1).mul(.22).add(.26).add(cr.mul(.1))).mul(step(round, .5))
  const mask: N = mix(step(leaf, float(1)).mul(step(round, .52)), clump, far)
  m.opacityNode = mask.mul(nearFade)
  m.alphaTest = .5
  const vein = float(1).sub(step(lx.abs(), .025).mul(.18).mul(float(1).sub(far)))
  const shade: N = mix(h2.mul(.3).add(.84), cr.mul(.3).add(.75).mul(cf.length().mul(-.8).add(1.12)), far)
  const color: N = foliageColor(mix(h2, cr, far), attribute('_ao', 'float')).mul(shade).mul(vein)
  m.colorNode = vec4(color, 1)
  // Light through the leaves keeps the shaded underside green instead of black.
  m.emissiveNode = color.mul(foliageDay.mul(.22))
  m.roughnessNode = float(.72)
  return m
}
function barkMaterial() {
  const m = new MeshStandardNodeMaterial()
  const grain = noise2(vec2(p.x.add(p.z), p.y.mul(.155)), 9, 2)
  m.colorNode = vec4(mix(vec3(.16, .13, .1), vec3(.3, .26, .21), grain), 1)
  m.roughnessNode = float(.95)
  return m
}
function palmTrunkMaterial() {
  const m = new MeshStandardNodeMaterial()
  const rings = smoothstep(.2, .5, abs(fract(p.y.mul(2.6)).sub(.5)))
  const n = noise2(vec2(p.x.add(p.z), p.y), 3, 1)
  m.colorNode = vec4(mix(vec3(.24, .2, .15), vec3(.42, .36, .27), rings.mul(.6).add(n.mul(.4))), 1)
  m.roughnessNode = float(.92)
  return m
}
/** Daylight in [0,1] (set by the city view) for the leaves' transmitted light. */
export const foliageDay: N = uniform(1)
function frondMaterial() {
  const m = new MeshStandardNodeMaterial({ side: DoubleSide })
  const t: N = uv().x, s: N = abs(uv().y)
  const rachis = step(s, .05)
  const leaflet = step(fract(t.mul(34).add(s.mul(2.2))), .62)
  const outline = step(s, float(1).sub(t.mul(.35)))
  const alive = smoothstep(.06, .12, t)
  m.opacityNode = rachis.max(leaflet.mul(outline)).mul(alive).mul(nearFade)
  m.alphaTest = .5
  const dry = smoothstep(.55, .95, noise2(p.xz, .9, 0))
  const frond = mix(mix(vec3(.06, .16, .03), vec3(.17, .28, .06), t), vec3(.36, .29, .13), dry.mul(.5))
  m.colorNode = vec4(frond, 1)
  m.emissiveNode = frond.mul(foliageDay.mul(.2))
  m.roughnessNode = float(.7)
  return m
}

/** Instanced trees and palms, batched per 400 m region so each region is frustum-culled. */
export function buildVegetation(trees: Point[], palms: Point[], groundY: (x: number, z: number) => number, parkTrees: Point[] = []) {
  const group = new Group(), dummy = new Object3D()
  const canopies = [canopy(1), canopy(2), canopy(3)]
  const near = new Set<BufferGeometry>(canopies.map(c => c.cards))
  const trunk = new CylinderGeometry(.55, 1, 1, 7).translate(0, .5, 0)
  const palmTrunk = new CylinderGeometry(.75, 1, 1, 8, 6).translate(0, .5, 0)
  const crownGeo = crown()
  const mats = { leaf: leafMaterial(), card: cardMaterial(), bark: barkMaterial(), palm: palmTrunkMaterial(), frond: frondMaterial() }
  type Look = [number, number, number, number]
  type Put = { geo: BufferGeometry, mat: MeshStandardNodeMaterial, m: { x: number, y: number, z: number, s: number[], yaw: number, tilt: number, look?: Look }[] }
  const foliage = new Set<BufferGeometry>([...canopies.map(c => c.core), ...canopies.map(c => c.cards)])
  /** Lima's street and park trees: mostly ficus, some tipas, and jacarandas and coral trees in bloom (late spring). */
  function species(x: number, z: number, park: boolean): Look {
    const r = noise3(x, z, 11), v = noise3(x, z, 12), light = .9 + noise3(x, z, 13) * .22
    if (r < (park ? .09 : .11)) return [.3, .5, 0, light]
    if (r < (park ? .12 : .125)) return [.3, .22, .5, light]
    if (r < (park ? .15 : .15)) return [.6, .32, 1, light]
    if (r < .32) return [.75 + v * .25, 0, 0, light]
    return [v * .3, 0, 0, light]
  }
  const batches = new Map<string, Put>()
  // Leaf cards live in small 200 m regions shown only near the camera; everything else in 400 m regions.
  function put(geo: BufferGeometry, mat: MeshStandardNodeMaterial, x: number, y: number, z: number, s: number[], yaw = 0, tilt = 0, look?: Look) {
    const size = near.has(geo) ? 200 : 400
    const k = geo.id + '/' + Math.floor(x / size) + '/' + Math.floor(z / size)
    let b = batches.get(k); if (!b) batches.set(k, b = { geo, mat, m: [] })
    b.m.push({ x, y, z, s, yaw, tilt, look })
  }
  trees.forEach(([x, z], i) => {
    const r = noise3(x, z, 1), y = groundY(x, z)
    const h = 5.5 + r * 3.5, spread = 2.9 + r * 1.8 + noise3(x, z, 2) * .9
    put(trunk, mats.bark, x, y, z, [.24 + r * .12, h * .62, .24 + r * .12])
    put(trunk, mats.bark, x, y + h * .45, z, [.1, h * .35, .1], r * 6, .55)
    put(trunk, mats.bark, x, y + h * .5, z, [.09, h * .3, .09], r * 6 + 2.4, -.5)
    const shape = canopies[i % 3], scale = [spread, spread * (.7 + r * .2), spread], look = species(x, z, false)
    put(shape.core, mats.leaf, x, y + h * .78, z, scale, r * 6.3, 0, look)
    put(shape.cards, mats.card, x, y + h * .78, z, scale, r * 6.3, 0, look)
  })
  // Park trees: big ficus domes (Kennedy, Malecón) with heavy trunks and spreading limbs; some tall palms.
  const tallPalms: Point[] = []
  parkTrees.forEach(([x, z], i) => {
    const r = noise3(x, z, 5), y = groundY(x, z)
    if (r < .2) { tallPalms.push([x, z]); return }
    const h = 9.5 + r * 5.5, spread = 5.2 + noise3(x, z, 6) * 2.6, trunkR = .38 + r * .22
    put(trunk, mats.bark, x, y, z, [trunkR, h * .5, trunkR])
    for (let k = 0; k < 3; k++) put(trunk, mats.bark, x, y + h * .38, z, [trunkR * .5, h * .38, trunkR * .5], r * 6 + k * 2.1, .62 + noise3(x, z, k) * .2)
    const shape = canopies[i % 3], scale = [spread, spread * (.62 + r * .12), spread], look = species(x, z, true)
    put(shape.core, mats.leaf, x, y + h * .74, z, scale, r * 6.3, 0, look)
    put(shape.cards, mats.card, x, y + h * .74, z, scale, r * 6.3, 0, look)
  })
  ;[...palms, ...tallPalms].forEach(([x, z], i) => {
    const r = noise3(x, z, 3), y = groundY(x, z), h = (i >= palms.length ? 12 : 7) + r * 7
    const lean = (noise3(x, z, 4) - .5) * .12
    put(palmTrunk, mats.palm, x, y, z, [.24 + r * .08, h, .24 + r * .08], r * 6, lean)
    const tx = x + Math.sin(r * 6) * Math.sin(lean) * h, tz = z + Math.cos(r * 6) * Math.sin(lean) * h
    put(crownGeo, mats.frond, tx, y + h, tz, [1, 1, 1].map(v => v * (.85 + r * .35)), r * 9)
  })
  const lod: { mesh: InstancedMesh, x: number, z: number }[] = []
  for (const b of batches.values()) {
    let geo = b.geo
    if (foliage.has(geo)) {
      // Each batch gets its own geometry so the per-tree look can live in an instanced attribute.
      geo = b.geo.clone()
      geo.setAttribute('_tree', new InstancedBufferAttribute(new Float32Array(b.m.flatMap(a => a.look ?? [0, 0, 0, 1])), 4))
    }
    const mesh = new InstancedMesh(geo, b.mat, b.m.length)
    if (near.has(b.geo)) lod.push({ mesh, x: (Math.floor(b.m[0].x / 200) + .5) * 200, z: (Math.floor(b.m[0].z / 200) + .5) * 200 })
    b.m.forEach((a, i) => {
      dummy.position.set(a.x, a.y, a.z); dummy.rotation.set(a.tilt, a.yaw, 0, 'YXZ'); dummy.scale.set(a.s[0], a.s[1], a.s[2])
      dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix)
    })
    mesh.computeBoundingSphere(); mesh.castShadow = true; mesh.receiveShadow = true
    group.add(mesh)
  }
  return {
    group,
    /** Leaf cards only within ~260 m; beyond that the lumpy cores carry the silhouette. */
    update(camera: Vector3, reach = 260) { for (const l of lod) l.mesh.visible = Math.hypot(camera.x - l.x, camera.z - l.z) < reach + 141 },
  }
}
