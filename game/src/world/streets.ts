import earcut from 'earcut'
import { BoxGeometry, CylinderGeometry, DataTexture, Float32BufferAttribute, Group, LinearFilter, Mesh, MeshStandardMaterial, MeshStandardNodeMaterial, PlaneGeometry, BufferGeometry, DoubleSide, type Material } from 'three/webgpu'
import { float, positionWorld, step, texture, vec2 } from 'three/tsl'
import { StreetShapes, Surface } from './geometry'
import { registerBreakable } from '../physics/debris'
import { LarcomarPlan, LEVEL_Y, ownedRaster } from './larcomar-plan'
import { cliffEdge } from './edge'
import { POI, type Point } from './geography'
import type { CityIndex, Street } from './city-index'
import {
  beachMaterial, cliffMaterial, curbMaterial, cyclewayMaterial, groundMaterial, lampHeadMaterial, lampPoolMaterial, paintMaterial,
  paverMaterial, promenadeMaterial, seaMaterial, sidewalkMaterial, surfaceNight, surfaceWet, turfMaterial,
} from '../render/surfaces'

import { CLIFF_DROP, CLIFF_RUN } from './cliff'
export { CLIFF_DROP, CLIFF_RUN }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any
/**
 * Every flat layer has its own height and depth bias, so overlapping pieces never fight for the same
 * depth (z-fighting): asphalt < yellow paint < white paint, and verge < sidewalk < footway finishes
 * (concrete < pavers < promenade < bike lane) < kerb. Heights alone separate them near the camera;
 * the biases keep the order far away, where depth precision is coarser than the gaps.
 */
export const ROAD_Y = .015, YELLOW_Y = .028, PAINT_Y = .034, VERGE_Y = .079, WALK_Y = .086, CURB_Y = .118
export const FOOT_Y = { walk: .092, paver: .098, promenade: .104, bike: .11 } as const

const key = (p: Point) => p[0].toFixed(1) + ',' + p[1].toFixed(1)
const smooth = (t: number) => t * t * (3 - 2 * t)
function noise1(x: number) { const i = Math.floor(x), f = x - i, h = (n: number) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s) }; return h(i) + (h(i + 1) - h(i)) * smooth(f) }

export function buildTerrain(index: CityIndex) {
  const group = new Group()
  const asphalt = new MeshStandardNodeMaterial({ color: '#767b80', side: DoubleSide, roughness: .88, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
  const factories = {
    walk: sidewalkMaterial, paver: paverMaterial, promenade: promenadeMaterial, bike: cyclewayMaterial,
    curb: curbMaterial, white: () => paintMaterial(false), yellow: () => paintMaterial(true),
    turf: turfMaterial, ground: groundMaterial, cliff: cliffMaterial, beach: beachMaterial, sea: seaMaterial,
  }
  const materials = { road: asphalt, ...Object.fromEntries(Object.entries(factories).map(([k, f]) => [k, f()])) } as { road: MeshStandardNodeMaterial } & { [K in keyof typeof factories]: MeshStandardNodeMaterial }
  type Layer = keyof typeof materials
  const sections = new Map<string, { layer: Layer, shape: Surface, tile: [number, number] }>()
  function layer(name: Layer, x: number, z: number) {
    const tile: [number, number] = [Math.floor(x / 420), Math.floor(z / 420)]
    const id = [name, ...tile].join('/')
    let entry = sections.get(id)
    if (!entry) { entry = { layer: name, shape: new Surface(), tile }; sections.set(id, entry) }
    return entry.shape
  }

  // --- Cliff line, coast and ground height -------------------------------------------------
  const edge = cliffEdge(index.cliffs, index.coast, POI.malecon)
  /** Shore line: the landward-most coastline crossing at x (jetty loops are modelled apart). */
  function shoreAt(x: number) {
    let z = Infinity
    for (const line of index.coast) for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1], [bx, bz] = line[i]
      if (x < Math.min(ax, bx) || x > Math.max(ax, bx) || ax === bx) continue
      z = Math.min(z, az + (bz - az) * (x - ax) / (bx - ax))
    }
    return z
  }
  const coast = (x: number) => { const e = edge(x), s = shoreAt(x); return Math.max(e + CLIFF_RUN + 90, Number.isFinite(s) ? s : e + 300) }
  function profile(t: number) { return t < .86 ? .93 * Math.pow(t / .86, 1.12) : .93 + .07 * smooth((t - .86) / .14) }
  // Larcomar: the cliff top follows the mall's seaward face, which stands on a steep cut 14.5 m down.
  const larcomar = index.malecon?.larcomar?.length ? new LarcomarPlan(edge) : undefined
  const top = (x: number) => larcomar ? larcomar.top(x) : edge(x)
  function cliffY(x: number, d: number, natural: number) {
    const w = larcomar?.cutWeight(x) ?? 0
    if (!w) return natural
    // The rock stays up to the mall's lowest face (the blocks and the south-east terrace stand further
    // out), then falls steeply.
    const cut = Math.max(-CLIFF_DROP, LEVEL_Y[3] - .5 - 1.6 * Math.max(0, d - larcomar!.faceOut(x)))
    return natural + (Math.min(natural, cut) - natural) * w
  }
  function groundY(x: number, z: number) {
    const d = z - top(x)
    if (d <= 0) return 0
    if (d >= CLIFF_RUN) return -CLIFF_DROP
    return cliffY(x, d, -CLIFF_DROP * profile(d / CLIFF_RUN))
  }
  const P = (x: number, z: number, lift: number) => [x, groundY(x, z) + lift, z]

  // --- Parks -------------------------------------------------------------------------------
  for (const park of index.parks) {
    const ids = earcut(park.flat()), ground = layer('turf', park[0][0], park[0][1])
    for (let i = 0; i < ids.length; i += 3) {
      const [a, b, c] = [ids[i], ids[i + 1], ids[i + 2]].map(k => P(park[k][0], park[k][1], .03))
      // Malecón parks overhang the cliff in OSM; keep only the lawn on the plateau.
      if (Math.min(a[1], b[1], c[1]) < -.3) continue
      ground.triangle(c, b, a)
    }
  }

  // --- Road network: junctions first so sidewalks and paint stop at the corners ------------
  const drive = index.roads.filter(r => r.drive)
  const degree = new Map<string, number>(), reach = new Map<string, number>()
  for (const r of drive) r.points.forEach((p, i) => {
    const k = key(p), end = i === 0 || i === r.points.length - 1
    degree.set(k, (degree.get(k) ?? 0) + (end ? 1 : 2))
    reach.set(k, Math.max(reach.get(k) ?? 0, r.width / 2))
  })
  const junction = (p: Point) => (degree.get(key(p)) ?? 0) >= 3
  const radius = (p: Point) => (reach.get(key(p)) ?? 3) + 1.4

  function disc(name: Layer, [cx, cz]: Point, r: number, lift: number) {
    const s = layer(name, cx, cz), n = 14
    for (let i = 0; i < n; i++) {
      const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2
      s.triangle(P(cx, cz, lift), P(cx + Math.cos(a1) * r, cz + Math.sin(a1) * r, lift), P(cx + Math.cos(a0) * r, cz + Math.sin(a0) * r, lift))
    }
  }
  const furniture = new StreetShapes(), pools = new StreetShapes()
  const metal = new MeshStandardMaterial({ color: '#ffffff', roughness: .45, metalness: .6 })
  const head = lampHeadMaterial(), poolMat = lampPoolMaterial()
  const pole = new CylinderGeometry(.6, 1, 1, 8), bar = new BoxGeometry(), poolGeo = new PlaneGeometry(1, 1)
  const lamps: Point[] = [], verges: Point[] = []
  /** Kerbside parking bays [x, z, yaw] and the cable spans between same-side poles. */
  const parking: [number, number, number][] = []
  const wire = new MeshStandardMaterial({ color: '#ffffff', roughness: .7 })
  let lastPole: Record<number, number[] | undefined> = {}
  function cable(a: number[], b: number[]) {
    for (const [dy, side] of [[0, -.12], [-.35, .12]]) {
      const n = 4, pts: number[][] = []
      for (let i = 0; i <= n; i++) {
        const t = i / n, sag = Math.sin(Math.PI * t) * .9
        pts.push([a[0] + (b[0] - a[0]) * t + side, a[1] + (b[1] - a[1]) * t + dy - sag, a[2] + (b[2] - a[2]) * t])
      }
      for (let i = 1; i <= n; i++) {
        const p = pts[i - 1], q = pts[i], dx = q[0] - p[0], dyy = q[1] - p[1], dz = q[2] - p[2], len = Math.hypot(dx, dyy, dz)
        furniture.put(bar, wire, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2, .035, .035, len, '#1d1f20', Math.atan2(dx, dz), 0, -Math.atan2(dyy, Math.hypot(dx, dz)))
      }
    }
  }
  /** Glow pool for lamps placed elsewhere (park lanterns). */
  function pool(x: number, z: number, size = 11) { if (larcomar?.inOwned(x, z)) return; lamps.push([x, z]); pools.put(poolGeo, poolMat, x, groundY(x, z) + .12, z, size, size, 1, '#ffffff', 0, 0, -Math.PI / 2) }
  function lamp(x: number, z: number, yaw: number, tall: boolean) {
    if (larcomar?.inOwned(x, z)) return undefined
    const y = groundY(x, z), h = tall ? 9 : 7.2, arm = tall ? 2.2 : 1.6
    lamps.push([x, z])
    const hPole = furniture.put(pole, metal, x, y + h / 2, z, .11, h, .11, '#5d6266')
    const ax = x + Math.sin(yaw) * arm / 2, az = z + Math.cos(yaw) * arm / 2
    const hArm = furniture.put(bar, metal, ax, y + h - .1, az, .07, .07, arm, '#5d6266', yaw)
    const hx = x + Math.sin(yaw) * arm, hz = z + Math.cos(yaw) * arm
    const hHead = furniture.put(bar, head, hx, y + h - .18, hz, .34, .12, .72, '#ffffff', yaw)
    const hPool = pools.put(poolGeo, poolMat, hx, y + .12, hz, 15, 15, 1, '#ffffff', 0, 0, -Math.PI / 2)
    registerBreakable('lamp', x, y, z, yaw, h, [hPole, hArm, hHead, hPool], arm)
    return [x, y + h - 1.3, z]
  }

  function strip(name: Layer, a: Point, ux: number, uz: number, t0: number, t1: number, s0: number, s1: number, y: number) {
    if (t1 - t0 < .05) return
    const steps = Math.max(1, Math.ceil((t1 - t0) / 8))
    const s = layer(name, a[0], a[1])
    for (let i = 0; i < steps; i++) {
      const ta = t0 + (t1 - t0) * i / steps, tb = t0 + (t1 - t0) * (i + 1) / steps
      const q = (t: number, side: number) => P(a[0] + ux * t + uz * side, a[1] + uz * t - ux * side, y)
      s.quad(q(ta, s0), q(ta, s1), q(tb, s1), q(tb, s0))
    }
  }
  /** Vertical curb face between road and sidewalk. */
  function face(a: Point, ux: number, uz: number, t0: number, t1: number, side: number) {
    if (t1 - t0 < .05) return
    const s = layer('curb', a[0], a[1])
    const q = (t: number, y: number) => P(a[0] + ux * t + uz * side, a[1] + uz * t - ux * side, y)
    s.quad(q(t0, ROAD_Y), q(t0, CURB_Y), q(t1, CURB_Y), q(t1, ROAD_Y))
  }
  function zebra(a: Point, ux: number, uz: number, t0: number, half: number) {
    for (let s = -half + .45; s < half - .3; s += 1.1) strip('white', a, ux, uz, t0, t0 + 3.2, s, s + .55, PAINT_Y)
  }
  const hashed = (n: number) => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s) }
  // Spatial buckets of carriageways: footway crossings over the asphalt must not draw a sidewalk strip.
  const lanesGrid = new Map<string, [Point, Point, number][]>()
  for (const r of index.roads) if (r.drive) for (let i = 1; i < r.points.length; i++) {
    const a = r.points[i - 1], b = r.points[i]
    for (let t = 0; t <= 1; t += .25) { const k = Math.floor((a[0] + (b[0] - a[0]) * t) / 32) + ',' + Math.floor((a[1] + (b[1] - a[1]) * t) / 32); let l = lanesGrid.get(k); if (!l) lanesGrid.set(k, l = []); if (!l.some(e => e[0] === a && e[1] === b)) l.push([a, b, r.width / 2]) }
  }
  function onCarriageway([x, z]: Point) {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [a, b, half] of lanesGrid.get((Math.floor(x / 32) + i) + ',' + (Math.floor(z / 32) + j)) ?? []) {
      const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)))
      if (Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) < half + .4) return true
    }
    return false
  }

  // Footway finish: stone pavers in parks and plazas, tan concrete on the Malecón, red bike lanes.
  const parkBoxes = index.parks.map(ring => ({ ring, x0: Math.min(...ring.map(q => q[0])), x1: Math.max(...ring.map(q => q[0])), z0: Math.min(...ring.map(q => q[1])), z1: Math.max(...ring.map(q => q[1])) }))
  function inPark([x, z]: Point) {
    for (const b of parkBoxes) {
      if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue
      let hit = false
      for (let i = 0, j = b.ring.length - 1; i < b.ring.length; j = i++) {
        const [ax, az] = b.ring[i], [cx, cz] = b.ring[j]
        if ((az > z) !== (cz > z) && x < (cx - ax) * (z - az) / (cz - az) + ax) hit = !hit
      }
      if (hit) return true
    }
    return false
  }
  function finish(road: Street, at: Point): keyof typeof FOOT_Y {
    if (road.kind === 'cycleway') return 'bike'
    const park = inPark(at)
    if ((park || road.kind === 'pedestrian') && edge(at[0]) - at[1] < 160) return 'promenade'
    return park || road.kind === 'pedestrian' ? 'paver' : 'walk'
  }

  // Walkable surface heights (asphalt, kerb, sidewalk, footway) in 16 m buckets: feet stand on top of
  // the slabs instead of sinking into them.
  type Band = { ax: number; az: number; ux: number; uz: number; len: number; half: number; drive: boolean; w0: number; w1: number; side: number; top: number }
  const bands = new Map<string, Band[]>()
  function band(b: Band) {
    const r = b.half + b.side + 1, xs = [b.ax, b.ax + b.ux * b.len], zs = [b.az, b.az + b.uz * b.len]
    for (let i = Math.floor((Math.min(...xs) - r) / 16); i <= Math.floor((Math.max(...xs) + r) / 16); i++)
      for (let j = Math.floor((Math.min(...zs) - r) / 16); j <= Math.floor((Math.max(...zs) + r) / 16); j++) {
        const k = i + ',' + j; let l = bands.get(k); if (!l) bands.set(k, l = []); l.push(b)
      }
  }
  /** Height of the paved surface above the terrain at (x, z): asphalt, kerb, sidewalk or footway. */
  function surfaceY(x: number, z: number) {
    let top = 0, road = false
    for (const b of bands.get(Math.floor(x / 16) + ',' + Math.floor(z / 16)) ?? []) {
      const dx = x - b.ax, dz = z - b.az, t = dx * b.ux + dz * b.uz
      if (t < -b.half || t > b.len + b.half) continue
      const d = Math.abs(dx * b.uz - dz * b.ux)
      if (b.drive) {
        if (d < b.half && t > -.15 && t < b.len + .15) road = true
        else if (t >= b.w0 && t <= b.w1 && d < b.half + b.side) top = Math.max(top, d < b.half + .22 ? CURB_Y : WALK_Y)
      } else if (d < b.half && t >= 0 && t <= b.len) top = Math.max(top, b.top)
    }
    return road ? ROAD_Y : top
  }

  for (const road of index.roads) {
    const half = road.width / 2
    let travelled = 0, nextLamp = 12 + hashed(road.id ?? 1) * 10, side = 1
    lastPole = {}
    const verge = road.drive && /^(residential|tertiary|secondary|unclassified|living_street)/.test(road.kind) && hashed((road.id ?? 0) + 3) < .72 && road.sidewalk >= 2.2 ? 1.1 : 0
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1], b = road.points[i]
      const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz)
      if (len < .08) continue
      const ux = dx / len, uz = dz / len
      if (!road.drive) band({ ax: a[0], az: a[1], ux, uz, len, half, drive: false, w0: 0, w1: len, side: 0, top: road.kind === 'cycleway' ? FOOT_Y.bike : FOOT_Y.paver })
      if (!road.drive) {
        // Split long footway segments so only the part over the asphalt is dropped.
        const n = Math.max(1, Math.ceil(len / 3))
        for (let k = 0; k < n; k++) {
          const t0 = len * k / n, t1 = len * (k + 1) / n, m: Point = [a[0] + ux * (t0 + t1) / 2, a[1] + uz * (t0 + t1) / 2]
          if (!onCarriageway(m)) { const f = finish(road, m); strip(f, a, ux, uz, t0 - (k ? 0 : .2), t1 + (k === n - 1 ? .2 : 0), -half, half, FOOT_Y[f]) }
        }
        travelled += len; continue
      }
      strip('road', a, ux, uz, -.15, len + .15, -half, half, ROAD_Y)
      if (i > 1 && !junction(a)) disc('road', a, half, ROAD_Y)
      const ta = junction(a) ? radius(a) : 0, tb = junction(b) ? radius(b) : 0
      const w0 = ta, w1 = len - tb
      band({ ax: a[0], az: a[1], ux, uz, len, half, drive: true, w0, w1, side: road.sidewalk, top: WALK_Y })
      for (const s of [-1, 1]) {
        strip('curb', a, ux, uz, w0, w1, s * half, s * (half + .22), CURB_Y)
        face(a, ux, uz, w0, w1, s * half)
        if (verge) {
          strip('turf', a, ux, uz, w0, w1, s * (half + .22), s * (half + .22 + verge), VERGE_Y)
          const off = s * (half + .22 + verge / 2)
          for (let t = w0 + 7 - ((travelled + w0) % 15); t < w1 - 3; t += 15) if (t > w0 + 2 && hashed(t * 7 + travelled + s) < .62) verges.push([a[0] + ux * t + uz * off, a[1] + uz * t - ux * off])
        }
        strip('walk', a, ux, uz, w0, w1, s * (half + .22 + verge), s * (half + road.sidewalk), WALK_Y)
      }
      // Paint (Peruvian practice: yellow between opposing flows, dashed white between lanes).
      const p0 = ta + 1.5, p1 = len - tb - 1.5
      if (road.width >= 5.6 && p1 > p0 && road.kind !== 'service') {
        const laneW = road.width / road.lanes
        const dashes = (offset: number) => {
          for (let t = p0 - ((travelled + p0) % 8); t < p1; t += 8) strip('white', a, ux, uz, Math.max(p0, t), Math.min(p1, t + 3), offset - .06, offset + .06, PAINT_Y)
        }
        if (!road.oneWay) {
          strip('yellow', a, ux, uz, p0, p1, -.2, -.08, YELLOW_Y); strip('yellow', a, ux, uz, p0, p1, .08, .2, YELLOW_Y)
          for (let j = 1; j < road.lanes / 2; j++) { dashes(j * laneW); dashes(-j * laneW) }
        } else for (let j = 1; j < road.lanes; j++) dashes(-half + j * laneW)
      }
      // Kerbside parking: free side of one-way streets, outer lanes of wide two-way avenues.
      if (/^(residential|tertiary|secondary|unclassified|primary)/.test(road.kind) && (road.oneWay ? road.width >= 6 : road.width >= 9.5)) {
        for (const s of road.oneWay ? [1] : [-1, 1]) for (let t = w0 + 6; t < w1 - 6; t += 7.4) {
          if (hashed(t * 3.1 + travelled * 1.7 + s * 11 + (road.id ?? 0)) < .4) continue
          const off = s * (half - 1.05)
          parking.push([a[0] + ux * t + uz * off, a[1] + uz * t - ux * off, Math.atan2(ux, uz) + (s < 0 || road.oneWay ? 0 : Math.PI)])
        }
      }
      // Crosswalks and stop lines where the segment meets a junction.
      if (road.width >= 5.5 && road.kind !== 'service') {
        if (tb && len > tb + 5) {
          zebra(a, ux, uz, len - tb - 3.2, half)
          strip('white', a, ux, uz, len - tb - 4.1, len - tb - 3.7, road.oneWay ? -half + .3 : -half + .3, road.oneWay ? half - .3 : -.25, PAINT_Y)
        }
        if (ta && len > ta + 5) {
          zebra(a, ux, uz, ta, half)
          if (!road.oneWay) strip('white', a, ux, uz, ta + 3.7, ta + 4.1, .25, half - .3, PAINT_Y)
        }
      }
      // Street lighting every ~30 m, both sides on avenues.
      if (road.kind !== 'service') {
        while (nextLamp < travelled + len) {
          const t = nextLamp - travelled
          if (t > ta + 2 && t < len - tb - 2) {
            const both = road.width >= 9
            for (const s of both ? [-1, 1] : [side]) {
              const off = s * (half + .55)
              const top = lamp(a[0] + ux * t + uz * off, a[1] + uz * t - ux * off, Math.atan2(-uz * s, ux * s), road.width >= 9)
              if (!top) continue
              // Overhead cables between poles on residential streets, a Lima signature.
              const prev = lastPole[s]
              if (road.width < 9 && prev && Math.hypot(prev[0] - top[0], prev[2] - top[2]) < 75) cable(prev, top)
              lastPole[s] = top
            }
            side = -side
          }
          nextLamp += road.width >= 9 ? 32 : 30
        }
      }
      travelled += len
    }
  }
  for (const [k, d] of degree) if (d >= 3) {
    const [x, z] = k.split(',').map(Number)
    disc('road', [x, z], (reach.get(k) ?? 3) + .3, ROAD_Y)
  }
  // OSM crossings away from junctions (mid-block zebras).
  const segments: [Point, Point, Street][] = []
  for (const r of drive) for (let i = 1; i < r.points.length; i++) segments.push([r.points[i - 1], r.points[i], r])
  for (const c of index.crossings ?? []) {
    let best = 6, pick: [Point, Point, Street] | undefined, along = 0
    for (const s of segments) {
      const [a, b] = s, dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1
      const t = Math.max(0, Math.min(1, ((c[0] - a[0]) * dx + (c[1] - a[1]) * dz) / l2))
      const d = Math.hypot(c[0] - a[0] - dx * t, c[1] - a[1] - dz * t)
      if (d < best) { best = d; pick = s; along = t * Math.sqrt(l2) }
    }
    if (!pick || pick[2].width < 5.5) continue
    const [a, b, r] = pick, len = Math.hypot(b[0] - a[0], b[1] - a[1])
    const ends = [a, b].filter(junction).map(p => Math.hypot(p[0] - c[0], p[1] - c[1]))
    if (ends.some(e => e < radius(a) + 9)) continue
    zebra(a, (b[0] - a[0]) / len, (b[1] - a[1]) / len, along - 1.6, r.width / 2)
  }

  // --- Plateau ground, cliff face, Costa Verde and the Pacific ---------------------------------
  const ground = layer('ground', 0, 0)
  for (let x = -2300; x < 2100; x += 20) {
    const z = top(x), n = top(x + 20)
    ground.quad([x, -.02, -2500], [x, -.02, z], [x + 20, -.02, n], [x + 20, -.02, -2500])
  }
  const cliff = new Surface(), sea = new SeaStrip()
  const rows = 9
  for (let x = -2300; x < 2100; x += 6) {
    const col = (xx: number) => {
      const e = top(xx), c = coast(xx), out: number[][] = [], fine = (larcomar?.cutWeight(xx) ?? 0) > 0
      // Under Larcomar the first rows are denser so the steep cut keeps its shape.
      const ts = fine ? [0, .02, .06, .11, .17, .24, .32, .42, .55, .7, .85, 1] : Array.from({ length: rows + 1 }, (_, r) => r / rows)
      ts.forEach((t, r) => {
        const inner = r > 0 && r < ts.length - 1, jitter = inner ? (noise1(xx * .09 + r * 7.3) - .5) * (fine ? 3 : 7) * Math.sin(t * Math.PI) : 0
        const y = -CLIFF_DROP * profile(t) + (noise1(xx * .05 + r) - .5) * 2.4 * Math.sin(t * Math.PI)
        out.push([xx, cliffY(xx, t * CLIFF_RUN + jitter, y), e + t * CLIFF_RUN + jitter])
      })
      return { out, e, c }
    }
    const A = col(x), B = col(x + 6)
    if (A.out.length === B.out.length) for (let r = 0; r < A.out.length - 1; r++) cliff.quad(A.out[r], A.out[r + 1], B.out[r + 1], B.out[r])
    else {
      // Where the row count changes, stitch both columns through their shared top and bottom rows.
      const a = A.out, b = B.out, n = Math.max(a.length, b.length)
      for (let r = 0; r < n - 1; r++) {
        const i0 = Math.min(a.length - 1, Math.floor(r * (a.length - 1) / (n - 1))), i1 = Math.min(a.length - 1, Math.floor((r + 1) * (a.length - 1) / (n - 1)))
        const j0 = Math.min(b.length - 1, Math.floor(r * (b.length - 1) / (n - 1))), j1 = Math.min(b.length - 1, Math.floor((r + 1) * (b.length - 1) / (n - 1)))
        cliff.quad(a[i0], a[i1], b[j1], b[j0])
      }
    }
    const y = -CLIFF_DROP
    layer('ground', x, A.e + 200).quad([x, y - .02, A.e + CLIFF_RUN], [x, y - .02, A.c - 46], [x + 6, y - .02, B.c - 46], [x + 6, y - .02, B.e + CLIFF_RUN])
    layer('beach', x, A.c).quad([x, y + .02, A.c - 46], [x, y - .25, A.c + 6], [x + 6, y - .25, B.c + 6], [x + 6, y + .02, B.c - 46])
    sea.column(x, x + 6, A.c, B.c, y - .3)
  }
  group.add(cliff.mesh(materials.cliff))
  const seaMesh = sea.mesh(materials.sea); seaMesh.receiveShadow = false; group.add(seaMesh)
  // Inside Larcomar's footprint the mall draws its own floors: the generic layers of those tiles are
  // cut out by a coverage mask (alpha test), so nothing is drawn twice at the same height.
  const masked = new Map<Layer, Material>()
  function maskedMaterial(name: Layer): Material {
    if (!larcomar || ['road', 'sea', 'beach', 'cliff'].includes(name)) return materials[name]
    let m = masked.get(name)
    if (!m) {
      const raster = ownedRaster(larcomar), tex = new DataTexture(raster.data, raster.w, raster.h)
      tex.magFilter = tex.minFilter = LinearFilter; tex.needsUpdate = true
      const fresh = ({ road: () => asphalt, ...factories } as Record<Layer, () => MeshStandardNodeMaterial>)[name]() as N
      const uv = positionWorld.xz.sub(vec2(raster.x0, raster.z0)).div(vec2(...raster.size)) as N
      const inBox = step(0, uv.x).mul(step(uv.x, 1)).mul(step(0, uv.y)).mul(step(uv.y, 1))
      fresh.opacityNode = float(1).sub((texture(tex, uv) as N).r.mul(inBox)); fresh.alphaTest = .5
      masked.set(name, m = fresh as Material)
    }
    return m!
  }
  const [lx0, lz0, lx1, lz1] = larcomar?.box ?? [0, 0, -1, -1]
  const overlaps = ([i, j]: [number, number]) => larcomar && i * 420 <= lx1 && (i + 1) * 420 >= lx0 && j * 420 <= lz1 && (j + 1) * 420 >= lz0
  for (const e of sections.values()) group.add(e.shape.mesh(overlaps(e.tile) || e.layer === 'ground' ? maskedMaterial(e.layer) : materials[e.layer]))
  furniture.finish(group)

  return {
    group, asphalt, edge, coast, groundY, surfaceY, larcomar, top, lamps, verges, parking,
    /** Adds glow pools for other light points (park lanterns) and builds the glow layer once. */
    lights(extra: Point[]) {
      for (const [x, z] of extra) pool(x, z)
      const glow = new Group(); pools.finish(glow)
      glow.traverse(o => { o.castShadow = false; o.receiveShadow = false; o.renderOrder = 2 })
      group.add(glow)
    },
    wet(on: boolean) { surfaceWet.value = on ? 1 : 0 },
    update(night: number) { surfaceNight.value = night },
  }
}

/** Sea quads from the shoreline outwards with a `_shore` distance attribute for foam. */
class SeaStrip {
  private pos: number[] = []
  private shore: number[] = []
  private readonly steps = [-6, 0, 6, 16, 34, 70, 140, 300, 700, 2000, 5000]
  column(x0: number, x1: number, c0: number, c1: number, y: number) {
    for (let i = 1; i < this.steps.length; i++) {
      const a = this.steps[i - 1], b = this.steps[i]
      const v = [[x0, y, c0 + a, a], [x0, y, c0 + b, b], [x1, y, c1 + b, b], [x1, y, c1 + a, a]]
      for (const k of [0, 1, 3, 1, 2, 3]) { this.pos.push(v[k][0], v[k][1], v[k][2]); this.shore.push(Math.max(0, v[k][3])) }
    }
  }
  mesh(material: MeshStandardNodeMaterial) {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3))
    g.setAttribute('_shore', new Float32BufferAttribute(this.shore, 1))
    g.setAttribute('normal', new Float32BufferAttribute(this.pos.map((_, i) => i % 3 === 1 ? 1 : 0), 3))
    g.computeBoundingSphere()
    return new Mesh(g, material)
  }
}
