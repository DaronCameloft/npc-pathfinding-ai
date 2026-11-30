import type { CityIndex } from '../world/city-index'
import { GRID, type Point } from '../world/geography'

type Mass = [number, number, number, number, number, number, number, number]

/**
 * Heading-up circular minimap. The district is painted once into an offscreen canvas
 * (1 px = 1 m); every frame only a rotated, clipped blit plus the rings are drawn.
 */
export class Minimap {
  private map = document.createElement('canvas')
  private ctx: CanvasRenderingContext2D
  private readonly x0 = GRID.west - 400
  private readonly z0 = GRID.north - 200
  private marker?: Point

  constructor(private canvas: HTMLCanvasElement, index: CityIndex, private edge: (x: number) => number) {
    this.ctx = canvas.getContext('2d')!
    const w = GRID.width * GRID.cellSize + 800, h = GRID.height * GRID.cellSize + 900
    this.map.width = w; this.map.height = h
    const g = this.map.getContext('2d')!
    g.fillStyle = '#20262b'; g.fillRect(0, 0, w, h)
    g.translate(-this.x0, -this.z0)
    // Sea below the cliff.
    g.fillStyle = '#16323c'; g.beginPath(); g.moveTo(this.x0, this.z0 + h)
    for (let x = this.x0; x <= this.x0 + w; x += 20) g.lineTo(x, edge(x) + 4)
    g.lineTo(this.x0 + w, this.z0 + h); g.closePath(); g.fill()
    const path = (p: Point[]) => { g.beginPath(); p.forEach(([x, z], i) => i ? g.lineTo(x, z) : g.moveTo(x, z)) }
    g.fillStyle = '#2c4434'
    for (const park of index.parks) { path(park); g.closePath(); g.fill() }
    g.fillStyle = '#343c43'
    for (const chunk of index.chunks as unknown as { masses?: Mass[] }[]) for (const [cx, cz, bw, bd, , , yaw] of chunk.masses ?? []) {
      g.save(); g.translate(cx, cz); g.rotate(yaw); g.fillRect(-bw / 2, -bd / 2, bw, bd); g.restore()
    }
    g.lineCap = 'round'; g.lineJoin = 'round'
    for (const pass of [0, 1]) for (const road of index.roads) {
      if (!road.drive) { if (pass) { g.strokeStyle = '#4b5550'; g.lineWidth = 1.6; path(road.points); g.stroke() } continue }
      const major = /^(trunk|primary|secondary)/.test(road.kind)
      g.strokeStyle = pass ? (major ? '#d9c9a3' : '#8d949a') : '#14181b'
      g.lineWidth = road.width + (pass ? 0 : 3)
      path(road.points); g.stroke()
    }
  }

  setMarker(p?: Point) { this.marker = p }

  /** heading: camera yaw (radians, 0 = looking north). health/armor in [0,1]. */
  draw(x: number, z: number, heading: number, health: number, armor: number, zoom = 1) {
    const c = this.ctx, s = this.canvas.width, r = s / 2 - 14
    c.clearRect(0, 0, s, s)
    c.save(); c.translate(s / 2, s / 2)
    c.save(); c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.clip()
    c.rotate(heading); c.scale(zoom * 1.1, zoom * 1.1)
    c.drawImage(this.map, -(x - this.x0), -(z - this.z0))
    if (this.marker) {
      c.fillStyle = '#f2a541'; c.beginPath(); c.arc(this.marker[0] - x, this.marker[1] - z, 9 / zoom, 0, Math.PI * 2); c.fill()
    }
    c.restore()
    // Vignette towards the rim.
    const fade = c.createRadialGradient(0, 0, r * .55, 0, 0, r)
    fade.addColorStop(0, '#0000'); fade.addColorStop(1, '#000a')
    c.fillStyle = fade; c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.fill()
    // Off-screen marker clamped to the rim.
    if (this.marker) {
      const dx = this.marker[0] - x, dz = this.marker[1] - z, d = Math.hypot(dx, dz) * zoom * 1.1
      if (d > r - 8) {
        const a = Math.atan2(dz, dx) + heading
        c.fillStyle = '#f2a541'; c.beginPath(); c.arc(Math.cos(a) * (r - 8), Math.sin(a) * (r - 8), 6, 0, Math.PI * 2); c.fill()
      }
    }
    // Player arrow (always points up: the map rotates).
    c.fillStyle = '#fff'; c.strokeStyle = '#000a'; c.lineWidth = 2
    c.beginPath(); c.moveTo(0, -11); c.lineTo(8, 9); c.lineTo(0, 4); c.lineTo(-8, 9); c.closePath(); c.stroke(); c.fill()
    // Rings: health (left arc, coral) and armour (right arc, blue-grey) around a thin bezel.
    c.lineCap = 'round'
    const arc = (from: number, to: number, value: number, color: string) => {
      c.strokeStyle = '#ffffff1c'; c.lineWidth = 6; c.beginPath(); c.arc(0, 0, r + 7, from, to); c.stroke()
      if (value <= 0) return
      c.strokeStyle = color; c.beginPath(); c.arc(0, 0, r + 7, to - (to - from) * value, to); c.stroke()
    }
    arc(Math.PI * .62, Math.PI * 1.38, Math.max(0, Math.min(1, health)), health < .3 ? '#ff5d4f' : '#ef8f74')
    arc(Math.PI * 1.62, Math.PI * 2.38, Math.max(0, Math.min(1, armor)), '#8fb4d6')
    c.strokeStyle = '#ffffff40'; c.lineWidth = 1.5; c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.stroke()
    // North tick on the rim.
    const n = -Math.PI / 2 + heading
    c.fillStyle = '#f2a541'; c.font = '700 13px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'
    c.fillText('N', Math.cos(n) * (r - 13), Math.sin(n) * (r - 13))
    c.restore()
  }
}
