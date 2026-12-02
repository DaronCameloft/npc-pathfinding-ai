import './ui/style.css'
import './ui/hud.css'
import { createCityView, WEATHERS, type Quality, type Weather } from './render/city-view'
import { Survey } from './core/survey'
import { POI, type Point } from './world/geography'
import { CLIFF_RUN } from './world/cliff'
import type { enterDistrict } from './gameplay/district'
import type { Activities } from './gameplay/activities'
import { Gps } from './gameplay/gps'
import { drawAtlas } from './ui/atlas'
import { Minimap } from './ui/minimap'
import { Cartography, StreetNames } from './ui/cartography'
import { distance, kindOf, WorldMap, type Place } from './ui/world-map'
import { makeBeacon } from './world/beacon'
import { Vector3 } from 'three/webgpu'

export const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T
export const labels:Record<keyof typeof POI,string>={kennedy:'Parque Kennedy',iglesia:'Iglesia Virgen Milagrosa',larco:'Av. José Larco',diagonal:'Av. Diagonal',pizzas:'Calle de las Pizzas',arequipa:'Av. Arequipa',republica:'Paseo de la República',malecon:'Malecón de la Reserva',centro:'Larcomar',amor:'Parque del Amor',huaca:'Huaca Pucllana',ovalo:'Óvalo de Miraflores'}
/** Landmarks offered as destinations (the avenues are found by clicking or searching). */
const LANDMARKS:(keyof typeof POI)[]=['kennedy','iglesia','pizzas','centro','malecon','amor','huaca','ovalo']
const qualities:Quality[]=['Bajo','Medio','Alto','Ultra']
const WEATHER_ICON:Record<Weather,string>={Soleado:'☀ Soleado',Nublado:'☁ Nublado','Garúa':'☂ Garúa'}
export const dialog=el<HTMLDialogElement>('dialog')
export function panel(title:string,html:string){el('dialog-body').innerHTML='<h2>'+title+'</h2>'+html;if(document.pointerLockElement)document.exitPointerLock();if(!dialog.open)dialog.showModal()}
let toastTimer=0
export function notice(message:string){el('toast').textContent=message;clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>el('toast').textContent='',5000)}
const canvas=el<HTMLCanvasElement>('world'),play=el<HTMLButtonElement>('play')
el('close').onclick=()=>dialog.close()
let quality=qualities.find(q=>q===localStorage.getItem('lima-quality'))??'Medio'
const params=new URLSearchParams(location.search)
if(qualities.includes(params.get('calidad') as Quality))quality=params.get('calidad') as Quality

async function boot(){
  const view=await createCityView(canvas,quality),survey=new Survey(view.camera,canvas)
  if(import.meta.env.DEV)Object.assign(window,{__view:view,__survey:survey})
  const storedWeather=localStorage.getItem('lima-weather') as Weather|null
  if(!params.has('clima')&&storedWeather&&WEATHERS.includes(storedWeather))view.setWeather(storedWeather)
  let playing=false,free=false,mapping=false,place:keyof typeof POI='kennedy'
  let district:Awaited<ReturnType<typeof enterDistrict>>|undefined
  let activities:Activities|undefined
  const photo=params.get('foto')==='1'
  if(photo)document.body.classList.add('photo')
  const supplied=params.get('lugar')
  if(supplied&&Object.hasOwn(POI,supplied))place=supplied as keyof typeof POI
  if(params.has('hora') && Number.isFinite(Number(params.get('hora'))))view.setHour(Number(params.get('hora')))
  function viewpoint(){
    if(place==='malecon'){
      survey.aim([POI[place][0]-80,POI[place][1]+7],[88,22,72])
    }else survey.aim(POI[place],place==='larco'?[8,10,34]:place==='kennedy'?[-42,30,46]:[-30,14,32])
    el('place-cover').textContent=labels[place];el('street').textContent=labels[place]
    drawAtlas(el<HTMLCanvasElement>('atlas'),view.index,POI[place])
  }
  viewpoint()

  // --- Cartography, GPS and the district map ------------------------------------------------------
  const art=new Cartography(view.index,view.edge,view.coast,CLIFF_RUN),names=new StreetNames(view.index.roads)
  const rosa=view.index.malecon?.rosa
  const places:Place[]=[
    ...LANDMARKS.map(k=>({name:labels[k],detail:'Lugar emblemático',p:POI[k],kind:'landmark',landmark:true})),
    ...(rosa?.length?[{name:'La Rosa Náutica',detail:'Restaurante sobre el mar',p:[rosa.reduce((a,q)=>a+q[0],0)/rosa.length,rosa.reduce((a,q)=>a+q[1],0)/rosa.length] as Point,kind:'landmark',landmark:true}]:[]),
    ...view.signs.filter(s=>s[5]&&!/^(Chifa|Restaurante|Bodega|Farmacia|Cafetería)$/i.test(s[5])).map(([x,z,yaw,,,name,cat])=>({name,detail:kindOf(cat)[0]+(names.at(x,z)?' · '+names.at(x,z):''),
      // Signs hang on the façade; the place is on the sidewalk in front of it.
      p:[x+Math.sin(yaw)*2.5,z+Math.cos(yaw)*2.5] as Point,kind:cat})),
  ]
  const gps=new Gps(()=>({foot:district?.residents.ready?district.foot:undefined,road:district?.residents.roadReady?district.road:undefined}),notice)
  const beacon=makeBeacon();view.scene.add(beacon.group)
  function destination(p:Point,label:string){gps.set(p,label);beacon.place(p,view.groundY(...p));notice('Destino: '+label)}
  const worldMap=new WorldMap(el('worldmap'),art,places,names,{destination,clear:()=>{gps.clear();beacon.place()},close:()=>toggleMap(false)})
  function playerPoint():Point{
    if(free||!district)return [view.camera.position.x,view.camera.position.z]
    return [district.life.position.x,district.life.position.z]
  }
  function toggleMap(value=!mapping){
    if(value===mapping)return
    mapping=value;document.body.classList.toggle('mapping',value)
    if(value){if(document.pointerLockElement)document.exitPointerLock();worldMap.show(playerPoint())}else{worldMap.hide();canvas.focus()}
    controls()
  }

  function controls(){
    const live=playing&&!dialog.open&&!mapping
    survey.active=live&&(free||!district)
    district?.active(live,free)
  }
  function activate(value:boolean){
    if(!value)toggleMap(false)
    playing=value;controls();document.body.classList.toggle('playing',value)
    if(!value&&document.pointerLockElement)document.exitPointerLock()
    el('hud').hidden=!value;el('menu').hidden=value;el('open-menu').hidden=!value
    play.innerHTML='Volver al distrito <span aria-hidden="true">↗</span>'
    if(!value)viewpoint()
  }
  play.disabled=false
  play.onclick=()=>{activate(true);canvas.focus()}
  el('open-menu').onclick=()=>activate(false)
  el('open-map').onclick=()=>toggleMap(true)
  dialog.addEventListener('close',controls)
  // Esc first releases the captured mouse; treat that as a pause (not while the map holds the mouse).
  document.addEventListener('pointerlockchange',()=>{if(!document.pointerLockElement&&playing&&!dialog.open&&!free&&!mapping)activate(false)})
  dialog.addEventListener('show',()=>{if(document.pointerLockElement)document.exitPointerLock()})
  document.querySelectorAll<HTMLElement>('[data-dialog]').forEach(b=>b.onclick=()=>{
    survey.active=false;district?.active(false,free)
    const page=b.dataset.dialog
    if(page==='credits')panel('Créditos','<p><b>Lima Nocturna</b> · proyecto personal no comercial de ArcadiaLabs.</p><p>Cartografía © OpenStreetMap contributors (ODbL). Alturas de edificios: OSM y estimación con GHSL 2018 © Unión Europea (CC BY 4.0). Relieve del acantilado: AWS Terrain Tiles (SRTM).</p><p>Vehículos (CC BY 4.0, modificados): «2022 Aston Martin DBX» de Res1n, «Ford F150» y «RAM 3500» de 01 (brayaj691), «Dodge Ram 3500 HD» de Nieve5677 y «Nissan Skyline GTR R34» de VTDAT23, en Sketchfab. Personajes y animaciones de Quaternius (CC0).</p><p>Asfalto de Rob Tuytel y cielo de Greg Zaal y Jarod Guest, Poly Haven (CC0). Fachadas, vegetación, sonido y cartelería procedurales y originales.</p><p>Navegación de NPC y GPS con el motor npc_nav (1ACC0184 Complejidad Algorítmica, UPC). Desarrollo asistido por herramientas de IA.</p>')
    else if(page==='settings'){
      panel('Ajustes','<div class="settings"><label>Calidad gráfica<select id="quality">'+qualities.map(q=>'<option>'+q+'</option>').join('')+'</select></label><label>Clima<select id="weather-select">'+WEATHERS.map(w=>'<option>'+w+'</option>').join('')+'</select></label><label>Hora del distrito<input id="hour" type="range" min="0" max="23.9" step=".1"></label><label>Visitar lugar<select id="spot">'+Object.entries(labels).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label><p>En cámara libre, usa WASD para moverte, Q/E para bajar o subir y arrastra para mirar.</p></div>')
      const q=el<HTMLSelectElement>('quality'),h=el<HTMLInputElement>('hour'),spot=el<HTMLSelectElement>('spot'),weather=el<HTMLSelectElement>('weather-select')
      weather.value=view.getWeather();weather.onchange=()=>{view.setWeather(weather.value as Weather);localStorage.setItem('lima-weather',weather.value)}
      const help=document.createElement('details')
      help.innerHTML='<summary>Controles del jugador</summary><p>WASD para moverte, Mayús para correr, Espacio para saltar, Ctrl para agacharte. Arrastra para girar la cámara. Usa E junto a un vehículo para subir o bajar.</p><p>Al volante: W acelera, S frena y, ya detenido, pone la reversa; Espacio es el freno de mano y R cambia la radio. Si el auto vuelca, X lo endereza.</p><p>M abre el mapa: haz clic para marcar un destino o busca un lugar; el GPS pide la ruta al motor (A*). 1–4 selecciona puños o un arma. Clic ataca, clic derecho bloquea y Q esquiva. V alterna la cámara libre, B coloca una barrera y Tab abre las actividades.</p><p>F3 muestra las rutas. Apunta a un NPC con el cursor y pulsa F4 para comparar algoritmos.</p>'
      el('dialog-body').append(help)
      q.value=quality;q.onchange=()=>{quality=q.value as Quality;view.setQuality(quality);localStorage.setItem('lima-quality',quality)}
      h.value=String(view.getHour());h.oninput=()=>view.setHour(Number(h.value))
      spot.value=place;spot.onchange=()=>{place=spot.value as keyof typeof POI;viewpoint();district?.teleport(POI[place])}
    }else if(activities)activities.list()
    else panel('Actividades','<p>Preparando los personajes y las rejillas del distrito…</p>')
  })
  el('engine').textContent='Despertando el motor…'
  el('toggle-lab').hidden=true
  addEventListener('keydown',e=>{
    if(dialog.open||e.repeat)return
    if(mapping){
      if(e.code==='KeyM'||e.key==='Escape'){e.preventDefault();toggleMap(false)}
      return
    }
    if(e.key==='Escape'&&playing){activate(false);return}
    if(!playing)return
    if(e.code==='KeyM'){e.preventDefault();toggleMap(true);return}
    if(e.code==='Tab'){e.preventDefault();document.querySelector<HTMLButtonElement>('#hud [data-dialog="activities"]')?.click();return}
    if(e.code==='KeyB'&&district?.residents.roadReady)activities?.barrier()
    if(e.code==='KeyV'){free=!free;if(free&&district)survey.aim(district.position,[0,9,16]);controls()}
    if(e.code==='F3'||e.code==='F4'){
      e.preventDefault();if(e.code==='F3')district?.toggleLab();else void district?.compare()
    }
  })

  // --- Per-frame HUD -------------------------------------------------------------------------------
  const minimap=new Minimap(el<HTMLCanvasElement>('radar'),art),look=new Vector3()
  const landmarkGlyphs=places.filter(p=>p.landmark).map(p=>({p:p.p,glyph:'★'}))
  let last=performance.now(),labelAt=0,shownWeather=''
  const walkers:Vector3[]=[]
  // The first rAF timestamp after the long boot can predate `last` by seconds: never step backwards.
  function frame(now:number){const dt=Math.max(0,Math.min(.1,(now-last)/1000));last=Math.max(last,now)
    survey.update(dt);district?.update(dt);view.render(dt);beacon.update(view.camera.position)
    if(district)walkers[0]=district.life.position
    view.skyLife.update(dt,view.camera.position,district?[...walkers,...(district.crowd?.walkers.slice(0,24).map(w=>w.person.root.position)??[])]:[])
    if(playing && !dialog.open && activities){
      const msg=activities.update(dt);el('objective').hidden=!msg;el('objective').textContent=msg
    }else el('objective').hidden=true
    view.camera.getWorldDirection(look)
    const heading=-Math.PI/2-Math.atan2(look.z,look.x),at=playerPoint()
    if(playing&&district){
      const s=district.life.status
      gps.update(dt,at,Boolean(s.vehicle))
      minimap.draw(at[0],at[1],heading,s.health/100,s.armor/100,s.vehicle?.62+.5/(1+s.speed/40):1.15,
        {route:gps.route,destination:gps.destination?.point,direct:gps.state==='directa',places:landmarkGlyphs})
      if(gps.destination){
        // Arrow towards the next route point (or the target), relative to where the camera looks.
        const next=gps.route.length>1?gps.route[Math.min(gps.route.length-1,nextIndex(gps.route,at))]:gps.destination.point
        const bearing=Math.atan2(next[0]-at[0],-(next[1]-at[1]))
        el('gps-arrow').style.transform='rotate('+(bearing+heading)+'rad)'
      }
    }
    if(mapping)worldMap.draw(at,heading,gps.route,gps.destination,gps.state==='calculando'?'calculando ruta…':gps.info,gps.remaining(at))
    if(playing&&now-labelAt>400){
      labelAt=now;const [x,z]=at
      let closest=Infinity,area='Miraflores'
      for(const [key,p] of Object.entries(POI)){const d=Math.hypot(p[0]-x,p[1]-z);if(d<closest&&d<380){closest=d;area=labels[key as keyof typeof POI]}}
      const street=names.at(x,z)
      el('street').textContent=street??area
      el('place').textContent=street?(area!=='Miraflores'?area+' · ':'')+'Miraflores':area!=='Miraflores'?'Miraflores · Lima':'Lima · Perú'
      const w=view.getWeather();if(w!==shownWeather){shownWeather=w;el('weather').textContent=WEATHER_ICON[w]}
      el('gps').hidden=!gps.destination
      if(gps.destination){
        el('gps-name').textContent=gps.destination.label
        el('gps-dist').textContent=gps.state==='calculando'&&gps.route.length<2?'···':distance(gps.remaining(at))
      }
    }
    requestAnimationFrame(frame)}
  requestAnimationFrame(frame)
  const {enterDistrict}=await import('./gameplay/district')
  district=await enterDistrict(view,canvas,notice)
  if(import.meta.env.DEV)Object.assign(window,{__district:district,__gps:gps,__map:worldMap,__destination:destination})
  const activityModule=await import('./gameplay/activities')
  activities=new activityModule.Activities(district.residents,district.overlay,{panel,notice,close:()=>dialog.close(),play:()=>{free=false;activate(true)}})
  el('toggle-lab').hidden=false;controls()
}
/** First route vertex more than 12 m ahead of the player. */
function nextIndex(route:Point[],at:Point){
  let best=0,d=Infinity
  for(let i=0;i<route.length;i++){const dd=Math.hypot(route[i][0]-at[0],route[i][1]-at[1]);if(dd<d){d=dd;best=i}}
  for(let i=best;i<route.length;i++)if(Math.hypot(route[i][0]-at[0],route[i][1]-at[1])>12)return i
  return route.length-1
}
/** Plain-language reason when the browser hands out neither WebGPU nor WebGL (GPU disabled after crashes). */
async function graphicsProblem(){
  const adapter=await navigator.gpu?.requestAdapter().catch(()=>null)
  if(adapter)return ''
  if(document.createElement('canvas').getContext('webgl2'))return ''
  return 'El navegador tiene la aceleración gráfica desactivada (suele pasar si la GPU se reinició varias veces por falta de memoria). Cierra el navegador por completo y vuelve a abrirlo, o entra a chrome://restart.'
}
boot().catch(async e=>{
  console.error(e)
  el('engine').textContent=(await graphicsProblem())||'Error al abrir la ciudad · '+e.message
  el('retry').hidden=true
})
