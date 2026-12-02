import { api } from '../nav/api-client'
import { FOOT, type Grid } from '../nav/navgrid'
import { Residents } from '../nav/residents'
import type { Overlay } from '../nav/lab-overlay'
import { POI, celdaAMundo, type Cell, type Point } from '../world/geography'
const activities=[
  ['Reparto exprés','Entrega un paquete antes de que se agote el tiempo.'],
  ['Persecución en el malecón','Escapa del radio de búsqueda de tres patrullas.'],
  ['Ruta de los gatos','Visita cuatro puntos del parque unidos por la red de Kruskal.'],
  ['Botín de la tienda','Elige una carga de hasta 8 kg y compárala con el óptimo.'],
  ['Bloqueo de Larco','Coloca barreras y observa el cambio de flujo en la avenida.']
]
type Context={panel:(title:string,html:string)=>void;notice:(s:string)=>void;play:()=>void;close:()=>void}
const objects=[{nombre:'Radio portátil',peso:3,valor:19},{nombre:'Cámara',peso:4,valor:26},{nombre:'Reloj',peso:2,valor:14},{nombre:'Cerámica',peso:5,valor:32},{nombre:'Linterna',peso:1,valor:5}]
export class Activities {
  private mode=-1
  private targets:Cell[]=[]
  private routes:Cell[][]=[]
  private countdown=0
  private optimal=0
  private duration=0
  private serial=0
  private message=''
  private cuts:Cell[]=[]
  constructor(private residents:Residents,private overlay:Overlay,private ctx:Context){}
  private get foot():Grid{return this.residents.foot}
  private get road():Grid{return this.residents.road}
  private get pos():Point{const p=this.residents.life.position;return [p.x,p.z]}
  list(){
    this.ctx.panel('Actividades','<div class="choices">'+activities.map(([title,description],i)=>'<button data-act="'+i+'"><strong>'+title+'</strong><small>'+description+'</small></button>').join('')+'</div>')
    document.querySelectorAll<HTMLButtonElement>('[data-act]').forEach(b=>b.onclick=()=>void this.start(Number(b.dataset.act)))
  }
  private async start(index:number){
    if(!this.residents.ready || ((index===1||index===4)&&!this.residents.roadReady)){this.ctx.notice('Espera a que el motor verifique la rejilla de esta actividad.');return}
    const serial=++this.serial
    this.reset()
    try{
      if(index===3){this.shop();return}
      this.ctx.close();this.ctx.play();this.mode=index
      if(index===0){
        const dest=this.foot.closest(...POI.pizzas), run=await api.route(FOOT,this.foot.closest(...this.pos),dest)
        if(serial!==this.serial)return
        if(run.costo===null||!run.ruta.length)throw Error('Sin ruta para este reparto')
        this.optimal=run.costo*2/5
        this.duration=Math.max(35,this.optimal*1.75);this.countdown=this.duration;this.targets=[dest];this.routes=[run.ruta]
      }else if(index===1){
        this.residents.life.teleport(...this.road.snap(POI.malecon));this.residents.wanted=3
      }else if(index===2){
        const [x,z]=POI.kennedy
        const pts=[[-8,-12],[10,9],[-15,10],[15,-10]].map(([dx,dz])=>this.foot.closest(x+dx,z+dz))
        const result=await api.cats(pts)
        if(serial!==this.serial)return
        if(result.componentes!==1)throw Error('Los puntos del parque no están conectados')
        this.targets=pts;this.routes=result.arbol.map(t=>t.ruta);this.optimal=result.costo_arbol*2
      }else{
        this.residents.life.teleport(...this.road.snap(POI.larco))
        await this.measure(serial)
      }
      if(serial===this.serial && index!==4)this.overlay.mark(this.routes,this.targets)
    }catch(e){if(serial===this.serial){this.reset();this.ctx.notice(e instanceof Error?e.message:'Actividad interrumpida')}}
  }
  private shop(){
    const selected=()=>Array.from(document.querySelectorAll<HTMLInputElement>('[data-item]:checked')).map(e=>objects[Number(e.dataset.item)])
    this.ctx.panel('Botín de la tienda','<p>Capacidad disponible · 8 kg</p><div class="settings">'+objects.map((o,i)=>'<label><span><input type="checkbox" data-item="'+i+'"> '+o.nombre+' · '+o.peso+' kg · '+o.valor+' puntos</span></label>').join('')+'<button class="action" id="pack">Comparar mi carga</button><p id="pack-result" role="status"></p></div>')
    document.getElementById('pack')!.onclick=async()=>{
      const result=document.getElementById('pack-result')!,items=selected(),weight=items.reduce((s,o)=>s+o.peso,0)
      if(weight>8){result.textContent='Tu carga supera la capacidad por '+(weight-8)+' kg.';return}
      try{const {optima}=await api.loot(8,objects);result.textContent='Tu carga suma '+items.reduce((s,o)=>s+o.valor,0)+' puntos. Mochila 0/1 obtiene '+optima.valor+' puntos con '+optima.elegidos.map(i=>objects[i].nombre).join(', ')+' ('+optima.peso+' kg).'}catch(e){result.textContent=String(e)}
    }
  }
  private async measure(serial:number){
    const [r,c]=this.road.closest(...POI.larco)
    const result=await api.flow([r-7,c-7,r+7,c+7],this.residents.blocked.filter(([y,x])=>Math.abs(y-r)<=7&&Math.abs(x-c)<=7))
    if(serial!==this.serial || this.mode!==4)return
    this.cuts=result.corte;this.overlay.mark(result.caminos,this.cuts)
    this.message='Flujo '+result.flujo_maximo+' · corte mínimo '+result.corte.length+' · B coloca o retira una barrera'
  }
  barrier(){
    const cell=this.road.closest(...this.pos)
    this.residents.barrier(cell)
    this.ctx.notice('Barreras activas · '+this.residents.blocked.length)
    if(this.mode===4)void this.measure(this.serial).catch(e=>this.ctx.notice(String(e)))
    return cell
  }
  private reset(){this.mode=-1;this.targets=[];this.routes=[];this.cuts=[];this.message='';this.overlay.mark([])}
  cancel(){this.serial++;this.reset()}
  update(dt:number):string {
    if(this.mode<0)return ''
    const name=activities[this.mode][0]
    if(this.mode===1){
      if(!this.residents.wanted){this.reset();this.ctx.notice('Persecución terminada · saliste del radio de búsqueda');return ''}
      return name+' · '+this.residents.wanted+' niveles de búsqueda'
    }
    if(this.mode===4)return name+' · '+(this.message||'Calculando el flujo…')
    if(!this.targets.length)return name+' · Consultando el motor…'
    const [x,z]=this.pos, remaining=this.targets.filter(c=>{const [tx,tz]=celdaAMundo(...c);return Math.hypot(tx-x,tz-z)>4})
    if(remaining.length!==this.targets.length){this.targets=remaining;this.overlay.mark(this.routes,this.targets)}
    if(this.mode===0){
      this.countdown-=dt
      if(this.countdown<=0){this.reset();this.ctx.notice('Se agotó el tiempo de reparto');return ''}
      if(!remaining.length){this.ctx.notice('Entrega en '+(this.duration-this.countdown).toFixed(1)+' s · referencia óptima a 5 m/s: '+this.optimal.toFixed(1)+' s');this.reset();return ''}
      const [tx,tz]=celdaAMundo(...remaining[0]);return name+' · '+Math.ceil(this.countdown)+' s · entrega a '+Math.round(Math.hypot(tx-x,tz-z))+' m'
    }
    if(!remaining.length){this.ctx.notice('Ruta de los gatos completa · red mínima de '+Math.round(this.optimal)+' m');this.reset();return ''}
    return name+' · '+(4-remaining.length)+'/4 visitas · red mínima '+Math.round(this.optimal)+' m'
  }
}
