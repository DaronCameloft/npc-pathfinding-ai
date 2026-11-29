import { BufferGeometry, Float32BufferAttribute, Group, Line, LineBasicMaterial, Points, PointsMaterial, Scene } from 'three/webgpu'
import { celdaAMundo, type Cell, type Point } from '../world/geography'
import type { Run } from './api-client'
import type { Walker } from './residents'
const color={route:'#c0392b',start:'#2e8b57',expanded:'#9cc3de',frontier:'#f6c46b'}
function geometry(points:Point[],y:number){const g=new BufferGeometry();g.setAttribute('position',new Float32BufferAttribute(points.flatMap(([x,z])=>[x,y,z]),3));return g}
function layer(group:Group,cells:Cell[],tint:string,mode:'line'|'points',y=.32) {
  const g=geometry(cells.map(p=>celdaAMundo(...p)),y)
  const mesh=mode==='line'?new Line(g,new LineBasicMaterial({color:tint,depthTest:false})):
    new Points(g,new PointsMaterial({color:tint,size:1.3,depthTest:false}))
  mesh.renderOrder=8;group.add(mesh);return mesh
}
function clear(g:Group){for(const o of [...g.children] as (Line|Points)[]){g.remove(o);o.geometry.dispose();const m=o.material;for(const mat of Array.isArray(m)?m:[m])mat.dispose()}}
export class Overlay {
  private routes=new Group();private traces=new Group();private activity=new Group()
  private progress?:{ events: Run['traza']; expanded:Points|Line; frontier:Points|Line; n:number; ex:number; fr:number }
  visible=false
  private time=0
  constructor(scene:Scene){scene.add(this.routes,this.traces,this.activity);this.routes.visible=this.traces.visible=false}
  show(value:boolean){this.visible=value;this.routes.visible=this.traces.visible=value}
  mark(paths:Cell[][],points:Cell[]=[]){clear(this.activity);for(const p of paths)layer(this.activity,p,'#f3b660','line');if(points.length)layer(this.activity,points,'#f3b660','points',.52)}
  trace(run:Run){
    clear(this.traces)
    const batch=(kind:string,tint:string)=>layer(this.traces,run.traza.filter(e=>e.tipo===kind).map(e=>e.posicion),tint,'points',kind==='expandido'?.28:.25)
    const expanded=batch('expandido',color.expanded),frontier=batch('frontera',color.frontier)
    expanded.geometry.setDrawRange(0,0);frontier.geometry.setDrawRange(0,0)
    this.progress={events:run.traza,expanded,frontier,n:0,ex:0,fr:0}
    layer(this.traces,run.ruta,color.route,'line',.43)
  }
  update(dt:number,actors:Walker[]){
    if(!this.visible)return
    this.time-=dt
    if(this.time<=0){
      this.time=.25;clear(this.routes)
      for(const actor of actors){const remaining=actor.remaining();if(!remaining.length)continue
        layer(this.routes,remaining,color.route,'line');layer(this.routes,[remaining[0]],color.start,'points',.55)}
    }
    const p=this.progress
    if(!p || p.n>=p.events.length)return
    const end=Math.min(p.events.length,p.n+Math.ceil(dt*Math.max(60,p.events.length/5)))
    for(;p.n<end;p.n++){if(p.events[p.n].tipo==='expandido')p.ex++;else p.fr++}
    p.expanded.geometry.setDrawRange(0,p.ex);p.frontier.geometry.setDrawRange(0,p.fr)
  }
}
