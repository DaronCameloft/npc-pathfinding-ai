import {
  BoxGeometry, BufferGeometry, CapsuleGeometry, Color, CylinderGeometry, Float32BufferAttribute,
  Group, Matrix4, Mesh, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3,
} from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const paint = new MeshStandardMaterial({ vertexColors: true, roughness: 0.72 })
const glass = new MeshStandardMaterial({ color: 0x456878, roughness: 0.23, metalness: 0.32, transparent: true, opacity: 0.81 })
const lamps = new MeshStandardMaterial({ color: 0xfff3cf, emissive: 0xffd891, emissiveIntensity: 1.1 })
const redLens = new MeshStandardMaterial({ color: 0xff4529, emissive: 0xff371c, emissiveIntensity: 0.7 })
const reference = {
  box: new BoxGeometry(1, 1, 1),
  round: new SphereGeometry(0.5, 12, 8),
  capsule: new CapsuleGeometry(0.25, 0.5, 4, 10).scale(2, 1, 2),
  tire: new CylinderGeometry(0.5, 0.5, 1, 14).rotateZ(Math.PI / 2),
}
type Triple = [number, number, number]
type Primitive = keyof typeof reference

class ModelParts {
  private parts: BufferGeometry[] = []
  // Beveled eight-point sections give panel, hood and roof a continuous silhouette.
  shell(color: number, rings: [width: number, length: number, y: number, z: number][]) {
    this.addPainted(bodyShell(rings), color)
  }
  private addPainted(geometry: BufferGeometry, color: number) {
    const tint = new Color(color)
    const colors = new Float32Array(geometry.getAttribute('position').count * 3)
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i)
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
    this.parts.push(geometry)
  }
  piece(shape: Primitive, color: number, position: Triple, size: Triple, tilt = 0) {
    const rotation = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tilt)
    const transform = new Matrix4().compose(new Vector3(...position), rotation, new Vector3(...size))
    const geometry = reference[shape].clone().applyMatrix4(transform)
    this.addPainted(geometry, color)
  }
  mesh() {
    const merged = mergeGeometries(this.parts)!
    for (const part of this.parts) part.dispose()
    const mesh = new Mesh(merged, paint)
    mesh.castShadow = true
    mesh.receiveShadow = true
    return mesh
  }
}

function bodyShell(rings: [number, number, number, number][]) {
  const vertices: number[] = [], uv: number[] = [], indices: number[] = []
  const rim = [[-0.79, -1], [0.79, -1], [1, -0.89], [1, 0.89], [0.79, 1], [-0.79, 1], [-1, 0.89], [-1, -0.89]]
  for (const [w, l, y, cz] of rings) {
    for (const [x, z] of rim) {
      vertices.push(x * w / 2, y, cz + z * l / 2)
      uv.push((x + 1) / 2, (z + 1) / 2)
    }
  }
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < 8; i++) {
      const current = r * 8 + i, next = r * 8 + (i + 1) % 8
      indices.push(current, current + 8, next, current + 8, next + 8, next)
    }
  }
  const last = (rings.length - 1) * 8
  for (let i = 1; i < 7; i++) indices.push(last, last + i + 1, last + i)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

// All avatars share adult proportions. Clothes and hair silhouettes distinguish the cast.
export function makePerson(index: number, courier = false) {
  const jackets = [0xb75a35, 0x3b6972, 0x9d8265, 0x566c4c, 0x773f50, 0xddd1ac]
  const skin = [0xc18c69, 0x976947, 0xbd8759, 0xab7655][index % 4]
  const jacket = courier ? 0x137679 : jackets[index % jackets.length]
  const root = new Group()
  const skeleton = new Group()
  root.add(skeleton)
  const torso = new ModelParts()
  torso.piece('capsule', jacket, [0, 1.16, 0], [0.49, 0.66, 0.32])
  torso.piece('box', 0x272d31, [0, 0.92, 0], [0.38, 0.1, 0.28])
  torso.piece('capsule', skin, [0, 1.48, 0], [0.15, 0.18, 0.15])
  torso.piece('round', skin, [0, 1.64, 0.012], [0.26, 0.34, 0.265])
  torso.piece('round', 0x342924, [0, 1.73, -0.013], [0.277, 0.2, 0.275])
  torso.piece('round', skin, [0, 1.635, 0.133], [0.06, 0.08, 0.069])
  for (const side of [-1, 1]) {
    torso.piece('round', skin, [side * 0.133, 1.63, 0], [0.044, 0.075, 0.047])
    torso.piece('box', 0x332826, [side * 0.052, 1.664, 0.13], [0.032, 0.014, 0.01])
  }
  if (courier) {
    torso.piece('round', 0x233539, [0, 1.755, -0.012], [0.302, 0.175, 0.304])
    torso.piece('box', 0xe9b34f, [0, 1.813, 0], [0.047, 0.013, 0.198])
    torso.piece('box', 0xca8945, [0, 1.19, -0.226], [0.4, 0.47, 0.17])
    torso.piece('box', 0x243d3d, [0, 1.37, -0.32], [0.41, 0.11, 0.035])
    torso.piece('box', 0xe9d4a1, [0, 1.12, -0.319], [0.28, 0.035, 0.02])
    for (const side of [-1, 1]) torso.piece('box', 0x273b36, [side * 0.147, 1.24, 0.137], [0.052, 0.39, 0.035], -0.1)
  }
  skeleton.add(torso.mesh())
  const knees: Group[] = []
  function limb(arm: boolean, side: number) {
    const pivot = new Group()
    pivot.position.set(side * (arm ? 0.239 : 0.117), arm ? 1.381 : 0.917, 0)
    const pieces = new ModelParts()
    if (arm) {
      pieces.piece('capsule', jacket, [0, -0.133, 0], [0.147, 0.345, 0.15])
      pieces.piece('capsule', skin, [0, -0.365, 0.036], [0.11, 0.27, 0.116], -0.17)
      pieces.piece('round', skin, [0, -0.494, 0.056], [0.097, 0.137, 0.113])
    } else {
      pieces.piece('capsule', 0x303e47, [0, -0.21, 0], [0.201, 0.46, 0.215])
      const shin = new ModelParts()
      shin.piece('capsule', 0x35434a, [0, -0.19, -0.01], [0.146, 0.44, 0.155])
      shin.piece('capsule', 0x2b2d2e, [0, -0.422, 0.04], [0.178, 0.142, 0.289])
      shin.piece('box', 0xb9ac8e, [0, -0.482, 0.038], [0.149, 0.04, 0.241])
      const knee = new Group()
      knee.position.y = -0.4
      knee.add(shin.mesh())
      pivot.add(knee)
      knees.push(knee)
    }
    pivot.add(pieces.mesh())
    skeleton.add(pivot)
    return pivot
  }
  const legs = [limb(false, -1), limb(false, 1)]
  const arms = [limb(true, -1), limb(true, 1)]
  let phase = index
  function animate(dt: number, speed: number, crouch = false, guard = false, punch = 0, combo = 0) {
    phase += dt * Math.min(12, speed * 3.7)
    const stride = Math.sin(phase) * Math.min(0.86, speed * 0.23)
    for (let i = 0; i < 2; i++) {
      const step = i === 0 ? stride : -stride
      legs[i].rotation.x = step + (crouch ? -0.38 : 0)
      knees[i].rotation.x = Math.max(0, -step) * 0.7 + (crouch ? 0.6 : 0)
      arms[i].rotation.x = guard ? -1.35 : -step * 0.77
      arms[i].rotation.z = guard ? (i === 0 ? 0.48 : -0.48) : 0
    }
    if (punch > 0) arms[combo % 2].rotation.x -= Math.sin(Math.PI * punch) * 1.6
    skeleton.position.set(0, Math.abs(stride) * 0.035, 0)
    skeleton.rotation.x = 0
    skeleton.scale.y = crouch ? 0.7 : 1
  }
  function ride() {
    skeleton.rotation.x = 0.16
    skeleton.position.set(0, -0.1, -0.1)
    skeleton.scale.y = 1
    for (let i = 0; i < 2; i++) {
      legs[i].rotation.x = -1.26
      knees[i].rotation.x = 1.64
      arms[i].rotation.set(-1.05, 0, 0)
    }
  }
  return { root, animate, ride }
}

export const vehicleSpecs = [
  { name: 'Taxi compacto', w: 1.48, l: 3.36, h: 1.48, color: 0xe4b345 },
  { name: 'Combi', w: 1.88, l: 4.85, h: 2.12, color: 0xccd4c6 },
  { name: 'Sedán', w: 1.77, l: 4.42, h: 1.46, color: 0x548080 },
  { name: 'Camioneta', w: 1.91, l: 4.64, h: 1.8, color: 0x935b47 },
  { name: 'Moto', w: 0.72, l: 2.08, h: 1.13, color: 0xb64930 },
  { name: 'Bus urbano', w: 2.34, l: 8.1, h: 2.75, color: 0xbacbbc },
] as const

export function makeDriver(type: number) {
  if (type === 4) {
    const person = makePerson(1)
    person.ride()
    return person.root
  }
  const spec = vehicleSpecs[type], { w, l, h } = spec
  const parts = new ModelParts()
  const pos: Triple = [-w * 0.23, h - 0.32, l * (type === 5 || type === 1 ? 0.32 : 0.075)]
  parts.piece('round', 0xb77e5d, pos, [0.24, 0.27, 0.24])
  parts.piece('round', 0x3b322a, [pos[0], pos[1] + 0.086, pos[2] - 0.005], [0.247, 0.169, 0.25])
  parts.piece('capsule', 0x986b58, [pos[0], pos[1] - 0.256, pos[2]], [0.4, 0.41, 0.23])
  return parts.mesh()
}

export function makeCar(type: number, police = false) {
  const spec = vehicleSpecs[type]
  const { w, l, h } = spec
  const root = new Group()
  const panels = new ModelParts()
  const roof = new Group()
  const tint = police ? 0x314955 : spec.color
  const tall = type === 1 || type === 5
  const motorcycle = type === 4
  const wheelRadius = motorcycle ? 0.3 : type === 5 ? 0.47 : 0.305
  if (motorcycle) {
    panels.piece('capsule', tint, [0, 0.63, 0.13], [0.45, 0.43, 0.86], 0.15)
    panels.piece('capsule', 0x283039, [0, 0.82, -0.26], [0.36, 0.13, 0.66])
    panels.piece('box', 0x3e474b, [0, 0.49, -0.26], [0.13, 0.15, 1.23])
    panels.piece('box', 0x848e8f, [0, 0.63, 0.63], [0.17, 0.9, 0.09], -0.27)
    panels.piece('box', 0x333d3c, [0, 1.01, 0.55], [0.66, 0.06, 0.082])
  } else {
    const bodyTop = tall ? 1.03 : h * 0.58
    panels.piece('box', 0x252e31, [0, wheelRadius + 0.12, 0], [w * 0.91, 0.25, l * 0.97])
    panels.shell(tint, [[w * 0.89, l * 0.94, 0.33, 0], [w, l, bodyTop - 0.17, 0],
      [w * 0.955, l * 0.969, bodyTop, 0]])
    const cabinLength = tall ? l * 0.96 : l * (type === 3 ? 0.72 : 0.61)
    const cabinZ = tall ? 0 : -l * 0.045
    const cabinHeight = h - bodyTop
    const topLength = cabinLength * (tall ? 0.96 : 0.71), topWidth = w * (tall ? 0.9 : 0.805)
    const glazing = new Mesh(bodyShell([[w * 0.932, cabinLength, bodyTop, cabinZ],
      [topWidth, topLength, h - 0.051, cabinZ - (tall ? 0 : 0.08)]]), glass)
    roof.add(glazing)
    panels.shell(tint, [[topWidth * 1.009, topLength, h - 0.066, cabinZ - (tall ? 0 : 0.08)],
      [topWidth * 0.97, topLength * 0.97, h, cabinZ - (tall ? 0 : 0.08)]])
    const bays = tall ? (type === 5 ? 7 : 4) : 2
    for (let bay = 1; bay < bays; bay++) {
      const z = cabinZ + cabinLength * (bay / bays - 0.5)
      for (const side of [-1, 1]) panels.piece('box', tint, [side * (w * 0.932 + topWidth) / 4, h - cabinHeight / 2, z], [0.062, cabinHeight, tall ? 0.095 : 0.075])
    }
    for (const side of [-1, 1]) {
      panels.piece('box', tall ? 0x326a69 : 0x657071, [side * w * 0.5, bodyTop - 0.126, 0], [0.015, tall ? 0.16 : 0.036, l * 0.99])
      panels.piece('box', 0x353f42, [side * w * 0.54, bodyTop + 0.08, cabinZ + cabinLength * 0.35], [0.14, 0.1, 0.17])
    }
    panels.piece('box', 0x354042, [0, wheelRadius + 0.105, l * 0.504], [w * 0.9, 0.11, 0.045])
    panels.piece('box', 0xc7c6b7, [0, 0.54, -l * 0.503], [0.32, 0.107, 0.026])
    if (type === 0 || police) panels.piece('box', police ? 0x4d99ba : 0xf2e5bf, [0, h + 0.095, cabinZ], [w * 0.46, 0.16, 0.21])
  }
  const wheelPositions: Triple[] = []
  const wheels: Group[] = []
  for (const end of [1, -1]) {
    for (const side of motorcycle ? [0] : [-1, 1]) {
      const wheel = new ModelParts()
      wheel.piece('tire', 0x232a2e, [0, 0, 0], [motorcycle ? 0.16 : 0.235, wheelRadius * 2, wheelRadius * 2])
      wheel.piece('tire', 0x849092, [0, 0, 0], [motorcycle ? 0.169 : 0.245, wheelRadius * 1.07, wheelRadius * 1.07])
      wheel.piece('tire', 0x424c50, [0, 0, 0], [motorcycle ? 0.173 : 0.25, wheelRadius * 0.47, wheelRadius * 0.47])
      const pivot = new Group()
      const pos: Triple = [side * w * 0.47, wheelRadius, end * l * 0.326]
      pivot.add(wheel.mesh())
      pivot.position.set(...pos)
      root.add(pivot)
      wheels.push(pivot)
      wheelPositions.push(pos)
    }
  }
  for (const end of [1, -1]) {
    for (const side of motorcycle ? [0] : [-1, 1]) {
      const lens = new Mesh(reference.box, end === 1 ? lamps : redLens)
      lens.scale.set(motorcycle ? 0.18 : w * 0.215, tall ? 0.175 : 0.115, 0.048)
      lens.position.set(side * w * 0.35, motorcycle ? 0.96 : tall ? 0.78 : 0.665, end * l * (motorcycle ? 0.3 : 0.503))
      roof.add(lens)
    }
  }
  roof.add(panels.mesh())
  root.add(roof)
  return { root, roof, wheels, wheelPositions, wheelRadius, spec }
}
