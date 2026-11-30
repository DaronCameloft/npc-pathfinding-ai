import { BoxGeometry, CanvasTexture, CircleGeometry, CylinderGeometry, DoubleSide, Group, InstancedBufferAttribute, InstancedMesh, MeshStandardMaterial, MeshStandardNodeMaterial, Object3D, PlaneGeometry, SphereGeometry, SRGBColorSpace } from 'three/webgpu'
import { attribute, float, floor, fract, length, mix, mod, positionWorld, step, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'
import { box, StreetShapes } from './geometry'
import { registerBreakable } from '../physics/debris'
import type { Point } from './geography'
import type { CityIndex, Street } from './city-index'
import { noise2 } from '../render/noise'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any
/** Shared with actors/traffic.ts so lamps and cars obey the same red/green phases. */
export const signalClock: N = uniform(0)
const key = (p: Point) => p[0].toFixed(1) + ',' + p[1].toFixed(1)

/** Traffic-light lenses: per-instance [phase offset, north-south flag, lamp 0 red · 1 amber · 2 green]. */
function lensMaterial() {
  const m = new MeshStandardNodeMaterial()
  const s: N = attribute('_sig', 'vec3')
  const t: N = signalClock.add(s.x)
  const redForNS: N = step(mod(floor(t.div(16)), 2), .5)            // 1 during even cycles
  const red: N = mix(float(1).sub(redForNS), redForNS, s.y)         // this approach is red?
  const amber: N = float(1).sub(red).mul(step(13, mod(t, 16)))
  const green: N = float(1).sub(red).sub(amber)
  const on: N = mix(mix(red, amber, step(.5, s.z)), green, step(1.5, s.z))
  const tint: N = mix(mix(vec3(1, .08, .05), vec3(1, .62, .05), step(.5, s.z)), vec3(.1, 1, .45), step(1.5, s.z))
  m.colorNode = vec4(tint.mul(on.mul(.7).add(.08)), 1)
  m.emissiveNode = tint.mul(on).mul(3.2)
  m.roughnessNode = float(.25)
  return m
}
/** Blue Miraflores street-name plates; per-instance row of the names atlas. */
function plateMaterial(atlas: CanvasTexture, rows: number) {
  const m = new MeshStandardNodeMaterial({ side: DoubleSide })
  const r: N = attribute('_row', 'float')
  const letters: N = texture(atlas, vec2(uv().x, float(1).sub(r.add(1).sub(uv().y).div(rows)))).a
  const border = step(uv().x, .03).max(step(.97, uv().x)).max(step(uv().y, .08)).max(step(.92, uv().y))
  m.colorNode = vec4(mix(vec3(.05, .17, .42), vec3(.95, .95, .92), letters.max(border)), 1)
  m.roughnessNode = float(.4)
  return m
}
/** Yellow-and-black speed bumps ("rompemuelles"), stripes across the road. */
function bumpMaterial() {
  const m = new MeshStandardNodeMaterial()
  const stripe = step(.5, fract(uv().x.mul(6)))
  const wear = noise2(positionWorld.xz, 2, 1).mul(.25).add(.75)
  m.colorNode = vec4(mix(vec3(.08, .08, .08), vec3(.82, .62, .08), stripe).mul(wear), 1)
  m.roughnessNode = float(.7)
  return m
}
/** Manhole covers ("buzones"): ribbed cast iron. */
function manholeMaterial() {
  const m = new MeshStandardNodeMaterial({ polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 })
  const d: N = length(uv().sub(.5)).mul(2)
  const ribs = step(.5, fract(uv().x.mul(9).add(uv().y.mul(9))))
  m.colorNode = vec4(vec3(.12, .12, .12).mul(ribs.mul(.25).add(.8)).mul(step(d, .92).mul(.3).add(.7)), 1)
  m.roughnessNode = float(.6); m.metalnessNode = float(.5)
  return m
}

function namesAtlas(names: string[]) {
  const rows = names.length, c = document.createElement('canvas'); c.width = 512; c.height = Math.max(64, rows * 64)
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'
  names.forEach((n, i) => { g.font = '700 34px Arial, sans-serif'; g.fillText(n.toUpperCase(), 256, i * 64 + 33, 470) })
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 4
  return t
}

export function buildStreetProps(index: CityIndex, groundY: (x: number, z: number) => number) {
  const group = new Group(), shapes = new StreetShapes(), dummy = new Object3D()
  const metal = new MeshStandardMaterial({ color: '#ffffff', roughness: .5, metalness: .5 })
  const plain = new MeshStandardMaterial({ color: '#ffffff', roughness: .8 })
  const glass = new MeshStandardMaterial({ color: '#9fb4b8', roughness: .08, metalness: .2, transparent: true, opacity: .35 })
  const pole = new CylinderGeometry(1, 1, 1, 8)
  const drive = index.roads.filter(r => r.drive)
  // Junction nodes and the directions of the streets arriving at them.
  const nodes = new Map<string, { p: Point; arms: { ux: number; uz: number; road: Street; forward: boolean }[]; reach: number }>()
  /** (ux, uz) is the direction of travel arriving at p from q; forward = along the way's drawing order. */
  const arm = (p: Point, q: Point, road: Street, forward: boolean) => {
    const k = key(p); let n = nodes.get(k)
    if (!n) nodes.set(k, n = { p, arms: [], reach: 0 })
    const dx = p[0] - q[0], dz = p[1] - q[1], l = Math.hypot(dx, dz) || 1
    n.arms.push({ ux: dx / l, uz: dz / l, road, forward }); n.reach = Math.max(n.reach, road.width / 2)
  }
  for (const r of drive) r.points.forEach((p, i) => { if (i > 0) arm(p, r.points[i - 1], r, true); if (i < r.points.length - 1) arm(p, r.points[i + 1], r, false) })
  const junctions = [...nodes.values()].filter(n => n.arms.length >= 3)

  // --- Traffic lights at OSM-signalled junctions ----------------------------------------------
  const lenses: { x: number; y: number; z: number; yaw: number; sig: number[] }[] = []
  for (const n of junctions) {
    const s = (index.signals ?? []).find(([sx, sz]) => Math.hypot(sx - n.p[0], sz - n.p[1]) < 18)
    if (!s) continue
    const phase = (s[0] * 7 + s[1] * 3) % 23
    for (const a of n.arms) {
      if (a.road.oneWay && !a.forward) continue
      // Before the junction on the arriving traffic's right-hand kerb (right of (ux, uz) is (-uz, ux)).
      const back = n.reach + 2.2, side = a.road.width / 2 + .7
      const x = n.p[0] - a.ux * back - a.uz * side, z = n.p[1] - a.uz * back + a.ux * side, y = groundY(x, z)
      const ns = Math.abs(a.uz) > Math.abs(a.ux) ? 1 : 0
      shapes.put(pole, metal, x, y + 1.9, z, .07, 3.8, .07, '#4a4f52')
      // The head faces the oncoming cars (towards -u).
      const yaw = Math.atan2(-a.ux, -a.uz)
      shapes.put(box, plain, x, y + 3.35, z, .34, .98, .26, '#1b1d1e', yaw)
      for (let k = 0; k < 3; k++) lenses.push({ x: x - a.ux * .15, y: y + 3.68 - k * .31, z: z - a.uz * .15, yaw, sig: [phase, ns, k] })
    }
  }
  if (lenses.length) {
    const g = new SphereGeometry(.105, 10, 8)
    const mesh = new InstancedMesh(g, lensMaterial(), lenses.length)
    const sig = new Float32Array(lenses.length * 3)
    lenses.forEach((l, i) => { dummy.position.set(l.x, l.y, l.z); dummy.rotation.set(0, l.yaw, 0); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix); sig.set(l.sig, i * 3) })
    g.setAttribute('_sig', new InstancedBufferAttribute(sig, 3))
    mesh.computeBoundingSphere(); group.add(mesh)
  }

  // --- Street-name plates at named junctions ---------------------------------------------------
  const counts = new Map<string, number>()
  for (const n of junctions) for (const a of n.arms) if (a.road.name) counts.set(a.road.name, (counts.get(a.road.name) ?? 0) + 1)
  const names = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 96).map(([n]) => n)
  const rowOf = new Map(names.map((n, i) => [n, i]))
  const plates: { x: number; y: number; z: number; yaw: number; row: number }[] = []
  for (const n of junctions) {
    const named = [...new Map(n.arms.filter(a => rowOf.has(a.road.name!)).map(a => [a.road.name!, a])).values()].slice(0, 2)
    if (!named.length) continue
    const a0 = named[0], off = n.reach + 2.4
    const x = n.p[0] + (a0.ux + a0.uz) * off * .72, z = n.p[1] + (a0.uz - a0.ux) * off * .72, y = groundY(x, z)
    shapes.put(pole, metal, x, y + 1.45, z, .045, 2.9, .045, '#2d3134')
    named.forEach((a, i) => plates.push({ x, y: y + 2.75 - i * .3, z, yaw: Math.atan2(-a.uz, a.ux), row: rowOf.get(a.road.name!)! }))
  }
  if (plates.length && typeof document !== 'undefined') {
    const g = new PlaneGeometry(1.15, .26), rows = new Float32Array(plates.length)
    const mesh = new InstancedMesh(g, plateMaterial(namesAtlas(names), names.length), plates.length)
    plates.forEach((p, i) => { dummy.position.set(p.x, p.y, p.z); dummy.rotation.set(0, p.yaw, 0); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix); rows[i] = p.row })
    g.setAttribute('_row', new InstancedBufferAttribute(rows, 1))
    mesh.computeBoundingSphere(); group.add(mesh)
  }

  // --- Along streets: bus stops on avenues, speed bumps on residential blocks, manholes, bins ---
  const bumps = new StreetShapes(), covers = new StreetShapes()
  const bumpMat = bumpMaterial(), coverMat = manholeMaterial()
  const flat = new PlaneGeometry(1, 1), disc = new CircleGeometry(.5, 16)
  const hashed = (n: number) => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s) }
  for (const r of drive) {
    const half = r.width / 2, avenue = /^(trunk|primary|secondary)/.test(r.kind)
    let travelled = 0, nextStop = 120 + hashed(r.id ?? 1) * 120, nextCover = 15, nextBin = 30
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1], b = r.points[i], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz)
      if (len < 1) continue
      const ux = dx / len, uz = dz / len, yaw = Math.atan2(ux, uz)
      const P = (t: number, side: number): Point => [a[0] + ux * t + uz * side, a[1] + uz * t - ux * side]
      const inner = (t: number) => t > 9 && t < len - 9
      if (avenue) while (nextStop < travelled + len) {
        const t = nextStop - travelled
        if (inner(t)) {
          // Paradero: shelter roof, glass back panel, bench and route sign on the right kerb.
          const [x, z] = P(t, -(half + r.sidewalk * .62)), y = groundY(x, z)
          shapes.put(box, metal, x, y + 2.5, z, .1, .08, 3.4, '#d9dcd9', yaw)
          shapes.put(box, plain, x - uz * .1, y + 2.58, z + ux * .1, 1.5, .06, 3.6, '#2a5e8c', yaw)
          shapes.put(box, glass, x - uz * .62, y + 1.3, z + ux * .62, .03, 2.3, 3.2, '#ffffff', yaw)
          for (const e of [-1.6, 1.6]) shapes.put(pole, metal, x + ux * e - uz * .62, y + 1.25, z + uz * e + ux * .62, .05, 2.5, .05, '#9aa0a3')
          shapes.put(box, plain, x - uz * .35, y + .45, z + ux * .35, .4, .08, 2.4, '#5d6062', yaw)
          shapes.put(pole, metal, x + ux * 2.4, y + 1.4, z + uz * 2.4, .035, 2.8, .035, '#8f9599')
          shapes.put(box, plain, x + ux * 2.4, y + 2.7, z + uz * 2.4, .04, .55, .45, '#f1c232', yaw)
        }
        nextStop += 300 + hashed(nextStop) * 150
      }
      while (nextCover < travelled + len) {
        const t = nextCover - travelled
        if (inner(t) && hashed(nextCover + i) < .5) { const [x, z] = P(t, (hashed(nextCover) - .5) * half), y = groundY(x, z); covers.put(disc, coverMat, x, y + .022, z, .8, .8, 1, '#ffffff', 0, 0, -Math.PI / 2) }
        nextCover += 38
      }
      if (!avenue) while (nextBin < travelled + len) {
        const t = nextBin - travelled
        if (inner(t) && hashed(nextBin * 3) < .45) { const [x, z] = P(t, half + .6), y = groundY(x, z); registerBreakable('bin', x, y, z, 0, .9, [shapes.put(box, plain, x, y + .45, z, .45, .9, .45, '#2f6b39'), shapes.put(box, plain, x, y + .92, z, .5, .05, .5, '#244f2b')]) }
        nextBin += 65
      }
      // Speed bump mid-block on longer residential segments.
      if (r.kind === 'residential' && len > 55 && hashed(i + (r.id ?? 0)) < .4) {
        const [x, z] = P(len / 2, 0), y = groundY(x, z)
        bumps.put(flat, bumpMat, x, y + .045, z, r.width * .96, .6, 1, '#ffffff', yaw, 0, -Math.PI / 2)
      }
      travelled += len
    }
  }
  shapes.finish(group); bumps.finish(group); covers.finish(group)
  group.traverse(o => { if ((o as InstancedMesh).material === coverMat || (o as InstancedMesh).material === bumpMat) o.castShadow = false })
  return { group }
}
