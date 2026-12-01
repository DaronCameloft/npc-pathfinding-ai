import { noise2, fbm2 } from './noise'
import { AdditiveBlending, DoubleSide, MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import {
  abs, attribute, cameraViewMatrix, float, fract, fwidth, length, max, mix, normalWorld, positionWorld,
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
/** material.normalNode is read in view space: convert a world-space normal. */
const toView = (n: N): N => cameraViewMatrix.mul(vec4(n.normalize(), 0)).xyz.normalize()
const hash = (q: N): N => fract(sin(dot(q, vec2(127.1, 311.7))).mul(43758.5453))

function standard(color: N, roughness: N, extra: Partial<MeshStandardNodeMaterial> = {}) {
  const m = new MeshStandardNodeMaterial({ side: DoubleSide, ...extra })
  m.colorNode = vec4(color, 1)
  m.roughnessNode = roughness
  return m
}

/** Anti-aliased line mask: fades joints out where they would be thinner than a pixel. */
const joints = (cell: N, width: number): N => {
  const fx = fract(cell.x), fy = fract(cell.y), fw = fwidth(cell).max(vec2(.0001))
  const lx = smoothstep(fw.x.mul(1.5), float(0), fx.min(float(1).sub(fx)).sub(width)).mul(float(1).sub(smoothstep(.03, .09, fw.x)))
  const ly = smoothstep(fw.y.mul(1.5), float(0), fy.min(float(1).sub(fy)).sub(width)).mul(float(1).sub(smoothstep(.03, .09, fw.y)))
  return lx.max(ly)
}
/** Concrete sidewalk slabs (~1 m joints) with stains; darker and glossier when the garúa falls. */
export function sidewalkMaterial() {
  const tile = vec2(p.x, p.z).div(1.05)
  const slab = hash(tile.floor()).mul(.07)
  const base = mix(vec3(.42, .405, .38), vec3(.53, .51, .47), fbm(.35)).sub(slab)
  const stains = smoothstep(.62, .8, fbm(.12, 4)).mul(.1)
  const c = base.sub(stains).mul(float(1).sub(joints(tile, .012).mul(.3))).mul(float(1).sub(wet.mul(.28)))
  const m = standard(c, mix(float(.86), float(.35), wet), { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  return m
}
/**
 * Plazas and park walks: salmon and rose-grey stone pavers in running bond, as around Parque Kennedy
 * and the Larco arch.
 */
export function paverMaterial() {
  const brick = vec2(p.x, p.z).div(vec2(.3, .15))
  const row = brick.y.floor()
  const cell = vec2(brick.x.add(row.mul(.5)), brick.y)
  const h = hash(cell.floor())
  const tone = mix(vec3(.5, .32, .26), vec3(.6, .44, .38), h.mul(.7).add(fbm(.5, 7).mul(.3))).mul(fbm(.08, 3).mul(.14).add(.92))
  const c = tone.mul(float(1).sub(joints(cell, .05).mul(.28))).mul(float(1).sub(wet.mul(.3)))
  return standard(c, mix(float(.8), float(.3), wet), { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 })
}
/** Malecón promenades: warm tan concrete in large slabs (Larcomar, Parque Salazar). */
export function promenadeMaterial() {
  const tile = vec2(p.x, p.z).div(1.8)
  const c = mix(vec3(.6, .47, .31), vec3(.72, .6, .43), fbm(.25, 9)).sub(hash(tile.floor()).mul(.05))
    .mul(float(1).sub(joints(tile, .008).mul(.25))).mul(float(1).sub(wet.mul(.3)))
  return standard(c, mix(float(.85), float(.32), wet), { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -6 })
}
/** Red bike lanes (ciclovías) with a worn surface. */
export function cyclewayMaterial() {
  const c = mix(vec3(.42, .07, .05), vec3(.55, .13, .08), fbm(.6, 8)).mul(float(1).sub(wet.mul(.25)))
  return standard(c, mix(float(.8), float(.3), wet), { polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -8 })
}
/** Open paving and bare ground between buildings. */
export function groundMaterial() {
  const c = mix(vec3(.32, .3, .27), vec3(.41, .39, .35), fbm(.08, 2)).mul(float(1).sub(wet.mul(.25)))
  return standard(c, float(.95))
}
/** Irrigated park lawn: patches, mowing stripes and blade-scale grain so it never reads as flat paint. */
export function turfMaterial() {
  const patch = fbm(.045, 5).mul(.6).add(fbm(.21, 6).mul(.4)), fine = n2(1.7, 9)
  const blades = noise2(p.xz, 11, 3, 3).mul(.6).add(noise2(p.xz, 23, 3, 5).mul(.4))
  const lush = vec3(.07, .165, .03), deep = vec3(.03, .095, .016), dry = vec3(.2, .2, .07)
  const stripe = step(.5, fract(p.x.add(p.z).mul(.16))).mul(.08)
  const clover = smoothstep(.55, .75, noise2(p.xz, 2.6, 1, 4)).mul(.18)
  const c = mix(mix(lush, deep, fine.mul(.6).add(clover)), dry, smoothstep(.56, .84, patch).mul(.7))
    .mul(blades.mul(.4).add(.78)).mul(stripe.add(.96)).mul(float(1).sub(wet.mul(.15)))
  const m = standard(c, float(.96), { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
  // Blade-scale normal jitter: the lawn catches the light unevenly, like real grass.
  const bx = noise2(p.xz, 17, 2, 6).sub(.5), bz = noise2(p.xz, 17, 3, 7).sub(.5)
  m.normalNode = toView(vec3(bx.mul(.9), 1, bz.mul(.9)))
  return m
}
export function curbMaterial() {
  const c = mix(vec3(.46, .45, .43), vec3(.56, .55, .52), n2(.8, 11))
  return standard(c, float(.8), { polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -10 })
}
/** Road paint: white or yellow, worn by tyres. */
export function paintMaterial(yellow: boolean) {
  const wear = smoothstep(.35, .75, fbm(.9, yellow ? 13 : 17))
  const c = mix(yellow ? vec3(.86, .66, .16) : vec3(.86, .86, .83), vec3(.33, .33, .33), wear.mul(.5))
  return standard(c, float(.6), { polygonOffset: true, polygonOffsetFactor: yellow ? -2 : -3, polygonOffsetUnits: yellow ? -3 : -5 })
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
  m.normalNode = toView(vec3(nx, 1, nz))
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
