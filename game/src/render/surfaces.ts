import { noise2, fbm2 } from './noise'
import { AdditiveBlending, DoubleSide, MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import {
  abs, attribute, float, fract, length, max, mix, normalWorld, positionWorld,
  smoothstep, step, time, uniform, uv, vec2, vec3, vec4, dot, sin,
} from 'three/tsl'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any
const night: N = uniform(0), wet: N = uniform(0)
const p: N = positionWorld
const n2 = (scale: number, salt = 0): N => noise2(p.xz, scale, (salt % 4) as 0, salt)
const fbm = (scale: number, salt = 0): N => fbm2(p.xz, scale, salt)
/** Noise on vertical faces: horizontal position folded into one axis. */
const nv = (scale: number, ch: 0 | 1 | 2 | 3 = 0, salt = 0): N => noise2(vec2(p.x.add(p.z), p.y), scale, ch, salt)
const hash = (q: N): N => fract(sin(dot(q, vec2(127.1, 311.7))).mul(43758.5453))

function standard(color: N, roughness: N, extra: Partial<MeshStandardNodeMaterial> = {}) {
  const m = new MeshStandardNodeMaterial({ side: DoubleSide, ...extra })
  m.colorNode = vec4(color, 1)
  m.roughnessNode = roughness
  return m
}

/** Concrete sidewalk slabs (~1 m joints) with stains; darker and glossier when the garúa falls. */
export function sidewalkMaterial() {
  const tile = vec2(p.x, p.z).div(1.05)
  const joint = step(fract(tile.x), .025).max(step(fract(tile.y), .025))
  const slab = hash(tile.floor()).mul(.08)
  const base = mix(vec3(.36, .35, .33), vec3(.46, .45, .42), fbm(.35)).sub(slab)
  const stains = smoothstep(.62, .8, fbm(.12, 4)).mul(.12)
  const c = base.sub(stains).mul(float(1).sub(joint.mul(.25))).mul(float(1).sub(wet.mul(.28)))
  const m = standard(c, mix(float(.88), float(.35), wet), { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  return m
}
/** Open paving and bare ground between buildings. */
export function groundMaterial() {
  const c = mix(vec3(.3, .28, .25), vec3(.38, .36, .32), fbm(.08, 2)).mul(float(1).sub(wet.mul(.25)))
  return standard(c, float(.95))
}
/** Irrigated park lawn with patches, as in Kennedy or the Malecón strips. */
export function turfMaterial() {
  const patch = fbm(.045, 5).mul(.6).add(fbm(.21, 6).mul(.4)), fine = n2(1.7, 9)
  const lush = vec3(.11, .19, .06), dry = vec3(.27, .27, .13), deep = vec3(.07, .14, .04)
  const c = mix(mix(lush, deep, fine.mul(.6)), dry, smoothstep(.5, .8, patch)).mul(float(1).sub(wet.mul(.15)))
  return standard(c, float(.97), { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
}
export function curbMaterial() {
  const c = mix(vec3(.46, .45, .43), vec3(.56, .55, .52), n2(.8, 11))
  return standard(c, float(.8), { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })
}
/** Road paint: white or yellow, worn by tyres. */
export function paintMaterial(yellow: boolean) {
  const wear = smoothstep(.35, .75, fbm(.9, yellow ? 13 : 17))
  const c = mix(yellow ? vec3(.86, .66, .16) : vec3(.86, .86, .83), vec3(.33, .33, .33), wear.mul(.5))
  return standard(c, float(.6), { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })
}
/** Lima's cliff: grey-brown gravel conglomerate with strata and planted patches. */
export function cliffMaterial() {
  const strata = sin(p.y.mul(1.7).add(nv(.05, 0, 21).mul(6))).mul(.5).add(.5)
  const gravel = nv(2.2, 2, 23)
  const rock = mix(vec3(.36, .3, .23), vec3(.5, .43, .33), strata.mul(.5).add(gravel.mul(.5))).mul(nv(.6, 3, 28).mul(.25).add(.85))
  // Most of the Costa Verde cliff is covered by creepers and planted shrubs; rock shows in bands.
  // Photos of the Larcomar stretch: mostly bare tan conglomerate; vegetation in patches and on the top.
  const cover = smoothstep(.46, .66, nv(.06, 0, 25).mul(.6).add(nv(.22, 1, 26).mul(.4))).mul(.8).max(smoothstep(-8, -2, p.y).mul(.85))
  const leaves = nv(1.6, 2, 27)
  const ivy = mix(vec3(.025, .055, .02), vec3(.07, .11, .04), leaves)
  const c = mix(rock, ivy, cover.mul(.92))
  return standard(c, float(.97))
}
/** Pebble beach ("canto rodado") typical of the Costa Verde. */
export function beachMaterial() {
  const cells = vec2(p.x, p.z).mul(3.2)
  const stone = hash(cells.floor())
  const round = length(fract(cells).sub(.5))
  const pebble = mix(vec3(.36, .35, .33), vec3(.58, .56, .52), stone).mul(smoothstep(.62, .3, round).mul(.25).add(.75))
  return standard(mix(pebble, vec3(.5, .46, .38), fbm(.05, 27).mul(.5)), float(.9))
}
/** Pacific: animated normal ripples, shoreline foam from the `_shore` distance attribute. */
export function seaMaterial() {
  const m = new MeshStandardNodeMaterial({ side: DoubleSide })
  const shore: N = attribute('_shore', 'float')
  const t: N = time
  const w1 = noise2(vec2(p.x, p.z.sub(t.mul(.8))), .05, 0).sub(.5).mul(2)
  const w2 = noise2(vec2(p.x.add(t.mul(.6)), p.z), .2, 1).sub(.5).mul(2)
  const nx = w1.mul(.12).add(w2.mul(.06)), nz = noise2(vec2(p.z, p.x.add(t.mul(.5))), .05, 2).sub(.5).mul(.24)
  m.normalNode = vec3(nx, 1, nz).normalize()
  const breaker = sin(shore.mul(.16).sub(t.mul(.9)).add(n2(.02, 31).mul(6))).mul(.5).add(.5)
  const foam = smoothstep(.75, 1, breaker).mul(smoothstep(70, 8, shore)).add(smoothstep(6, 0, shore))
    .mul(n2(.35, 33).mul(.6).add(.5)).min(1)
  const deep = vec3(.04, .12, .14), near = vec3(.12, .25, .24)
  const water = mix(near, deep, smoothstep(10, 220, shore))
  m.colorNode = vec4(mix(water, vec3(.86, .88, .86), foam), 1)
  m.roughnessNode = mix(float(.06), float(.7), foam)
  m.metalnessNode = float(0)
  return m
}
/** Glow pools under street lamps at night (instanced quads, additive). */
export function lampPoolMaterial() {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: false })
  const r = length(uv().sub(.5)).mul(2)
  const falloff = max(float(0), float(1).sub(r)).pow(2.2)
  m.colorNode = vec4(vec3(1, .74, .45).mul(falloff).mul(night).mul(.55), 1)
  m.polygonOffset = true; m.polygonOffsetFactor = -6; m.polygonOffsetUnits = -6
  return m
}
/** Emissive heads of lamps, brighter at night. */
export function lampHeadMaterial() {
  const m = new MeshStandardNodeMaterial({ roughness: .4 })
  m.colorNode = vec4(.85, .84, .8, 1)
  m.emissiveNode = vec3(1, .82, .6).mul(night.mul(3).add(.02))
  return m
}

export const surfaceNight = night
export const surfaceWet = wet
