import { mkdir, writeFile } from 'node:fs/promises'
import { celdaAMundo, GRID, mundoACelda, POI, type Point } from '../src/world/geography.ts'
import { readCity, navDir, nearestDistance, pointInRing, cliffAt } from './city-data.ts'
import { cliffEdge } from '../src/world/edge.ts'
import { LarcomarPlan } from '../src/world/larcomar-plan.ts'

const city=await readCity()
const size=GRID.width*GRID.height
const solid='@'.charCodeAt(0), free='.'.charCodeAt(0), furniture='T'.charCodeAt(0)
const walk=new Uint8Array(size).fill(solid), drive=new Uint8Array(size).fill(solid)

function visit(points:Point[],padding:number,accept:(p:Point)=>boolean,paint:(i:number)=>void) {
  const xs=points.map(p=>p[0]),zs=points.map(p=>p[1])
  const [r0,c0]=mundoACelda(Math.min(...xs)-padding,Math.min(...zs)-padding)
  const [r1,c1]=mundoACelda(Math.max(...xs)+padding,Math.max(...zs)+padding)
  for(let r=Math.max(0,r0);r<=Math.min(GRID.height-1,r1);r++) {
    for(let c=Math.max(0,c0);c<=Math.min(GRID.width-1,c1);c++) if(accept(celdaAMundo(r,c))) paint(r*GRID.width+c)
  }
}
function polygon(ring:Point[],paint:(i:number)=>void,holes:Point[][]=[]) {
  visit(ring,0,p=>pointInRing(p,ring)&&!holes.some(h=>pointInRing(p,h)),paint)
}
for(const r of city.parks) polygon(r,i=>{walk[i]=free})
for(const road of city.roads) {
  for(let j=1;j<road.points.length;j++){
    const a=road.points[j-1],b=road.points[j],radius=road.width/2
    visit([a,b],radius+road.sidewalk,p=>nearestDistance(p,a,b)<=radius+road.sidewalk,i=>{walk[i]=free})
    if(road.drive) visit([a,b],radius,p=>nearestDistance(p,a,b)<=radius,i=>{drive[i]=free})
  }
}
for(const b of city.buildings) polygon(b.ring,i=>{walk[i]=solid;drive[i]=solid},b.holes)
for(const [pt,rx,rz] of [[POI.huaca,24,50],[POI.iglesia,11,22]] as [Point,number,number][]) {
  visit([pt],Math.max(rx,rz),([x,z])=>Math.abs(x-pt[0])<rx&&Math.abs(z-pt[1])<rz,i=>{walk[i]=solid;drive[i]=solid})
}
for(const [x,z] of [...city.trees,...city.parkTrees,...city.palms,...city.furniture,...city.bins,...city.lamps,...city.signals]){
  const [r,c]=mundoACelda(x,z)
  if(r<0||r>=GRID.height||c<0||c>=GRID.width) continue
  const i=r*GRID.width+c
  if(walk[i]===free) walk[i]=furniture
  if(drive[i]===free) drive[i]=furniture
}
for(let c=0;c<GRID.width;c++){
  const x=celdaAMundo(0,c)[0]
  const edge=Math.min(cliffAt(x,city.cliffs),cliffAt(x,city.coast))
  if(!Number.isFinite(edge)) continue
  const [row]=mundoACelda(x,edge)
  for(let r=Math.max(0,row);r<GRID.height;r++) { walk[r*GRID.width+c]=solid; drive[r*GRID.width+c]=solid }
}

// Larcomar is a multi-level mall: its terraces are not part of the flat grids (the park around it is).
if(city.malecon.larcomar.length){
  const plan=new LarcomarPlan(cliffEdge(city.cliffs,city.coast,POI.malecon))
  const [x0,z0,x1,z1]=plan.box
  visit([[x0,z0],[x1,z1]],0,p=>plan.inOwned(...p),i=>{walk[i]=solid;drive[i]=solid})
}
await mkdir(navDir,{recursive:true})
for (const [name,grid] of [['peatonal',walk],['vial',drive]] as const) {
  const lines=['type octile','height '+GRID.height,'width '+GRID.width,'map']
  for(let r=0;r<GRID.height;r++) lines.push(Buffer.from(grid.subarray(r*GRID.width,(r+1)*GRID.width)).toString('ascii'))
  await writeFile(new URL('miraflores_'+name+'.map',navDir),lines.join('\n')+'\n')
  console.info(name,GRID.width,GRID.height,grid.reduce((a,v)=>a+Number(v===free),0),'celdas transitables')
}
