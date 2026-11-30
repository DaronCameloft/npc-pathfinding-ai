import { BufferGeometry, Color, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Object3D } from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { makeCar, vehicleSpecs } from '../actors/models'

/** Parked-car obstacle for the physics world: centre, yaw and half extents. */
export interface Obstacle { x: number; z: number; yaw: number; hw: number; hl: number; hh: number }

/** Bakes one vehicle model (all meshes, material colours) into a single vertex-coloured geometry. */
function bake(type: number) {
  const root = makeCar(type).root
  root.updateMatrixWorld(true)
  const parts: BufferGeometry[] = []
  root.traverse(o => {
    if (!(o instanceof Mesh)) return
    const g = (o.geometry as BufferGeometry).clone().applyMatrix4(o.matrixWorld)
    const material = (Array.isArray(o.material) ? o.material[0] : o.material) as MeshStandardMaterial
    const n = g.getAttribute('position').count
    if (!g.getAttribute('color')) {
      const c = new Color(material.color ?? 0xffffff), colors = new Float32Array(n * 3)
      for (let i = 0; i < n; i++) c.toArray(colors, i * 3)
      g.setAttribute('color', new Float32BufferAttribute(colors, 3))
    }
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(name)) g.deleteAttribute(name)
    parts.push(g.index ? g.toNonIndexed() : g)
  })
  return mergeGeometries(parts)!
}

// Lima's kerbs: mostly taxis, sedans and SUVs; the odd combi.
const MIX = [0, 0, 2, 2, 2, 3, 3, 1]

/** Static parked cars, instanced per vehicle type; returns the obstacles for collisions. */
export function buildParked(spots: [number, number, number][], groundY: (x: number, z: number) => number) {
  const group = new Group(), dummy = new Object3D(), obstacles: Obstacle[] = []
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: .45, metalness: .35 })
  const byType = new Map<number, Matrix4[]>()
  spots.forEach(([x, z, yaw], i) => {
    const type = MIX[Math.floor(Math.abs(Math.sin(i * 12.9898 + x) * 43758.5453)) % MIX.length]
    const spec = vehicleSpecs[type]
    dummy.position.set(x, groundY(x, z), z); dummy.rotation.set(0, yaw, 0); dummy.updateMatrix()
    let list = byType.get(type); if (!list) byType.set(type, list = [])
    list.push(dummy.matrix.clone())
    obstacles.push({ x, z, yaw, hw: spec.w / 2, hl: spec.l / 2, hh: spec.h / 2 })
  })
  for (const [type, matrices] of byType) {
    // Split into ~400 m regions so each batch is culled on its own.
    const regions = new Map<string, Matrix4[]>()
    for (const m of matrices) {
      const k = Math.floor(m.elements[12] / 400) + '/' + Math.floor(m.elements[14] / 400)
      let r = regions.get(k); if (!r) regions.set(k, r = []); r.push(m)
    }
    const geometry = bake(type)
    for (const list of regions.values()) {
      const mesh = new InstancedMesh(geometry, material, list.length)
      list.forEach((m, i) => mesh.setMatrixAt(i, m))
      mesh.computeBoundingSphere(); mesh.castShadow = true; mesh.receiveShadow = true
      group.add(mesh)
    }
  }
  return { group, obstacles }
}
