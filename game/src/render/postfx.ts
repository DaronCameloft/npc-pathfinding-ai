import { PerspectiveCamera, RenderPipeline, Scene, WebGPURenderer } from 'three/webgpu'
import { emissive, float, mrt, normalView, output, pass, screenUV, vec4, rand, screenCoordinate } from 'three/tsl'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { smaa } from 'three/addons/tsl/display/SMAANode.js'

export function cityPostFX(renderer:WebGPURenderer,scene:Scene,camera:PerspectiveCamera,occlusion:boolean) {
  const frame=pass(scene,camera)
  frame.setMRT(occlusion?mrt({output,emissive,normal:normalView}):mrt({output,emissive}))
  const lamps=frame.getTextureNode('emissive')
  const glow=bloom(lamps,.32,.48,.28)
  glow.setResolutionScale(.5)
  const antialias=smaa(frame.getTextureNode('output'))
  const color=antialias.getTextureNode().rgb
  const ambient=occlusion ? ao(frame.getTextureNode('depth'),frame.getTextureNode('normal'),camera) : undefined
  if(ambient){
    ambient.radius.value=1.25
    ambient.resolutionScale=.5
    ambient.samples.value=8
  }
  const shade=ambient ? ambient.getTextureNode().r.mul(.35).add(.65) : float(1)
  const vignette=screenUV.sub(.5).length().pow(2).mul(.17).oneMinus()
  const grain=rand(screenCoordinate).sub(.5).mul(.0011)
  const outputNode=vec4(color.mul(shade).add(glow.rgb).mul(vignette).add(grain),1)
  const pipeline=new RenderPipeline(renderer,outputNode)
  return { render:()=>pipeline.render(),dispose:()=>{
    pipeline.dispose();frame.dispose();ambient?.dispose();glow.dispose();antialias.dispose()
  }}
}
