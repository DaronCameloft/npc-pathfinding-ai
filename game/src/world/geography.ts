export type Point = [x: number, z: number]
export type Cell = [row: number, column: number]

const earthRadius = 6_371_008.8
const degrees = Math.PI / 180
const origin = { lat: -12.12118, lon: -77.02998 }

/** Local tangent approximation. Positive z points south and positive x points east. */
export function project(lat: number, lon: number): Point {
  return [
    earthRadius * degrees * Math.cos(origin.lat * degrees) * (lon - origin.lon),
    earthRadius * degrees * (origin.lat - lat),
  ]
}

// The north–south extent includes the full corridor from the huaca to the cliff.
// 800 × 1,460 = 1,168,000 cells, below the engine's 1.2-million-cell limit.
export const GRID = { west: -1000, north: -1280, width: 800, height: 1460, cellSize: 2 } as const
export function mundoACelda(x: number, z: number): Cell {
  return [Math.floor((z - GRID.north) / GRID.cellSize), Math.floor((x - GRID.west) / GRID.cellSize)]
}
export function celdaAMundo(row: number, column: number): Point {
  return [GRID.west + (column + 0.5) * GRID.cellSize, GRID.north + (row + 0.5) * GRID.cellSize]
}

export const POI = {
  kennedy: project(-12.12157, -77.03031),
  iglesia: project(-12.12168, -77.02966),
  larco: project(-12.12574, -77.029448),
  diagonal: project(-12.12186, -77.03028),
  pizzas: project(-12.12099, -77.03087),
  arequipa: project(-12.11713, -77.02946),
  republica: project(-12.12099, -77.02459),
  malecon: project(-12.13138, -77.03095),
  centro: project(-12.13196, -77.03056),
  amor: project(-12.12683764, -77.036358),
  huaca: project(-12.11109, -77.03372),
  ovalo: project(-12.11957, -77.02891),
}
