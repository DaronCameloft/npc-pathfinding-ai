import { readFile } from 'node:fs/promises'
import { GRID, POI, project, type Point } from '../src/world/geography.ts'
import type { Element, Coordinate } from './fetch-osm.ts'

export const cityDir = new URL('../public/city/', import.meta.url)
export const navDir = new URL('../public/nav/', import.meta.url)
export interface Road { points: Point[]; kind: string; drive: boolean; width: number; sidewalk: number; oneWay: boolean }
export interface Building { ring: Point[]; holes: Point[][]; height: number; style: number; id: number }
export interface City { roads: Road[]; buildings: Building[]; parks: Point[][]; cliffs: Point[][]; coast: Point[][]; trees: Point[]; furniture: Point[]; signals: Point[] }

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

export async function readCity():Promise<City> {
  const snapshot = JSON.parse(await readFile(new URL('../data/miraflores.osm.json',import.meta.url),'utf8')) as { elements: Element[] }
  const city: City = { roads:[], buildings:[], parks:[], cliffs:[], coast:[], trees:[], furniture:[], signals:[] }
  const included = new Set<number>()
  for(const el of snapshot.elements) if(el.type==='relation' && el.tags?.building) {
    for(const m of el.members||[]) if(m.role==='outer') included.add(m.ref)
  }
  const vehicle = new Set(['motorway','motorway_link','trunk','trunk_link','primary','primary_link','secondary','secondary_link','tertiary','tertiary_link','residential','unclassified','service','living_street','road'])
  for (const el of snapshot.elements) {
    const t = el.tags||{}
    if (el.type==='node' && el.lat!==undefined && el.lon!==undefined) {
      const p = coordinates([{lat:el.lat,lon:el.lon}])[0]
      if(!inside(p)) continue
      if(t.natural==='tree') city.trees.push(p)
      if(t.highway==='traffic_signals') city.signals.push(p)
      if(t.amenity==='bench' || t.highway==='street_lamp') city.furniture.push(p)
      continue
    }
    const line = coordinates(el.geometry)
    if(t.natural==='cliff' || t.natural==='coastline'){
      if(line.length>=2) (t.natural==='cliff'?city.cliffs:city.coast).push(line)
    }
    if(line.length>=2 && t.highway && t.area!=='yes' && !['proposed','construction','corridor','elevator','platform'].includes(t.highway) && t.tunnel!=='yes' && line.some(p=>inside(p,80))) {
      const drive = vehicle.has(t.highway) && t.motor_vehicle!=='no' && t.access!=='private'
      const lanes = parseFloat(t.lanes) || (/^motorway|^trunk|^primary|^secondary/.test(t.highway)? 3 : t.oneway==='yes' || t.highway==='service'?1:2)
      const width=Math.max(1.6,Math.min(28,parseFloat(t.width)|| (drive?lanes*3.1+0.6 : t.highway==='pedestrian'?5:2.4)))
      city.roads.push({ points:line,kind:t.highway,drive,width:Math.round(width*10)/10,sidewalk:drive?(width>8?3.2:2.2):0,oneWay:t.oneway==='yes' || t.junction==='roundabout' })
    }
    const park = t.leisure==='park' || t.leisure==='garden' || t.landuse==='grass' || t.landuse==='village_green'
    if(!park && !t.building) continue
    if(t.building && el.type==='way' && included.has(el.id)) continue
    const parts=el.members?.filter(m=>m.type==='way')||[]
    const outer=rings(parts.length?parts.filter(m=>m.role!=='inner').map(m=>coordinates(m.geometry)):[line])
    const inner=rings(parts.filter(m=>m.role==='inner').map(m=>coordinates(m.geometry)))
    for (const ring of outer) {
      if(!ring.some(p=>inside(p,64))) continue
      if(park) city.parks.push(ring)
      if(!t.building) continue
      // Dedicated architectural models occupy these OSM footprints in the game.
      if([POI.iglesia,POI.huaca,POI.centro].some(p=>pointInRing(p,ring))) continue
      const floors= 3 + el.id % 6
      const height=Math.min(135,Math.max(2.6,parseFloat(t.height)||3.1*(parseFloat(t['building:levels'])||floors)))
      city.buildings.push({ring,holes:inner.filter(h=>pointInRing(h[0],ring)),height:Math.round(height*10)/10,style:el.id%8,id:el.id})
    }
  }
  return city
}
