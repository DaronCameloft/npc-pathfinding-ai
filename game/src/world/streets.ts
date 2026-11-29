import earcut from 'earcut'
import { DoubleSide, Group, MeshStandardMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import { Surface } from './geometry'
import { POI, type Point } from './geography'
import type { CityIndex } from './city-index'

export function buildTerrain(index:CityIndex) {
  const group = new Group()
  const asphalt = new MeshStandardNodeMaterial({color:'#767b80',side:DoubleSide,roughness:0.88})
  const materials = {
    road:asphalt, walk:new MeshStandardMaterial({color:'#d9c8ab',roughness:.9,side:DoubleSide}),
    curb:new MeshStandardMaterial({color:'#d8d1bd',side:DoubleSide}),
    mark:new MeshStandardMaterial({color:'#e7dfc0',side:DoubleSide}),
    median:new MeshStandardMaterial({color:'#d7ae6b',side:DoubleSide}),
    turf:new MeshStandardMaterial({color:'#6a8551',side:DoubleSide}),
  }
  type Layer = keyof typeof materials
  const sections = new Map<string,{layer:Layer,shape:Surface}>()
  function layer(name:Layer,x:number,z:number) {
    const key = [name,Math.floor(x/128),Math.floor(z/128)].join('/')
    let entry=sections.get(key)
    if(!entry) {entry={layer:name,shape:new Surface()}; sections.set(key,entry)}
    return entry.shape
  }
  for (const park of index.parks) {
    const ids=earcut(park.flat())
    const ground=layer('turf',park[0][0],park[0][1])
    for(let i=0;i<ids.length;i+=3) {
      const [a,b,c]=ids.slice(i,i+3).map(k=>[park[k][0],.022,park[k][1]])
      ground.triangle(c,b,a)
    }
  }
  for (const road of index.roads) {
    const vehicular=road.drive
    for (let i=1;i<road.points.length;i++) {
      const a=road.points[i-1], b=road.points[i]
      const dx=b[0]-a[0], dz=b[1]-a[1], len=Math.hypot(dx,dz)
      if(len<.08)continue
      const ux=dx/len,uz=dz/len,half=road.width/2
      function p(t:number,side:number,y:number) {return [a[0]+ux*t+uz*side,y,a[1]+uz*t-ux*side]}
      function strip(name:Layer,start:number,end:number,left:number,right:number,y:number) {
        layer(name,a[0],a[1]).quad(p(start,left,y),p(start,right,y),p(end,right,y),p(end,left,y))
      }
      if(vehicular) {
        strip('road',-.2,len+.2,-half,half,.09)
        for(const s of [-1,1]) {
          strip('walk',0,len,s*half,s*(half+2.3),.065)
          strip('curb',0,len,s*half,s*(half+.22),.078)
        }
        if(road.width>=6 && len>4) {
          for(let t=2;t<len-1;t+=9)strip(road.width>10?'median':'mark',t,Math.min(len,t+3),-.07,.07,.103)
        }
      }else strip('walk',-.2,len+.2,-half,half,.112)
    }
  }
  for(const [sx,sz] of index.signals) {
    let closest = 20, angle=0, width=0
    for(const r of index.roads) {
      if(!r.drive)continue
      for(let i=1;i<r.points.length;i++) {
        const [x,z]=r.points[i-1],end=r.points[i],dx=end[0]-x,dz=end[1]-z
        const t=Math.max(0,Math.min(1,((sx-x)*dx+(sz-z)*dz)/(dx*dx+dz*dz||1)))
        const d=Math.hypot(sx-x-t*dx,sz-z-t*dz)
        if(d<closest){closest=d;angle=Math.atan2(dx,dz);width=r.width}
      }
    }
    if(!width)continue
    const cs=Math.cos(angle),sn=Math.sin(angle)
    for(let k=-width/2+.5;k<width/2-.2;k+=1.05) {
      const wp=(l:number,f:number)=>[sx+cs*l+sn*f,.124,sz-sn*l+cs*f]
      layer('mark',sx,sz).quad(wp(k,3),wp(k+.5,3),wp(k+.5,5.7),wp(k,5.7))
    }
  }
  for(const e of sections.values()) group.add(e.shape.mesh(materials[e.layer]))
  const coastal=index.cliffs.some(p=>p.length>1)?index.cliffs:index.coast
  function edge(x:number) {
    let nearest=Infinity, answer=POI.malecon[1]+(x-POI.malecon[0])*.67
    for(const line of coastal)for(let i=1;i<line.length;i++){
      const [ax,az]=line[i-1],[bx,bz]=line[i]
      const t=Math.max(0,Math.min(1,(x-ax)/(bx-ax||.0001))), dist=Math.abs(x-ax-t*(bx-ax))
      if(dist<nearest){nearest=dist;answer=az+t*(bz-az)+(x-ax-t*(bx-ax))*.67}
    }
    return answer
  }
  const earth=new Surface(),cliff=new Surface(),sand=new Surface(),shoreRoad=new Surface(),ocean=new Surface()
  for(let x=-2300;x<2100;x+=20) {
    const z=edge(x),n=edge(x+20),p=(x:number,y:number,z:number)=>[x,y,z]
    earth.quad(p(x,-.025,-2500),p(x,-.025,z),p(x+20,-.025,n),p(x+20,-.025,-2500))
    for(let i=0;i<4;i++) {
      const y1=-16*i,y2=y1-16, w1=i*12,w2=w1+12
      cliff.quad(p(x,y1,z+w1),p(x,y2,z+w2),p(x+20,y2,n+w2),p(x+20,y1,n+w1))
    }
    sand.quad(p(x,-64,z+48),p(x,-64,z+125),p(x+20,-64,n+125),p(x+20,-64,n+48))
    shoreRoad.quad(p(x,-63.97,z+63),p(x,-63.97,z+76),p(x+20,-63.97,n+76),p(x+20,-63.97,n+63))
    ocean.quad(p(x,-64.1,z+119),p(x,-64.1,6000),p(x+20,-64.1,6000),p(x+20,-64.1,n+119))
  }
  for(const [surface,color,roughness] of [[earth,'#b6aa91',.92],[cliff,'#98735b',.95],[sand,'#bdac91',.9],[shoreRoad,'#555a59',.6],[ocean,'#477d84',.21]] as const)
    group.add(surface.mesh(new MeshStandardMaterial({color,roughness,side:DoubleSide})))
  return {group,asphalt,edge}
}
