import { CylinderGeometry, ExtrudeGeometry, Group, Mesh, MeshStandardMaterial, Shape, TorusGeometry, type BufferGeometry, type Material } from 'three/webgpu'

/**
 * Procedural firearms (original designs, generic silhouettes): a polymer pistol, a pump-action
 * shotgun and a compact submachine gun. Side profiles are extruded with small bevels; the barrel
 * points along +z and the origin sits where the hand grips. `muzzle` is the barrel tip (z).
 */
const gunmetal = new MeshStandardMaterial({ color: '#2b2e31', roughness: .32, metalness: .75 })
const polymer = new MeshStandardMaterial({ color: '#1a1b1d', roughness: .62, metalness: .1 })
const wood = new MeshStandardMaterial({ color: '#6a4426', roughness: .5, metalness: 0 })
const steel = new MeshStandardMaterial({ color: '#55595d', roughness: .28, metalness: .85 })

/** Side profile in (forward, up) metres, extruded `width` thick and centred, forward → +z. */
function profile(points: [number, number][], width: number, bevel = .0025): BufferGeometry {
  const shape = new Shape()
  points.forEach(([x, y], i) => i ? shape.lineTo(x, y) : shape.moveTo(x, y))
  const g = new ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 })
  g.translate(0, 0, -(width - bevel * 2) / 2)
  g.rotateY(-Math.PI / 2)
  return g
}
/** Round tube along +z from z0 to z1 at height y. */
function tube(r: number, z0: number, z1: number, y: number, segments = 14) {
  return new CylinderGeometry(r, r, z1 - z0, segments).rotateX(Math.PI / 2).translate(0, y, (z0 + z1) / 2)
}
function part(group: Group, g: BufferGeometry, m: Material) { const mesh = new Mesh(g, m); mesh.castShadow = true; group.add(mesh); return mesh }

function pistol() {
  const g = new Group()
  // Slide with a chamfered nose and rear serrations block, frame with dust cover and trigger guard, angled grip.
  part(g, profile([[-.06, .028], [.115, .028], [.125, .038], [.125, .058], [.112, .064], [-.055, .064], [-.062, .058]], .026), gunmetal)
  part(g, profile([[-.05, .028], [.11, .028], [.11, .012], [.035, .012], [.03, -.004], [.0, -.004], [-.005, .012], [-.02, .012], [-.045, -.085], [-.075, -.08], [-.06, .022]], .028), polymer)
  part(g, new TorusGeometry(.016, .0035, 6, 14).rotateY(Math.PI / 2).translate(0, .008, .015), polymer)
  part(g, tube(.0055, .12, .132, .048), steel)
  part(g, profile([[-.058, .064], [-.05, .064], [-.05, .071], [-.058, .071]], .012, .001), steel)
  part(g, profile([[.1, .064], [.108, .064], [.106, .07], [.1, .07]], .006, .001), steel)
  return { group: g, muzzle: .135 }
}
function shotgun() {
  const g = new Group()
  // Receiver, long barrel over the magazine tube, ribbed pump, wooden stock with a comb and recoil pad.
  part(g, profile([[-.07, .0], [.14, .0], [.14, .062], [.12, .072], [-.06, .072], [-.075, .06]], .036), gunmetal)
  part(g, tube(.0115, .14, .66, .052), gunmetal)
  part(g, tube(.0125, .14, .58, .022), gunmetal)
  part(g, tube(.024, .3, .45, .026, 16), wood)
  for (let k = 0; k < 6; k++) part(g, tube(.0255, .315 + k * .022, .323 + k * .022, .026, 16), polymer)
  part(g, tube(.006, .66, .672, .066), steel)
  part(g, profile([[-.065, .005], [-.065, .06], [-.4, .045], [-.405, -.05], [-.36, -.058], [-.13, -.03], [-.095, -.065], [-.06, -.075], [-.035, -.02], [-.03, .0]], .04), wood)
  part(g, profile([[-.405, .05], [-.42, .05], [-.42, -.062], [-.405, -.062]], .042), polymer)
  part(g, new TorusGeometry(.017, .0038, 6, 14).rotateY(Math.PI / 2).translate(0, -.004, .02), gunmetal)
  part(g, profile([[.62, .064], [.63, .064], [.629, .071], [.62, .071]], .005, .001), steel)
  return { group: g, muzzle: .675 }
}
function smg() {
  const g = new Group()
  // Receiver with a raised sight rail, slim handguard, curved magazine, pistol grip, folding stock and hooded front sight.
  part(g, profile([[-.11, .0], [.12, .0], [.13, .012], [.13, .052], [.11, .062], [-.1, .062], [-.115, .05]], .034), gunmetal)
  part(g, profile([[.12, .006], [.27, .006], [.28, .016], [.28, .044], [.27, .052], [.12, .052]], .04), polymer)
  for (let k = 0; k < 7; k++) part(g, profile([[.135 + k * .02, .052], [.143 + k * .02, .052], [.143 + k * .02, .056], [.135 + k * .02, .056]], .036, .0008), polymer)
  part(g, tube(.0085, .28, .34, .032), gunmetal)
  part(g, profile([[.31, .032], [.335, .032], [.335, .085], [.31, .085]], .028, .002), gunmetal)
  // Curved magazine forward of the trigger.
  const mag: [number, number][] = []
  for (let k = 0; k <= 8; k++) { const t = k / 8; mag.push([.055 + t * .03 + t * t * .025, -t * .15]) }
  for (let k = 8; k >= 0; k--) { const t = k / 8; mag.push([.085 + t * .03 + t * t * .025, -t * .15]) }
  part(g, profile(mag, .026, .002), steel)
  part(g, profile([[-.03, .002], [.01, .002], [-.012, -.09], [-.045, -.092], [-.04, .0]], .03), polymer)
  part(g, new TorusGeometry(.015, .0035, 6, 14).rotateY(Math.PI / 2).translate(0, -.006, .02), polymer)
  part(g, tube(.006, -.27, -.1, .045), steel); part(g, tube(.006, -.27, -.1, .015), steel)
  part(g, profile([[-.29, -.01], [-.27, -.01], [-.27, .075], [-.29, .075]], .04), polymer)
  part(g, profile([[-.08, .062], [-.06, .062], [-.058, .085], [-.08, .085]], .02, .002), gunmetal)
  return { group: g, muzzle: .345 }
}

/** The three models, built once; index 1 pistol, 2 shotgun, 3 submachine gun. */
export function makeWeapons() {
  return [undefined, pistol(), shotgun(), smg()] as const
}
