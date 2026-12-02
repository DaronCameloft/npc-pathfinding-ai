import { BufferGeometry, Color, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Object3D } from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { makeCar, vehicleSpecs } from '../actors/models'
import { Vector3 } from 'three/webgpu'
import { IMPORTED, importedCar, importedLod, importedSpec, PAINTS } from '../actors/vehicles'

/** Parked-car obstacle for the physics world: centre, yaw and half extents. */
export interface Obstacle { x: number; z: number; yaw: number; hw: number; hl: number; hh: number }

/** Bakes one vehicle model (all meshes, material colours) into a single vertex-coloured geometry. */
function bake(type: number, paint: string) {
  const tint = new Color(paint)
  const lod = type >= 6 ? importedLod(IMPORTED[type - 6]) : undefined
  if (lod) {
    const g = lod.clone(), col = g.getAttribute('color'), pbr = g.getAttribute('_pbr')
    for (let i = 0; i < col.count; i++) if (pbr.getZ(i) > .5) col.setXYZ(i, tint.r, tint.g, tint.b)
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(name)) g.deleteAttribute(name)
    return g
  }
  const root = makeCar(type).root
  root.updateMatrixWorld(true)
  const parts: BufferGeometry[] = []
  root.traverse(o => {
    if (!(o instanceof Mesh)) return
    const g = (o.geometry as BufferGeometry).clone().applyMatrix4(o.matrixWorld)
    const material = (Array.isArray(o.material) ? o.material[0] : o.material) as MeshStandardMaterial
    const n = g.getAttribute('position').count
    const pbr = g.getAttribute('_pbr'), col = g.getAttribute('color')
    if (material.name === 'vidrio') g.deleteAttribute('color')
    else if (pbr && col) for (let i = 0; i < n; i++) if (pbr.getZ(i) > .5) col.setXYZ(i, tint.r, tint.g, tint.b)
    if (!g.getAttribute('color')) {
      const c = material.name === 'vidrio' ? new Color(.05, .07, .08) : new Color(material.color ?? 0xffffff), colors = new Float32Array(n * 3)
      for (let i = 0; i < n; i++) c.toArray(colors, i * 3)
      g.setAttribute('color', new Float32BufferAttribute(colors, 3))
    }
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(name)) g.deleteAttribute(name)
    parts.push(g.index ? g.toNonIndexed() : g)
  })
  return mergeGeometries(parts)!
}

// Lima's kerbs: SUVs and pickups (imported models 6-10) with the odd combi.
const MIX = [6, 6, 6, 6, 10, 10, 7, 8, 1]

/** Static parked cars, instanced per vehicle type; returns the obstacles for collisions. */
export function buildParked(spots: [number, number, number][], groundY: (x: number, z: number) => number) {
  const group = new Group(), dummy = new Object3D(), obstacles: Obstacle[] = []
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: .42, metalness: .1 })
  const byType = new Map<number, Matrix4[]>(), regionsList: { mesh: InstancedMesh; x: number; z: number }[] = []
  /** Every bay remembers its instance so a full-detail car can take its place up close. */
  interface Bay { x: number; z: number; yaw: number; type: number; variant: number; matrix: Matrix4; mesh?: InstancedMesh; index: number; car?: Group }
  const bays: Bay[] = [], byMatrix = new Map<Matrix4, Bay>()
  const variantPaint = (type: number, v: number) => PAINTS[(type * 3 + v * 4) % PAINTS.length]
  spots.forEach(([x, z, yaw], i) => {
    const h = Math.abs(Math.sin(i * 12.9898 + x) * 43758.5453)
    let type = MIX[Math.floor(h) % MIX.length]
    if (type >= 6 && !importedLod(IMPORTED[type - 6])) type = 2
    const variant = type >= 6 ? Math.floor(h * 7) % 3 : 0
    const spec = type >= 6 ? importedSpec(IMPORTED[type - 6])! : vehicleSpecs[type]
    dummy.position.set(x, groundY(x, z), z); dummy.rotation.set(0, yaw, 0); dummy.updateMatrix()
    const k = type * 10 + variant
    let list = byType.get(k); if (!list) byType.set(k, list = [])
    const matrix = dummy.matrix.clone(); list.push(matrix)
    const bay: Bay = { x, z, yaw, type, variant, matrix, index: -1 }; bays.push(bay); byMatrix.set(matrix, bay)
    obstacles.push({ x, z, yaw, hw: spec.w / 2, hl: spec.l / 2, hh: spec.h / 2 })
  })
  for (const [k, matrices] of byType) {
    const type = Math.floor(k / 10), variant = k % 10
    // Small 150 m regions, drawn only near the camera.
    const regions = new Map<string, Matrix4[]>()
    for (const m of matrices) {
      const k = Math.floor(m.elements[12] / 150) + '/' + Math.floor(m.elements[14] / 150)
      let r = regions.get(k); if (!r) regions.set(k, r = []); r.push(m)
    }
    const geometry = bake(type, variantPaint(type, variant))
    for (const list of regions.values()) {
      const mesh = new InstancedMesh(geometry, material, list.length)
      list.forEach((m, i) => { mesh.setMatrixAt(i, m); const b = byMatrix.get(m); if (b) { b.mesh = mesh; b.index = i } })
      mesh.computeBoundingSphere(); mesh.castShadow = true; mesh.receiveShadow = true
      group.add(mesh)
      regionsList.push({ mesh, x: (Math.floor(list[0].elements[12] / 150) + .5) * 150, z: (Math.floor(list[0].elements[14] / 150) + .5) * 150 })
    }
  }
  console.info(spots.length, 'autos estacionados')
  // Near pool: real models (glass, wheels, full materials) for the bays closest to the camera.
  const hidden = new Matrix4().makeScale(0, 0, 0), pool = new Map<string, Group[]>(), active = new Set<Bay>()
  const grid = new Map<string, Bay[]>()
  for (const b of bays) { const k = Math.floor(b.x / 50) + ',' + Math.floor(b.z / 50); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(b) }
  function release(b: Bay) {
    if (!b.car) return
    b.car.removeFromParent(); const k = b.type + '/' + b.variant; let l = pool.get(k); if (!l) pool.set(k, l = []); l.push(b.car); b.car = undefined
    if (b.mesh) { b.mesh.setMatrixAt(b.index, b.matrix); b.mesh.instanceMatrix.needsUpdate = true }
    active.delete(b)
  }
  function acquire(b: Bay) {
    if (b.type < 6) return
    const k = b.type + '/' + b.variant
    const car = pool.get(k)?.pop() ?? importedCar(IMPORTED[b.type - 6], variantPaint(b.type, b.variant))?.root
    if (!car) return
    car.position.set(b.x, b.matrix.elements[13], b.z); car.rotation.set(0, b.yaw, 0)
    group.add(car); b.car = car; active.add(b)
    if (b.mesh) { b.mesh.setMatrixAt(b.index, hidden); b.mesh.instanceMatrix.needsUpdate = true }
  }
  return { group, obstacles, update(camera: Vector3, reach = 220) {
    for (const r of regionsList) r.mesh.visible = Math.hypot(camera.x - r.x, camera.z - r.z) < reach + 106
    for (const b of [...active]) if (Math.hypot(b.x - camera.x, b.z - camera.z) > 55) release(b)
    const near: Bay[] = []
    const cx = Math.floor(camera.x / 50), cz = Math.floor(camera.z / 50)
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const b of grid.get((cx + i) + ',' + (cz + j)) ?? []) if (!b.car && Math.hypot(b.x - camera.x, b.z - camera.z) < 45) near.push(b)
    near.sort((a, b) => Math.hypot(a.x - camera.x, a.z - camera.z) - Math.hypot(b.x - camera.x, b.z - camera.z))
    for (const b of near.slice(0, Math.max(0, 16 - active.size))) acquire(b)
  } }
}