import { BufferGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, MeshStandardNodeMaterial, SphereGeometry } from 'three/webgpu'
import { float, fract, mix, positionWorld, step, uv, vec3, vec4 } from 'three/tsl'
import { box, StreetShapes } from './geometry'
import { registerBreakable } from '../physics/debris'
import type { Point } from './geography'
import type { CityIndex } from './city-index'
import { noise2 } from '../render/noise'
import { surfaceNight } from '../render/surfaces'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any

function pointIn([x, z]: Point, ring: Point[]) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i], [c, d] = ring[j]
    if ((b > z) !== (d > z) && x < (c - a) * (z - b) / (d - b) + a) hit = !hit
  }
  return hit
}

/** Low black iron railing: alpha-tested bars and two rails, uv.x in metres along, uv.y in metres up. */
function railingMaterial() {
  const m = new MeshStandardNodeMaterial({ side: DoubleSide })
  const u: N = uv().x, v: N = uv().y
  const bars = step(fract(u.mul(7.5)), .16)
  const rails = step(v, .05).max(step(.46, v).mul(step(v, .52))).max(step(.6, v))
  m.opacityNode = bars.max(rails).mul(step(v, .62))
  m.alphaTest = .5
  m.colorNode = vec4(.05, .055, .05, 1)
  m.roughnessNode = float(.5); m.metalnessNode = float(.6)
  return m
}
/**
 * Flower beds planted in blocks of one or two colours, like Kennedy's begonias and the Malecón's
 * magenta, lilac, white and lime patterns.
 */
function flowerMaterial() {
  const m = new MeshStandardNodeMaterial()
  const p: N = positionWorld
  const leaves = noise2(p.xz, 3, 2)
  const bloom = noise2(p.xz, 7, 3), block = noise2(p.xz, .18, 0), pick = noise2(p.xz.add(17), 1.3, 1)
  const palette = (k: N): N => mix(mix(mix(vec3(.72, .015, .03), vec3(.75, .04, .34), step(.3, k)), vec3(.34, .07, .62), step(.5, k)),
    mix(vec3(.9, .88, .84), vec3(.92, .62, .02), step(.85, k)), step(.68, k))
  const petal = mix(palette(block), palette(fract(block.add(.37))), step(.7, pick))
  const c = mix(vec3(.04, .13, .025).mul(leaves.mul(.6).add(.7)), petal, step(.42, bloom))
  m.colorNode = vec4(c, 1)
  m.roughnessNode = float(.8)
  return m
}

/** Vertical strip (railing) or raised bed along a segment side, with metre uvs. */
class Strips {
  pos: number[] = []; uvs: number[] = []
  quad(a: number[], b: number[], c: number[], d: number[], ua: number[], ub: number[], uc: number[], ud: number[]) {
    for (const [p, t] of [[a, ua], [b, ub], [c, uc], [a, ua], [c, uc], [d, ud]] as const) { this.pos.push(...p); this.uvs.push(...t) }
  }
  mesh(material: MeshStandardNodeMaterial) {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3))
    g.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2))
    g.computeVertexNormals(); g.computeBoundingSphere()
    const mesh = new Mesh(g, material); mesh.castShadow = true; mesh.receiveShadow = true
    return mesh
  }
}

/**
 * Park dressing following Parque Kennedy: benches of pink granite with wooden seats at their OSM
 * positions (facing the path), globe lamps along the paths, green bins, low iron railings and
 * flower beds at the lawn edges.
 */
export function buildParks(index: CityIndex, groundY: (x: number, z: number) => number, keep: (p: readonly number[]) => boolean = () => true) {
  const group = new Group(), shapes = new StreetShapes()
  const plain = new MeshStandardMaterial({ color: '#ffffff', roughness: .8 })
  const iron = new MeshStandardMaterial({ color: '#141615', roughness: .45, metalness: .6 })
  const globe = new MeshStandardNodeMaterial({ roughness: .2 })
  globe.colorNode = vec4(.92, .92, .9, 1)
  globe.emissiveNode = vec3(1, .9, .74).mul((surfaceNight as N).mul(4).add(.03))
  const pole = new CylinderGeometry(.75, 1, 1, 8), ball = new SphereGeometry(1, 14, 10)
  const lamps: Point[] = []
  const inPark = (p: Point) => index.parks.some(r => pointIn(p, r))

  for (const [x, z, yaw] of index.benches ?? []) {
    const y = groundY(x, z), c = Math.cos(yaw), s = Math.sin(yaw)
    for (const side of [-.78, .78]) shapes.put(box, plain, x + c * side, y + .23, z - s * side, .42, .46, .48, '#b98f84', yaw)
    shapes.put(box, plain, x, y + .5, z, 1.95, .07, .46, '#7a5536', yaw)
  }
  for (const [x, z] of index.bins ?? []) {
    const y = groundY(x, z)
    registerBreakable('bin', x, y, z, 0, .9, [shapes.put(box, plain, x, y + .42, z, .46, .84, .46, '#5c7f2c'), shapes.put(box, plain, x, y + .86, z, .5, .06, .5, '#3f5a1d')])
  }
  function lamp(x: number, z: number) {
    if (!keep([x, z])) return
    const y = groundY(x, z)
    lamps.push([x, z])
    registerBreakable('globe', x, y, z, 0, 3.9, [shapes.put(pole, iron, x, y + .25, z, .14, .5, .14, '#ffffff'),
      shapes.put(pole, iron, x, y + 2.1, z, .06, 3.6, .06, '#ffffff'), shapes.put(ball, globe, x, y + 4.1, z, .24, .24, .24, '#ffffff')])
  }
  for (const [x, z] of index.lamps ?? []) lamp(x, z)
  const rails = new Strips(), beds = new Strips()
  const hashed = (n: number) => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s) }
  for (const r of index.roads) {
    if (r.drive) continue
    const half = r.width / 2
    let travelled = 0, nextLamp = 8
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1], b = r.points[i], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz)
      if (len < 1) continue
      const ux = dx / len, uz = dz / len
      const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      if (!inPark(mid) || !keep(a) || !keep(b) || !keep(mid)) { travelled += len; continue }
      const P = (t: number, side: number, h: number) => { const x = a[0] + ux * t + uz * side, z = a[1] + uz * t - ux * side; return [x, groundY(x, z) + h, z] }
      // Globe lamps every ~17 m, alternating sides.
      while (nextLamp < travelled + len) {
        const t = nextLamp - travelled, side = (Math.floor(nextLamp / 17) % 2 ? 1 : -1) * (half + .45)
        const [x, , z] = P(t, side, 0); lamp(x, z); nextLamp += 17
      }
      // Railings and flower beds keep 2 m clear at both ends so path crossings stay open.
      const t0 = 2, t1 = len - 2
      if (t1 - t0 > 1.5 && r.kind !== 'steps') for (const s of [-1, 1]) {
        const off = s * (half + .3)
        rails.quad(P(t0, off, 0), P(t1, off, 0), P(t1, off, .62), P(t0, off, .62), [travelled + t0, 0], [travelled + t1, 0], [travelled + t1, .62], [travelled + t0, .62])
        if (hashed(i * 31 + travelled + s) < .55) {
          const o1 = s * (half + .4), o2 = s * (half + 1.35)
          beds.quad(P(t0, o1, .28), P(t1, o1, .28), P(t1, o2, .28), P(t0, o2, .28), [0, 0], [1, 0], [1, 1], [0, 1])
          beds.quad(P(t0, o1, .02), P(t1, o1, .02), P(t1, o1, .28), P(t0, o1, .28), [0, 0], [1, 0], [1, 1], [0, 1])
        }
      }
      travelled += len
    }
  }
  if (rails.pos.length) group.add(rails.mesh(railingMaterial()))
  if (beds.pos.length) group.add(beds.mesh(flowerMaterial()))
  shapes.finish(group)
  return { group, lamps }
}
