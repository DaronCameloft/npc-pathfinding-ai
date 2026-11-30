import './ui/style.css'
import { createCityView, type Quality } from './render/city-view'
import { Survey } from './core/survey'
import { POI } from './world/geography'
import type { enterDistrict } from './gameplay/district'
import type { Activities } from './gameplay/activities'
import { drawAtlas } from './ui/atlas'
import { Minimap } from './ui/minimap'
import { Vector3 } from 'three/webgpu'

export const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T
export const labels:Record<keyof typeof POI,string>={kennedy:'Parque Kennedy',iglesia:'Iglesia Virgen Milagrosa',larco:'Av. José Larco',diagonal:'Av. Diagonal',pizzas:'Calle de las Pizzas',arequipa:'Av. Arequipa',republica:'Paseo de la República',malecon:'Malecón de la Reserva',centro:'Terrazas del acantilado',amor:'Parque del Amor',huaca:'Huaca Pucllana',ovalo:'Óvalo de Miraflores'}
const qualities:Quality[]=['Bajo','Medio','Alto','Ultra']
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
  let playing=false,free=false,place:keyof typeof POI='kennedy'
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
    el('place-cover').textContent=labels[place];el('place').textContent=labels[place]
    drawAtlas(el<HTMLCanvasElement>('atlas'),view.index,POI[place])
  }
  viewpoint()
  function controls(){
    survey.active=playing&&!dialog.open&&(free||!district)
    district?.active(playing&&!dialog.open,free)
  }
  function activate(value:boolean){
    playing=value;controls();document.body.classList.toggle('playing',value)
    if(!value&&document.pointerLockElement)document.exitPointerLock()
    el('hud').hidden=!value;el('menu').hidden=value;el('open-menu').hidden=!value
    play.innerHTML='Volver al distrito <span aria-hidden="true">↗</span>'
    if(!value)viewpoint()
  }
  play.disabled=false
  play.onclick=()=>{activate(true);canvas.focus()}
  el('open-menu').onclick=()=>activate(false)
  dialog.addEventListener('close',controls)
  // Esc first releases the captured mouse; treat that as a pause.
  document.addEventListener('pointerlockchange',()=>{if(!document.pointerLockElement&&playing&&!dialog.open&&!free)activate(false)})
  dialog.addEventListener('show',()=>{if(document.pointerLockElement)document.exitPointerLock()})
  document.querySelectorAll<HTMLElement>('[data-dialog]').forEach(b=>b.onclick=()=>{
    survey.active=false;district?.active(false,free)
    const page=b.dataset.dialog
    if(page==='credits')panel('Créditos','<p><b>Lima Nocturna</b> · proyecto personal no comercial de ArcadiaLabs.</p><p>Cartografía © OpenStreetMap contributors (ODbL). Alturas de edificios: OSM y estimación con GHSL 2018 © Unión Europea (CC BY 4.0). Relieve del acantilado: AWS Terrain Tiles (SRTM).</p><p>Vehículos (CC BY 4.0, modificados): «2022 Aston Martin DBX» de Res1n, «Ford F150» y «RAM 3500» de 01 (brayaj691), «Dodge Ram 3500 HD» de Nieve5677 y «Nissan Skyline GTR R34» de VTDAT23, en Sketchfab. Personajes y animaciones de Quaternius (CC0).</p><p>Asfalto de Rob Tuytel y cielo de Greg Zaal y Jarod Guest, Poly Haven (CC0). Fachadas, vegetación, sonido y cartelería procedurales y originales.</p><p>Navegación de NPC con el motor npc_nav (1ACC0184 Complejidad Algorítmica, UPC). Desarrollo asistido por herramientas de IA.</p>')
    else if(page==='settings'){
      panel('Ajustes','<div class="settings"><label>Calidad gráfica<select id="quality">'+qualities.map(q=>'<option>'+q+'</option>').join('')+'</select></label><label>Hora del distrito<input id="hour" type="range" min="0" max="23.9" step=".1"></label><label>Visitar lugar<select id="spot">'+Object.entries(labels).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label><p>En cámara libre, usa WASD para moverte, Q/E para bajar o subir y arrastra para mirar.</p></div>')
      const q=el<HTMLSelectElement>('quality'),h=el<HTMLInputElement>('hour'),spot=el<HTMLSelectElement>('spot')
      const wet=document.createElement('label')
      wet.innerHTML='<span><input id="drizzle" type="checkbox"> Garúa · asfalto húmedo</span>'
      el('dialog-body').querySelector('.settings')!.prepend(wet)
      const drizzle=el<HTMLInputElement>('drizzle')
      drizzle.checked=view.isDrizzling();drizzle.onchange=()=>view.setDrizzle(drizzle.checked)
      const help=document.createElement('details')
      help.innerHTML='<summary>Controles del jugador</summary><p>WASD para moverte, Mayús para correr, Espacio para saltar, Ctrl para agacharte. Arrastra para girar la cámara. Usa E junto a un vehículo para subir o bajar, Espacio para el freno de mano y R para la radio.</p><p>1–4 selecciona puños o un arma. Clic ataca, clic derecho bloquea y Q esquiva. X vuelca el vehículo. V alterna la cámara libre, B coloca una barrera y Tab abre las actividades.</p><p>F3 muestra las rutas. Apunta a un NPC con el cursor y pulsa F4 para comparar algoritmos.</p>'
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
    if(e.key==='Escape'&&playing){activate(false);return}
    if(!playing)return
    if(e.code==='Tab'){e.preventDefault();document.querySelector<HTMLButtonElement>('#hud [data-dialog="activities"]')?.click();return}
    if(e.code==='KeyB'&&district?.residents.roadReady)activities?.barrier()
    if(e.code==='KeyV'){free=!free;if(free&&district)survey.aim(district.position,[0,9,16]);controls()}
    if(e.code==='F3'||e.code==='F4'){
      e.preventDefault();if(e.code==='F3')district?.toggleLab();else void district?.compare()
    }
  })
  const minimap=new Minimap(el<HTMLCanvasElement>('radar'),view.index,view.edge),look=new Vector3()
  let last=performance.now(), labelAt=0
  function frame(now:number){const dt=Math.min(.1,(now-last)/1000);last=now
    survey.update(dt);district?.update(dt);view.render(dt)
    if(playing && !dialog.open && activities){
      const msg=activities.update(dt);el('objective').hidden=!msg;el('objective').textContent=msg
    }else el('objective').hidden=true
    if(playing&&district){
      view.camera.getWorldDirection(look)
      const s=district.life.status,car=Boolean(s.vehicle)
      const [px,pz]=free?[view.camera.position.x,view.camera.position.z]:[district.life.position.x,district.life.position.z]
      minimap.draw(px,pz,-Math.PI/2-Math.atan2(look.z,look.x),s.health/100,s.armor/100,car?.7:1.15)
    }
    if(playing&&district&&now-labelAt>550){
      labelAt=now;const [x,z]=free?[view.camera.position.x,view.camera.position.z]:district.position
      let closest=Infinity
      for(const [key,p] of Object.entries(POI)){const d=Math.hypot(p[0]-x,p[1]-z);if(d<closest){closest=d;el('place').textContent=labels[key as keyof typeof POI]}}
    }
    requestAnimationFrame(frame)}
  requestAnimationFrame(frame)
  const {enterDistrict}=await import('./gameplay/district')
  district=await enterDistrict(view,canvas,notice)
  if(import.meta.env.DEV)Object.assign(window,{__district:district})
  const activityModule=await import('./gameplay/activities')
  activities=new activityModule.Activities(district.residents,district.overlay,{panel,notice,close:()=>dialog.close(),play:()=>{free=false;activate(true)}})
  el('toggle-lab').hidden=false;controls()
}
boot().catch(e=>{el('engine').textContent='Error al abrir la ciudad · '+e.message;console.error(e)})
