import type { Point } from './geography'

export interface Street {
  points: Point[]
  width: number
  kind: string
  drive: boolean
}
export interface CityIndex {
  roads: Street[]
  chunks: { x: number, z: number, url: string }[]
  parks: Point[][]
  cliffs: Point[][]
  coast: Point[][]
  trees: Point[]
  furniture: Point[]
  signals: Point[]
}
export async function loadCityIndex(): Promise<CityIndex> {
  const response = await fetch('/city/index.json')
  if (!response.ok) throw new Error('No se pudo abrir la cartografía de Miraflores.')
  return response.json()
}
