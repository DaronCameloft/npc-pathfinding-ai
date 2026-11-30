import { PerspectiveCamera, Vector3 } from 'three/webgpu'
import type { Point } from '../world/geography'
export class Survey {
  private keys=new Set<string>();private yaw=0;private pitch=-.28
  active=false
  constructor(private camera:PerspectiveCamera, canvas:HTMLCanvasElement){
    addEventListener('keydown',e=>{if(this.active&&!document.querySelector('dialog[open]')&&['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','ShiftLeft'].includes(e.code)){this.keys.add(e.code);e.preventDefault()}})
    addEventListener('keyup',e=>this.keys.delete(e.code))
    addEventListener('blur',()=>this.keys.clear())
    canvas.addEventListener('pointermove',e=>{if(this.active && e.buttons===1){this.yaw-=e.movementX*.004;this.pitch=Math.max(-1.35,Math.min(1.35,this.pitch-e.movementY*.004))}})
  }
  /** offset[1] is an absolute height; lookY is the height of the point looked at. */
  aim(p:Point,offset: [number,number,number]=[-33,19,33],lookY=3){
    this.camera.position.set(p[0]+offset[0],offset[1],p[1]+offset[2])
    this.camera.lookAt(p[0],lookY,p[1]);const v=this.camera.getWorldDirection(new Vector3())
    this.yaw=Math.atan2(-v.x,-v.z);this.pitch=Math.asin(v.y)
  }
  update(dt:number){
    if(!this.active)return
    const step=dt*(this.keys.has('ShiftLeft')?100:25), k=(s:string)=>Number(this.keys.has(s))
    const f=k('KeyW')-k('KeyS'),s=k('KeyD')-k('KeyA')
    this.camera.rotation.order='YXZ';this.camera.rotation.set(this.pitch,this.yaw,0)
    this.camera.position.x+=step*(-Math.sin(this.yaw)*f+Math.cos(this.yaw)*s)
    this.camera.position.z+=step*(-Math.cos(this.yaw)*f-Math.sin(this.yaw)*s)
    this.camera.position.y=Math.max(1,this.camera.position.y+step*(k('KeyE')-k('KeyQ')))
  }
}
