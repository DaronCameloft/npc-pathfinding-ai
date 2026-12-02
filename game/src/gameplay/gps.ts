import { api } from '../nav/api-client'
import type { Grid } from '../nav/navgrid'
import { celdaAMundo, type Point } from '../world/geography'

export interface Destination { point: Point; label: string }
export type GpsState = 'sin destino' | 'calculando' | 'ruta' | 'directa'

/**
 * Satnav. The route is an A* search by the npc_nav engine on the road grid when driving or the pedestrian
 * grid on foot (the same service the NPCs use), simplified for drawing. Leaving the route, or switching
 * between car and foot, asks for a new one; without the engine the GPS points straight at the target.
 */
export class Gps {
  destination?: Destination
  route: Point[] = []
  state: GpsState = 'sin destino'
  /** Engine report for the current route. */
  info = ''
  private mode: 'vial' | 'peatonal' = 'peatonal'
  private pending = false
  private lastAsk = -Infinity
  private clock = 0
  private generation = 0
  private progress = 0

  constructor(private grids: () => { foot?: Grid; road?: Grid }, private notice: (s: string) => void) {}

  set(point: Point, label: string) {
    this.destination = { point, label }
    this.route = []; this.progress = 0; this.state = 'calculando'; this.info = ''
    this.lastAsk = -Infinity; this.generation++
  }
  clear() { this.destination = undefined; this.route = []; this.state = 'sin destino'; this.info = ''; this.generation++ }

  /** Remaining distance in metres (along the route when there is one). */
  remaining(from: Point) {
    if (!this.destination) return 0
    if (this.route.length < 2) return Math.hypot(this.destination.point[0] - from[0], this.destination.point[1] - from[1])
    let d = Math.hypot(this.route[this.progress + 1][0] - from[0], this.route[this.progress + 1][1] - from[1])
    for (let i = this.progress + 2; i < this.route.length; i++) d += Math.hypot(this.route[i][0] - this.route[i - 1][0], this.route[i][1] - this.route[i - 1][1])
    return d
  }

  update(dt: number, at: Point, driving: boolean) {
    this.clock += dt
    const dest = this.destination
    if (!dest) return
    if (Math.hypot(dest.point[0] - at[0], dest.point[1] - at[1]) < (driving ? 16 : 9)) {
      this.notice('Llegaste a ' + dest.label); this.clear(); return
    }
    const mode = driving ? 'vial' : 'peatonal'
    let replan = mode !== this.mode || (this.route.length < 2 && this.clock - this.lastAsk > 4)
    if (this.route.length > 1) {
      // Progress: the nearest segment ahead of the last one reached.
      let best = Infinity, index = this.progress
      for (let i = this.progress; i < Math.min(this.route.length - 1, this.progress + 40); i++) {
        const d = segment(at, this.route[i], this.route[i + 1])
        if (d < best) { best = d; index = i }
      }
      this.progress = index
      if (best > (driving ? 22 : 14)) replan = true
    }
    if (replan && !this.pending && this.clock - this.lastAsk > 2.5) void this.ask(at, mode)
  }

  private async ask(at: Point, mode: 'vial' | 'peatonal') {
    const { foot, road } = this.grids(), grid = mode === 'vial' ? road : foot, dest = this.destination
    this.mode = mode; this.lastAsk = this.clock
    if (!dest) return
    if (!grid) { this.state = 'directa'; this.info = 'El motor aún prepara el mapa ' + mode; return }
    const generation = this.generation
    this.pending = true
    if (this.route.length < 2) this.state = 'calculando'
    try {
      // Some footpaths are islands in the pedestrian grid (Larcomar's terraces): fall back to the streets.
      const other = mode === 'vial' ? foot : road
      let run, used = mode
      for (const g of other ? [grid, other] : [grid]) {
        run = await api.route(g.name, g.closest(...at), g.closest(...dest.point, 160), [], 3).catch(() => undefined)
        if (generation !== this.generation) return
        if (run?.ruta.length) { used = g === road ? 'vial' : 'peatonal'; break }
      }
      if (!run?.ruta.length) throw Error('Sin ruta')
      this.route = simplify(run.ruta.map(c => celdaAMundo(...c)), 1.6)
      this.route[0] = [at[0], at[1]]
      this.progress = 0; this.state = 'ruta'
      this.info = 'A* · ' + run.metricas.nodos_expandidos.toLocaleString('es-PE') + ' nodos · ' + run.metricas.tiempo_ms.toFixed(0) + ' ms · rejilla ' + used
    } catch {
      if (generation !== this.generation) return
      this.route = []; this.state = 'directa'; this.info = 'Sin respuesta del motor: guía directa'
    } finally { this.pending = false }
  }
}

function segment(p: Point, a: Point, b: Point) {
  const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t)
}
/** Ramer–Douglas–Peucker on the cell centres (the grid path is a staircase of 2 m steps). */
export function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points
  let worst = 0, index = 0
  const a = points[0], b = points[points.length - 1]
  for (let i = 1; i < points.length - 1; i++) { const d = segment(points[i], a, b); if (d > worst) { worst = d; index = i } }
  if (worst <= tolerance) return [a, b]
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)]
}
