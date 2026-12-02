import type { Point } from '../world/geography'
import type { Cartography, StreetNames } from './cartography'

export interface Place { name: string; detail: string; p: Point; kind: string; landmark?: boolean }

const KINDS: [RegExp, string, string][] = [
  [/fast_food/, 'Comida rápida', '#f07a3a'], [/restaurant|food_court|biergarten/, 'Restaurante', '#f0a03a'],
  [/cafe|coffee|tea/, 'Café', '#c08a5a'], [/ice_cream|bakery|pastry|confectionery/, 'Dulces y panadería', '#e8b4c8'],
  [/bar|pub|nightclub|karaoke/, 'Bar', '#c77dff'], [/bank|bureau|money/, 'Banco', '#5d9cec'],
  [/pharmacy|chemist/, 'Farmacia', '#5ccf7a'], [/hotel|hostel|guest_house|motel|apartment/, 'Hospedaje', '#a48cf0'],
  [/fuel/, 'Grifo', '#f2d14b'], [/mall|department_store|supermarket|convenience/, 'Compras', '#4fd1c5'],
  [/cinema|theatre|arts_centre|museum/, 'Cultura', '#ff6b9a'], [/police/, 'Comisaría', '#4b7bec'],
  [/hospital|clinic|doctors|dentist/, 'Salud', '#ff6b6b'], [/school|college|university|kindergarten/, 'Educación', '#9aa5b1'],
]
export function kindOf(category: string): [string, string] {
  for (const [re, label, color] of KINDS) if (re.test(category)) return [label, color]
  return ['Tienda', '#9aa5b1']
}
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * Full-screen district map: drag to pan, wheel to zoom, click to set the destination (snapping to a
 * place under the cursor), right click to clear it. A search box finds landmarks and businesses.
 */
export class WorldMap {
  open = false
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private center: Point = [0, 0]
  private scale = 1.1
  private drag?: { x: number; y: number; moved: number; cx: number; cz: number }
  private hover?: Place
  private results: HTMLOListElement
  private search: HTMLInputElement
  private routeInfo: HTMLElement
  private player: Point = [0, 0]

  constructor(private root: HTMLElement, private art: Cartography, private places: Place[], private names: StreetNames,
    private actions: { destination(p: Point, label: string): void; clear(): void; close(): void }) {
    root.innerHTML = `<canvas class="wm-canvas" aria-label="Mapa del distrito"></canvas>
<aside class="wm-panel"><p class="wm-eyebrow">MAPA · MIRAFLORES</p><h2>¿A dónde vamos?</h2>
<input class="wm-search" type="search" placeholder="Buscar lugar, negocio o rubro…" aria-label="Buscar en el mapa">
<ol class="wm-results"></ol><div class="wm-route"></div>
<p class="wm-help"><b>Clic</b> marca destino · <b>clic derecho</b> lo quita · <b>rueda</b> acerca · <b>arrastra</b> para moverte · <b>M</b> cierra</p></aside>
<div class="wm-zoom"><button data-z="1.4" aria-label="Acercar">+</button><button data-z="0.71" aria-label="Alejar">−</button><button data-z="0" aria-label="Centrar en mí">◎</button></div>
<div class="wm-legend"><span style="--c:#ffb347">Ruta GPS</span><span style="--c:#eab66a">Vía rápida</span><span style="--c:#dcc89a">Avenida</span><span style="--c:#244a31">Parque</span><span style="--c:#a8473d">Ciclovía</span></div>`
    this.canvas = root.querySelector('canvas')!
    this.ctx = this.canvas.getContext('2d')!
    this.results = root.querySelector('.wm-results')!
    this.search = root.querySelector('.wm-search')!
    this.routeInfo = root.querySelector('.wm-route')!
    this.search.addEventListener('input', () => this.list())
    this.search.addEventListener('keydown', e => {
      e.stopPropagation()
      if (e.key === 'Escape') { if (this.search.value) { this.search.value = ''; this.list() } else this.actions.close() }
      if (e.key === 'Enter') (this.results.querySelector('button') as HTMLButtonElement | null)?.click()
    })
    root.querySelectorAll<HTMLButtonElement>('.wm-zoom button').forEach(b => b.onclick = () => {
      const z = Number(b.dataset.z)
      if (z) this.zoomAt(this.canvas.clientWidth / 2, this.canvas.clientHeight / 2, z); else this.center = [...this.player]
    })
    const c = this.canvas
    c.addEventListener('contextmenu', e => { e.preventDefault(); this.actions.clear() })
    c.addEventListener('pointerdown', e => {
      if (e.button !== 0) return
      c.setPointerCapture(e.pointerId)
      this.drag = { x: e.clientX, y: e.clientY, moved: 0, cx: this.center[0], cz: this.center[1] }
    })
    c.addEventListener('pointermove', e => {
      if (this.drag) {
        const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y
        this.drag.moved = Math.max(this.drag.moved, Math.hypot(dx, dy))
        this.center = [this.drag.cx - dx / this.scale, this.drag.cz - dy / this.scale]
      }
      this.hover = this.pick(e.clientX, e.clientY)
      c.style.cursor = this.drag && this.drag.moved > 4 ? 'grabbing' : this.hover ? 'pointer' : 'crosshair'
    })
    c.addEventListener('pointerup', e => {
      const d = this.drag; this.drag = undefined
      if (!d || d.moved > 5) return
      const place = this.pick(e.clientX, e.clientY), p = place?.p ?? this.toWorld(e.clientX, e.clientY)
      this.actions.destination(p, place?.name ?? this.names.at(...p) ?? 'Punto marcado')
    })
    c.addEventListener('wheel', e => { e.preventDefault(); this.zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.18 : 1 / 1.18) }, { passive: false })
  }

  show(player: Point) {
    this.open = true; this.root.hidden = false; this.player = player; this.center = [...player]
    this.search.value = ''; this.list()
  }
  hide() { this.open = false; this.root.hidden = true; this.search.blur() }

  private toWorld(x: number, y: number): Point {
    const r = this.canvas.getBoundingClientRect()
    return [this.center[0] + (x - r.left - r.width / 2) / this.scale, this.center[1] + (y - r.top - r.height / 2) / this.scale]
  }
  private zoomAt(x: number, y: number, factor: number) {
    const before = this.toWorld(x, y)
    this.scale = Math.max(.22, Math.min(6, this.scale * factor))
    const after = this.toWorld(x, y)
    this.center = [this.center[0] + before[0] - after[0], this.center[1] + before[1] - after[1]]
  }
  private visible(place: Place) { return place.landmark || this.scale >= 1.6 }
  private pick(x: number, y: number) {
    const [wx, wz] = this.toWorld(x, y)
    let best: Place | undefined, d = 12 / this.scale
    for (const place of this.places) {
      if (!this.visible(place)) continue
      const dist = Math.hypot(place.p[0] - wx, place.p[1] - wz) - (place.landmark ? 6 / this.scale : 0)
      if (dist < d) { d = dist; best = place }
    }
    return best
  }
  private list() {
    const q = fold(this.search.value.trim())
    const near = (p: Place) => Math.hypot(p.p[0] - this.player[0], p.p[1] - this.player[1])
    const found = (q ? this.places.filter(p => fold(p.name + ' ' + p.detail).includes(q)) : this.places.filter(p => p.landmark))
      .sort((a, b) => (q ? 0 : 0) + near(a) - near(b)).slice(0, 14)
    this.results.replaceChildren(...found.map(p => {
      const li = document.createElement('li'), b = document.createElement('button')
      b.innerHTML = '<i style="--c:' + (p.landmark ? '#ffb347' : kindOf(p.kind)[1]) + '"></i><span><b></b><small></small></span><em></em>'
      b.querySelector('b')!.textContent = p.name
      b.querySelector('small')!.textContent = p.detail
      b.querySelector('em')!.textContent = distance(near(p))
      b.onclick = () => { this.center = [...p.p]; this.scale = Math.max(this.scale, 1.4); this.actions.destination(p.p, p.name) }
      li.append(b); return li
    }))
    if (!found.length) this.results.innerHTML = '<li class="wm-empty">Sin resultados en Miraflores</li>'
  }

  draw(player: Point, heading: number, route: Point[], destination?: { point: Point; label: string }, info = '', remaining = 0) {
    if (!this.open) return
    this.player = player
    const c = this.ctx, dpr = Math.min(2, devicePixelRatio || 1)
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) { this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr) }
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.fillStyle = '#123241'; c.fillRect(0, 0, w, h)
    const s = this.scale, ox = w / 2 - this.center[0] * s, oz = h / 2 - this.center[1] * s
    const X = (x: number) => ox + x * s, Y = (z: number) => oz + z * s
    c.imageSmoothingEnabled = s < 2.5
    c.drawImage(this.art.canvas, X(this.art.x0), Y(this.art.z0), this.art.canvas.width * s, this.art.canvas.height * s)
    // Street names (kept upright), more of them as you zoom in.
    if (s >= .6) {
      c.textAlign = 'center'; c.textBaseline = 'middle'
      for (const l of this.art.labels) {
        if (!l.major && s < 1.3) continue
        if (!l.major && l.length < 160 && s < 2.2) continue
        const x = X(l.x), y = Y(l.z)
        if (x < -100 || y < -40 || x > w + 100 || y > h + 40) continue
        c.save(); c.translate(x, y); c.rotate(l.angle)
        c.font = (l.major ? '700 ' : '600 ') + Math.round(Math.min(15, 10 + s * 1.6)) + 'px system-ui, sans-serif'
        c.lineWidth = 4; c.strokeStyle = '#0d1114e6'; c.strokeText(l.name, 0, 0)
        c.fillStyle = l.major ? '#f4e6c4' : '#c9d0d4'; c.fillText(l.name, 0, 0); c.restore()
      }
    }
    // Route.
    if (route.length > 1) {
      c.lineCap = 'round'; c.lineJoin = 'round'
      c.beginPath(); route.forEach(([x, z], i) => i ? c.lineTo(X(x), Y(z)) : c.moveTo(X(x), Y(z)))
      c.strokeStyle = '#120c03'; c.lineWidth = 9; c.stroke(); c.strokeStyle = '#ffb347'; c.lineWidth = 5; c.stroke()
    } else if (destination) {
      c.setLineDash([7, 7]); c.strokeStyle = '#ffb347'; c.lineWidth = 3
      c.beginPath(); c.moveTo(X(player[0]), Y(player[1])); c.lineTo(X(destination.point[0]), Y(destination.point[1])); c.stroke(); c.setLineDash([])
    }
    // Places: landmarks always, businesses when zoomed in.
    c.textAlign = 'left'; c.textBaseline = 'middle'
    for (const p of this.places) {
      if (!this.visible(p)) continue
      const x = X(p.p[0]), y = Y(p.p[1])
      if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue
      if (p.landmark) {
        c.fillStyle = '#0d1114'; c.beginPath(); c.arc(x, y, 9, 0, Math.PI * 2); c.fill()
        c.fillStyle = '#ffb347'; c.font = '800 12px system-ui, sans-serif'; c.textAlign = 'center'; c.fillText('★', x, y + 1)
        c.textAlign = 'left'; c.font = '700 13px system-ui, sans-serif'; c.lineWidth = 4; c.strokeStyle = '#0d1114'
        c.strokeText(p.name, x + 13, y); c.fillStyle = '#fff4dc'; c.fillText(p.name, x + 13, y)
      } else {
        c.fillStyle = kindOf(p.kind)[1]; c.strokeStyle = '#0d1114'; c.lineWidth = 2
        c.beginPath(); c.arc(x, y, 4, 0, Math.PI * 2); c.stroke(); c.fill()
        if (s >= 3.2 || p === this.hover) {
          c.font = '600 11px system-ui, sans-serif'; c.lineWidth = 3; c.strokeText(p.name, x + 7, y); c.fillStyle = '#e9edf0'; c.fillText(p.name, x + 7, y)
        }
      }
    }
    if (this.hover) {
      const x = X(this.hover.p[0]), y = Y(this.hover.p[1])
      c.strokeStyle = '#ffb347'; c.lineWidth = 2; c.beginPath(); c.arc(x, y, this.hover.landmark ? 13 : 8, 0, Math.PI * 2); c.stroke()
    }
    // Destination pin.
    if (destination) {
      const x = X(destination.point[0]), y = Y(destination.point[1])
      c.fillStyle = '#ffb347'; c.strokeStyle = '#120c03'; c.lineWidth = 3
      c.beginPath(); c.moveTo(x, y); c.arc(x, y - 18, 11, Math.PI * .78, Math.PI * .22); c.closePath(); c.stroke(); c.fill()
      c.fillStyle = '#120c03'; c.beginPath(); c.arc(x, y - 18, 4, 0, Math.PI * 2); c.fill()
    }
    // Player.
    c.save(); c.translate(X(player[0]), Y(player[1])); c.rotate(-heading)
    c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 2.5
    c.beginPath(); c.moveTo(0, -13); c.lineTo(9, 10); c.lineTo(0, 5); c.lineTo(-9, 10); c.closePath(); c.stroke(); c.fill(); c.restore()
    this.routeInfo.innerHTML = destination
      ? '<small>DESTINO</small><b></b><span>' + distance(remaining) + ' · ' + info + '</span>'
      : '<small>SIN DESTINO</small><span>Haz clic en el mapa o elige un lugar.</span>'
    if (destination) this.routeInfo.querySelector('b')!.textContent = destination.label
  }
}

export const distance = (m: number) => m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(m / 10) * 10 + ' m'
