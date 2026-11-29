import './ui/style.css'
import { createCityView, type Quality } from './render/city-view'
import { Survey } from './core/survey'
import { POI, type Point } from './world/geography'
import { drawAtlas } from './ui/atlas'

export const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T
export const labels:Record<keyof typeof POI,string>={kennedy:'Parque Kennedy',iglesia:'Iglesia Virgen Milagrosa',larco:'Av. José Larco',diagonal:'Av. Diagonal',pizzas:'Calle de las Pizzas',arequipa:'Av. Arequipa',republica:'Paseo de la República',malecon:'Malecón de la Reserva',centro:'Terrazas del acantilado',amor:'Parque del Amor',huaca:'Huaca Pucllana',ovalo:'Óvalo de Miraflores'}
const qualities:Quality[]=['Bajo','Medio','Alto','Ultra']
export const dialog=el<HTMLDialogElement>('dialog')
export function panel(title:string,html:string){el('dialog-body').innerHTML='<h2>'+title+'</h2>'+html;if(!dialog.open)dialog.showModal()}
let toastTimer=0
export function notice(message:string){el('toast').textContent=message;clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>el('toast').textContent='',5000)}
const canvas=el<HTMLCanvasElement>('world'),play=el<HTMLButtonElement>('play')
el('close').onclick=()=>dialog.close()
let quality=qualities.find(q=>q===localStorage.getItem('lima-quality'))??'Alto'
const params=new URLSearchParams(location.search)
if(qualities.includes(params.get('calidad') as Quality))quality=params.get('calidad') as Quality

async function boot(){
  const view=await createCityView(canvas,quality),survey=new Survey(view.camera,canvas)
  let playing=false,place:keyof typeof POI='kennedy'
  const supplied=params.get('lugar')
  if(supplied&&Object.hasOwn(POI,supplied))place=supplied as keyof typeof POI
  if(params.has('hora') && Number.isFinite(Number(params.get('hora'))))view.setHour(Number(params.get('hora')))
  function viewpoint(){
    survey.aim(POI[place],place==='malecon'?[28,17,-32]:place==='larco'?[8,10,34]:[-30,14,32])
    el('place-cover').textContent=labels[place];el('place').textContent=labels[place]
    drawAtlas(el<HTMLCanvasElement>('atlas'),view.index,POI[place])
  }
  viewpoint()
  function activate(value:boolean){
    playing=value;survey.active=value&&!dialog.open
    el('hud').hidden=!value;el('menu').hidden=value;el('open-menu').hidden=!value
    play.innerHTML='Volver al distrito <span aria-hidden="true">↗</span>'
    if(!value)viewpoint()
  }
  play.disabled=false
  play.onclick=()=>{activate(true);canvas.focus()}
  el('open-menu').onclick=()=>activate(false)
  dialog.addEventListener('close',()=>{survey.active=playing})
  document.querySelectorAll<HTMLElement>('[data-dialog]').forEach(b=>b.onclick=()=>{
    survey.active=false
    const page=b.dataset.dialog
    if(page==='credits')panel('Créditos','<p>ArcadiaLabs · 1ACC0184 Complejidad Algorítmica, UPC 2026-20.</p><p>© OpenStreetMap contributors (ODbL). Asfalto de Rob Tuytel y cielo de Greg Zaal y Jarod Guest, Poly Haven (CC0).</p><p>Modelos, sonido y cartelería originales. Desarrollo asistido por OpenAI Codex.</p>')
    else if(page==='settings'){
      panel('Ajustes','<div class="settings"><label>Calidad gráfica<select id="quality">'+qualities.map(q=>'<option>'+q+'</option>').join('')+'</select></label><label>Hora del distrito<input id="hour" type="range" min="0" max="23.9" step=".1"></label><label>Visitar lugar<select id="spot">'+Object.entries(labels).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label><p>En cámara libre, usa WASD para moverte, Q/E para bajar o subir y arrastra para mirar.</p></div>')
      const q=el<HTMLSelectElement>('quality'),h=el<HTMLInputElement>('hour'),spot=el<HTMLSelectElement>('spot')
      q.value=quality;q.onchange=()=>{quality=q.value as Quality;view.setQuality(quality);localStorage.setItem('lima-quality',quality)}
      h.value=String(view.getHour());h.oninput=()=>view.setHour(Number(h.value))
      spot.value=place;spot.onchange=()=>{place=spot.value as keyof typeof POI;viewpoint()}
    }else panel('Explorar Miraflores','<p>Recorre el distrito con cámara libre. Puedes saltar entre sus hitos desde Ajustes.</p>')
  })
  el('engine').textContent='Ciudad cargada · cámara libre'
  el('toggle-lab').hidden=true;el('hint').textContent='WASD · Moverte　 Q/E · Altura　 Arrastrar · Mirar'
  addEventListener('keydown',e=>{if(e.key==='Escape'&&!dialog.open&&playing)activate(false)})
  let last=performance.now()
  function frame(now:number){const dt=Math.min(.1,(now-last)/1000);last=now;survey.update(dt);view.render(dt);requestAnimationFrame(frame)}
  requestAnimationFrame(frame)
}
boot().catch(e=>{el('engine').textContent='Error al abrir la ciudad · '+e.message;console.error(e)})
