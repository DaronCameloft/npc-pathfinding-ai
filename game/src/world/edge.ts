import type { Point } from './geography'

/**
 * Cliff top as a function of x, from the OSM cliff lines (or the coastline when no cliff is mapped):
 * the nearest segment in x, extended along the coast's mean slope. Shared by the terrain and the
 * offline tools so both agree on where the plateau ends.
 */
export function cliffEdge(cliffs: Point[][], coast: Point[][], fallback: Point) {
  const lines = cliffs.some(p => p.length > 1) ? cliffs : coast
  return (x: number) => {
    let nearest = Infinity, answer = fallback[1] + (x - fallback[0]) * .67
    for (const line of lines) for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1], [bx, bz] = line[i]
      const t = Math.max(0, Math.min(1, (x - ax) / (bx - ax || .0001))), dist = Math.abs(x - ax - t * (bx - ax))
      if (dist < nearest) { nearest = dist; answer = az + t * (bz - az) + (x - ax - t * (bx - ax)) * .67 }
    }
    return answer
  }
}
