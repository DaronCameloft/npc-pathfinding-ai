/**
 * Imports Sketchfab car models (glTF + textures, CC-BY) into light game assets:
 * one GLB per car with a body mesh (opaque · glass · lights primitives) and four wheel nodes.
 *
 *   npx tsx tools/import-vehicles.ts <folder with one extracted model per sub-folder>
 *
 * Every material is reduced to per-vertex colour (texture averaged at the vertex) plus a
 * `_PBR` attribute (roughness, metalness, paint flag); the largest painted surface is marked
 * as paint so the game can repaint each car. Geometry is simplified with meshoptimizer.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Document, NodeIO, type Material, type Primitive, type Texture } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'

interface Spec { id: string; src: string; name: string; length: number; flip?: boolean; credit: string }
export const VEHICLES: Spec[] = [
  { id: 'suv', src: '2022_aston_martin_dbx_straight_six', name: 'SUV', length: 5.04, credit: '"2022 Aston Martin DBX Straight Six" by Res1n (CC-BY-4.0)' },
  { id: 'pickup', src: 'ford_f150', name: 'Pickup', length: 5.9, credit: '"Ford F150" by 01 / brayaj691 (CC-BY-4.0)' },
  { id: 'pickup-hd', src: 'ram_3500', name: 'Pickup grande', length: 6.2, credit: '"RAM 3500" by 01 / brayaj691 (CC-BY-4.0)' },
  { id: 'dually', src: 'dodge_ram_3500_hd', name: 'Camioneta de carga', length: 6.4, credit: '"Dodge Ram 3500 HD" by Nieve5677 (CC-BY-4.0)' },
  { id: 'coupe', src: 'nissan_skyline_gtr_r34_v-spec', name: 'Deportivo', length: 4.65, credit: '"Nissan Skyline GTR R34 V-Spec" by VTDAT23 (CC-BY-4.0)' },
]

type Group = 'opaque' | 'glass' | 'light'
interface Part { pos: number[]; col: number[]; pbr: number[]; idx: number[] }
const part = (): Part => ({ pos: [], col: [], pbr: [], idx: [] })

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
const pixels = new Map<Texture, { w: number; h: number; data: Buffer }>()
async function sampler(tex: Texture | null) {
  if (!tex) return undefined
  if (!pixels.has(tex)) {
    const { data, info } = await sharp(Buffer.from(tex.getImage()!)).resize(128, 128, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    pixels.set(tex, { w: info.width, h: info.height, data })
  }
  const p = pixels.get(tex)!
  return (u: number, v: number) => {
    const x = ((Math.floor(u * p.w) % p.w) + p.w) % p.w, y = ((Math.floor(v * p.h) % p.h) + p.h) % p.h, i = (y * p.w + x) * 3
    return [p.data[i] / 255, p.data[i + 1] / 255, p.data[i + 2] / 255].map(c => Math.pow(c, 2.2))
  }
}
function classify(m: Material | null): Group {
  if (!m) return 'opaque'
  const name = m.getName().toLowerCase(), alpha = m.getBaseColorFactor()[3]
  const transmission = m.getExtension('KHR_materials_transmission')
  if (transmission || /glass|window|vidrio|cristal|windshield/.test(name) || (m.getAlphaMode() === 'BLEND' && alpha < .95)) return 'glass'
  const e = m.getEmissiveFactor()
  if (e[0] + e[1] + e[2] > .3 || /light|lamp|headl|taill|faro/.test(name)) return 'light'
  return 'opaque'
}

async function convert(dir: string, spec: Spec) {
  const doc = await io.read(join(dir, spec.src, 'scene.gltf'))
  const scene = doc.getRoot().listScenes()[0]
  // 1. Flatten every primitive into world space, colouring vertices from materials.
  type Flat = { pos: Float32Array; col: Float32Array; pbr: Float32Array; idx: Uint32Array; group: Group; mat: Material | null }
  const flats: Flat[] = []
  const nodes: import('@gltf-transform/core').Node[] = []
  scene.traverse(n => { if (n.getMesh()) nodes.push(n) })
  for (const node of nodes) {
    const m = node.getWorldMatrix()
    for (const prim of node.getMesh()!.listPrimitives()) {
      if (prim.getMode() !== 4) continue
      const P = prim.getAttribute('POSITION')!, UV = prim.getAttribute('TEXCOORD_0'), C = prim.getAttribute('COLOR_0')
      const n = P.getCount(), pos = new Float32Array(n * 3), col = new Float32Array(n * 3), pbr = new Float32Array(n * 3)
      const mat = prim.getMaterial(), base = mat?.getBaseColorFactor() ?? [1, 1, 1, 1]
      const sample = await sampler(mat?.getBaseColorTexture() ?? null)
      const rough = mat?.getRoughnessFactor() ?? .6, metal = mat?.getMetallicFactor() ?? 0
      const group = classify(mat)
      const v = [0, 0, 0], uv = [0, 0], c = [1, 1, 1, 1]
      for (let i = 0; i < n; i++) {
        P.getElement(i, v)
        pos[i * 3] = m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12]
        pos[i * 3 + 1] = m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13]
        pos[i * 3 + 2] = m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]
        let rgb = [base[0], base[1], base[2]]
        if (sample && UV) { UV.getElement(i, uv); const t = sample(uv[0], uv[1]); rgb = rgb.map((x, k) => x * t[k]) }
        if (C) { C.getElement(i, c); rgb = rgb.map((x, k) => x * c[k]) }
        col.set(rgb, i * 3); pbr.set([rough, Math.min(1, metal), 0], i * 3)
      }
      const I = prim.getIndices()
      const idx = I ? Uint32Array.from(I.getArray()!) : Uint32Array.from({ length: n }, (_, i) => i)
      flats.push({ pos, col, pbr, idx, group, mat })
    }
  }
  // 2. Normalise: long axis along Z, length in metres, centred, wheels on y = 0.
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const f of flats) for (let i = 0; i < f.pos.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], f.pos[i + k]); max[k] = Math.max(max[k], f.pos[i + k]) }
  const swap = max[0] - min[0] > max[2] - min[2]
  const long = swap ? max[0] - min[0] : max[2] - min[2], scale = spec.length / long
  const cx = (min[0] + max[0]) / 2, cz = (min[2] + max[2]) / 2
  for (const f of flats) for (let i = 0; i < f.pos.length; i += 3) {
    let x = (f.pos[i] - cx) * scale, z = (f.pos[i + 2] - cz) * scale
    if (swap) [x, z] = [-z, x]
    if (spec.flip) { x = -x; z = -z }
    f.pos[i] = x; f.pos[i + 1] = (f.pos[i + 1] - min[1]) * scale; f.pos[i + 2] = z
  }
  const W = (swap ? max[2] - min[2] : max[0] - min[0]) * scale, H = (max[1] - min[1]) * scale, L = spec.length
  // 3. Paint = the opaque material with the largest surface above the wheels.
  const area = new Map<Material | null, number>()
  for (const f of flats) {
    if (f.group !== 'opaque') continue
    let a = 0
    for (let t = 0; t < f.idx.length; t += 3) {
      const [i, j, k] = [f.idx[t] * 3, f.idx[t + 1] * 3, f.idx[t + 2] * 3]
      if (f.pos[i + 1] < H * .35) continue
      const ux = f.pos[j] - f.pos[i], uy = f.pos[j + 1] - f.pos[i + 1], uz = f.pos[j + 2] - f.pos[i + 2]
      const vx = f.pos[k] - f.pos[i], vy = f.pos[k + 1] - f.pos[i + 1], vz = f.pos[k + 2] - f.pos[i + 2]
      a += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
    }
    area.set(f.mat, (area.get(f.mat) ?? 0) + a)
  }
  const ranked = [...area].sort((a, b) => b[1] - a[1])
  if (process.env.DEBUG_PAINT) console.info(spec.id, ranked.slice(0, 5).map(([m, a]) => (m?.getName() ?? '-') + ' ' + a.toFixed(1) + 'm² ' + (m?.getBaseColorFactor().map(v => v.toFixed(2)).join(',') ?? '')).join(' | '))
  // Prefer a material named like body paint (interiors can be larger); fall back to the largest.
  const named = ranked.find(([m]) => m && /paint|body|carroc|exterior|lack/i.test(m.getName()) && !/black|interior|inner|negro|chrome|carbon|sign/i.test(m.getName()))
  const paint = (named ?? ranked[0])?.[0]
  if (process.env.DEBUG_PAINT) console.info('  pintura:', paint?.getName())
  for (const f of flats) if (f.mat === paint && f.group === 'opaque') for (let i = 2; i < f.pbr.length; i += 3) f.pbr[i] = 1
  // 4. Wheels: find the tyre radius from the lowest geometry near each corner.
  const r = Math.max(.3, Math.min(.5, H * .205))
  const centers: [number, number, number][] = []
  for (const sz of [1, -1]) for (const sx of [-1, 1]) {
    let best = Infinity, bz = sz * L * .32
    for (const f of flats) for (let i = 0; i < f.pos.length; i += 3) {
      const x = f.pos[i], y = f.pos[i + 1], z = f.pos[i + 2]
      if (Math.sign(x) !== sx || Math.sign(z) !== sz || Math.abs(x) < W * .25) continue
      if (y < best - .005 && Math.abs(z) > L * .15 && Math.abs(z) < L * .45) { best = y; bz = z }
    }
    centers.push([sx * (W / 2 - .14), r, bz])
  }
  const wheelOf = (x: number, y: number, z: number) => {
    for (let w = 0; w < 4; w++) {
      const [wx, wy, wz] = centers[w]
      if (Math.sign(x) === Math.sign(wx) && Math.abs(x) > W / 2 - .42 && Math.hypot(y - wy, z - wz) < r * 1.04) return w
    }
    return -1
  }
  // 5. Split triangles into body groups and wheels.
  const parts: Record<string, Part> = { opaque: part(), glass: part(), light: part(), w0: part(), w1: part(), w2: part(), w3: part() }
  for (const f of flats) {
    const remap = new Map<string, Map<number, number>>()
    for (let t = 0; t < f.idx.length; t += 3) {
      const tri = [f.idx[t], f.idx[t + 1], f.idx[t + 2]]
      const gx = (f.pos[tri[0] * 3] + f.pos[tri[1] * 3] + f.pos[tri[2] * 3]) / 3, gy = (f.pos[tri[0] * 3 + 1] + f.pos[tri[1] * 3 + 1] + f.pos[tri[2] * 3 + 1]) / 3, gz = (f.pos[tri[0] * 3 + 2] + f.pos[tri[1] * 3 + 2] + f.pos[tri[2] * 3 + 2]) / 3
      const w = f.group === 'glass' ? -1 : wheelOf(gx, gy, gz)
      const name = w >= 0 ? 'w' + w : f.group, out = parts[name]
      let map = remap.get(name); if (!map) remap.set(name, map = new Map())
      for (const i of tri) {
        let o = map.get(i)
        if (o === undefined) {
          o = out.pos.length / 3; map.set(i, o)
          const off = w >= 0 ? centers[w] : [0, 0, 0]
          out.pos.push(f.pos[i * 3] - off[0], f.pos[i * 3 + 1] - off[1], f.pos[i * 3 + 2] - off[2])
          out.col.push(f.col[i * 3], f.col[i * 3 + 1], f.col[i * 3 + 2])
          out.pbr.push(f.pbr[i * 3], f.pbr[i * 3 + 1], w >= 0 ? 0 : f.pbr[i * 3 + 2])
        }
        out.idx.push(o)
      }
    }
  }
  // 6. Weld + simplify each part to its triangle budget.
  const budget: Record<string, number> = { opaque: 16000, glass: 1500, light: 1200, w0: 1100, w1: 1100, w2: 1100, w3: 1100 }
  const out = new Document(), buffer = out.createBuffer()
  const body = out.createMesh('body')
  const mats = { opaque: out.createMaterial('carroceria'), glass: out.createMaterial('vidrio').setAlphaMode('BLEND'), light: out.createMaterial('luces') }
  const root = out.createNode(spec.id)
  out.createScene().addChild(root)
  const bodyNode = out.createNode('body').setMesh(body); root.addChild(bodyNode)
  let tris = 0
  for (const [name, p] of Object.entries(parts)) {
    if (!p.idx.length) continue
    const s = simplify(p, budget[name]); tris += s.idx.length / 3
    const prim = primitive(out, buffer, s, mats[(name.startsWith('w') ? 'opaque' : name) as Group])
    if (name.startsWith('w')) {
      const w = Number(name[1]), node = out.createNode(['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR'][w]).setTranslation(centers[w]).setMesh(out.createMesh(name).addPrimitive(prim))
      root.addChild(node)
    } else body.addPrimitive(prim.setName(name))
  }
  // Low LOD for parked cars: every part merged (wheels back in place, glass darkened) and decimated.
  const lod = part()
  for (const [name, p] of Object.entries(parts)) {
    const off = name.startsWith('w') ? centers[Number(name[1])] : [0, 0, 0], base = lod.pos.length / 3
    for (let i = 0; i < p.pos.length / 3; i++) {
      lod.pos.push(p.pos[i * 3] + off[0], p.pos[i * 3 + 1] + off[1], p.pos[i * 3 + 2] + off[2])
      if (name === 'glass') lod.col.push(.05, .07, .08); else lod.col.push(p.col[i * 3], p.col[i * 3 + 1], p.col[i * 3 + 2])
      lod.pbr.push(p.pbr[i * 3], p.pbr[i * 3 + 1], p.pbr[i * 3 + 2])
    }
    for (const i of p.idx) lod.idx.push(base + i)
  }
  const low = simplify(lod, 7000, false)
  out.getRoot().listScenes()[0].addChild(out.createNode('lod').setMesh(out.createMesh('lod').addPrimitive(primitive(out, buffer, low, mats.opaque))))
  root.setExtras({ name: spec.name, w: +W.toFixed(3), l: L, h: +H.toFixed(3), wheelRadius: r, credit: spec.credit })
  // No quantisation: node transforms stay meaningful (wheel pivots, LOD geometry).
  const bytes = await io.writeBinary(out)
  return { bytes, tris, W, H, wheels: Object.keys(parts).filter(k => k.startsWith('w')).map(k => parts[k].idx.length / 3) }
}

function simplify(p: Part, target: number, sloppy = true): Part {
  // Weld identical positions/colours so the simplifier sees a connected mesh.
  const key = (i: number) => [0, 1, 2].map(k => Math.round(p.pos[i * 3 + k] * 2000)).join(',') + '|' + [0, 1, 2].map(k => Math.round(p.col[i * 3 + k] * 24)).join(',')
  const map = new Map<string, number>(), remap: number[] = [], pos: number[] = [], col: number[] = [], pbr: number[] = []
  for (let i = 0; i < p.pos.length / 3; i++) {
    const k = key(i)
    let o = map.get(k)
    if (o === undefined) { o = pos.length / 3; map.set(k, o); pos.push(p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2]); col.push(p.col[i * 3], p.col[i * 3 + 1], p.col[i * 3 + 2]); pbr.push(p.pbr[i * 3], p.pbr[i * 3 + 1], p.pbr[i * 3 + 2]) }
    remap.push(o)
  }
  let idx = Uint32Array.from(p.idx.map(i => remap[i]))
  // Drop degenerate triangles produced by welding.
  const clean: number[] = []
  for (let t = 0; t < idx.length; t += 3) if (idx[t] !== idx[t + 1] && idx[t + 1] !== idx[t + 2] && idx[t] !== idx[t + 2]) clean.push(idx[t], idx[t + 1], idx[t + 2])
  idx = Uint32Array.from(clean)
  if (idx.length / 3 > target) {
    const attrs = new Float32Array(col.length + pbr.length)
    for (let i = 0; i < col.length / 3; i++) attrs.set([col[i * 3], col[i * 3 + 1], col[i * 3 + 2], pbr[i * 3 + 2]], i * 4)
    // Relax the error bound step by step until the budget is met (LODs must not shred: no sloppy pass).
    let reduced: Uint32Array = idx
    for (const error of sloppy ? [.02] : [.08, .2, .5, 1]) {
      ;[reduced] = MeshoptSimplifier.simplifyWithAttributes(idx, Float32Array.from(pos), 3, attrs.subarray(0, col.length / 3 * 4), 4, [.6, .6, .6, 2], null, target * 3, error, sloppy ? [] : ['Prune'])
      if (reduced.length / 3 <= target * 1.3) break
    }
    if (sloppy && reduced.length / 3 > target * 1.6) [reduced] = MeshoptSimplifier.simplifySloppy(reduced, Float32Array.from(pos), 3, null, target * 3, .02)
    idx = Uint32Array.from(reduced) as Uint32Array<ArrayBuffer>
  }
  // Keep only the vertices the simplified triangles still use.
  const used = new Map<number, number>(), P: number[] = [], C: number[] = [], R: number[] = [], I: number[] = []
  for (const i of idx) {
    let o = used.get(i)
    if (o === undefined) { o = P.length / 3; used.set(i, o); P.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); C.push(col[i * 3], col[i * 3 + 1], col[i * 3 + 2]); R.push(pbr[i * 3], pbr[i * 3 + 1], pbr[i * 3 + 2]) }
    I.push(o)
  }
  return { pos: P, col: C, pbr: R, idx: I }
}

function primitive(doc: Document, buffer: import('@gltf-transform/core').Buffer, p: Part, material: Material): Primitive {
  const n = p.pos.length / 3, normals = new Float32Array(n * 3)
  for (let t = 0; t < p.idx.length; t += 3) {
    const [a, b, c] = [p.idx[t] * 3, p.idx[t + 1] * 3, p.idx[t + 2] * 3]
    const ux = p.pos[b] - p.pos[a], uy = p.pos[b + 1] - p.pos[a + 1], uz = p.pos[b + 2] - p.pos[a + 2]
    const vx = p.pos[c] - p.pos[a], vy = p.pos[c + 1] - p.pos[a + 1], vz = p.pos[c + 2] - p.pos[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    for (const v of [a, b, c]) { normals[v] += nx; normals[v + 1] += ny; normals[v + 2] += nz }
  }
  for (let i = 0; i < n; i++) { const l = Math.hypot(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]) || 1; for (let k = 0; k < 3; k++) normals[i * 3 + k] /= l }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const acc = (arr: any, type: 'VEC3' | 'SCALAR') => doc.createAccessor().setBuffer(buffer).setType(type).setArray(arr)
  return doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', acc(Float32Array.from(p.pos), 'VEC3'))
    .setAttribute('NORMAL', acc(normals, 'VEC3'))
    .setAttribute('COLOR_0', acc(Float32Array.from(p.col), 'VEC3'))
    .setAttribute('_PBR', acc(Float32Array.from(p.pbr), 'VEC3'))
    .setIndices(acc(Uint32Array.from(p.idx), 'SCALAR'))
}

const dir = process.argv[2]
if (!dir) throw new Error('Uso: npx tsx tools/import-vehicles.ts <carpeta con los modelos extraídos>')
const target = new URL('../public/models/vehicles/', import.meta.url)
await mkdir(target, { recursive: true })
await MeshoptSimplifier.ready
const credits: string[] = []
for (const spec of VEHICLES.filter(s => !process.argv[3] || s.id === process.argv[3])) {
  const t0 = Date.now()
  const r = await convert(dir, spec)
  await writeFile(new URL(spec.id + '.glb', target), r.bytes)
  credits.push(spec.credit)
  console.info(spec.id.padEnd(10), (r.bytes.length / 1024).toFixed(0).padStart(5) + ' KB', r.tris + ' tris', 'W' + r.W.toFixed(2), 'H' + r.H.toFixed(2), 'ruedas', r.wheels.join('/'), ((Date.now() - t0) / 1000).toFixed(1) + ' s')
  pixels.clear()
}
