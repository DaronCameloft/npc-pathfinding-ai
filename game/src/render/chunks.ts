import { BoxGeometry, Group, InstancedBufferAttribute, InstancedMesh, Mesh, Object3D, Vector3 } from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import type { CityIndex } from '../world/city-index'
import { facadeMaterial, facadeNight, massMaterial } from './facade'

/** [cx, cz, width, depth, height, style, yaw, kind] written by tools/build-city.ts. */
type Mass = [number,number,number,number,number,number,number,number]

export function streamBuildings(index:CityIndex) {
  const group=new Group(),loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const detailed=facadeMaterial(), distant=massMaterial()
  const cube=new BoxGeometry().translate(0,.5,0),dummy=new Object3D()
  const chunks=index.chunks.map(spec=>{
    const masses:Mass[]=(spec as typeof spec & {masses?:Mass[]}).masses??[]
    const geometry=cube.clone(), data=new Float32Array(masses.length*4)
    const boxes=new InstancedMesh(geometry,distant,Math.max(1,masses.length))
    boxes.count=masses.length
    for(let i=0;i<masses.length;i++) {
      const [x,z,w,d,h,style,yaw,kind]=masses[i]
      dummy.position.set(x,0,z);dummy.rotation.set(0,-yaw,0);dummy.scale.set(w,h,d);dummy.updateMatrix()
      boxes.setMatrixAt(i,dummy.matrix)
      data.set([style,(Math.sin(i*91.7+x)*.5+.5)*.999,kind??1,h],i*4)
    }
    geometry.setAttribute('_mass',new InstancedBufferAttribute(data,4))
    boxes.computeBoundingSphere();boxes.castShadow=true;boxes.receiveShadow=true
    group.add(boxes)
    return {...spec,masses,boxes,detail:null as Group|null,busy:false,nextTry:0,distance:Infinity}
  })
  let pending=0,gone=false
  const clock=()=>performance.now()
  function discard(detail:Group) {
    detail.traverse(object=>{ if(object instanceof Mesh) object.geometry.dispose() })
    detail.removeFromParent()
  }
  function update(camera:Vector3,near:number,night:number) {
    facadeNight.value=night
    for(const c of chunks){
      c.distance=Math.hypot(camera.x-c.x,camera.z-c.z)
      if(c.detail&&c.distance>near+220){discard(c.detail);c.detail=null}
      if(c.detail)c.detail.visible=c.distance<=near+65
      c.boxes.visible=c.masses.length>0&&!c.detail?.visible&&c.distance<1150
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
          for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose()
          o.material=detailed;o.castShadow=true;o.receiveShadow=true
        })
        group.add(gltf.scene);c.boxes.visible=false
      }).catch(e=>{c.nextTry=clock()+10000;console.warn('Sector pendiente',c.url,e)})
      .finally(()=>{pending--;c.busy=false})
    }
  }
  return {group,update,dispose:()=>{gone=true;for(const c of chunks)if(c.detail)discard(c.detail)}}
}
