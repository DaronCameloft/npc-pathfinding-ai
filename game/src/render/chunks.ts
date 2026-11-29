import { BoxGeometry, Color, Group, InstancedMesh, Mesh, MeshStandardMaterial, Object3D, PlaneGeometry, Vector3 } from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import type { CityIndex } from '../world/city-index'
type Mass = [number,number,number,number,number,number]
const palette=['#bdac98','#91a8aa','#e2c59c','#b58c76','#afaea7','#c3ab96','#a7aaa0','#d4c6b1']

export function streamBuildings(index:CityIndex) {
  const group=new Group(),loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const material=new MeshStandardMaterial({color:0xffffff,roughness:.8})
  const cube=new BoxGeometry(),plane=new PlaneGeometry(1,1),dummy=new Object3D(),tint=new Color()
  const chunks=index.chunks.map(spec=>{
    const masses:Mass[]=(spec as typeof spec & {masses?:Mass[]}).masses??[]
    const middle=new InstancedMesh(cube,material,masses.length)
    const far=new InstancedMesh(plane,material,masses.length)
    for(let i=0;i<masses.length;i++) {
      const [x,z,w,d,h,style]=masses[i]
      dummy.position.set(x,h/2,z);dummy.rotation.set(0,0,0);dummy.scale.set(w,h,d);dummy.updateMatrix()
      middle.setMatrixAt(i,dummy.matrix);middle.setColorAt(i,tint.set(palette[style%8]))
      far.setColorAt(i,tint)
    }
    middle.computeBoundingSphere()
    group.add(middle,far)
    return {...spec,masses,middle,far,detail:null as Group|null,windows:[] as MeshStandardMaterial[],
      busy:false,nextTry:0,distance:Infinity}
  })
  let pending=0,gone=false
  const clock=()=>performance.now()
  function discard(detail:Group) {
    detail.traverse(object=>{
      if(object instanceof Mesh){
        object.geometry.dispose()
        for(const m of Array.isArray(object.material)?object.material:[object.material]){
          m.map?.dispose();m.dispose()
        }
      }
    })
    detail.removeFromParent()
  }
  function update(camera:Vector3,near:number,night:number) {
    for(const c of chunks){
      c.distance=Math.hypot(camera.x-c.x,camera.z-c.z)
      if(c.detail&&c.distance>near+220){discard(c.detail);c.detail=null;c.windows=[]}
      if(c.detail)c.detail.visible=c.distance<=near+65
      c.middle.visible=c.masses.length>0&&!c.detail?.visible&&c.distance<400
      c.far.visible=c.masses.length>0&&c.distance>=400&&c.distance<1100
      if(c.far.visible) {
        for(let i=0;i<c.masses.length;i++){
          const [x,z,w,d,h]=c.masses[i],a=Math.atan2(camera.x-x,camera.z-z)
          dummy.position.set(x,h/2,z)
          dummy.scale.set(Math.abs(Math.cos(a))*w+Math.abs(Math.sin(a))*d,h,1)
          dummy.rotation.set(0,a,0);dummy.updateMatrix();c.far.setMatrixAt(i,dummy.matrix)
        }
        c.far.instanceMatrix.needsUpdate=true
        c.far.computeBoundingSphere()
      }
      for(const m of c.windows)m.emissiveIntensity=.05+night*.99
    }
    const wanted=chunks.filter(c=>c.distance<near+50&&!c.detail&&!c.busy&&c.nextTry<clock())
        .sort((a,b)=>a.distance-b.distance)
    for(const c of wanted.slice(0,Math.max(0,4-pending))){
      c.busy=true;pending++
      loader.loadAsync(c.url).then(gltf=>{
        if(gone){discard(gltf.scene);return}
        c.detail=gltf.scene
        gltf.scene.traverse(o=>{
          if(!(o instanceof Mesh))return
          o.castShadow=true;o.receiveShadow=true
          for(const mat of Array.isArray(o.material)?o.material:[o.material]) {
            if(mat instanceof MeshStandardMaterial && mat.name==='vitrina'){
              mat.emissive.set('#ffc483');mat.emissiveMap=mat.map
              mat.emissiveIntensity=.05+night*.99;c.windows.push(mat)
            }
          }
        })
        group.add(gltf.scene);c.middle.visible=false
      }).catch(e=>{c.nextTry=clock()+10000;console.warn('Sector pendiente',c.url,e)})
      .finally(()=>{pending--;c.busy=false})
    }
  }
  return {group,update,dispose:()=>{gone=true;for(const c of chunks)if(c.detail)discard(c.detail)}}
}
