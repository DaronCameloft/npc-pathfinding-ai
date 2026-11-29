import { api, EngineError, type Plan, type Session } from './api-client'
import { distance, FOOT, Grid, same } from './navgrid'
import { celdaAMundo, mundoACelda, POI, type Cell, type Point } from '../world/geography'
import type { StreetLife } from '../actors/street-life'

export class Walker {
  path:Cell[]=[]
  cursor=0
  heading=0
  done=false
  busy=false
  last=-Infinity
  sequence=0
  constructor(readonly id:string, public pos:Point, readonly kind:'pedestrian'|'police'='pedestrian'){}
  assign(path:Cell[]) { this.path=path;this.cursor=0;this.done=path.length<2; if(path.length)this.pos=celdaAMundo(...path[0]) }
  remaining(){return this.path.slice(this.cursor)}
  step(meters:number) {
    while(meters>0 && this.cursor+1<this.path.length){
      const [x,z]=celdaAMundo(...this.path[this.cursor+1])
      const dx=x-this.pos[0],dz=z-this.pos[1],d=Math.hypot(dx,dz)
      if(d>0)this.heading=Math.atan2(dx,dz)
      if(d>meters){this.pos=[this.pos[0]+dx*meters/d,this.pos[1]+dz*meters/d];break}
      this.pos=[x,z];this.cursor++;meters-=d
    }
    this.done=this.cursor+1>=this.path.length
  }
}
class Patrol extends Walker { session?:Session; ack=0; changes=''; retired=false }

export class Residents {
  heroes:Walker[]=[]
  private patrols:Patrol[]=[]
  private crowd:Walker[]=[]
  private cache:Cell[][]=[]
  private obstacles=new Map<string,Cell>()
  private spots:Cell[]
  wanted=0
  ready=false
  roadReady=false
  private quiet=0
  private clock=0
  private contact=0
  private routeError=''
  lastRepair:Plan[]=[]
  constructor(readonly foot:Grid,readonly road:Grid,readonly life:StreetLife,readonly notice:(s:string)=>void){
    this.spots=Array.from({length:18},(_,i)=>foot.closest(Math.cos(i*2.4)*(14+i*2),Math.sin(i*2.4)*(16+i*2)))
  }
  get featured(){return [...this.heroes,...this.patrols]}
  get blocked(){return [...this.obstacles.values()]}
  private report(err:unknown){const msg=err instanceof Error?err.message:'Motor sin respuesta';if(this.routeError!==msg){this.notice(msg);this.routeError=msg}}
  start(){
    if(this.ready)return
    this.ready=true
    for(let i=0;i<4;i++) {
      const actor=new Walker('peatón '+(i+1),celdaAMundo(...this.spots[i*3]))
      actor.sequence=i*3+1;this.heroes.push(actor)
      void this.routeHero(actor)
    }
    void this.populate()
  }
  private async routeHero(a:Walker){
    a.busy=true;a.last=this.clock
    const start=this.foot.closest(...a.pos),end=this.spots[(++a.sequence)%this.spots.length]
    try{const r=await api.route(FOOT,start,end);if(r.ruta.length)a.assign(r.ruta)}
    catch(e){this.report(e)}finally{a.busy=false}
  }
  private async populate(){
    // Background requests occupy at most one slot while interactive calls are active.
    for(let i=0;i<40;i++){
      const a=this.spots[i%this.spots.length], b=this.spots[(i+3+Math.floor(i/this.spots.length))%this.spots.length]
      try{
        const run=await api.route(FOOT,a,b,[],0)
        if(run.ruta.length<3)continue
        this.cache.push(run.ruta)
        const actor=new Walker('residente '+i,celdaAMundo(...a))
        actor.sequence=this.cache.length-1;actor.assign(run.ruta);actor.step((i%6)*2)
        this.crowd.push(actor)
      }catch(e){this.report(e);return}
    }
  }
  flee(id:string,x:number,z:number){
    if(!this.ready || this.crowd.length>=150)return
    const actor=new Walker(id,[x,z])
    this.crowd.push(actor)
    actor.busy=true
    api.route(FOOT,this.foot.closest(x,z),this.spots[(this.crowd.length+5)%this.spots.length]).then(r=>actor.assign(r.ruta)).catch(e=>this.report(e)).finally(()=>actor.busy=false)
  }
  crime(amount:number){this.wanted=Math.min(5,this.wanted+amount);this.quiet=0}
  barrier(cell:Cell) {
    const key=cell.join(',')
    if(this.obstacles.has(key))this.obstacles.delete(key)
    else this.obstacles.set(key,cell)
  }
  private retire(a:Patrol){a.retired=true; this.life.removeAgent(a.id);if(a.session)void api.close(a.session.id).catch(()=>{})}
  private async control(a:Patrol,goal:Cell){
    a.busy=true;a.last=this.clock
    try{
      const start=this.road.closest(...a.pos), valid=this.blocked.filter(p=>!same(p,goal)&&!same(p,start))
      const version=valid.map(p=>p.join(',')).join(';')
      const active=a.session
      if(!active || distance(active.destino,goal)>3){
        const fresh=await api.open(start,goal,valid)
        if(a.retired){await api.close(fresh.id);return}
        a.session=fresh;a.ack=0;a.changes=version;a.assign(fresh.ruta_restante)
        if(active)void api.close(active.id).catch(()=>{})
      }else{
        const walked=a.cursor-a.ack
        if(walked>0){await api.advance(active.id,walked);a.ack+=walked}
        if(a.changes!==version){
          const previous=a.changes?a.changes.split(';').map(s=>s.split(',').map(Number) as Cell):[]
          const block=valid.filter(p=>!previous.some(q=>same(q,p)))
          const free=previous.filter(p=>!valid.some(q=>same(q,p)))
          const s=await api.block(active.id,block,free)
          if(a.retired)return
          this.lastRepair=s.nuevas;a.session=s;a.ack=0;a.changes=version;a.assign(s.ruta_restante)
        }
      }
    }catch(e){
      // On a lost mutation reply the server may have advanced. Reopen from the
      // current visual position so the next tick never submits the same steps twice.
      const old=a.session;a.session=undefined
      if(old && !(e instanceof EngineError && e.status===404))void api.close(old.id).catch(()=>{})
      if(!(e instanceof EngineError && e.status===404))this.report(e)
    }finally{a.busy=false}
  }
  update(dt:number,player:Point){
    this.clock+=dt
    for(const a of this.heroes){a.step(dt*1.7);if(a.done&&!a.busy&&this.clock-a.last>=1.5)void this.routeHero(a)}
    for(const a of this.crowd){
      if(a.done&&!a.busy&&a.path.length>1){
        // Reversing an API-returned route is valid on this undirected grid.
        a.assign([...a.path].reverse())
      }
      if(Math.hypot(a.pos[0]-player[0],a.pos[1]-player[1])>1.9)a.step(dt*1.2)
    }
    if(this.roadReady){
      while(this.patrols.length>this.wanted)this.retire(this.patrols.pop()!)
      while(this.patrols.length<this.wanted){
        const i=this.patrols.length,angle=1.1+i*2
        const cell=this.road.closest(player[0]+Math.cos(angle)*(50+i*12),player[1]+Math.sin(angle)*(50+i*12),140)
        this.patrols.push(new Patrol('patrulla '+(i+1),celdaAMundo(...cell),'police'))
      }
      for(const a of this.patrols){
        a.step(dt*8)
        if(!a.busy && this.clock-a.last>=1.5)void this.control(a,this.road.closest(...player,160))
      }
    }
    for(const a of [...this.heroes,...this.crowd,...this.patrols])this.life.upsertAgent(a.id,...a.pos,a.heading,a.kind)
    const proximity=Math.min(...this.patrols.map(p=>Math.hypot(p.pos[0]-player[0],p.pos[1]-player[1])))
    if(this.wanted && this.roadReady){
      this.quiet=proximity>95?this.quiet+dt:0
      if(this.quiet>12){this.wanted--;this.quiet=0}
      if(proximity<4 && this.clock-this.contact>2){this.life.damage(8);this.contact=this.clock}
    }
  }
}
