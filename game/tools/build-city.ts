import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { buildingChunk } from './building-glb.ts'
import { writeTextures } from './facade-textures.ts'
import { cityDir, readCity, type Building } from './city-data.ts'

const {buildings,...city}=await readCity()
await mkdir(cityDir,{recursive:true})
await writeTextures()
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
for(const [key,{x,z,items}] of groups) {
  const bytes=await buildingChunk(items)
  const hash=createHash('sha256').update(bytes).digest('hex').slice(0,8)
  const file='manzana_'+key+'_'+hash+'.glb'
  await writeFile(new URL(file,cityDir),bytes)
  const masses=items.map(b=>{
    const xs=b.ring.map(p=>p[0]), zs=b.ring.map(p=>p[1])
    const west=Math.min(...xs),east=Math.max(...xs),north=Math.min(...zs),south=Math.max(...zs)
    return [(west+east)/2,(south+north)/2,east-west,south-north,b.height,b.style].map(v=>Math.round(v*10)/10)
  })
  chunks.push({x,z,url:'/city/'+file,masses})
}
await writeFile(new URL('index.json',cityDir),JSON.stringify({attribution:'© OpenStreetMap contributors (ODbL)',...city,chunks})+'\n')
console.info(buildings.length,'edificios en',chunks.length,'sectores GLB')
const retained=new Set(chunks.map(c=>c.url))
for(const url of previous) if(!retained.has(url) && /^\/city\/manzana_-?\d+_-?\d+_[a-f0-9]{8}\.glb$/.test(url)) {
  await unlink(new URL(url.slice('/city/'.length),cityDir))
}
