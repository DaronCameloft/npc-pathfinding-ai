import { celdaAMundo, GRID, mundoACelda, type Cell, type Point } from '../world/geography'

export const FOOT = 'miraflores_peatonal'
export const ROAD = 'miraflores_vial'

export class Grid {
  readonly rows: string[]
  constructor(readonly name: string, readonly text: string) {
    const [kind, h, w, marker, ...rows] = text.trimEnd().split(/\r?\n/)
    if (kind !== 'type octile' || marker !== 'map' || h !== 'height ' + GRID.height ||
        w !== 'width ' + GRID.width || rows.length !== GRID.height ||
        rows.some(row => row.length !== GRID.width)) throw Error('Dimensiones de rejilla incompatibles')
    this.rows = rows
  }
  open([r, c]: Cell) { return this.rows[r]?.[c] === '.' }
  walk = (x: number, z: number) => this.open(mundoACelda(x, z))
  // Only selects an endpoint on the grid. Connectivity is decided by the engine.
  closest(x: number, z: number, limit = 80): Cell {
    const [r, c] = mundoACelda(x, z)
    for (let n = 0; n <= limit; n++) {
      for (let i = -n; i <= n; i++) {
        const sides: Cell[] = [[r - n,c+i],[r+n,c+i],[r+i,c-n],[r+i,c+n]]
        for (const p of sides) if (this.open(p)) return p
      }
    }
    throw Error('Sin celda transitable cerca de esta posición')
  }
  snap(p: Point): Point { return celdaAMundo(...this.closest(...p)) }
  static async load(name: string) {
    const response = await fetch('/nav/' + name + '.map')
    if (!response.ok) throw Error('Falta la rejilla ' + name)
    return new Grid(name, await response.text())
  }
}
export const same = (a: Cell, b: Cell) => a[0] === b[0] && a[1] === b[1]
export const distance = (a: Cell,b: Cell) => Math.max(Math.abs(a[0]-b[0]), Math.abs(a[1]-b[1]))
