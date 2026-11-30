import { AdditiveBlending, BufferGeometry, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Mesh, MeshBasicNodeMaterial, Object3D, PlaneGeometry, Scene } from 'three/webgpu'
import { attribute, float, fract, smoothstep, time, uv, vec3, vec4 } from 'three/tsl'
import { celdaAMundo, type Cell, type Point } from '../world/geography'
import type { Run } from './api-client'
import type { Walker } from './residents'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any
/** Dashboard colours (CLAUDE.md): route, start, expanded, frontier. */
const color = { route: [0.75, .22, .17], start: [.18, .55, .34], expanded: [.61, .76, .87], frontier: [.96, .77, .42] }

/** Glowing ribbon with chevrons flowing towards the destination (uv.x = metres along the path). */
function ribbonMaterial(rgb: number[]) {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, fog: false })
  const along: N = uv().x, across: N = uv().y.sub(.5).abs()
  const chevron = fract(along.mul(.5).sub(across.mul(.9)).sub(time.mul(1.4)))
  const flow = smoothstep(.55, .75, chevron).mul(smoothstep(1, .8, chevron))
  const edge = smoothstep(.5, .35, across)
  m.colorNode = vec4(vec3(...rgb).mul(edge.mul(.55).add(flow.mul(1.3))), 1)
  return m
}
/** Flat search-trace cells, coloured per instance (expanded / frontier), revealed progressively. */
function cellMaterial() {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false })
  const c: N = attribute('_tint', 'vec3'), d: N = uv().sub(.5).abs(), border = d.x.max(d.y)
  m.colorNode = vec4(c, smoothstep(.5, .4, border).mul(.55))
  return m
}

function ribbon(points: Point[], width: number, y: number): BufferGeometry {
  const pos: number[] = [], uvs: number[] = []
  let along = 0
  for (let i = 0; i < points.length; i++) {
    const p = points[i], a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)]
    let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l
    if (i) along += Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1])
    pos.push(p[0] + dz * width / 2, y, p[1] - dx * width / 2, p[0] - dz * width / 2, y, p[1] + dx * width / 2)
    uvs.push(along, 0, along, 1)
  }
  const idx: number[] = []
  for (let i = 1; i < points.length; i++) { const k = (i - 1) * 2; idx.push(k, k + 1, k + 3, k, k + 3, k + 2) }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new Float32BufferAttribute(uvs, 2)); g.setIndex(idx)
  return g
}
function clear(g: Group) { for (const o of [...g.children] as Mesh[]) { g.remove(o); if (!o.userData.shared) o.geometry.dispose() } }

/**
 * F3 laboratory overlay: every featured NPC's remaining route as a flowing ribbon with a beacon at
 * its destination, and the selected search trace (expanded and frontier cells) growing on the ground.
 */
export class Overlay {
  private routes = new Group(); private traces = new Group(); private activity = new Group()
  private routeMat = ribbonMaterial(color.route); private activityMat = ribbonMaterial([.95, .7, .38]); private traceRouteMat = ribbonMaterial([1, .35, .25])
  private beacon = new CylinderGeometry(.35, .35, 14, 12, 1, true); private beaconMat = ribbonMaterial(color.start)
  private cells?: { mesh: InstancedMesh; events: Run['traza']; n: number }
  visible = false
  private time = 0
  constructor(scene: Scene) { scene.add(this.routes, this.traces, this.activity); this.routes.visible = this.traces.visible = false }
  show(value: boolean) { this.visible = value; this.routes.visible = this.traces.visible = value }
  mark(paths: Cell[][], points: Cell[] = []) {
    clear(this.activity)
    for (const p of paths) if (p.length > 1) this.activity.add(new Mesh(ribbon(p.map(c => celdaAMundo(...c)), .9, .4), this.activityMat))
    void points
  }
  trace(run: Run) {
    clear(this.traces)
    const events = run.traza, mesh = new InstancedMesh(new PlaneGeometry(1.8, 1.8).rotateX(-Math.PI / 2), cellMaterial(), Math.max(1, events.length))
    const tint = new Float32Array(Math.max(1, events.length) * 3), dummy = new Object3D()
    events.forEach((e, i) => {
      const [x, z] = celdaAMundo(...e.posicion)
      dummy.position.set(x, e.tipo === 'expandido' ? .24 : .27, z); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix)
      tint.set(e.tipo === 'expandido' ? color.expanded : color.frontier, i * 3)
    })
    mesh.geometry.setAttribute('_tint', new Float32BufferAttribute(tint, 3))
    mesh.count = 0; mesh.renderOrder = 7; mesh.frustumCulled = false
    this.traces.add(mesh)
    this.cells = { mesh, events, n: 0 }
    if (run.ruta.length > 1) { const r = new Mesh(ribbon(run.ruta.map(c => celdaAMundo(...c)), 1.4, .5), this.traceRouteMat); r.renderOrder = 8; this.traces.add(r) }
  }
  update(dt: number, actors: Walker[]) {
    if (!this.visible) return
    this.time -= dt
    if (this.time <= 0) {
      this.time = .25; clear(this.routes)
      for (const actor of actors) {
        const remaining = actor.remaining(); if (remaining.length < 2) continue
        const pts = remaining.map(c => celdaAMundo(...c))
        const r = new Mesh(ribbon(pts, 1.1, .35), this.routeMat); r.renderOrder = 8; this.routes.add(r)
        const end = pts[pts.length - 1], b = new Mesh(this.beacon, this.beaconMat); b.userData.shared = true; b.position.set(end[0], 7, end[1]); this.routes.add(b)
      }
    }
    const c = this.cells
    if (!c || c.n >= c.events.length) return
    c.n = Math.min(c.events.length, c.n + Math.ceil(dt * Math.max(60, c.events.length / 5)))
    c.mesh.count = c.n
  }
}
