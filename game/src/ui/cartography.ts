import type { CityIndex, Street } from '../world/city-index'
import { GRID, type Point } from '../world/geography'

/**
 * The district painted once at 1 px = 1 m (footprints, parks, roads by class, cliff, beach and sea).
 * The minimap and the full map blit it with a transform and draw their overlays on top.
 */
export class Cartography {
  readonly canvas = document.createElement('canvas')
  readonly x0 = GRID.west - 400
  readonly z0 = GRID.north - 200
  /** Street labels: one anchor per long named stretch, placed along the road. */
  readonly labels: { name: string; x: number; z: number; angle: number; major: boolean; length: number }[] = []

  constructor(index: CityIndex, edge: (x: number) => number, coast: (x: number) => number, cliffRun: number) {
    const w = GRID.width * GRID.cellSize + 800, h = GRID.height * GRID.cellSize + 900
    this.canvas.width = w; this.canvas.height = h
    const g = this.canvas.getContext('2d')!
    g.fillStyle = '#1b2227'; g.fillRect(0, 0, w, h)
    g.translate(-this.x0, -this.z0)
    const strip = (top: (x: number) => number, bottom: (x: number) => number, color: string) => {
      g.fillStyle = color; g.beginPath()
      for (let x = this.x0; x <= this.x0 + w; x += 10) g.lineTo(x, top(x))
      for (let x = this.x0 + w; x >= this.x0; x -= 10) g.lineTo(x, bottom(x))
      g.closePath(); g.fill()
    }
    const far = () => this.z0 + h
    strip(x => edge(x), x => edge(x) + cliffRun, '#3b332b')
    strip(x => edge(x) + cliffRun, x => coast(x) - 30, '#2c3a36')
    strip(x => coast(x) - 30, x => coast(x) + 4, '#7a6d58')
    strip(x => coast(x) + 4, far, '#123241')
    // Breakers along the shore.
    g.strokeStyle = '#3f6b78'; g.lineWidth = 2; g.beginPath()
    for (let x = this.x0; x <= this.x0 + w; x += 10) g.lineTo(x, coast(x) + 12)
    g.stroke()
    const path = (p: Point[]) => { g.beginPath(); p.forEach(([x, z], i) => i ? g.lineTo(x, z) : g.moveTo(x, z)) }
    for (const jetty of index.malecon?.jetties ?? []) { g.fillStyle = '#5d5a52'; path(jetty); g.closePath(); g.fill() }
    g.fillStyle = '#244a31'
    for (const park of index.parks) { path(park); g.closePath(); g.fill() }
    g.fillStyle = '#2e6138'
    for (const pitch of index.pitches ?? []) { path(pitch); g.closePath(); g.fill() }
    if (index.malecon?.larcomar?.length) { g.fillStyle = '#4a4036'; path(index.malecon.larcomar); g.closePath(); g.fill() }
    // Buildings from their real footprints, with a thin lighter rim.
    g.fillStyle = '#2c353d'; g.strokeStyle = '#3a454e'; g.lineWidth = 1
    for (const f of index.footprints ?? []) { path(f); g.closePath(); g.fill(); g.stroke() }
    g.lineCap = 'round'; g.lineJoin = 'round'
    // Footways and bike lanes under the carriageways.
    for (const road of index.roads) {
      if (road.drive) continue
      g.strokeStyle = road.kind === 'cycleway' ? '#a8473d' : road.kind === 'pedestrian' ? '#58645d' : '#46524c'
      g.lineWidth = road.kind === 'pedestrian' ? Math.max(2, road.width) : road.kind === 'cycleway' ? 1.8 : 1.4
      path(road.points); g.stroke()
    }
    const rank = (r: Street) => /^(motorway|trunk)/.test(r.kind) ? 3 : /^(primary|secondary)/.test(r.kind) ? 2 : /^(tertiary|residential|unclassified|living)/.test(r.kind) ? 1 : 0
    const drive = index.roads.filter(r => r.drive).sort((a, b) => rank(a) - rank(b))
    for (const pass of [0, 1]) for (const road of drive) {
      const r = rank(road)
      g.strokeStyle = pass ? ['#6c757b', '#9aa3a9', '#dcc89a', '#eab66a'][r] : '#0f1316'
      g.lineWidth = road.width * (r === 0 ? .8 : 1) + (pass ? 0 : 3)
      path(road.points); g.stroke()
    }
    this.placeLabels(index.roads)
  }

  private placeLabels(roads: Street[]) {
    const byName = new Map<string, Street[]>()
    for (const r of roads) if (r.name && r.drive) { let l = byName.get(r.name); if (!l) byName.set(r.name, l = []); l.push(r) }
    for (const [name, list] of byName) {
      const placed: Point[] = []
      const major = list.some(r => /^(motorway|trunk|primary|secondary)/.test(r.kind))
      for (const r of [...list].sort((a, b) => length(b.points) - length(a.points))) {
        const total = length(r.points)
        if (total < 70) continue
        // Midpoint along the polyline.
        let walked = 0
        for (let i = 1; i < r.points.length; i++) {
          const [ax, az] = r.points[i - 1], [bx, bz] = r.points[i], seg = Math.hypot(bx - ax, bz - az)
          if (walked + seg >= total / 2) {
            const t = (total / 2 - walked) / (seg || 1), x = ax + (bx - ax) * t, z = az + (bz - az) * t
            if (placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 320)) break
            let angle = Math.atan2(bz - az, bx - ax)
            if (angle > Math.PI / 2) angle -= Math.PI; else if (angle < -Math.PI / 2) angle += Math.PI
            placed.push([x, z]); this.labels.push({ name: shortName(name), x, z, angle, major, length: total })
            break
          }
          walked += seg
        }
      }
    }
  }
}

const length = (p: Point[]) => { let d = 0; for (let i = 1; i < p.length; i++) d += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return d }

/** "Avenida José Larco" → "Av. José Larco", "Jirón X" → "Jr. X". */
export function shortName(name: string) {
  return name.replace(/^Avenida\s/, 'Av. ').replace(/^Jirón\s/, 'Jr. ').replace(/^Pasaje\s/, 'Pje. ').replace(/^Malecón\s/, 'Malecón ')
}

/** Nearest named street to a point (spatial hash of segments, 32 m cells). */
export class StreetNames {
  private cells = new Map<string, { a: Point; b: Point; name: string; reach: number; drive: boolean }[]>()
  constructor(roads: Street[]) {
    for (const r of roads) {
      if (!r.name) continue
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1], b = r.points[i], seg = { a, b, name: shortName(r.name), reach: r.width / 2 + (r.sidewalk || 0) + 4, drive: r.drive }
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 16))
        const keys = new Set<string>()
        for (let k = 0; k <= n; k++) keys.add(Math.floor((a[0] + (b[0] - a[0]) * k / n) / 32) + ',' + Math.floor((a[1] + (b[1] - a[1]) * k / n) / 32))
        for (const key of keys) { let l = this.cells.get(key); if (!l) this.cells.set(key, l = []); l.push(seg) }
      }
    }
  }
  at(x: number, z: number) {
    let best: string | undefined, score = Infinity
    const cx = Math.floor(x / 32), cz = Math.floor(z / 32)
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const s of this.cells.get((cx + i) + ',' + (cz + j)) ?? []) {
      const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1], t = Math.max(0, Math.min(1, ((x - s.a[0]) * dx + (z - s.a[1]) * dz) / (dx * dx + dz * dz || 1)))
      const d = Math.hypot(x - s.a[0] - dx * t, z - s.a[1] - dz * t)
      // Prefer the carriageway you stand on or beside over a footway crossing it.
      const v = d / s.reach + (s.drive ? 0 : .35)
      if (d < s.reach && v < score) { score = v; best = s.name }
    }
    return best
  }
}
