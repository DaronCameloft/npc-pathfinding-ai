import { access, mkdir, rename, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const directory = fileURLToPath(new URL('../data/', import.meta.url))
const output = fileURLToPath(new URL('../data/miraflores.osm.json', import.meta.url))
const box = '-12.1366,-77.042,-12.1088,-77.018'
const filters = ['highway', 'building', 'leisure=park', 'natural~"^(coastline|cliff|tree)$"', 'amenity', 'landuse']
const query = '[out:json][timeout:120];(' +
  filters.map(filter => `nwr[${filter}](${box});`).join('') +
  ');out geom;'
const keys = new Set([
  'highway', 'building', 'building:levels', 'height', 'leisure', 'natural', 'amenity',
  'landuse', 'lanes', 'width', 'oneway', 'bridge', 'tunnel', 'area', 'type', 'layer',
  'access', 'foot', 'motor_vehicle', 'junction', 'crossing', 'barrier', 'surface',
])

export interface Coordinate { lat: number; lon: number }
export interface Element {
  type: string
  id: number
  tags?: Record<string, string>
  geometry?: Coordinate[]
  lat?: number
  lon?: number
  members?: { type: string; role: string; ref: number; geometry?: Coordinate[] }[]
}

async function fetchSnapshot() {
  await mkdir(directory, { recursive: true })
  if (await access(output).then(() => true, () => false)) {
    console.info('Se conserva el extracto OSM existente.')
    return
  }
  const endpoint = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter'
  const response = await fetch(endpoint, {
    method: 'POST', body: new URLSearchParams({ data: query }),
    headers: { 'User-Agent': 'Miraflores-UPC-Course-Project/1.0' },
    signal: AbortSignal.timeout(155_000),
  })
  if (!response.ok) throw new Error(`Overpass HTTP ${response.status}`)
  const data = await response.json() as { remark?: string; elements: Element[]; osm3s?: { timestamp_osm_base: string } }
  if (data.remark || !data.elements?.length) throw new Error(data.remark || 'Extracto OSM vacío')
  const elements = data.elements.map(item => {
    const { type, id, geometry, members, lat, lon } = item
    const tags = Object.fromEntries(Object.entries(item.tags ?? {}).filter(([key]) => keys.has(key)))
    return { type, id, tags, geometry, members, lat, lon }
  })
  const snapshot = {
    attribution: '© OpenStreetMap contributors (ODbL)',
    license: 'https://www.openstreetmap.org/copyright',
    source: endpoint, timestamp: data.osm3s?.timestamp_osm_base, bbox: box, elements,
  }
  await writeFile(output + '.tmp', JSON.stringify(snapshot) + '\n')
  await rename(output + '.tmp', output)
  console.info(`Guardados ${elements.length} elementos geográficos.`)
}

await fetchSnapshot()
