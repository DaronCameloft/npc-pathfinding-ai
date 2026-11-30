import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { buildingChunk, orientedBox } from './building-glb.ts'
import { cityDir, readCity, type Building } from './city-data.ts'

const {buildings,...city}=await readCity()
await mkdir(cityDir,{recursive:true})
const groups=new Map<string,{x:number;z:number;items:Building[]}>()
for(const b of buildings){
  const x=Math.floor(b.ring.reduce((sum,p)=>sum+p[0],0)/b.ring.length/128)
  const z=Math.floor(b.ring.reduce((sum,p)=>sum+p[1],0)/b.ring.length/128)
  const key=x+'_'+z
  if(!groups.has(key)) groups.set(key,{x:x*128+64,z:z*128+64,items:[]})
  groups.get(key)!.items.push(b)
}
const chunks=[]
const previous = await readFile(new URL('index.json',cityDir),'utf8')
  .then(s => (JSON.parse(s).chunks as { url:string }[]).map(c=>c.url),()=>[])
const r1=(v:number)=>Math.round(v*10)/10
for(const [key,{x,z,items}] of groups) {
  const bytes=await buildingChunk(items)
  const hash=createHash('sha256').update(bytes).digest('hex').slice(0,8)
  const file='manzana_'+key+'_'+hash+'.glb'
  await writeFile(new URL(file,cityDir),bytes)
  // Far LOD: one oriented box per building [cx, cz, w, d, h, style, yaw, kind].
  const masses=items.map(b=>{
    const [cx,cz,w,d,yaw]=orientedBox(b.ring)
    return [r1(cx),r1(cz),r1(w),r1(d),r1(b.height),b.style,Math.round(yaw*1000)/1000,b.kind]
  })
  chunks.push({x,z,url:'/city/'+file,masses})
}
// Building footprints (0.1 m) for the game's own collision layer (src/world/collision.ts).
const footprints=buildings.filter(b=>b.kind!==6).map(b=>b.ring.map(p=>[r1(p[0]),r1(p[1])]))
await writeFile(new URL('index.json',cityDir),JSON.stringify({attribution:'© OpenStreetMap contributors (ODbL); GHSL © European Union (CC BY 4.0)',...city,footprints,chunks})+'\n')
const estimated=buildings.filter(b=>b.estimated).length
console.info(buildings.length,'edificios en',chunks.length,'sectores GLB ·',estimated,'alturas estimadas')
const retained=new Set(chunks.map(c=>c.url))
for(const url of previous) if(!retained.has(url) && /^\/city\/manzana_-?\d+_-?\d+_[a-f0-9]{8}\.glb$/.test(url)) {
  await unlink(new URL(url.slice('/city/'.length),cityDir)).catch(()=>{})
}
for(const file of await readdir(cityDir)) if(/^(fachada-\d|vitrina)\.png$/.test(file)) await unlink(new URL(file,cityDir))
