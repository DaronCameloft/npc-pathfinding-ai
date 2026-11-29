import { BufferGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, IcosahedronGeometry, InstancedMesh, MeshStandardNodeMaterial, Object3D, Vector3 } from 'three/webgpu'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { abs, attribute, float, fract, mix, mx_noise_float, normalWorld, positionWorld, smoothstep, step, uv, vec3, vec4 } from 'three/tsl'
import type { Point } from './geography'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any
const p: N = positionWorld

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
  const spots = [[0, .15, 0, 1], [.72, -.05, .2, .72], [-.6, 0, .45, .7], [.15, .1, -.75, .74], [-.35, .45, -.3, .62], [.4, .5, .35, .55]]
  const v = new Vector3(), surface: { p: Vector3, n: Vector3 }[] = []
  for (const [x, y, z, r] of spots) {
    const g = mergeVertices(new IcosahedronGeometry(r * .86, 2))
    const pos = g.getAttribute('position')
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i)
      const n = smoothNoise(v.clone().multiplyScalar(2.3).addScalar(seed * 7)) * .45 + smoothNoise(v.clone().multiplyScalar(5.1).addScalar(seed)) * .18
      v.multiplyScalar(.78 + n)
      if (v.y < 0) v.y *= .6
      pos.setXYZ(i, v.x + x, v.y + y, v.z + z)
      if (i % 2 === 0) surface.push({ p: new Vector3(v.x + x, v.y + y, v.z + z), n: v.clone().normalize() })
    }
    g.computeVertexNormals()
    lobes.push(g.index ? g.toNonIndexed() : g)
  }
  const core = mergeGeometries(lobes)
  const pos = core.getAttribute('position'), ao: number[] = []
  for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); ao.push(Math.min(1, .3 + v.length() * .4 + v.y * .25)) }
  core.setAttribute('_ao', new Float32BufferAttribute(ao, 1))
  // Leaf cards: one quad per surface sample, pushed slightly outwards and randomly rotated.
  const cp: number[] = [], cu: number[] = [], cn: number[] = [], ca: number[] = []
  const t1 = new Vector3(), t2 = new Vector3(), up = new Vector3(0, 1, 0)
  surface.forEach(({ p, n }, k) => {
    const size = .38 + noise3(k, seed, 1) * .22
    const c = p.clone().addScaledVector(n, .12)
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
      cn.push(nn.x, nn.y, nn.z); ca.push(Math.min(1, .45 + q.length() * .35 + q.y * .2))
    }
  })
  const cards = new BufferGeometry()
  cards.setAttribute('position', new Float32BufferAttribute(cp, 3))
  cards.setAttribute('uv', new Float32BufferAttribute(cu, 2))
  cards.setAttribute('normal', new Float32BufferAttribute(cn, 3))
  cards.setAttribute('_ao', new Float32BufferAttribute(ca, 1))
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

function leafMaterial() {
  const m = new MeshStandardNodeMaterial()
  const ao: N = attribute('_ao', 'float')
  const tint = mx_noise_float(p.mul(.05)).mul(.5).add(.5)
  const clumps = mx_noise_float(p.mul(2.8)).mul(.5).add(.5)
  const light = normalWorld.y.mul(.25).add(.75)
  const base = mix(vec3(.07, .14, .04), vec3(.15, .22, .06), tint)
  m.colorNode = vec4(base.mul(clumps.mul(.55).add(.6)).mul(light).mul(ao), 1)
  m.roughnessNode = float(.85)
  return m
}
function cardMaterial() {
  const m = leafMaterial()
  m.side = DoubleSide
  const q: N = uv().sub(.5).mul(2)
  const leaves = mx_noise_float(vec3(uv().mul(5.5), p.x.add(p.z).mul(.37))).mul(.5).add(.5)
  m.opacityNode = step(q.length().mul(.75).add(float(1).sub(leaves).mul(.6)), .78)
  m.alphaTest = .5
  return m
}
function barkMaterial() {
  const m = new MeshStandardNodeMaterial()
  const grain = mx_noise_float(vec3(p.x.mul(9), p.y.mul(1.4), p.z.mul(9))).mul(.5).add(.5)
  m.colorNode = vec4(mix(vec3(.16, .13, .1), vec3(.3, .26, .21), grain), 1)
  m.roughnessNode = float(.95)
  return m
}
function palmTrunkMaterial() {
  const m = new MeshStandardNodeMaterial()
  const rings = smoothstep(.2, .5, abs(fract(p.y.mul(2.6)).sub(.5)))
  const n = mx_noise_float(p.mul(3)).mul(.5).add(.5)
  m.colorNode = vec4(mix(vec3(.24, .2, .15), vec3(.42, .36, .27), rings.mul(.6).add(n.mul(.4))), 1)
  m.roughnessNode = float(.92)
  return m
}
function frondMaterial() {
  const m = new MeshStandardNodeMaterial({ side: DoubleSide })
  const t: N = uv().x, s: N = abs(uv().y)
  const rachis = step(s, .05)
  const leaflet = step(fract(t.mul(34).add(s.mul(2.2))), .62)
  const outline = step(s, float(1).sub(t.mul(.35)))
  const alive = smoothstep(.06, .12, t)
  m.opacityNode = rachis.max(leaflet.mul(outline)).mul(alive)
  m.alphaTest = .5
  const dry = smoothstep(.55, .95, mx_noise_float(p.mul(.9)).mul(.5).add(.5))
  m.colorNode = vec4(mix(mix(vec3(.12, .2, .06), vec3(.22, .29, .1), t), vec3(.36, .3, .16), dry.mul(.6)), 1)
  m.roughnessNode = float(.7)
  return m
}

/** Instanced trees and palms, batched per 128 m block so each block is frustum-culled. */
export function buildVegetation(trees: Point[], palms: Point[], groundY: (x: number, z: number) => number) {
  const group = new Group(), dummy = new Object3D()
  const canopies = [canopy(1), canopy(2), canopy(3)]
  const trunk = new CylinderGeometry(.55, 1, 1, 7).translate(0, .5, 0)
  const palmTrunk = new CylinderGeometry(.75, 1, 1, 8, 6).translate(0, .5, 0)
  const crownGeo = crown()
  const mats = { leaf: leafMaterial(), card: cardMaterial(), bark: barkMaterial(), palm: palmTrunkMaterial(), frond: frondMaterial() }
  type Put = { geo: BufferGeometry, mat: MeshStandardNodeMaterial, m: { x: number, y: number, z: number, s: number[], yaw: number, tilt: number }[] }
  const batches = new Map<string, Put>()
  function put(geo: BufferGeometry, mat: MeshStandardNodeMaterial, x: number, y: number, z: number, s: number[], yaw = 0, tilt = 0) {
    const k = geo.id + '/' + Math.floor(x / 128) + '/' + Math.floor(z / 128)
    let b = batches.get(k); if (!b) batches.set(k, b = { geo, mat, m: [] })
    b.m.push({ x, y, z, s, yaw, tilt })
  }
  trees.forEach(([x, z], i) => {
    const r = noise3(x, z, 1), y = groundY(x, z)
    const h = 4.2 + r * 3.4, spread = 2.4 + r * 1.6 + noise3(x, z, 2) * .8
    put(trunk, mats.bark, x, y, z, [.24 + r * .12, h * .62, .24 + r * .12])
    put(trunk, mats.bark, x, y + h * .45, z, [.1, h * .35, .1], r * 6, .55)
    put(trunk, mats.bark, x, y + h * .5, z, [.09, h * .3, .09], r * 6 + 2.4, -.5)
    const shape = canopies[i % 3], scale = [spread, spread * (.7 + r * .2), spread]
    put(shape.core, mats.leaf, x, y + h * .78, z, scale, r * 6.3)
    put(shape.cards, mats.card, x, y + h * .78, z, scale, r * 6.3)
  })
  palms.forEach(([x, z]) => {
    const r = noise3(x, z, 3), y = groundY(x, z), h = 7 + r * 7
    const lean = (noise3(x, z, 4) - .5) * .12
    put(palmTrunk, mats.palm, x, y, z, [.24 + r * .08, h, .24 + r * .08], r * 6, lean)
    const tx = x + Math.sin(r * 6) * Math.sin(lean) * h, tz = z + Math.cos(r * 6) * Math.sin(lean) * h
    put(crownGeo, mats.frond, tx, y + h, tz, [1, 1, 1].map(v => v * (.85 + r * .35)), r * 9)
  })
  for (const b of batches.values()) {
    const mesh = new InstancedMesh(b.geo, b.mat, b.m.length)
    b.m.forEach((a, i) => {
      dummy.position.set(a.x, a.y, a.z); dummy.rotation.set(a.tilt, a.yaw, 0, 'YXZ'); dummy.scale.set(a.s[0], a.s[1], a.s[2])
      dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix)
    })
    mesh.computeBoundingSphere(); mesh.castShadow = true; mesh.receiveShadow = true
    group.add(mesh)
  }
  return group
}
