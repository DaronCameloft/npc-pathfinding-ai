import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, Group, InstancedMesh, Material, Matrix4, Mesh, Object3D, SphereGeometry } from 'three/webgpu'

export const box = new BoxGeometry()
export const round = new SphereGeometry(1, 12, 9)
export const cylinder = new CylinderGeometry(1, 1, 1, 12)
export const cone = new CylinderGeometry(0, 1, 1, 12)
interface Placement { x:number, y:number, z:number, w:number, h:number, d:number, yaw:number, roll:number, pitch:number, color:string }
interface Batch { geometry:BufferGeometry, material:Material, placements:Placement[], handles:InstanceHandle[] }
/** Where one placed shape ended up, so it can be hidden (and restored) after finish(). */
export interface InstanceHandle { mesh?: InstancedMesh; index: number; matrix?: Matrix4 }
const zero = new Matrix4().makeScale(0, 0, 0)
export function hideInstance(h: InstanceHandle) { if (h.mesh) { h.mesh.setMatrixAt(h.index, zero); h.mesh.instanceMatrix.needsUpdate = true } }
export function showInstance(h: InstanceHandle) { if (h.mesh && h.matrix) { h.mesh.setMatrixAt(h.index, h.matrix); h.mesh.instanceMatrix.needsUpdate = true } }

/** Instance by region as well as by material so each block can be culled independently. */
export class StreetShapes {
  private batches = new Map<string, Batch>()
  /** Region size in metres: large regions mean few draw calls; frustum culling stays coarse but useful. */
  constructor(private region = 512) {}
  put(g:BufferGeometry, m:Material, x:number,y:number,z:number,w:number,h:number,d:number,
      color='#ffffff',yaw=0,roll=0,pitch=0) {
    const id = [g.id, m.id, Math.floor(x / this.region), Math.floor(z / this.region)].join('/')
    let batch = this.batches.get(id)
    if (!batch) {
      batch = { geometry:g, material:m, placements:[], handles:[] }
      this.batches.set(id,batch)
    }
    batch.placements.push({x,y,z,w,h,d,color,yaw,roll,pitch})
    const handle: InstanceHandle = { index: batch.placements.length - 1 }
    batch.handles.push(handle)
    return handle
  }
  finish(parent:Group) {
    const dummy = new Object3D(), color = new Color()
    for (const {geometry, material, placements, handles} of this.batches.values()) {
      const mesh = new InstancedMesh(geometry, material, placements.length)
      for (let i = 0; i < placements.length; i++) {
        const a = placements[i]
        dummy.position.set(a.x,a.y,a.z)
        dummy.scale.set(a.w,a.h,a.d)
        dummy.rotation.set(a.pitch,a.yaw,a.roll,'YXZ')
        dummy.updateMatrix()
        mesh.setMatrixAt(i,dummy.matrix)
        mesh.setColorAt(i,color.set(a.color))
        handles[i].mesh = mesh; handles[i].matrix = dummy.matrix.clone()
      }
      mesh.computeBoundingSphere()
      mesh.castShadow = true
      mesh.receiveShadow = true
      parent.add(mesh)
    }
    this.batches.clear()
  }
}

export class Surface {
  private vertices:number[]=[]
  private uv:number[]=[]
  triangle(a:number[],b:number[],c:number[]) {
    this.vertices.push(...a,...b,...c)
    for (const p of [a,b,c]) this.uv.push(p[0]/3,p[2]/3)
  }
  quad(a:number[],b:number[],c:number[],d:number[]) {
    this.triangle(a,b,d)
    this.triangle(b,c,d)
  }
  mesh(mat:Material): Mesh {
    const g = new BufferGeometry()
    g.setAttribute('position',new Float32BufferAttribute(this.vertices,3))
    g.setAttribute('uv',new Float32BufferAttribute(this.uv,2))
    g.computeVertexNormals()
    g.computeBoundingSphere()
    const m = new Mesh(g,mat)
    m.receiveShadow=true
    return m
  }
}
