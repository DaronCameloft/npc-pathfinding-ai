import type { Point } from '../world/geography'
import type { Cartography } from './cartography'

export interface Overlay { route?: Point[]; destination?: Point; direct?: boolean; places?: { p: Point; glyph: string }[] }

/**
 * Heading-up circular minimap: a rotated, clipped blit of the district art, the GPS route, the
 * destination (clamped to the rim when off-screen) and health / armour arcs around the bezel.
 */
export class Minimap {
  private ctx: CanvasRenderingContext2D
  private pulse = 0

  constructor(private canvas: HTMLCanvasElement, private art: Cartography) {
    this.ctx = canvas.getContext('2d')!
  }

  /** heading: camera yaw (radians, 0 = looking north). health/armor in [0,1]. */
  draw(x: number, z: number, heading: number, health: number, armor: number, zoom = 1, overlay: Overlay = {}) {
    const c = this.ctx, s = this.canvas.width, r = s / 2 - 16, k = zoom * 1.1
    this.pulse = (this.pulse + .04) % (Math.PI * 2)
    c.clearRect(0, 0, s, s)
    c.save(); c.translate(s / 2, s / 2)
    // Bezel.
    c.fillStyle = '#0c1013e6'; c.beginPath(); c.arc(0, 0, r + 12, 0, Math.PI * 2); c.fill()
    c.save(); c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.clip()
    c.rotate(heading); c.scale(k, k)
    c.drawImage(this.art.canvas, -(x - this.art.x0), -(z - this.art.z0))
    const route = overlay.route
    if (route && route.length > 1) {
      c.lineCap = 'round'; c.lineJoin = 'round'
      c.beginPath(); route.forEach(([px, pz], i) => i ? c.lineTo(px - x, pz - z) : c.moveTo(px - x, pz - z))
      c.strokeStyle = '#120c03'; c.lineWidth = 11 / k; c.stroke()
      c.strokeStyle = '#ffb347'; c.lineWidth = 6.5 / k; c.stroke()
    } else if (overlay.destination && overlay.direct) {
      c.setLineDash([8 / k, 8 / k]); c.strokeStyle = '#ffb347'; c.lineWidth = 4 / k
      c.beginPath(); c.moveTo(0, 0); c.lineTo(overlay.destination[0] - x, overlay.destination[1] - z); c.stroke(); c.setLineDash([])
    }
    for (const place of overlay.places ?? []) {
      const dx = place.p[0] - x, dz = place.p[1] - z
      if (Math.abs(dx) * k > r || Math.abs(dz) * k > r) continue
      c.save(); c.translate(dx, dz); c.rotate(-heading); c.scale(1 / k, 1 / k)
      c.fillStyle = '#0c1013'; c.beginPath(); c.arc(0, 0, 11, 0, Math.PI * 2); c.fill()
      c.fillStyle = '#e9e1cf'; c.font = '700 13px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'
      c.fillText(place.glyph, 0, 1); c.restore()
    }
    c.restore()
    // Vignette towards the rim.
    const fade = c.createRadialGradient(0, 0, r * .6, 0, 0, r)
    fade.addColorStop(0, '#0000'); fade.addColorStop(1, '#0009')
    c.fillStyle = fade; c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.fill()
    // Destination: pin inside, or a marker on the rim pointing at it.
    if (overlay.destination) {
      const dx = overlay.destination[0] - x, dz = overlay.destination[1] - z
      const a = Math.atan2(dz, dx) + heading, d = Math.hypot(dx, dz) * k
      const inside = d < r - 14, rr = inside ? d : r - 10
      const px = Math.cos(a) * rr, py = Math.sin(a) * rr
      c.fillStyle = '#ffb347'; c.strokeStyle = '#120c03'; c.lineWidth = 2.5
      if (inside) {
        c.globalAlpha = .35 + .25 * Math.sin(this.pulse); c.beginPath(); c.arc(px, py, 15, 0, Math.PI * 2); c.fill(); c.globalAlpha = 1
        c.beginPath(); c.moveTo(px, py + 2); c.arc(px, py - 11, 8, Math.PI * .8, Math.PI * .2); c.closePath(); c.stroke(); c.fill()
        c.fillStyle = '#120c03'; c.beginPath(); c.arc(px, py - 11, 3, 0, Math.PI * 2); c.fill()
      } else {
        c.save(); c.translate(px, py); c.rotate(a + Math.PI / 2)
        c.beginPath(); c.moveTo(0, -11); c.lineTo(9, 7); c.lineTo(-9, 7); c.closePath(); c.stroke(); c.fill(); c.restore()
      }
    }
    // Player arrow (always points up: the map rotates).
    c.fillStyle = '#fff'; c.strokeStyle = '#000b'; c.lineWidth = 2.5
    c.beginPath(); c.moveTo(0, -12); c.lineTo(9, 10); c.lineTo(0, 5); c.lineTo(-9, 10); c.closePath(); c.stroke(); c.fill()
    // Rings: health (left arc) and armour (right arc) around the bezel.
    c.lineCap = 'round'
    const arc = (from: number, to: number, value: number, color: string) => {
      c.strokeStyle = '#ffffff1a'; c.lineWidth = 6; c.beginPath(); c.arc(0, 0, r + 6, from, to); c.stroke()
      if (value <= 0) return
      c.strokeStyle = color; c.beginPath(); c.arc(0, 0, r + 6, to - (to - from) * value, to); c.stroke()
    }
    arc(Math.PI * .6, Math.PI * 1.4, Math.max(0, Math.min(1, health)), health < .3 ? '#ff5d4f' : '#7fd48a')
    arc(Math.PI * 1.6, Math.PI * 2.4, Math.max(0, Math.min(1, armor)), '#79b4ec')
    c.strokeStyle = '#ffffff33'; c.lineWidth = 1.5; c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.stroke()
    // North on the rim.
    const n = -Math.PI / 2 + heading
    c.fillStyle = '#0c1013'; c.beginPath(); c.arc(Math.cos(n) * (r + 2), Math.sin(n) * (r + 2), 12, 0, Math.PI * 2); c.fill()
    c.fillStyle = '#ffb347'; c.font = '800 14px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'
    c.fillText('N', Math.cos(n) * (r + 2), Math.sin(n) * (r + 2) + 1)
    c.restore()
  }
}
