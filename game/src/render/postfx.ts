import { PerspectiveCamera, RenderPipeline, Scene, WebGPURenderer } from 'three/webgpu'
import { dot, emissive, float, mix, mrt, normalView, output, pass, screenUV, vec3, vec4, rand, screenCoordinate, smoothstep } from 'three/tsl'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { smaa } from 'three/addons/tsl/display/SMAANode.js'
import type { Quality } from './city-view'

/** Medio: SMAA + bloom on emissive. Alto: + half-res GTAO. Ultra: full-res GTAO with more samples. */
export function cityPostFX(renderer:WebGPURenderer,scene:Scene,camera:PerspectiveCamera,quality:Quality) {
  const occlusion=quality==='Alto'||quality==='Ultra'
  const frame=pass(scene,camera)
  frame.setMRT(occlusion?mrt({output,emissive,normal:normalView}):mrt({output,emissive}))
  const glow=bloom(frame.getTextureNode('emissive'),.32,.4,.35)
  glow.setResolutionScale(.5)
  const antialias=smaa(frame.getTextureNode('output'))
  const color=antialias.getTextureNode().rgb
  const ambient=occlusion ? ao(frame.getTextureNode('depth'),frame.getTextureNode('normal'),camera) : undefined
  if(ambient){
    ambient.radius.value=quality==='Ultra'?1.6:1.3
    ambient.resolutionScale=quality==='Ultra'?.75:.5
    ambient.samples.value=quality==='Ultra'?12:8
    ambient.distanceFallOff.value=1
  }
  const shade=ambient ? ambient.getTextureNode().r.mul(.6).add(.4) : float(1)
  // Gentle grade: lifted contrast, warm highlights / cool shadows, slight desaturation of the grey sky.
  const lit=color.mul(shade).add(glow.rgb)
  const luma=dot(lit,vec3(.2126,.7152,.0722))
  const graded=mix(vec3(luma),lit,float(1.08))
  const split=mix(vec3(.985,1,1.03),vec3(1.03,1.005,.97),smoothstep(.15,.7,luma))
  const contrast=graded.mul(split).sub(.5).mul(1.05).add(.5).max(0)
  const vignette=screenUV.sub(.5).length().pow(2.2).mul(.22).oneMinus()
  const grain=rand(screenCoordinate).sub(.5).mul(.012)
  const outputNode=vec4(contrast.mul(vignette).add(grain),1)
  const pipeline=new RenderPipeline(renderer,outputNode)
  return { render:()=>pipeline.render(),dispose:()=>{
    pipeline.dispose();frame.dispose();ambient?.dispose();glow.dispose();antialias.dispose()
  }}
}
