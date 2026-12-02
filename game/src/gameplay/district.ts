import { Vector3, type Scene, type PerspectiveCamera } from 'three/webgpu'
import { createStreetLife } from '../actors/street-life'
import { Crowd } from '../actors/crowd'
import { algorithms, api, queue, register, type Run } from '../nav/api-client'
import { FOOT, ROAD, Grid } from '../nav/navgrid'
import { Residents } from '../nav/residents'
import { Overlay } from '../nav/lab-overlay'
import { PathDebug } from '../nav/path-debug'
import { POI, type Point } from '../world/geography'
import type { CityIndex } from '../world/city-index'
type View={scene:Scene;camera:PerspectiveCamera;index:CityIndex;getHour:()=>number;collision:{walk:(x:number,z:number)=>boolean};obstacles?:{x:number;z:number;yaw:number;hw:number;hl:number;hh:number}[]
  standY:(x:number,z:number,y?:number)=>number;groundY:(x:number,z:number)=>number;mall?:{solid:Float32Array;walks:[number,number,number,number,number,number][]}}
const get=(id:string)=>document.getElementById(id)!
export async function enterDistrict(view:View,canvas:HTMLCanvasElement,notice:(s:string)=>void){
  const [foot,road]=await Promise.all([Grid.load(FOOT),Grid.load(ROAD)])
  let crowd:Crowd|undefined
  const overlay=new Overlay(view.scene)
  const life=await createStreetLife(view.scene,view.camera,canvas,{
    spawn:foot.snap(POI.kennedy),canWalk:(x,z)=>view.collision.walk(x,z),roads:view.index.roads.filter(r=>r.drive),signals:view.index.signals,obstacles:view.obstacles,
    onCrime:n=>residents.crime(n),onMessage:notice,onBlock:(x,z)=>{if(road.walk(x,z))residents.barrier(road.closest(x,z),false)},
    onDriverFlee:(id,x,z)=>residents.flee(id,x,z),
    onMelee:(o,d,r)=>crowd?.melee(o,d,r)??false,onShot:(o,d,r)=>crowd?.shoot(o,d,r)??Infinity,
    onVehicle:(p,y,w,l,s)=>crowd?.vehicle(p,y,w,l,s)??0,
    pedestrians:()=>crowd?crowd.walkers.filter(w=>w.down<=0&&w.person.root.visible).map(w=>w.person.root.position):[],
    standY:(x,z,y)=>view.standY(x,z,y),roadY:(x,z)=>view.groundY(x,z)+.015,solid:view.mall?.solid,
  })
  const residents=new Residents(foot,road,life,notice)
  // Ambient pedestrians on sidewalks and park paths (independent of the pathfinding engine).
  crowd=new Crowd(view.scene,view.index.roads,{camera:view.camera,stand:(x,z)=>view.standY(x,z,0),walks:view.mall?.walks??[],
    skip:(x,z)=>!!(view as {larcomar?:{inOwned:(x:number,z:number)=>boolean}}).larcomar?.inOwned(x,z)})
  // F3: planned paths of every nearby agent (walkers' A*, drivers' next turns, engine routes).
  const paths=new PathDebug(view.scene,{
    walkers:()=>crowd?crowd.walkers.map(k=>({pts:crowd!.upcoming(k),state:crowd!.state(k),expanded:k.expanded})):[],
    cars:()=>life.traffic.cars.filter(c=>c.lane).map(c=>life.traffic.upcoming(c)),
    engine:()=>residents.all.map(a=>({cells:a.remaining(),y:0})),
    ground:(x,z)=>view.standY(x,z,0),
  })
  const status=(text:string)=>get('engine').textContent=text
  let connecting=false
  async function connect(){
    if(connecting)return
    connecting=true;get('retry').hidden=true;status('Despertando el motor…')
    try{
      await api.wake()
      for(const grid of [foot,road]){
        status('Verificando mapa '+(grid===foot?'peatonal':'vial')+'…')
        const report=await register(grid,status)
        if(!report.total || report.correctos!==report.total)throw Error('La comprobación del mapa no coincide con el óptimo')
        if(grid===foot)residents.start();else residents.roadReady=true
        status('Motor verificado: A* '+report.correctos+'/'+report.total)
      }
      get('status').classList.add('verified')
    }catch(error){
      get('status').classList.remove('verified');get('retry').hidden=false
      status(error instanceof Error?error.message:'Motor sin respuesta')
    }finally{connecting=false}
  }
  get('retry').onclick=()=>void connect()
  void connect()
  let active=false,free=false,uiTime=1,comparing=false,lastPosition:Point=[0,0]
  const screen=new Vector3()
  let pointer={x:0,y:0}
  canvas.addEventListener('pointermove',e=>{const r=canvas.getBoundingClientRect();pointer={x:(e.clientX-r.left)/r.width*2-1,y:1-(e.clientY-r.top)/r.height*2}})
  function toggleLab(){overlay.show(!overlay.visible);paths.show(overlay.visible);get('lab').hidden=!overlay.visible}
  function runsTable(runs:Run[]){
    const target=get('lab-runs');target.replaceChildren()
    const t=document.createElement('table')
    t.innerHTML='<thead><tr><th>Traza</th><th>Costo</th><th>Nodos</th><th>ms</th></tr></thead>'
    const body=t.createTBody()
    for(const run of runs){
      const row=body.insertRow(),button=document.createElement('button')
      button.textContent=algorithms[run.algoritmo]??run.algoritmo
      button.onclick=()=>{overlay.trace(run);get('lab-info').textContent=button.textContent+' · '+run.traza.length+' eventos'}
      row.insertCell().append(button)
      for(const val of [run.costo?.toFixed(1)??'—',run.metricas.nodos_expandidos,run.metricas.tiempo_ms.toFixed(2)])row.insertCell().textContent=String(val)
    }
    target.append(t)
  }
  async function compare(){
    if(comparing)return
    if(!overlay.visible)toggleLab()
    const candidates=residents.featured.filter(a=>a.remaining().length>1).map(a=>{
      screen.set(a.pos[0],1.3,a.pos[1]).project(view.camera)
      const visible=screen.z>=-1&&screen.z<=1&&Math.abs(screen.x)<=1&&Math.abs(screen.y)<=1
      return {a,score:visible?Math.hypot(screen.x-pointer.x,screen.y-pointer.y):Infinity}
    }).sort((a,b)=>a.score-b.score)
    const selected=candidates[0]
    if(!selected||!Number.isFinite(selected.score)){get('lab-info').textContent='Mira hacia un NPC con una ruta visible y vuelve a pulsar F4.';return}
    const a=selected.a,grid=a.kind==='police'?road:foot,remaining=a.remaining()
    comparing=true
    get('lab-info').textContent='Comparando cinco algoritmos para '+a.id+'…'
    try{
      const runs=await api.compare(grid.name,remaining[0],remaining[remaining.length-1],a.kind==='police'?residents.blocked.filter(p=>!remaining.slice(0,1).concat(remaining.slice(-1)).some(q=>p[0]===q[0]&&p[1]===q[1])):[])
      runsTable(runs);if(runs[0])overlay.trace(runs[0])
      get('lab-info').textContent=a.id+' · selecciona un algoritmo para reproducir su traza.'
    }catch(e){get('lab-info').textContent=e instanceof Error?e.message:'Comparación interrumpida'}finally{comparing=false}
  }
  get('toggle-lab').onclick=toggleLab
  const experiment=document.createElement('button')
  experiment.className='action';experiment.textContent='Bloquear ruta de patrulla'
  experiment.onclick=()=>{
    const patrol=residents.featured.find(a=>a.kind==='police' && a.remaining().length>4)
    if(!patrol){notice('Inicia Persecución en el malecón y espera a que la patrulla reciba su ruta.');return}
    const rest=patrol.remaining()
    residents.barrier(rest[Math.min(rest.length-2,10)])
    notice('Barrera colocada en la ruta de '+patrol.id)
  }
  get('lab').append(experiment)
  function update(dt:number){
    life.setNight(view.getHour()<6||view.getHour()>18.3)
    if(active)residents.update(dt,[life.position.x,life.position.z])
    life.update(dt);crowd!.update(dt,life.position,view.camera.position);overlay.update(dt,residents.featured);paths.update(dt,view.camera.position)
    uiTime+=dt;if(uiTime<.1)return
    uiTime=0;lastPosition=[life.position.x,life.position.z]
    const h=view.getHour(),s=life.status
    get('clock').textContent=String(Math.floor(h)).padStart(2,'0')+':'+String(Math.floor((h%1)*60)).padStart(2,'0')
    ;(get('health') as HTMLMeterElement).value=s.health;(get('armor') as HTMLMeterElement).value=s.armor
    get('equipment').textContent=s.vehicle?'':s.weapon
    get('weapons').hidden=Boolean(s.vehicle)||free
    get('weapons').querySelectorAll<HTMLElement>('span').forEach(e=>e.classList.toggle('on',e.dataset.w===String(s.weaponIndex)))
    if(paths.visible)get('lab-paths').textContent=paths.summary
    get('speedo').hidden=!s.vehicle
    if(s.vehicle){
      get('speed').textContent=String(s.speed);get('vehicle').textContent=s.vehicle;get('radio').textContent=s.radio&&s.radio!=='Apagada'?'♪ '+s.radio:''
      const gear=get('gearbox');gear.textContent=s.gear;gear.classList.toggle('reverse',s.gear==='R')
      get('revs').style.setProperty('--r',s.revs.toFixed(2))
    }
    get('wanted').innerHTML=residents.wanted?Array.from({length:5},(_,i)=>'<i class="'+(i<residents.wanted?'on':'')+'"></i>').join(''):''
    get('crosshair').hidden=free||Boolean(s.vehicle)||s.weapon==='Puños'
    const hint=free?'Cámara libre · WASD / Q / E · V para volver':s.interaction
    get('hint').innerHTML=hint.replace(/^([A-Z]) · /,'<kbd>$1</kbd>')
    get('traffic-stats').textContent=queue.metrics.rate+' peticiones/s　·　'+queue.metrics.latency+' ms de media'
    if(residents.lastRepair.length)get('replan').textContent='Reexpansión · '+residents.lastRepair.map(p=>(algorithms[p.algoritmo]??p.algoritmo)+' '+p.metricas.nodos_expandidos+' celdas').join(' / ')
  }
  return {life,residents,overlay,foot,road,crowd,toggleLab,compare,update,
    active(value:boolean,flight:boolean){active=value;free=flight;life.setActive(value&&!flight);if(!value){overlay.show(false);paths.show(false);get('lab').hidden=true}},
    teleport(p:Point){life.teleport(...foot.snap(p))},get position(){return lastPosition}}
}
