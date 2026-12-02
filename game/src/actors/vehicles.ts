import { BufferGeometry, Color, Group, Mesh, MeshStandardNodeMaterial, Object3D } from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { attribute, float, mix, uniform, vec3, vec4 } from 'three/tsl'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any

/** Imported car models (tools/import-vehicles.ts). Order defines their vehicle type numbers. */
export const IMPORTED = ['suv', 'pickup', 'pickup-hd', 'dually', 'coupe'] as const
export interface ImportedSpec { name: string; w: number; l: number; h: number; wheelRadius: number; credit: string }

const prototypes = new Map<string, { root: Object3D; spec: ImportedSpec; lod?: BufferGeometry }>()
export const vehicleNight: N = uniform(0)

/** Paint palette seen on Lima's streets: lots of white, silver and grey, some red, blue and black. */
export const PAINTS = ['#e9e9e6', '#e9e9e6', '#b9bcbf', '#8d9196', '#2c2f33', '#15171a', '#7a1f1f', '#203c66', '#5e6a5c', '#c9b48d']

export async function loadVehicles() {
  if (prototypes.size) return
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  await Promise.all(IMPORTED.map(async id => {
    try {
      const gltf = await loader.loadAsync('/models/vehicles/' + id + '.glb')
      const root = gltf.scene.children.find(o => o.name !== 'lod') ?? gltf.scene
      const lod = gltf.scene.getObjectByName('lod')
      let geometry: BufferGeometry | undefined
      lod?.traverse(o => { if (o instanceof Mesh) geometry = o.geometry })
      prototypes.set(id, { root, spec: root.userData as ImportedSpec, lod: geometry })
    } catch (e) { console.warn('Vehículo no disponible', id, e) }
  }))
}
export const importedSpec = (id: string) => prototypes.get(id)?.spec
/** ~2.5k-triangle single-mesh version (vertex colours, _pbr) for parked cars. */
export const importedLod = (id: string) => prototypes.get(id)?.lod

const glassMaterial = (() => {
  const m = new MeshStandardNodeMaterial({ transparent: true })
  m.colorNode = vec4(.05, .07, .08, .82)
  m.roughnessNode = float(.04); m.metalnessNode = float(.6)
  return m
})()
const lightMaterial = (() => {
  const m = new MeshStandardNodeMaterial()
  const c: N = attribute('color', 'vec3')
  m.colorNode = vec4(c, 1)
  m.roughnessNode = float(.2)
  // Headlights (bright vertex colour) glow white, tail lights (red) glow red at night.
  m.emissiveNode = c.mul(vehicleNight.mul(2.4).add(.05))
  return m
})()
function bodyMaterial(tint: Color) {
  const m = new MeshStandardNodeMaterial()
  const c: N = attribute('color', 'vec3'), pbr: N = attribute('_pbr', 'vec3'), paint: N = pbr.z
  const t: N = uniform(tint as N)
  const rgb: N = mix(c, t, paint)
  m.colorNode = vec4(rgb, 1) as N
  // Car paint: fairly glossy dielectric; metallic flake would tint white cars with the sky.
  m.roughnessNode = mix(pbr.x.max(.25), float(.32), paint)
  m.metalnessNode = mix(pbr.y, float(.08), paint)
  return m
}

/**
 * Same shape as actors/models.ts makeCar(): root children are the four wheel pivots followed
 * by the body group (`roof`), so physics, traffic and crashes work unchanged.
 */
export function importedCar(id: string, tint: string | number) {
  const proto = prototypes.get(id)
  if (!proto) return undefined
  const spec = proto.spec, root = new Group(), roof = new Group(), material = bodyMaterial(new Color(tint))
  const wheels: Group[] = [], wheelPositions: [number, number, number][] = []
  for (const child of proto.root.children) {
    const copy = child.clone(true)
    copy.traverse(o => {
      if (!(o instanceof Mesh)) return
      const name = (o.material as { name?: string }).name
      o.material = name === 'vidrio' ? glassMaterial : name === 'luces' ? lightMaterial : material
      o.castShadow = name !== 'vidrio'; o.receiveShadow = true
    })
    if (/^wheel_/.test(child.name)) {
      const pivot = new Group(), spin = new Group()
      pivot.position.copy(child.position); copy.position.set(0, 0, 0)
      spin.add(copy); pivot.add(spin)
      wheels.push(pivot); wheelPositions.push([child.position.x, child.position.y, child.position.z])
    } else roof.add(copy)
  }
  // Physics and traffic expect front wheels first.
  const order = wheels.map((w, i) => ({ w, p: wheelPositions[i] })).sort((a, b) => b.p[2] - a.p[2])
  for (const { w } of order) root.add(w)
  root.add(roof)
  // Distance LOD: one ~7k-triangle mesh replaces body and wheels far from the camera.
  const low = proto.lod ? new Mesh(proto.lod, material) : undefined
  if (low) { low.visible = false; low.castShadow = true; root.add(low) }
  let far = false
  const lod = (value: boolean) => {
    if (!low || value === far) return
    far = value; low.visible = value; roof.visible = !value; for (const w of wheels) w.visible = !value
  }
  return { root, roof, wheels: order.map(o => o.w), wheelPositions: order.map(o => o.p), wheelRadius: spec.wheelRadius, spec, lod }
}
