import { CanvasTexture, Group, InstancedBufferAttribute, InstancedMesh, MeshStandardNodeMaterial, Object3D, PlaneGeometry, SRGBColorSpace, Vector3 } from 'three/webgpu'
import { attribute, float, texture, uv, vec2, vec4 } from 'three/tsl'
import { surfaceNight } from '../render/surfaces'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any
/** [x, z, yaw, width, height, name, category] from tools/city-data.ts. */
export type Sign = [number, number, number, number, number, string, string]

/** Board colours by trade, as usually seen in Lima (pharmacies green, banks navy, food red…). */
function style(cat: string): [string, string, string] {
  const [, kind] = cat.split(':')
  if (/pharmacy|chemist/.test(kind)) return ['#0d7a3e', '#ffffff', '700 54px Arial, sans-serif']
  if (/bank|money|bureau/.test(kind)) return ['#12305f', '#ffffff', '700 52px Arial, sans-serif']
  if (/fast_food/.test(kind)) return ['#b3121b', '#ffd23a', '900 56px Arial Black, Arial, sans-serif']
  if (/restaurant|food_court/.test(kind)) return ['#5b1414', '#f6e7c8', '700 50px Georgia, serif']
  if (/cafe|ice_cream|bakery|confectionery|pastry/.test(kind)) return ['#4a2e1f', '#f4e4cc', 'italic 700 50px Georgia, serif']
  if (/bar|pub|nightclub/.test(kind)) return ['#141414', '#f0c060', '700 52px Georgia, serif']
  if (/hotel|hostel|guest_house|apartment/.test(kind)) return ['#1f2a33', '#e8dcc0', '600 50px Georgia, serif']
  if (/books|stationery/.test(kind)) return ['#183f2e', '#f2ead2', '700 50px Georgia, serif']
  if (/convenience|supermarket|department_store|mall/.test(kind)) return ['#d9661f', '#ffffff', '900 54px Arial Black, Arial, sans-serif']
  if (/clothes|shoes|boutique|fashion|bag/.test(kind)) return ['#101010', '#ffffff', '300 52px Arial, sans-serif']
  if (/mobile_phone|electronics|computer/.test(kind)) return ['#1d5fb8', '#ffffff', '700 52px Arial, sans-serif']
  if (/beauty|hairdresser|cosmetics|tattoo|perfumery/.test(kind)) return ['#6b2d5c', '#fbe9f4', 'italic 600 50px Georgia, serif']
  return ['#2b2f33', '#f2f2ee', '700 50px Arial, sans-serif']
}

const COLS = 4, ROWS = 10, CW = 512, CH = 100
function atlas(signs: Sign[]) {
  const c = document.createElement('canvas'); c.width = COLS * CW; c.height = ROWS * CH
  const g = c.getContext('2d')!
  signs.forEach(([, , , , , name, cat], i) => {
    const [bg, fg, font] = style(cat), x = (i % COLS) * CW, y = Math.floor(i / COLS) * CH
    g.fillStyle = bg; g.fillRect(x, y, CW, CH)
    g.strokeStyle = fg; g.globalAlpha = .35; g.lineWidth = 3; g.strokeRect(x + 6, y + 6, CW - 12, CH - 12); g.globalAlpha = 1
    g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'
    g.fillText(name, x + CW / 2, y + CH / 2 + 2, CW - 36)
  })
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 8
  return t
}
function material(map: CanvasTexture) {
  const m = new MeshStandardNodeMaterial()
  const cell: N = attribute('_cell', 'float')
  const col = cell.mod(COLS), row = cell.div(COLS).floor()
  const s: N = texture(map, vec2(col.add(uv().x).div(COLS), float(1).sub(row.add(float(1).sub(uv().y)).div(ROWS)))).rgb
  m.colorNode = vec4(s, 1)
  // Backlit boxes glow after dusk.
  m.emissiveNode = s.mul((surfaceNight as N).mul(.9).add(.02))
  m.roughnessNode = float(.45)
  return m
}

/** Storefront signs streamed per 128 m sector: atlases are built only near the camera. */
export function streamSigns(signs: Sign[]) {
  const group = new Group(), dummy = new Object3D(), plane = new PlaneGeometry(1, 1)
  const sectors = new Map<string, { x: number; z: number; signs: Sign[]; meshes: InstancedMesh[] }>()
  for (const s of signs) {
    const k = Math.floor(s[0] / 128) + ',' + Math.floor(s[1] / 128)
    let sec = sectors.get(k); if (!sec) sectors.set(k, sec = { x: (Math.floor(s[0] / 128) + .5) * 128, z: (Math.floor(s[1] / 128) + .5) * 128, signs: [], meshes: [] })
    sec.signs.push(s)
  }
  function build(sec: { signs: Sign[]; meshes: InstancedMesh[] }) {
    for (let p = 0; p < sec.signs.length; p += COLS * ROWS) {
      const page = sec.signs.slice(p, p + COLS * ROWS), map = atlas(page)
      const g = plane.clone(), cells = new Float32Array(page.length)
      const mesh = new InstancedMesh(g, material(map), page.length)
      page.forEach(([x, z, yaw, w, h], i) => {
        dummy.position.set(x, h, z); dummy.rotation.set(0, yaw, 0); dummy.scale.set(w, Math.max(.5, w * CH / CW * 1.1), 1); dummy.updateMatrix()
        mesh.setMatrixAt(i, dummy.matrix); cells[i] = i
      })
      g.setAttribute('_cell', new InstancedBufferAttribute(cells, 1))
      mesh.computeBoundingSphere(); mesh.receiveShadow = true
      group.add(mesh); sec.meshes.push(mesh)
    }
  }
  function drop(sec: { meshes: InstancedMesh[] }) {
    for (const m of sec.meshes) { m.removeFromParent(); m.geometry.dispose(); (m.material as MeshStandardNodeMaterial).dispose(); m.dispose() }
    sec.meshes = []
  }
  return {
    group,
    update(camera: Vector3) {
      let built = 0
      for (const sec of sectors.values()) {
        const d = Math.hypot(camera.x - sec.x, camera.z - sec.z)
        if (!sec.meshes.length && d < 260 && built < 2) { build(sec); built++ }
        else if (sec.meshes.length && d > 380) drop(sec)
      }
    },
  }
}
