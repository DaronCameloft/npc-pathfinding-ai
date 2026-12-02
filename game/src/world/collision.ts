import { GRID, POI, type Point } from './geography'

/**
 * The game's own collision layer, independent of the engine's navigation grids: a 0.5 m bit
 * raster of real building footprints, the landmark volumes and the cliff edge. Sidewalks, plazas
 * and unmapped open ground are free, so the player never bumps into "nothing".
 */
export class Collision {
  readonly res = .5
  private readonly x0 = GRID.west
  private readonly z0 = GRID.north
  private readonly w = Math.ceil(GRID.width * GRID.cellSize / this.res)
  private readonly h = Math.ceil(GRID.height * GRID.cellSize / this.res)
  private readonly bits = new Uint8Array(Math.ceil(this.w * this.h / 8))

  constructor(footprints: Point[][], edge: (x: number) => number) {
    for (const ring of footprints) this.fill(ring)
    // Landmarks modelled in world/landmarks.ts (same boxes the navigation grid blocks).
    for (const [[px, pz], rx, rz] of [[POI.huaca, 24, 50], [POI.iglesia, 11, 22]] as [Point, number, number][])
      this.fill([[px - rx, pz - rz], [px + rx, pz - rz], [px + rx, pz + rz], [px - rx, pz + rz]])
    // Beyond the cliff top (with 1 m of railing margin) everything is solid.
    for (let c = 0; c < this.w; c++) {
      const x = this.x0 + (c + .5) * this.res, e = edge(x) - 1
      for (let r = Math.max(0, Math.floor((e - this.z0) / this.res)); r < this.h; r++) this.set(c, r)
    }
  }
  private set(c: number, r: number) { const i = r * this.w + c; this.bits[i >> 3] |= 1 << (i & 7) }
  /** Scanline fill at cell centres. */
  private fill(ring: Point[]) {
    let z0 = Infinity, z1 = -Infinity
    for (const [, z] of ring) { z0 = Math.min(z0, z); z1 = Math.max(z1, z) }
    const r0 = Math.max(0, Math.floor((z0 - this.z0) / this.res)), r1 = Math.min(this.h - 1, Math.ceil((z1 - this.z0) / this.res))
    const xs: number[] = []
    for (let r = r0; r <= r1; r++) {
      const z = this.z0 + (r + .5) * this.res
      xs.length = 0
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, az] = ring[i], [bx, bz] = ring[j]
        if ((az > z) !== (bz > z)) xs.push(ax + (z - az) * (bx - ax) / (bz - az))
      }
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k] - this.x0) / this.res - .5)), c1 = Math.min(this.w - 1, Math.floor((xs[k + 1] - this.x0) / this.res - .5))
        for (let c = c0; c <= c1; c++) this.set(c, r)
      }
    }
  }
  blocked(x: number, z: number) {
    const c = Math.floor((x - this.x0) / this.res), r = Math.floor((z - this.z0) / this.res)
    if (c < 0 || r < 0 || c >= this.w || r >= this.h) return true
    const i = r * this.w + c
    return (this.bits[i >> 3] & (1 << (i & 7))) !== 0
  }
  /** Free for a body of the given radius (checks the centre and four points around it). */
  walk = (x: number, z: number, radius = .28) =>
    !this.blocked(x, z) && !this.blocked(x + radius, z) && !this.blocked(x - radius, z) && !this.blocked(x, z + radius) && !this.blocked(x, z - radius)
}
