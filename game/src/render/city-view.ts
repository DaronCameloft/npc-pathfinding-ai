import { AgXToneMapping, Color, DirectionalLight, FogExp2, HemisphereLight, PMREMGenerator, PerspectiveCamera, PointLight, Scene, Vector3, WebGPURenderer } from 'three/webgpu'
import { SkyMesh } from 'three/addons/objects/SkyMesh.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { loadCityIndex } from '../world/city-index'
import { buildTerrain } from '../world/streets'
import { buildLandmarks } from '../world/landmarks'
import { buildVegetation } from '../world/vegetation'
import { buildParked } from '../world/parked'
import { buildParks } from '../world/parks'
import { Collision } from '../world/collision'
import { breakableObstacles } from '../physics/debris'
import { buildStreetProps } from '../world/street-props'
import { streamSigns } from '../world/signs'
import { buildMalecon } from '../world/malecon'
import { loadVehicles, vehicleNight } from '../actors/vehicles'
import { loadPeople } from '../actors/people'
import { streamBuildings } from './chunks'
import { dressAsphalt } from './asphalt'
import type { cityPostFX } from './postfx'

export type Quality='Bajo'|'Medio'|'Alto'|'Ultra'
/** [pixel ratio cap, detailed-building radius, shadow map size, cascades]. */
const profiles={Bajo:[.75,140,0,0],Medio:[1,190,1024,2],Alto:[1.25,260,2048,2],Ultra:[1.6,340,2048,3]} as const

const latitude=-12.12*Math.PI/180
// Late November: the sun crosses 9° south of the zenith at noon and sets around 18:25.
const declination=-21.3*Math.PI/180

/** Sun direction in world space (x east, y up, z south) for a local solar hour. */
export function sunDirection(hour:number,out:Vector3){
  const h=(hour-12)*Math.PI/12
  const east=-Math.cos(declination)*Math.sin(h)
  const north=Math.sin(declination)*Math.cos(latitude)-Math.cos(declination)*Math.cos(h)*Math.sin(latitude)
  const up=Math.sin(declination)*Math.sin(latitude)+Math.cos(declination)*Math.cos(h)*Math.cos(latitude)
  return out.set(east,up,-north).normalize()
}
const smooth=(a:number,b:number,x:number)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t)}
/** Lima's coastal stratus: grey mornings, brighter afternoons, the deck closes again at dusk. */
export function cloudiness(hour:number){return .82-.42*smooth(10.5,14.5,hour)+.3*smooth(16.5,19.5,hour)}

export async function createCityView(canvas:HTMLCanvasElement,quality:Quality='Medio') {
  const renderer=new WebGPURenderer({canvas,antialias:true,powerPreference:'high-performance'})
  const [,index]=await Promise.all([renderer.init(),loadCityIndex(),loadVehicles(),loadPeople().catch(e=>console.warn('Personajes no disponibles',e))])
  renderer.toneMapping=AgXToneMapping
  renderer.toneMappingExposure=1
  // Far plane at 1.1 km: past ~700 m the coastal haze hides everything anyway.
  const scene=new Scene(),camera=new PerspectiveCamera(58,1,.22,1100)
  camera.position.set(-33,14,28);camera.lookAt(40,4,0)
  scene.background=new Color('#c7c9c6')
  const fog=new FogExp2('#c9cbc8',.0021)
  scene.fog=fog
  const sky=new SkyMesh()
  sky.scale.setScalar(1000);sky.turbidity.value=8;sky.rayleigh.value=.5
  sky.mieCoefficient.value=.012;sky.mieDirectionalG.value=.82
  sky.cloudSpeed.value=.000004;sky.showSunDisc.value=0
  const sun=new DirectionalLight('#fff3dc',3),hemi=new HemisphereLight('#c9d3d8','#8c8170',.35)
  sun.shadow.normalBias=.08;sun.shadow.bias=-.0002
  scene.add(sky,sun,sun.target,hemi)
  const terrain=buildTerrain(index),landmarks=buildLandmarks(index,terrain.edge),buildings=streamBuildings(index)
  const parks=buildParks(index,terrain.groundY)
  terrain.lights([...landmarks.lamps,...parks.lamps])
  const vegetation=buildVegetation([...index.trees,...terrain.verges],index.palms??[],terrain.groundY,index.parkTrees??[])
  const parked=buildParked(terrain.parking,terrain.groundY)
  const props=buildStreetProps(index,terrain.groundY)
  // Larcomar and La Rosa Náutica (their storefront signs join the streamed boards).
  const allSigns=[...(index.signs??[])],malecon=buildMalecon(index.malecon,terrain.edge,terrain.groundY,allSigns)
  const signs=streamSigns(allSigns)
  const collision=new Collision(index.footprints??[],terrain.edge)
  // Small static obstacles: trunks, poles, benches and bins (plus the parked cars).
  const trunk=(r:number)=>([x,z]:number[])=>({x,z,yaw:0,hw:r,hh:3,hl:r})
  const obstacles=[...parked.obstacles,...[...index.trees,...(index.parkTrees??[]),...(index.palms??[]),...terrain.verges].map(trunk(.32)),
    ...breakableObstacles(),
    ...(index.benches??[]).map(([x,z,yaw])=>({x,z,yaw,hw:.98,hh:.3,hl:.26}))]
  scene.add(terrain.group,landmarks.group,buildings.group,vegetation.group,parked.group,parks.group,props.group,signs.group,malecon.group)
  const lights=Array.from({length:6},(_,i)=>new PointLight(i%2?'#ffd2a0':'#ffe6c4',0,22,1.6))
  for(const light of lights)scene.add(light)
  const asphalt=dressAsphalt(terrain.asphalt,renderer)
  let effects:ReturnType<typeof cityPostFX>|undefined, drizzle=false
  function setDrizzle(on:boolean){drizzle=on;asphalt.drizzle(on);terrain.wet(on)}
  let disposed=false,env:ReturnType<PMREMGenerator['fromEquirectangular']>|undefined
  new HDRLoader().load('/textures/coastal-sky.hdr',hdr=>{
    if(disposed){hdr.dispose();return}
    const pmrem=new PMREMGenerator(renderer)
    env=pmrem.fromEquirectangular(hdr);scene.environment=env.texture;hdr.dispose();pmrem.dispose()
  })
  let hour=10.5,chunkTick=1,timeScale=1/30,scale=1,frames=0,window_=0,frameNo=0
  const clear=new Color('#c6d3d9'),grey=new Color('#c4c6c3'),dusk=new Color('#d7b293'),nightFog=new Color('#3a3433')
  const direction=new Vector3(),focus=new Vector3(),tmp=new Color()
  function resize() {
    const width=canvas.clientWidth||window.innerWidth,height=canvas.clientHeight||window.innerHeight
    renderer.setSize(width,height,false);camera.aspect=width/Math.max(1,height);camera.updateProjectionMatrix()
  }
  const observer=new ResizeObserver(resize);observer.observe(canvas)
  function shadows(q:Quality){
    const [, , size]=profiles[q]
    renderer.shadowMap.enabled=size>0;sun.castShadow=size>0
    if(!size)return
    sun.shadow.mapSize.set(size,size)
    sun.shadow.map?.dispose();sun.shadow.map=null
    // One map that follows the camera: ±span metres around the view focus.
    const span=q==='Ultra'?120:q==='Alto'?90:70, cam=sun.shadow.camera
    cam.left=-span;cam.right=span;cam.top=span;cam.bottom=-span;cam.near=1;cam.far=520;cam.updateProjectionMatrix()
  }
  function setQuality(q:Quality){
    quality=q
    effects?.dispose();effects=undefined
    asphalt.resolution(q==='Ultra')
    if(q!=='Bajo') {
      void import('./postfx').then(({cityPostFX})=>{
        if(!disposed && quality===q && !effects)effects=cityPostFX(renderer,scene,camera,q)
      }).catch(e=>console.warn('No se pudo preparar el posproceso',e))
    }
    scale=1;renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,profiles[q][0]))
    shadows(q)
    resize();chunkTick=1
  }
  function setHour(value:number){hour=((value%24)+24)%24;chunkTick=1}
  setQuality(quality)
  // Dynamic resolution: steer the pixel ratio towards ~40 fps within [0.55, profile cap].
  function adapt(dt:number){
    frames++;window_+=dt
    if(window_<1.5)return
    const fps=frames/window_;frames=0;window_=0
    const cap=Math.min(window.devicePixelRatio||1,profiles[quality][0])
    const next=fps<32?scale*.86:fps>52?scale*1.08:scale
    const clamped=Math.max(.55/cap,Math.min(1,next))
    if(Math.abs(clamped-scale)>.02){scale=clamped;renderer.setPixelRatio(cap*scale);resize()}
  }
  function render(dt:number) {
    if(disposed)return
    adapt(dt)
    // Shadows refresh every other frame; the box follows the camera so the lag is invisible.
    frameNo++
    if(sun.castShadow){sun.shadow.autoUpdate=false;sun.shadow.needsUpdate=frameNo%2===0}
    hour=(hour+Math.max(0,dt)*timeScale)%24;chunkTick+=dt
    sunDirection(hour,direction)
    const up=direction.y
    const daylight=smooth(-.1,.16,up), night=1-daylight
    const golden=daylight*(1-smooth(.05,.32,up))
    const cloud=Math.min(1,cloudiness(hour)+(drizzle?.35:0))
    sky.position.copy(camera.position);sky.sunPosition.value.copy(direction);sky.visible=daylight>.02
    sky.cloudCoverage.value=.35+.6*cloud;sky.cloudDensity.value=.35+.5*cloud
    sky.turbidity.value=6+6*cloud;sky.rayleigh.value=.9-.6*cloud
    // Sun below the horizon still lights the stratus deck from beneath at dusk.
    const lightDir=up<.06?direction.clone().setY(.06).normalize():direction
    // Focus the shadow box slightly ahead of the camera, snapped to texels to avoid swimming.
    focus.set(0,0,-1).applyQuaternion(camera.quaternion).setY(0).normalize().multiplyScalar(35).add(camera.position).setY(0)
    const texel=sun.shadow.camera.right*2/Math.max(1,sun.shadow.mapSize.x)
    focus.x=Math.round(focus.x/texel)*texel;focus.z=Math.round(focus.z/texel)*texel
    sun.position.copy(focus).addScaledVector(lightDir,260);sun.target.position.copy(focus);sun.target.updateMatrixWorld()
    sun.intensity=4.6*smooth(-.02,.25,up)*(1-.7*cloud)
    sun.color.setRGB(1,.95-.25*golden,.86-.42*golden)
    sun.shadow.intensity=1-.6*cloud
    hemi.intensity=(.08+.22*daylight)*(1+.8*cloud*daylight)+.22*night
    // At night the stratus deck glows sodium-orange from the city below.
    hemi.color.setRGB(.55+.25*daylight+.35*night,.62+.22*daylight+.08*night,.78+.08*daylight-.3*night)
    scene.environmentIntensity=.02+daylight*(.2+.32*cloud)
    tmp.copy(clear).lerp(grey,cloud).lerp(dusk,golden*(1-.5*cloud)).lerp(nightFog,night)
    fog.color.copy(tmp)
    fog.density=.0019+.0008*cloud+.0006*night+(drizzle?.0016:0)+.0009*Math.max(0,1-Math.abs(terrain.edge(camera.position.x)-camera.position.z)/350)
    ;(scene.background as Color).copy(fog.color)
    renderer.toneMappingExposure=.95+.12*night-.1*(1-cloud)*daylight
    landmarks.update(dt,camera.position,night)
    terrain.update(night);vehicleNight.value=night
    if(chunkTick>.26){
      chunkTick=0;buildings.update(camera.position,profiles[quality][1],night);vegetation.update(camera.position,quality==='Bajo'?150:quality==='Medio'?210:280);parked.update(camera.position,quality==='Bajo'?140:200);signs.update(camera.position)
      const near=terrain.lamps.map(p=>({p,d:(p[0]-camera.position.x)**2+(p[1]-camera.position.z)**2})).sort((a,b)=>a.d-b.d)
      lights.forEach((l,i)=>{l.visible=night>.05&&quality!=='Bajo'&&Boolean(near[i])&&near[i].d<5000
        if(l.visible){l.position.set(near[i].p[0],6.6,near[i].p[1]);l.intensity=night*90}})
    }
    if(effects)effects.render()
    else renderer.render(scene,camera)
  }
  return {scene,camera,index,edge:terrain.edge,obstacles,collision,parkedCars:parked,setHour,getHour:()=>hour,setQuality,setDrizzle,isDrizzling:()=>drizzle,render,
    setTimeScale:(s:number)=>{timeScale=s},sun:direction,dispose:()=>{
    disposed=true;observer.disconnect();buildings.dispose();env?.dispose();asphalt.dispose();effects?.dispose();renderer.dispose()
  }}
}
