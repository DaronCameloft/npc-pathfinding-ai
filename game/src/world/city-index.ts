import type { Point } from './geography'

export interface Street {
  points: Point[]
  width: number
  kind: string
  drive: boolean
  sidewalk: number
  oneWay: boolean
  lanes: number
  name?: string
  id?: number
}
export interface CityIndex {
  roads: Street[]
  chunks: { x: number, z: number, url: string }[]
  parks: Point[][]
  cliffs: Point[][]
  coast: Point[][]
  trees: Point[]
  palms: Point[]
  furniture: Point[]
  lamps: Point[]
  signals: Point[]
  crossings: Point[]
  beaches: Point[][]
  pitches: Point[][]
  parkTrees?: Point[]
  benches?: [number, number, number][]
  bins?: Point[]
  footprints?: Point[][]
  signs?: [number, number, number, number, number, string, string][]
  malecon?: { larcomar: Point[]; larcomarShops: [number, number, number, string, string][]; chimneys?: Point[][]; rosa: Point[]; pier: Point[]; jetties: Point[][] }
}
export async function loadCityIndex(): Promise<CityIndex> {
  const response = await fetch('/city/index.json')
  if (!response.ok) throw new Error('No se pudo abrir la cartografía de Miraflores.')
  return response.json()
}
