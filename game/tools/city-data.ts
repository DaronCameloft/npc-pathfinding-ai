import { readFile } from 'node:fs/promises'
import { GRID, POI, project, type Point } from '../src/world/geography.ts'
import type { Element, Coordinate } from './fetch-osm.ts'

export const cityDir = new URL('../public/city/', import.meta.url)
export const navDir = new URL('../public/nav/', import.meta.url)
export interface Road { points: Point[]; kind: string; drive: boolean; width: number; sidewalk: number; oneWay: boolean; lanes: number; name?: string; id: number }
/** Facade families used by the runtime shader (see src/render/facade.ts). */
export const KIND = { house: 0, apartments: 1, tower: 2, office: 3, commercial: 4, civic: 5, canopy: 6, old: 7 } as const
export interface Building {
  ring: Point[]; holes: Point[][]; height: number; base: number; floors: number; style: number; id: number
  kind: number; shop: boolean; name?: string; estimated: boolean
}
export interface City {
  roads: Road[]; buildings: Building[]; parks: Point[][]; cliffs: Point[][]; coast: Point[][]
  trees: Point[]; palms: Point[]; furniture: Point[]; lamps: Point[]; signals: Point[]; crossings: Point[]
  /** Park trees (big ficus canopies), benches [x, z, yaw facing the path] and waste bins. */
  parkTrees: Point[]; benches: [number, number, number][]; bins: Point[]
  /** Storefront signs of named OSM businesses: [x, z, yaw (outward), width, height, name, category]. */
  signs: [number, number, number, number, number, string, string][]
  /**
   * Malecón landmarks from OSM: Larcomar outline, its businesses [x, z, OSM level, name, category] and
   * the three glass ventilation chimneys of Parque Salazar; La Rosa Náutica, its pier and the rock jetty.
   */
  malecon: { larcomar: Point[]; larcomarShops: [number, number, number, string, string][]; chimneys: Point[][]; rosa: Point[]; pier: Point[]; jetties: Point[][] }
  beaches: Point[][]; pitches: Point[][]
}

export const inside = ([x,z]: Point, pad = 0) => x >= GRID.west-pad && x <= GRID.west+GRID.width*2+pad && z >= GRID.north-pad && z <= GRID.north+GRID.height*2+pad
const same = (a: Point,b: Point) => a[0] === b[0] && a[1] === b[1]
const coordinates = (items?: Coordinate[]): Point[] => {
  const result: Point[] = []
  for (const v of items || []) {
    if (!v || !Number.isFinite(v.lat) || !Number.isFinite(v.lon)) continue
    const [x,z] = project(v.lat,v.lon)
    const pt: Point = [Math.round(x*10)/10, Math.round(z*10)/10]
    if (!result.length || !same(pt,result[result.length-1])) result.push(pt)
  }
  return result
}

function rings(pieces: Point[][]) {
  const rest = pieces.filter(r => r.length>=2).map(r => [...r])
  const result: Point[][] = []
  while (rest.length) {
    const chain = rest.pop()!
    while (!same(chain[0],chain[chain.length-1])) {
      const tail = chain[chain.length-1]
      const idx = rest.findIndex(r => same(tail,r[0]) || same(tail,r[r.length-1]))
      if (idx < 0) break
      const r = rest.splice(idx,1)[0]
      if (!same(tail,r[0])) r.reverse()
      chain.push(...r.slice(1))
    }
    if (chain.length > 3 && same(chain[0],chain[chain.length-1])) result.push(chain.slice(0,-1))
  }
  return result
}

export function pointInRing([x,z]:Point, ring:Point[]) {
  let hit = false
  for (let i=0,j=ring.length-1; i<ring.length; j=i++) {
    const [a,b]=ring[i], [c,d]=ring[j]
    if ((b>z)!==(d>z) && x<(c-a)*(z-b)/(d-b)+a) hit = !hit
  }
  return hit
}

export function nearestDistance(p:Point, a:Point,b:Point) {
  const dx=b[0]-a[0], dz=b[1]-a[1]
  const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dz)/(dx*dx+dz*dz||1)))
  return Math.hypot(p[0]-a[0]-dx*t,p[1]-a[1]-dz*t)
}

export function cliffAt(x:number, cliffs:Point[][]) {
  let z=Infinity
  for(const line of cliffs) for(let i=1;i<line.length;i++) {
    const [ax,az]=line[i-1],[bx,bz]=line[i]
    if(x<Math.min(ax,bx)||x>Math.max(ax,bx)||ax===bx) continue
    z=Math.min(z,az+(bz-az)*(x-ax)/(bx-ax))
  }
  return z
}

/** Deterministic value in [0,1) per OSM id and salt. */
export function hash(id:number, salt=0) {
  let h = (id ^ (salt * 0x9e3779b1)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const number = (value?: string) => {
  const n = parseFloat((value ?? '').replace(',', '.'))
  return Number.isFinite(n) ? n : undefined
}
const area = (ring: Point[]) => Math.abs(ring.reduce((s,[x,z],i)=>{const [u,v]=ring[(i+1)%ring.length];return s+x*v-u*z},0))/2
const centroid = (ring: Point[]): Point => [ring.reduce((s,p)=>s+p[0],0)/ring.length, ring.reduce((s,p)=>s+p[1],0)/ring.length]

/** A coarse spatial hash for "how far is the nearest segment" queries during the build. */
class Segments {
  private cells = new Map<string,[Point,Point][]>()
  constructor(private size = 40) {}
  add(a:Point,b:Point){
    const steps=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/this.size))
    const keys=new Set<string>()
    for(let i=0;i<=steps;i++){const t=i/steps;keys.add(Math.floor((a[0]+(b[0]-a[0])*t)/this.size)+','+Math.floor((a[1]+(b[1]-a[1])*t)/this.size))}
    for(const k of keys){let l=this.cells.get(k);if(!l)this.cells.set(k,l=[]);l.push([a,b])}
  }
  distance(p:Point, reach:number){
    let best=Infinity
    const r=Math.ceil(reach/this.size),cx=Math.floor(p[0]/this.size),cz=Math.floor(p[1]/this.size)
    for(let i=-r;i<=r;i++)for(let j=-r;j<=r;j++)for(const [a,b] of this.cells.get((cx+i)+','+(cz+j))??[])best=Math.min(best,nearestDistance(p,a,b))
    return best
  }
}

/**
 * Height model. OSM tags win (11 % of Miraflores). Otherwise the floor count is estimated from
 * the GHSL 2018 average net building height of the 100 m cell (JRC, CC BY 4.0), the footprint,
 * the building type and the district's known pattern: towers face the Malecón and the main avenues.
 */
function estimateFloors(id:number, tags:Record<string,string>, footprint:number, ghsl:number, avenue:number, cliff:number) {
  const r = hash(id,1), r2 = hash(id,2)
  if (tags.building==='house' || tags.building==='detached' || tags.building==='terrace') return 1 + Math.round(r*1.4 + .4)
  if (footprint < 45) return 1 + Math.round(r*1.2)
  let expected = Math.max(1.6, ghsl*1.55/2.85)
  if (avenue < 28) expected *= 1.35
  const malecon = cliff < 170
  if (malecon) expected *= 1.6
  let floors = expected * (.55 + r*.9)
  const towerChance = (footprint > 320 ? .22 : footprint > 180 ? .08 : 0) * (malecon ? 2.3 : avenue < 28 ? 1.5 : .45)
  if (r2 < towerChance) floors = (malecon ? 14 : 10) + hash(id,3) * (malecon ? 16 : 9)
  if (footprint < 120) floors = Math.min(floors, 5)
  return Math.max(1, Math.min(32, Math.round(floors)))
}

function kindOf(tags:Record<string,string>, floors:number) {
  const b = tags.building ?? 'yes'
  if (b==='roof' || b==='carport') return KIND.canopy
  if (['church','cathedral','chapel','public','civic','government','school','university','hospital','museum'].includes(b) || tags.amenity==='place_of_worship') return KIND.civic
  if (b==='office' || tags.office) return KIND.office
  if (['commercial','retail','supermarket','hotel','mall'].includes(b)) return floors >= 9 ? KIND.office : KIND.commercial
  if (b==='house' || b==='detached' || floors <= 2) return KIND.house
  if (floors >= 11) return KIND.tower
  return KIND.apartments
}

export async function readCity():Promise<City> {
  const snapshot = JSON.parse(await readFile(new URL('../data/miraflores.osm.json',import.meta.url),'utf8')) as { elements: Element[] }
  const ghsl = JSON.parse(await readFile(new URL('../data/ghsl-heights.json',import.meta.url),'utf8').catch(()=>'{}')) as Record<string,number>
  const city: City = { roads:[], buildings:[], parks:[], cliffs:[], coast:[], trees:[], palms:[], furniture:[], lamps:[], signals:[], crossings:[], beaches:[], pitches:[], parkTrees:[], benches:[], bins:[], signs:[], malecon: { larcomar: [], larcomarShops: [], chimneys: [], rosa: [], pier: [], jetties: [] } }
  // Floor levels of the businesses inside Larcomar (the city snapshot keeps no `level` tag).
  const levels = (JSON.parse(await readFile(new URL('../data/larcomar-levels.json', import.meta.url), 'utf8').catch(() => '{}')).levels ?? {}) as Record<string, string>
  const included = new Set<number>()
  for(const el of snapshot.elements) if(el.type==='relation' && el.tags?.building) {
    for(const m of el.members||[]) if(m.role==='outer') included.add(m.ref)
  }
  const vehicle = new Set(['motorway','motorway_link','trunk','trunk_link','primary','primary_link','secondary','secondary_link','tertiary','tertiary_link','residential','unclassified','service','living_street','road'])
  const shopNodes: Point[] = []
  const named: { p: Point; name: string; cat: string; level?: number }[] = []
  const pending: { el: Element, ring: Point[], holes: Point[][] }[] = []
  for (const el of snapshot.elements) {
    const t = el.tags||{}
    if (el.type==='node' && el.lat!==undefined && el.lon!==undefined) {
      const p = coordinates([{lat:el.lat,lon:el.lon}])[0]
      if(!inside(p)) continue
      if(t.natural==='tree') (/palm/i.test(t.leaf_type ?? '') || hash(el.id,7) < .16 ? city.palms : city.trees).push(p)
      if(t.highway==='traffic_signals') city.signals.push(p)
      if(t.highway==='crossing' || t.crossing) city.crossings.push(p)
      if(t.highway==='street_lamp') city.lamps.push(p)
      if(t.amenity==='bench') city.furniture.push(p)
      if(t.amenity==='waste_basket') city.bins.push(p)
      if(t.shop || ['restaurant','cafe','bar','fast_food','bank','pharmacy','ice_cream','pub'].includes(t.amenity)) shopNodes.push(p)
      const cat = t.shop ? 'shop:' + t.shop : t.amenity ? 'amenity:' + t.amenity : t.tourism ? 'tourism:' + t.tourism : ''
      const level = parseFloat(levels['n' + el.id] ?? '')
      if (t.name && cat && !/^amenity:(bench|waste_basket|parking|parking_entrance|bicycle_parking|vending_machine|atm|toilets|fountain|drinking_water|post_box|telephone)$/.test(cat)) named.push({ p, name: t.name, cat, level: Number.isFinite(level) ? level : undefined })
      continue
    }
    const line = coordinates(el.geometry)
    if (t.name === 'Larcomar' && t.shop === 'mall') city.malecon.larcomar = line.slice(0, -1)
    if (t.name === 'Rosa Náutica') city.malecon.rosa = line.slice(0, -1)
    if (t.man_made === 'pier' && t.area === 'yes') city.malecon.pier = line.slice(0, -1)
    if(t.natural==='cliff' || t.natural==='coastline'){
      if(line.length>=2) (t.natural==='cliff'?city.cliffs:city.coast).push(line)
    }
    if(t.natural==='tree_row' && line.length>=2){
      for(let i=1;i<line.length;i++){
        const [ax,az]=line[i-1],[bx,bz]=line[i],len=Math.hypot(bx-ax,bz-az)
        for(let s=0;s<len;s+=9){const p:Point=[ax+(bx-ax)*s/len,az+(bz-az)*s/len];if(inside(p))city.trees.push(p)}
      }
    }
    if(line.length>=2 && t.highway && t.area!=='yes' && !['proposed','construction','corridor','elevator','platform'].includes(t.highway) && t.tunnel!=='yes' && line.some(p=>inside(p,80))) {
      const drive = vehicle.has(t.highway) && t.motor_vehicle!=='no' && t.access!=='private'
      // Untagged one-way streets in Miraflores are ~7 m: one traffic lane plus kerbside parking.
      const lanes = parseFloat(t.lanes) || (/^motorway|^trunk|^primary|^secondary/.test(t.highway)? 3 : t.highway==='service'?1:2)
      const width=Math.max(1.6,Math.min(28,parseFloat(t.width)|| (drive?lanes*3.1+0.6 : t.highway==='pedestrian'?5:2.4)))
      city.roads.push({ points:line,kind:t.highway,drive,width:Math.round(width*10)/10,sidewalk:drive?(width>8?3.2:2.2):0,
        oneWay:t.oneway==='yes' || t.junction==='roundabout', lanes:Math.max(1,Math.round(lanes)), name:t.name, id:el.id })
    }
    const park = t.leisure==='park' || t.leisure==='garden' || t.landuse==='grass' || t.landuse==='village_green' || t.natural==='grassland'
    const beach = t.natural==='beach' || t.natural==='sand'
    const pitch = t.leisure==='pitch' || t.leisure==='playground'
    if(!park && !t.building && !beach && !pitch) continue
    if(t.building && el.type==='way' && included.has(el.id)) continue
    const parts=el.members?.filter(m=>m.type==='way')||[]
    const outer=rings(parts.length?parts.filter(m=>m.role!=='inner').map(m=>coordinates(m.geometry)):[line])
    const inner=rings(parts.filter(m=>m.role==='inner').map(m=>coordinates(m.geometry)))
    for (const ring of outer) {
      if(!ring.some(p=>inside(p,64))) continue
      if(park) city.parks.push(ring)
      if(beach) city.beaches.push(ring)
      if(pitch && !t.building) city.pitches.push(ring)
      if(!t.building) continue
      if(t.layer && Number(t.layer) < 0) continue
      // Larcomar's glass chimneys are modelled apart (src/world/larcomar.ts).
      if(t.man_made === 'chimney') { city.malecon.chimneys.push(ring); continue }
      // Dedicated architectural models occupy these OSM footprints in the game.
      if([POI.iglesia,POI.huaca,POI.centro].some(p=>pointInRing(p,ring))) continue
      pending.push({ el, ring, holes: inner.filter(h=>pointInRing(h[0],ring)) })
    }
  }

  // Context for the height model and shopfronts.
  const avenues = new Segments(), streets = new Segments(), cliffs = new Segments(80), shops = new Segments(30)
  for(const r of city.roads) for(let i=1;i<r.points.length;i++){
    if(/^(trunk|primary|secondary)/.test(r.kind)) avenues.add(r.points[i-1],r.points[i])
    if(r.drive) streets.add(r.points[i-1],r.points[i])
  }
  for(const line of [...city.cliffs, ...city.coast]) for(let i=1;i<line.length;i++) cliffs.add(line[i-1],line[i])
  for(const p of shopNodes) shops.add(p,p)
  for(const { el, ring, holes } of pending){
    const t = el.tags ?? {}
    const footprint = area(ring), c = centroid(ring)
    // Larcomar (shops, terraces, the drum, the blocks) is one dedicated model.
    if (city.malecon.larcomar.length && pointInRing(c, city.malecon.larcomar)) continue
    // Below the cliff (Costa Verde) the game ground is 72 m lower; those few kiosks are left out.
    if (c[1] > cliffAt(c[0], city.cliffs) + 12) continue
    const avenue = avenues.distance(c, 60), cliff = cliffs.distance(c, 260)
    const levels = number(t['building:levels'])
    const tagged = number(t.height)
    const roofOnly = t.building==='roof' || t.building==='carport'
    let floors: number, height: number, estimated = false
    if (tagged) { height = tagged; floors = Math.max(1, Math.round(levels ?? tagged / 2.9)) }
    else if (levels) { floors = Math.max(1, Math.round(levels)); height = floors * 2.85 + 1.0 }
    else {
      floors = estimateFloors(el.id, t, footprint, ghsl[el.id] ?? 8, avenue, cliff)
      height = floors * 2.85 + 1.0 + (floors > 2 ? .6 : 0); estimated = true
    }
    if (roofOnly) { floors = 1; height = Math.max(3.4, Math.min(height, 6)) }
    height = Math.min(135, Math.max(2.8, height))
    const kind = kindOf(t, floors)
    const frontage = streets.distance(c, Math.sqrt(footprint) + 25)
    const shop = kind !== KIND.canopy && kind !== KIND.civic && (Boolean(t.shop) || kind===KIND.commercial ||
      shops.distance(c, Math.sqrt(footprint)/2 + 12) < Math.sqrt(footprint)/2 + 10 ||
      (avenue < 30 && frontage < Math.sqrt(footprint) + 8 && hash(el.id,4) < .75))
    city.buildings.push({ ring, holes, height:Math.round(height*10)/10, base: roofOnly ? Math.max(2.6, height-.7) : 0,
      floors, style:Math.floor(hash(el.id,5)*8), id:el.id, kind, shop, name:t.name, estimated })
  }
  // --- Malecón: the coastline loops around La Rosa Náutica's jetty; split that loop off ------
  for (const line of city.coast) {
    // For each point, the shore is the smallest z of the coastline at that x; points much further
    // out belong to the jetty excursion.
    const shoreAt = (x: number) => { let z = Infinity; for (let i = 1; i < line.length; i++) { const [ax, az] = line[i - 1], [bx, bz] = line[i]; if (x < Math.min(ax, bx) || x > Math.max(ax, bx) || ax === bx) continue; z = Math.min(z, az + (bz - az) * (x - ax) / (bx - ax)) } return z }
    // Each maximal run of points out at sea (plus the shore points on both sides) is one jetty.
    let run: Point[] = []
    for (let i = 0; i < line.length; i++) {
      const out = line[i][1] > shoreAt(line[i][0]) + 12
      if (out) { if (!run.length && i > 0) run.push(line[i - 1]); run.push(line[i]) }
      else if (run.length) { run.push(line[i]); if (run.length >= 4 && run.some(p => p[1] > shoreAt(p[0]) + 30)) city.malecon.jetties.push(run); run = [] }
    }
  }
  // Businesses inside Larcomar go on its own facades, not on nearby buildings.
  const lm = city.malecon.larcomar
  if (lm.length) for (const n of named) if (pointInRing(n.p, lm)) city.malecon.larcomarShops.push([Math.round(n.p[0] * 10) / 10, Math.round(n.p[1] * 10) / 10, n.level ?? -1, n.name.slice(0, 30), n.cat])  // --- Real storefront signs: each named business goes on the nearest facade edge ------------
  const edges = new Segments(20), edgeInfo = new Map<string, { b: Building; a: Point; c: Point }>()
  for (const b of city.buildings) for (let i = 0; i < b.ring.length; i++) {
    const a = b.ring[i], c2 = b.ring[(i + 1) % b.ring.length]
    if (Math.hypot(c2[0] - a[0], c2[1] - a[1]) < 2.5) continue
    edges.add(a, c2); edgeInfo.set(a.join(',') + '|' + c2.join(','), { b, a, c: c2 })
  }
  // Named buildings (department stores, banks, hotels…) also get a sign on their longest street side.
  for (const { el, ring } of pending) {
    const t = el.tags ?? {}
    if (!t.name || !(t.shop || t.amenity || t.tourism)) continue
    const c = centroid(ring)
    named.push({ p: c, name: t.name, cat: t.shop ? 'shop:' + t.shop : t.amenity ? 'amenity:' + t.amenity : 'tourism:' + t.tourism })
  }
  const used = new Map<string, number>()
  for (const { p, name, cat } of named) {
    if (lm.length && pointInRing(p, lm)) continue
    let best = 18, pick: { b: Building; a: Point; c: Point } | undefined, foot: Point = p
    for (const info of edgeInfo.values()) {
      const { a, c: c2 } = info
      if (Math.abs(a[0] - p[0]) > 40 || Math.abs(a[1] - p[1]) > 40) continue
      const dx = c2[0] - a[0], dz = c2[1] - a[1], t = Math.max(.1, Math.min(.9, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz)))
      const q: Point = [a[0] + dx * t, a[1] + dz * t], d = Math.hypot(q[0] - p[0], q[1] - p[1])
      // Prefer edges that face a street.
      const street = streets.distance(q, 30) < 18 ? 0 : 6
      if (d + street < best) { best = d + street; pick = info; foot = q }
    }
    if (!pick) continue
    const { a, c: c2, b } = pick, dx = c2[0] - a[0], dz = c2[1] - a[1], len = Math.hypot(dx, dz)
    // Outward normal: the side of the edge away from the building's centroid.
    const cen = centroid(b.ring); let nx = dz / len, nz = -dx / len
    if ((foot[0] - cen[0]) * nx + (foot[1] - cen[1]) * nz < 0) { nx = -nx; nz = -nz }
    // Several businesses on one edge are spread along it.
    const k = a.join(',') + '|' + c2.join(','), n = used.get(k) ?? 0; used.set(k, n + 1)
    const width = Math.min(len * .8, Math.max(2.2, Math.min(7, name.length * .3)))
    const shift = n === 0 ? 0 : (n % 2 ? 1 : -1) * Math.ceil(n / 2) * (width + .5)
    const fx = foot[0] + dx / len * shift, fz = foot[1] + dz / len * shift
    const height = b.kind === KIND.house ? 2.6 : Math.min(b.height - .4, b.shop ? 3.6 : 3.2)
    city.signs.push([Math.round((fx + nx * .14) * 100) / 100, Math.round((fz + nz * .14) * 100) / 100, Math.round(Math.atan2(nx, nz) * 1000) / 1000,
      Math.round(width * 10) / 10, Math.round(height * 10) / 10, name.slice(0, 34), cat])
  }  // --- Park dressing ---------------------------------------------------------------------
  const paths = new Segments(20), pathList: [Point, Point][] = []
  for (const r of city.roads) if (!r.drive) for (let i=1;i<r.points.length;i++) { paths.add(r.points[i-1], r.points[i]); pathList.push([r.points[i-1], r.points[i]]) }
  const inPark = (p: Point) => city.parks.some(ring => pointInRing(p, ring))
  // Trees inside parks are the big canopies (mostly ficus) seen in Kennedy or the Malecón.
  city.trees = city.trees.filter(p => { if (inPark(p)) { city.parkTrees.push(p); return false } return true })
  // Parks with few mapped trees get a natural fill that keeps clear of paths and lawns' centres.
  for (const ring of city.parks) {
    const a = area(ring)
    if (a < 600) continue
    const have = city.parkTrees.filter(p => pointInRing(p, ring)).length
    const want = Math.floor(a / 260)
    if (have >= want) continue
    const xs = ring.map(p => p[0]), zs = ring.map(p => p[1])
    let added = 0
    for (let k = 0; k < want * 6 && have + added < want; k++) {
      const id = Math.round(xs[0] * 13 + zs[0] * 7) + k
      const p: Point = [Math.min(...xs) + hash(id, 21) * (Math.max(...xs) - Math.min(...xs)), Math.min(...zs) + hash(id, 22) * (Math.max(...zs) - Math.min(...zs))]
      if (!pointInRing(p, ring) || paths.distance(p, 8) < 3.2) continue
      if (city.parkTrees.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 9)) continue
      city.parkTrees.push([Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]); added++
    }
  }
  // Benches face the nearest path; the yaw rotates the seat's front (+z) towards it.
  for (const b of city.furniture) {
    let best = Infinity, dir: Point = [0, 1]
    for (const [a, c2] of pathList) {
      if (Math.abs(a[0] - b[0]) > 30 || Math.abs(a[1] - b[1]) > 30) continue
      const dx = c2[0] - a[0], dz = c2[1] - a[1], t = Math.max(0, Math.min(1, ((b[0] - a[0]) * dx + (b[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)))
      const px = a[0] + dx * t - b[0], pz = a[1] + dz * t - b[1], d = Math.hypot(px, pz)
      if (d < best) { best = d; dir = d > .05 ? [px / d, pz / d] : [-dz, dx] }
    }
    city.benches.push([b[0], b[1], Math.round(Math.atan2(dir[0], dir[1]) * 1000) / 1000])
  }  return city
}
