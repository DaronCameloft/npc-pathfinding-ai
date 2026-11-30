import { CanvasTexture, Color, MeshStandardNodeMaterial, SRGBColorSpace } from 'three/webgpu'
import { noise2 } from './noise'
import {
  abs, attribute, dot, float, floor, fract, fwidth, max, min, mix, normalWorld, positionWorld, vec3 as v3,
  int, select, sin, smoothstep, step, texture, uniform, uniformArray, uv, vec2, vec3, vec4,
} from 'three/tsl'

// TSL nodes are dynamically typed; a loose alias keeps the shader readable.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any

/** Miraflores palette: painted concrete in whites, creams and greys, some caravista brick and ochre. */
export const WALLS = ['#e6e1d6', '#d6ccbb', '#b9bcba', '#dfcfae', '#a85f47', '#cbc2b3', '#e4d6b6', '#9ba2a4']
const SIGNS = ['#b8262a', '#f2c230', '#1f6f52', '#204a8a', '#f4f1ea', '#e0672a', '#5b2c6f', '#2b2b2b']

const night: N = uniform(0)

/** Shop-sign words typical of Lima's streets, drawn once into a 16-row alpha atlas. */
const WORDS = ['FARMACIA', 'BODEGA', 'CHIFA', 'POLLERÍA', 'CEVICHERÍA', 'PANADERÍA', 'CAFÉ', 'RESTAURANTE', 'LIBRERÍA', 'JUGUERÍA', 'ÓPTICA', 'PELUQUERÍA', 'MINIMARKET', 'LAVANDERÍA', 'HELADERÍA', 'FERRETERÍA']
function signAtlas() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 1024
  const g = c.getContext('2d')!
  g.clearRect(0, 0, 1024, 1024); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'
  WORDS.forEach((w, i) => { g.font = '700 40px ' + (i % 3 ? 'Arial Black, Arial' : 'Georgia, serif'); g.fillText(w, 512, i * 64 + 34, 960) })
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 4
  return t
}
const atlas = typeof document !== 'undefined' ? signAtlas() : undefined
const wallColors: N = uniformArray(WALLS.map(c => new Color(c)), 'color')
const signColors: N = uniformArray(SIGNS.map(c => new Color(c)), 'color')

const h2 = (p: N): N => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453))
const eq = (a: N, b: number): N => float(1).sub(min(abs(a.sub(b)), 1))
/** Anti-aliased step: the edge widens with the screen-space derivative to avoid moiré. */
const aastep = (edge: N, x: N): N => { const w = fwidth(x).mul(.7).max(.0001); return smoothstep(float(edge).sub(w), float(edge).add(w), x) }
const box = (x: N, y: N, x0: N, x1: N, y0: N, y1: N): N =>
  aastep(x0, x).mul(float(1).sub(aastep(x1, x))).mul(aastep(y0, y)).mul(float(1).sub(aastep(y1, y)))

interface Facade { style: N; seed: N; shop: N; ground: N; surface: N; kind: N; floorH: N; u: N; v: N }

/** Shared shading for building surfaces. Returns colour, roughness, metalness and emission. */
function shade(f: Facade) {
  const { style, seed, shop, ground, surface, kind, floorH, u, v } = f
  const wall = wallColors.element(int(style)).mul(seed.mul(.14).add(.72))
  // Weathering: large blotches plus streaks below sills (Lima's drizzle and dust).
  const blot = noise2(vec2(u.add(seed.mul(53)), v.mul(1.9)), .18, 0)
  const streak = noise2(vec2(u.add(seed.mul(11)), v.mul(.045)), 2.7, 1)
  const grime = blot.mul(.09).add(streak.mul(.06)).add(smoothstep(1.4, 0, v).mul(.12))
  const dirty = wall.mul(float(1).sub(grime))

  // --- Upper floors ----------------------------------------------------------------------
  const isHouse = eq(kind, 0), isTower = eq(kind, 2), isOffice = eq(kind, 3), isCivic = eq(kind, 5)
  const bayW = select(isOffice.add(isTower).greaterThan(.5), float(1.55),
    select(isCivic.greaterThan(.5), float(4.2), select(isHouse.greaterThan(.5), float(3.4), seed.mul(.9).add(2.9))))
  const lv = v.sub(ground).div(floorH), level = floor(lv), fy = fract(lv)
  const bx = u.div(bayW), bay = floor(bx), fx = fract(bx)
  const ribbon = isTower.add(isOffice)
  const wx0 = mix(mix(float(.17), float(.24), isHouse), float(.0), ribbon)
  const wx1 = float(1).sub(wx0)
  const wy0 = mix(mix(float(.3), float(.14), isCivic), mix(float(.3), float(.06), isOffice), ribbon)
  const wy1 = mix(mix(float(.86), float(.92), isCivic), float(.97), ribbon)
  const pane = box(fx, fy, wx0.add(.035), wx1.sub(.035), wy0.add(.04), wy1.sub(.03))
  const opening = box(fx, fy, wx0, wx1, wy0, wy1)
  const mullion = step(abs(fx.sub(.5)), .012).mul(float(1).sub(ribbon)).add(step(fx, .035).mul(ribbon))
  const glass = pane.mul(float(1).sub(mullion).max(0))
  const frame = opening.sub(glass).max(0)
  // Balconies with glass or iron railings on about half the apartment buildings.
  const balconyBld = step(.45, seed).mul(eq(kind, 1))
  const balconyBay = step(.35, h2(vec2(bay, seed.mul(91))))
  const rail = box(fx, fy, wx0.sub(.06), wx1.add(.06), .02, .33).mul(balconyBld).mul(balconyBay)
  const bars = float(1).sub(aastep(.22, fract(u.mul(8)))).max(step(.29, fy))
  const slab = step(fy, .07).mul(float(1).sub(isOffice))
  const cell = vec2(bay.add(seed.mul(173)), level.add(seed.mul(59)))
  const r = h2(cell), r2 = h2(cell.add(7.7))
  const curtain = mix(vec3(.03, .035, .04), mix(vec3(.42, .36, .28), vec3(.62, .6, .55), r2), step(.62, r))
  const tint = mix(vec3(.05, .07, .08), vec3(.10, .17, .19), isOffice.add(isTower.mul(.6)))
  const interior = mix(tint, curtain, float(1).sub(ribbon).mul(.55))
  const lit = step(r, night.mul(mix(float(.3), float(.2), ribbon)).add(night.mul(r2).mul(.08)))
  const lamp = mix(vec3(1, .66, .36), vec3(.78, .86, 1), step(.72, r2)).mul(r2.mul(.8).add(.6))
  const frameC = mix(vec3(.12, .12, .12), vec3(.82, .82, .8), step(.5, h2(vec2(seed, 3.1))))
  let upper: N = mix(dirty, wall.mul(1.07), slab.mul(float(1).sub(opening)))
  upper = mix(upper, frameC, frame)
  // Recess: the lintel and one jamb shade the top and side of each pane.
  const recess = smoothstep(wy1.sub(.2), wy1.sub(.03), fy).mul(.5).add(smoothstep(wx0.add(.12), wx0.add(.03), fx).mul(.25)).mul(float(1).sub(ribbon.mul(.7)))
  const glassC = interior.add(v3(.15, .18, .2)).mul(float(1).sub(recess))
  upper = mix(upper, glassC, glass)
  const railC = mix(vec3(.55, .63, .62), vec3(.08, .08, .08), step(.7, seed))
  upper = mix(upper, railC, rail.mul(mix(float(.55), float(1).sub(bars), step(.7, seed))))

  // --- Ground floor: shopfronts or plinth with barred windows ------------------------------
  const segW = seed.mul(2.2).add(4.4), seg = floor(u.div(segW)), sx = fract(u.div(segW))
  const sr = h2(vec2(seg, seed.mul(13))), sr2 = h2(vec2(seg.add(3.3), seed))
  const front = box(sx, v, .06, .94, .22, ground.sub(1.15)).mul(shop)
  const sign = box(sx, v, .03, .97, ground.sub(1.0), ground.sub(.22)).mul(shop)
  const shut = step(sr, .38).mul(night)
  const corrugated = mix(vec3(.46, .47, .46), vec3(.34, .35, .35), step(.5, fract(v.mul(7))))
  const signC = signColors.element(int(floor(sr2.mul(7.99))))
  const plinth = dirty.mul(mix(float(.78), float(1), isHouse))
  const gx = fract(u.div(3.6)), gw = box(gx, v, .3, .72, 1.0, min(ground.sub(.55), 2.4))
  const rejas = float(1).sub(aastep(.16, fract(u.mul(7)))).max(float(1).sub(aastep(.07, fract(v.mul(3.2)))))
  const door = box(gx, v, .35, .65, 0, 2.15).mul(step(h2(vec2(floor(u.div(3.6)), seed)), .14))
  let groundC: N = mix(plinth, interior, gw.mul(float(1).sub(shop)))
  groundC = mix(groundC, vec3(.07, .07, .07), gw.mul(rejas).mul(float(1).sub(shop)))
  groundC = mix(groundC, vec3(.28, .2, .14), door.mul(float(1).sub(shop)))
  const storeGlass = mix(vec3(.06, .07, .07), vec3(.16, .14, .11), sr)
  groundC = mix(groundC, mix(storeGlass, corrugated, shut), front)
  // Lettering: atlas row per shop, white on dark boards and dark on light ones.
  const su = sx.sub(.03).div(.94), sv = v.sub(ground.sub(1.0)).div(.78).clamp(0, 1)
  const row = floor(sr.mul(15.99)), letters: N = atlas ? texture(atlas, vec2(su, float(1).sub(row.add(1).sub(sv).div(16)))).a : float(0)
  const ink = mix(vec3(.97, .96, .93), vec3(.06, .06, .07), step(.55, dot(signC, vec3(.3, .55, .15))))
  groundC = mix(groundC, mix(signC, ink, letters), sign)

  // --- Roofs and rooftop clutter -----------------------------------------------------------
  const roofN = noise2(vec2(u, v).add(seed.mul(5)), .4, 2)
  const roofC = mix(vec3(.42, .4, .37), vec3(.55, .52, .48), roofN)
  const tankC = vec3(.035, .037, .04)
  const pentC = dirty.mul(.9)
  const canopyC = vec3(.78, .77, .74)

  const sFacade = eq(surface, 0), sGround = eq(surface, 1), sRoof = eq(surface, 2), sParapet = eq(surface, 3)
  const sTank = eq(surface, 4), sPent = eq(surface, 5), sCanopy = eq(surface, 6)
  const color = upper.mul(sFacade).add(groundC.mul(sGround)).add(roofC.mul(sRoof)).add(dirty.mul(sParapet))
    .add(tankC.mul(sTank)).add(pentC.mul(sPent)).add(canopyC.mul(sCanopy))

  const glassRough = mix(float(.07), float(.035), isOffice)
  const roughUpper = mix(mix(float(.9), float(.45), frame), glassRough, glass)
  const roughGround = mix(float(.88), mix(float(.08), float(.5), shut), front)
  const roughness = roughUpper.mul(sFacade).add(roughGround.mul(sGround)).add(float(.95).mul(sRoof.add(sParapet).add(sPent)))
    .add(float(.42).mul(sTank)).add(float(.5).mul(sCanopy))
  const metalness = glass.mul(mix(float(.62), float(.8), isOffice)).mul(sFacade).add(frame.mul(.3).mul(sFacade))
    .add(float(.6).mul(sCanopy)).add(shut.mul(front).mul(.5).mul(sGround))

  const windowGlow = lamp.mul(lit).mul(glass).mul(sFacade).mul(.55)
  const shopGlow = vec3(1, .78, .5).mul(front.mul(float(1).sub(shut))).mul(sGround).mul(night).mul(.8)
  const signGlow = mix(signC.mul(.5), ink, letters).mul(sign).mul(sGround).mul(night).mul(step(.3, sr2)).mul(.8)
  const emissive = windowGlow.add(shopGlow).add(signGlow)
  return { color, roughness, metalness, emissive }
}

function apply(material: MeshStandardNodeMaterial, f: Facade) {
  const s = shade(f)
  material.colorNode = vec4(s.color, 1)
  material.roughnessNode = s.roughness
  material.metalnessNode = s.metalness
  material.emissiveNode = s.emissive
}

/** Material for detailed GLB chunks (attributes written by tools/building-glb.ts). */
export function facadeMaterial() {
  const material = new MeshStandardNodeMaterial()
  material.name = 'fachada'
  const a = attribute('_facade', 'vec4'), t = uv()
  const shop = step(7.5, a.x), style = a.x.sub(shop.mul(8))
  const ground = floor(a.y).div(10), seed = fract(a.y)
  const kind = floor(a.w.div(8)), floorH = a.w.sub(kind.mul(8))
  apply(material, { style, seed, shop, ground, surface: a.z, kind, floorH, u: t.x, v: t.y })
  return material
}

/**
 * Material for the distant instanced boxes. Each instance stores [style, seed, kind, height] in the
 * `_mass` instanced attribute; facade coordinates come from world space.
 */
export function massMaterial() {
  const material = new MeshStandardNodeMaterial()
  const a = attribute('_mass', 'vec4'), n = normalWorld
  const vertical = step(abs(n.y), .5)
  const u = dot(positionWorld.xz, vec2(n.z.negate(), n.x))
  apply(material, {
    style: a.x, seed: a.y, shop: float(0), ground: float(3.4), surface: float(2).sub(vertical.mul(2)),
    kind: a.z, floorH: float(2.85), u, v: positionWorld.y,
  })
  return material
}

export const facadeNight = night