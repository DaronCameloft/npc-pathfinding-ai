import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three/webgpu'
import { texture, vec2 } from 'three/tsl'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any

/**
 * One tileable 256² texture holds four octaves of smooth value noise (R: 8 cells per tile,
 * G: 16, B: 32, A: 64). Sampling it replaces per-pixel Perlin evaluation, which dominated the
 * GPU time on integrated graphics.
 */
function build(size = 256) {
  const data = new Uint8Array(size * size * 4)
  const octaves = [8, 16, 32, 64]
  const lattice = octaves.map(n => {
    const g = new Float32Array(n * n)
    for (let i = 0; i < g.length; i++) { const s = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453; g[i] = s - Math.floor(s) }
    return g
  })
  const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    for (let o = 0; o < 4; o++) {
      const n = octaves[o], g = lattice[o]
      const fx = x / size * n, fy = y / size * n
      const ix = Math.floor(fx), iy = Math.floor(fy), tx = smooth(fx - ix), ty = smooth(fy - iy)
      const at = (i: number, j: number) => g[((j + n) % n) * n + ((i + n) % n)]
      const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), d = at(ix + 1, iy + 1)
      const v = (a + (b - a) * tx) + ((c + (d - c) * tx) - (a + (b - a) * tx)) * ty
      data[(y * size + x) * 4 + o] = Math.round(v * 255)
    }
  }
  const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  t.wrapS = t.wrapT = RepeatWrapping
  t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true
  t.needsUpdate = true
  return t
}
const noiseTexture = build()

/**
 * Smooth noise in [0,1] with lattice spacing ≈ 1/scale metres (like mx_noise_float(p·scale)·½+½).
 * `channel` picks a decorrelated octave; `offset` shifts the pattern.
 */
export function noise2(xz: N, scale: number, channel: 0 | 1 | 2 | 3 = 0, offset = 0): N {
  const cells = [8, 16, 32, 64][channel]
  const s = texture(noiseTexture, vec2(xz).mul(scale / cells).add(offset * .137))
  return [s.r, s.g, s.b, s.a][channel]
}
/** Three octaves blended, a cheap fbm. */
export function fbm2(xz: N, scale: number, offset = 0): N {
  return noise2(xz, scale, 0, offset).mul(.55).add(noise2(xz, scale * 2.7, 1, offset + 1).mul(.3)).add(noise2(xz, scale * 8.1, 2, offset + 2).mul(.15))
}
