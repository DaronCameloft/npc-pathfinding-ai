import { BufferGeometry, Color, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Object3D } from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { makeCar, vehicleSpecs } from '../actors/models'
import { Vector3 } from 'three/webgpu'
import { IMPORTED, importedLod, importedSpec, PAINTS } from '../actors/vehicles'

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
const MIX = [6, 6, 6, 7, 8, 10, 10, 9, 1]

/** Static parked cars, instanced per vehicle type; returns the obstacles for collisions. */
export function buildParked(spots: [number, number, number][], groundY: (x: number, z: number) => number) {
  const group = new Group(), dummy = new Object3D(), obstacles: Obstacle[] = []
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: .45, metalness: .35 })
  const byType = new Map<number, Matrix4[]>(), regionsList: { mesh: InstancedMesh; x: number; z: number }[] = []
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
    list.push(dummy.matrix.clone())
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
      list.forEach((m, i) => mesh.setMatrixAt(i, m))
      mesh.computeBoundingSphere(); mesh.castShadow = true; mesh.receiveShadow = true
      group.add(mesh)
      regionsList.push({ mesh, x: (Math.floor(list[0].elements[12] / 150) + .5) * 150, z: (Math.floor(list[0].elements[14] / 150) + .5) * 150 })
    }
  }
  console.info(spots.length, 'autos estacionados')
  return { group, obstacles, update(camera: Vector3, reach = 220) { for (const r of regionsList) r.mesh.visible = Math.hypot(camera.x - r.x, camera.z - r.z) < reach + 106 } }
}
