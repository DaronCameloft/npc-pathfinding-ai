import { access, mkdir, rename, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const directory = fileURLToPath(new URL('../data/', import.meta.url))
const output = fileURLToPath(new URL('../data/miraflores.osm.json', import.meta.url))
const box = '-12.1366,-77.042,-12.1088,-77.018'
// One Overpass request per theme keeps every query small enough for public mirrors.
const filters = [
  'highway', 'building', '"building:part"', 'leisure',
  'natural~"^(coastline|cliff|tree|tree_row|scrub|grassland|beach|sand|water|wood)$"',
  'amenity', 'landuse', 'shop', 'man_made~"^(pier|breakwater|groyne|lighthouse)$"', 'barrier~"^(wall|hedge|fence)$"',
]
const endpoints = (process.env.OVERPASS_URL ? [process.env.OVERPASS_URL] : []).concat([
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
])
const keys = new Set([
  'highway', 'building', 'building:levels', 'height', 'leisure', 'natural', 'amenity',
  'landuse', 'lanes', 'width', 'oneway', 'bridge', 'tunnel', 'area', 'type', 'layer',
  'access', 'foot', 'motor_vehicle', 'junction', 'crossing', 'barrier', 'surface',
  'name', 'shop', 'tourism', 'cuisine', 'roof:shape', 'roof:levels', 'roof:height', 'min_height', 'building:min_level',
  'building:part', 'building:material', 'building:colour', 'roof:colour', 'sidewalk', 'lit', 'man_made', 'leaf_type',
  'denotation', 'sport', 'water', 'maxspeed', 'turn:lanes', 'parking', 'service',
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
type Answer = { remark?: string; elements: Element[]; osm3s?: { timestamp_osm_base: string } }

async function ask(filter: string): Promise<{ data: Answer; endpoint: string }> {
  const query = `[out:json][timeout:170];nwr[${filter}](${box});out geom;`
  let failure: unknown
  for (let attempt = 0; attempt < 3; attempt++) for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST', body: new URLSearchParams({ data: query }),
        headers: { 'User-Agent': 'lima-nocturna-osm-snapshot/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(190_000),
      })
      if (!response.ok) throw new Error(`Overpass HTTP ${response.status} en ${endpoint}`)
      const data = await response.json() as Answer
      if (data.remark && /error|timed out/i.test(data.remark)) throw new Error(data.remark)
      return { data, endpoint }
    } catch (error) {
      failure = error
      console.warn(`  ${filter}: ${error instanceof Error ? error.message : error}`)
      await new Promise(r => setTimeout(r, 4000 * (attempt + 1)))
    }
  }
  throw failure
}

async function fetchSnapshot() {
  await mkdir(directory, { recursive: true })
  if (await access(output).then(() => true, () => false)) {
    console.info('Se conserva el extracto OSM existente.')
    return
  }
  const seen = new Map<string, Element>()
  let timestamp = '', source = ''
  for (const filter of filters) {
    const { data, endpoint } = await ask(filter)
    timestamp ||= data.osm3s?.timestamp_osm_base ?? ''
    source ||= endpoint
    for (const item of data.elements ?? []) {
      const { type, id, geometry, members, lat, lon } = item
      const tags = Object.fromEntries(Object.entries(item.tags ?? {}).filter(([key]) => keys.has(key)))
      seen.set(type + id, { type, id, tags, geometry, members, lat, lon })
    }
    console.info(`  ${filter}: ${data.elements?.length ?? 0} elementos`)
  }
  const elements = [...seen.values()]
  if (!elements.length) throw new Error('Extracto OSM vacío')
  const snapshot = {
    attribution: '© OpenStreetMap contributors (ODbL)',
    license: 'https://www.openstreetmap.org/copyright',
    source, timestamp, bbox: box, elements,
  }
  await writeFile(output + '.tmp', JSON.stringify(snapshot) + '\n')
  await rename(output + '.tmp', output)
  console.info(`Guardados ${elements.length} elementos geográficos.`)
}

await fetchSnapshot()
