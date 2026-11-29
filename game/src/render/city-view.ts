import { ACESFilmicToneMapping, AmbientLight, Color, DirectionalLight, FogExp2, HemisphereLight, PMREMGenerator, PerspectiveCamera, PointLight, Scene, Vector3, WebGPURenderer } from 'three/webgpu'
import { SkyMesh } from 'three/addons/objects/SkyMesh.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js'
import { loadCityIndex } from '../world/city-index'
import { buildTerrain } from '../world/streets'
import { buildLandmarks } from '../world/landmarks'
import { streamBuildings } from './chunks'
import { dressAsphalt } from './asphalt'
import type { cityPostFX } from './postfx'

export type Quality='Bajo'|'Medio'|'Alto'|'Ultra'
const profiles={Bajo:[.78,120],Medio:[1,160],Alto:[1.35,235],Ultra:[1.7,310]} as const
export async function createCityView(canvas:HTMLCanvasElement,quality:Quality='Alto') {
  const renderer=new WebGPURenderer({canvas,antialias:true,powerPreference:'high-performance'})
  const [,index]=await Promise.all([renderer.init(),loadCityIndex()])
  renderer.toneMapping=ACESFilmicToneMapping
  const scene=new Scene(),camera=new PerspectiveCamera(60,1,.22,5500)
  camera.position.set(-33,14,28);camera.lookAt(40,4,0)
  scene.background=new Color('#c7bbaa')
  const fog=new FogExp2('#cebda9',.0018)
  scene.fog=fog
  const sky=new SkyMesh()
  sky.scale.setScalar(4900);sky.turbidity.value=6;sky.rayleigh.value=.62
  sky.mieCoefficient.value=.009;sky.cloudCoverage.value=.68
  sky.cloudDensity.value=.53;sky.cloudSpeed.value=.000001;sky.showSunDisc.value=0
  const sun=new DirectionalLight('#fff0cd',2.7),hemi=new HemisphereLight('#d9e4df','#9c8873',1.25)
  const fill=new AmbientLight('#c0cbd4',.26)
  sun.shadow.mapSize.set(1024,1024);sun.shadow.normalBias=.12
  sun.shadow.bias=-.00022
  const csm=new CSMShadowNode(sun,{cascades:2,maxFar:130,mode:'practical'})
  sun.shadow.shadowNode=csm
  scene.add(sky,sun,sun.target,hemi,fill)
  const terrain=buildTerrain(index),landmarks=buildLandmarks(index,terrain.edge),buildings=streamBuildings(index)
  scene.add(terrain.group,landmarks.group,buildings.group)
  const lights=Array.from({length:4},(_,i)=>new PointLight(i%2?'#ffcb8f':'#ffe2b1',0,19,2))
  for(const light of lights)scene.add(light)
  const asphalt=dressAsphalt(terrain.asphalt,renderer)
  let effects:ReturnType<typeof cityPostFX>|undefined, drizzle=false
  function setDrizzle(on:boolean){drizzle=on;asphalt.drizzle(on)}
  let disposed=false,env:ReturnType<PMREMGenerator['fromEquirectangular']>|undefined
  new HDRLoader().load('/textures/coastal-sky.hdr',hdr=>{
    if(disposed){hdr.dispose();return}
    const pmrem=new PMREMGenerator(renderer)
    env=pmrem.fromEquirectangular(hdr);scene.environment=env.texture;hdr.dispose();pmrem.dispose()
  })
  let hour=17.3,chunkTick=1
  const dayFog=new Color('#cad1ce'),duskFog=new Color('#deb99b'),nightFog=new Color('#293949')
  const direction=new Vector3()
  function resize() {
    const width=canvas.clientWidth||window.innerWidth,height=canvas.clientHeight||window.innerHeight
    renderer.setSize(width,height,false);camera.aspect=width/Math.max(1,height);camera.updateProjectionMatrix()
  }
  const observer=new ResizeObserver(resize);observer.observe(canvas)
  function setQuality(q:Quality){
    quality=q
    effects?.dispose();effects=undefined
    asphalt.resolution(q==='Ultra')
    if(q==='Alto'||q==='Ultra') {
      void import('./postfx').then(({cityPostFX})=>{
        if(!disposed && quality===q && !effects)effects=cityPostFX(renderer,scene,camera,q==='Ultra')
      }).catch(e=>console.warn('No se pudo preparar el posproceso',e))
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,profiles[q][0]))
    renderer.shadowMap.enabled=q==='Alto'||q==='Ultra';sun.castShadow=renderer.shadowMap.enabled
    resize();chunkTick=1
  }
  function setHour(value:number){hour=((value%24)+24)%24;chunkTick=1}
  setQuality(quality)
  function render(dt:number) {
    if(disposed)return
    hour=(hour+Math.max(0,dt)/30)%24;chunkTick+=dt
    const angle=(hour-6)*Math.PI/12,sine=Math.sin(angle)
    const daylight=Math.max(0,Math.min(1,(sine+.14)*2.8)),night=1-daylight
    const dusk=(1-Math.min(1,Math.abs(sine)*2.1))*daylight
    direction.set(Math.cos(angle),sine,-.36).normalize()
    sky.position.copy(camera.position);sky.sunPosition.value.copy(direction);sky.visible=daylight>.03
    sun.position.copy(camera.position).addScaledVector(direction,110);sun.target.position.copy(camera.position)
    sun.intensity=.03+2.45*Math.max(0,sine);sun.color.setRGB(1,.94-.17*dusk,.79-.22*dusk)
    hemi.intensity=.65+daylight*.95;hemi.color.setRGB(.46+.33*daylight,.60+.26*daylight,.80+.09*daylight)
    scene.environmentIntensity=.12+daylight*.66
    fog.color.copy(dayFog).lerp(duskFog,dusk).lerp(nightFog,night)
    fog.density=.00145+.0006*night+(drizzle?.001:0)+.00085*Math.max(0,1-Math.abs(terrain.edge(camera.position.x)-camera.position.z)/350)
    ;(scene.background as Color).copy(fog.color)
    landmarks.update(dt,camera.position,night)
    if(chunkTick>.26){
      chunkTick=0;buildings.update(camera.position,profiles[quality][1],night)
      const near=landmarks.lamps.map(p=>({p,d:(p[0]-camera.position.x)**2+(p[1]-camera.position.z)**2})).sort((a,b)=>a.d-b.d)
      lights.forEach((l,i)=>{l.visible=night>.02&&quality!=='Bajo'&&Boolean(near[i])&&near[i].d<4000
        if(l.visible){l.position.set(near[i].p[0],4.38,near[i].p[1]);l.intensity=night*67}})
    }
    if(effects)effects.render()
    else renderer.render(scene,camera)
  }
  return {scene,camera,index,setHour,getHour:()=>hour,setQuality,setDrizzle,isDrizzling:()=>drizzle,render,dispose:()=>{
    disposed=true;observer.disconnect();buildings.dispose();env?.dispose();asphalt.dispose();effects?.dispose();renderer.dispose()
  }}
}
