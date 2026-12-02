import { BoxGeometry, Color, Group, InstancedMesh, MeshBasicMaterial, Object3D, OctahedronGeometry, type Scene, type Vector3 } from 'three/webgpu'
import { celdaAMundo, type Cell } from '../world/geography'

type P3 = [number, number, number]
export interface PathSource {
  /** Ambient walkers: their remaining A* plan and state. */
  walkers: () => { pts: P3[]; state: string; expanded: number }[]
  /** AI traffic: position, lane end and the next three planned lanes. */
  cars: () => P3[][]
  /** Engine-driven NPCs: remaining grid route (npc_nav A*). */
  engine: () => { cells: Cell[]; y: number }[]
  ground: (x: number, z: number) => number
}

const MAX_NODES = 1400, MAX_SEGMENTS = 2600
const COLORS = {
  walk: new Color('#7fe3ff'), pause: new Color('#9aa3a8'), flee: new Color('#ff5a4a'), next: new Color('#ffe066'),
  goal: new Color('#ff3b6b'), car: new Color('#ffa63d'), engine: new Color('#c08bff'),
}

/**
 * F3 pathfinding view, in the spirit of a voxel sandbox's mob debug renderer: every nearby agent's
 * planned path as a line through node boxes, the next node highlighted and the destination marked.
 * Walkers plan with A* over the sidewalk graph, drivers commit to their next three turns and the
 * engine's NPCs follow npc_nav A* routes on the 2 m grid.
 */
export class PathDebug {
  readonly group = new Group()
  private nodes = new InstancedMesh(new BoxGeometry(.26, .26, .26), new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: .9, depthWrite: false }), MAX_NODES)
  private goals = new InstancedMesh(new OctahedronGeometry(.45), new MeshBasicMaterial({ color: '#ffffff', depthWrite: false }), 200)
  /** Path segments as thin flat bars (1-pixel lines vanish at a distance). */
  private lines = new InstancedMesh(new BoxGeometry(1, .05, 1).translate(0, 0, .5), new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: .85, depthWrite: false }), MAX_SEGMENTS)
  private timer = 0
  private spin = 0
  private dummy = new Object3D()
  visible = false
  summary = ''
  constructor(scene: Scene, private source: PathSource) {
    for (const o of [this.nodes, this.goals, this.lines]) { o.frustumCulled = false; o.renderOrder = 9 }
    this.nodes.count = this.goals.count = this.lines.count = 0
    this.group.add(this.nodes, this.goals, this.lines)
    this.group.visible = false
    scene.add(this.group)
  }
  show(value: boolean) { this.visible = this.group.visible = value; this.timer = 0 }
  update(dt: number, camera: Vector3) {
    if (!this.visible) return
    this.spin += dt * 2
    this.timer -= dt
    if (this.timer > 0) { this.spinGoals(); return }
    this.timer = .15
    let n = 0, g = 0, seg = 0
    const near = (p: P3, r: number) => (p[0] - camera.x) ** 2 + (p[2] - camera.z) ** 2 < r * r
    const node = (p: P3, color: Color, scale = 1) => {
      if (n >= MAX_NODES) return
      this.dummy.position.set(p[0], p[1] + .16, p[2]); this.dummy.rotation.set(0, 0, 0); this.dummy.scale.setScalar(scale); this.dummy.updateMatrix()
      this.nodes.setMatrixAt(n, this.dummy.matrix); this.nodes.setColorAt(n++, color)
    }
    const goal = (p: P3, color: Color) => {
      if (g >= 200) return
      this.dummy.position.set(p[0], p[1] + 1.1, p[2]); this.dummy.rotation.set(0, this.spin, 0); this.dummy.scale.setScalar(1); this.dummy.updateMatrix()
      this.goals.setMatrixAt(g, this.dummy.matrix); this.goals.setColorAt(g++, color)
    }
    const line = (a: P3, b: P3, color: Color, lift = .16, width = .12) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
      if (seg >= MAX_SEGMENTS || len < .01) return
      this.dummy.position.set(a[0], a[1] + lift, a[2]); this.dummy.lookAt(b[0], b[1] + lift, b[2]); this.dummy.scale.set(width, 1, len); this.dummy.updateMatrix()
      this.lines.setMatrixAt(seg, this.dummy.matrix); this.lines.setColorAt(seg++, color)
    }
    let walkers = 0, steps = 0, expanded = 0
    for (const w of this.source.walkers()) {
      if (!near(w.pts[0], 75)) continue
      walkers++; expanded += w.expanded
      const c = w.state === 'huye' ? COLORS.flee : w.state === 'pausa' ? COLORS.pause : COLORS.walk
      for (let i = 1; i < w.pts.length; i++) {
        line(w.pts[i - 1], w.pts[i], c)
        node(w.pts[i], i === 1 ? COLORS.next : c, i === 1 ? 1.35 : 1)
        steps++
      }
      if (w.pts.length > 1) goal(w.pts[w.pts.length - 1], COLORS.goal)
    }
    let cars = 0
    for (const pts of this.source.cars()) {
      if (!pts.length || !near(pts[0], 110)) continue
      cars++
      for (let i = 1; i < pts.length; i++) { line(pts[i - 1], pts[i], COLORS.car, .5, .22); node([pts[i][0], pts[i][1] + .35, pts[i][2]], i === 1 ? COLORS.next : COLORS.car, 1.6) }
    }
    let engine = 0
    for (const { cells, y } of this.source.engine()) {
      if (cells.length < 2) continue
      const pts = cells.map(c => { const [x, z] = celdaAMundo(...c); return [x, this.source.ground(x, z) || y, z] as P3 })
      if (!near(pts[0], 110)) continue
      engine++
      for (let i = 1; i < pts.length; i++) { line(pts[i - 1], pts[i], COLORS.engine, .22); if (i % 3 === 0 || i === pts.length - 1) node(pts[i], COLORS.engine, .8) }
      goal(pts[pts.length - 1], COLORS.engine)
    }
    this.nodes.count = n; this.goals.count = g
    this.nodes.instanceMatrix.needsUpdate = this.goals.instanceMatrix.needsUpdate = true
    if (this.nodes.instanceColor) this.nodes.instanceColor.needsUpdate = true
    if (this.goals.instanceColor) this.goals.instanceColor.needsUpdate = true
    this.lines.count = seg; this.lines.instanceMatrix.needsUpdate = true
    if (this.lines.instanceColor) this.lines.instanceColor.needsUpdate = true
    this.summary = walkers + ' peatones (A* en veredas, ' + steps + ' nodos por recorrer, ' + expanded + ' expandidos) · ' + cars + ' autos (próximos giros) · ' + engine + ' NPC del motor'
  }
  private spinGoals() {
    for (let i = 0; i < this.goals.count; i++) {
      this.goals.getMatrixAt(i, this.dummy.matrix); this.dummy.matrix.decompose(this.dummy.position, this.dummy.quaternion, this.dummy.scale)
      this.dummy.rotation.set(0, this.spin, 0); this.dummy.updateMatrix(); this.goals.setMatrixAt(i, this.dummy.matrix)
    }
    this.goals.instanceMatrix.needsUpdate = true
  }
}
