import { MeshStandardNodeMaterial, NoColorSpace, RepeatWrapping, SRGBColorSpace, WebGPURenderer } from 'three/webgpu'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { materialRoughness, positionWorld, uniform } from 'three/tsl'
import { noise2 } from './noise'

export function dressAsphalt(material:MeshStandardNodeMaterial,renderer:WebGPURenderer) {
  const loader=new KTX2Loader().setTranscoderPath('/textures/basis/').setWorkerLimit(2).detectSupport(renderer)
  const drizzle=uniform(0)
  const puddles=noise2(positionWorld.xz,.22,0).smoothstep(.45,.58).mul(drizzle)
  material.roughnessNode=materialRoughness.mix(.12,puddles)
  let active='',revision=0
  function resolution(high:boolean){
    const size=high?'2k':'1k'
    if(size===active)return
    active=size
    const generation=++revision
    for(const layer of ['diff','nor_gl','arm'] as const){
      const file='/textures/asphalt_'+layer+(high?'_2k':'')+'.ktx2'
      loader.load(file,tex=>{
        if(generation!==revision){tex.dispose();return}
        tex.wrapS=tex.wrapT=RepeatWrapping
        tex.anisotropy=4;tex.colorSpace=layer==='diff'?SRGBColorSpace:NoColorSpace
        if(layer==='diff'){material.map?.dispose();material.map=tex;material.color.set('#caceca')}
        if(layer==='nor_gl'){material.normalMap?.dispose();material.normalMap=tex;material.normalScale.set(.49,.49)}
        if(layer==='arm'){
          material.roughnessMap?.dispose();material.roughnessMap=tex;material.metalnessMap=tex
          tex.channel=0;material.aoMap=tex;material.aoMapIntensity=.45
        }
        material.needsUpdate=true
      },undefined,e=>console.warn('Textura no disponible',file,e))
    }
  }
  return {resolution,drizzle:(on:boolean)=>{drizzle.value=on?1:0},dispose:()=>{revision++;loader.dispose()}}
}
