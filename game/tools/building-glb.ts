import earcut from 'earcut'
import { MeshoptEncoder } from 'meshoptimizer/encoder'
import { KIND, hash, pointInRing, type Building } from './city-data.ts'
import type { Point } from '../src/world/geography.ts'

const ext='EXT_meshopt_compression'
const floats=12, stride=floats*4
const pad4=(size:number)=>(size+3)&~3

/** Surface codes read by the facade shader (src/render/facade.ts). Keep both in sync. */
export const SURFACE = { facade:0, ground:1, roof:2, parapet:3, tank:4, penthouse:5, canopy:6 } as const

export function groundHeight(b:Building) {
  if(b.kind===KIND.canopy) return 0
  if(b.kind===KIND.house) return Math.min(b.height,2.9)
  return Math.min(b.height, b.shop ? 4.2 : 3.4)
}
export function floorHeight(b:Building) {
  const g=groundHeight(b), upper=b.height-g
  if(b.floors<=1 || upper<2) return 2.85
  return Math.max(2.5,Math.min(4.6,upper/Math.max(1,b.floors-1)))
}

/** A chunk is one glTF mesh with a single material; the facade shader reads the `_FACADE` attribute. */
export async function buildingChunk(buildings:Building[]) {
  await MeshoptEncoder.ready
  const vertices:number[]=[], indices:number[]=[]
  const min=[Infinity,Infinity,Infinity], max=[-Infinity,-Infinity,-Infinity]
  let style=0,seed=0,packed=0
  function vertex(x:number,y:number,z:number,nx:number,ny:number,nz:number,u:number,v:number,surface:number){
    const idx=vertices.length/floats
    vertices.push(x,y,z,nx,ny,nz,u,v,style,seed,surface,packed)
    for (const [i,n] of [x,y,z].entries()){min[i]=Math.min(min[i],n);max[i]=Math.max(max[i],n)}
    return idx
  }
  function quad(a:number,flip:boolean){ if(!flip) indices.push(a,a+1,a+2,a,a+2,a+3); else indices.push(a,a+2,a+1,a,a+3,a+2) }
  /** Vertical wall strip from (ax,az) to (bx,bz) between heights lo and hi; u runs along the perimeter. */
  function wall(ax:number,az:number,bx:number,bz:number,lo:number,hi:number,u0:number,sign:number,surface:number){
    const dx=bx-ax,dz=bz-az,len=Math.hypot(dx,dz)
    const nx=dz/len*sign,nz=-dx/len*sign
    const a=vertex(ax,lo,az,nx,0,nz,u0,lo,surface)
    vertex(ax,hi,az,nx,0,nz,u0,hi,surface);vertex(bx,hi,bz,nx,0,nz,u0+len,hi,surface);vertex(bx,lo,bz,nx,0,nz,u0+len,lo,surface)
    quad(a,sign<0)
  }
  function cap(outlines:Point[][],y:number,surface:number,down=false){
    const flat:Point[]=[],holes:number[]=[]
    for(const ring of outlines){if(flat.length) holes.push(flat.length);flat.push(...ring)}
    const first=vertices.length/floats
    for(const [x,z] of flat) vertex(x,y,z,0,down?-1:1,0,x,z,surface)
    const tri=earcut(flat.flat(),holes,2)
    for(let i=0;i<tri.length;i+=3) down ? indices.push(first+tri[i],first+tri[i+1],first+tri[i+2]) : indices.push(first+tri[i],first+tri[i+2],first+tri[i+1])
  }
  /** Axis-aligned box in a local frame rotated by yaw (rooftop penthouses). */
  function box(cx:number,cz:number,y:number,w:number,h:number,d:number,yaw:number,surface:number){
    const c=Math.cos(yaw),s=Math.sin(yaw)
    const P=(lx:number,lz:number):Point=>[cx+lx*c-lz*s,cz+lx*s+lz*c]
    const corners=[P(-w/2,-d/2),P(w/2,-d/2),P(w/2,d/2),P(-w/2,d/2)]
    let u=0
    for(let i=0;i<4;i++){const [ax,az]=corners[i],[bx,bz]=corners[(i+1)%4];wall(ax,az,bx,bz,y,y+h,u,-1,surface);u+=Math.hypot(bx-ax,bz-az)}
    cap([corners],y+h,SURFACE.roof)
  }
  function tank(cx:number,cz:number,y:number,r:number,h:number){
    const n=10, first=vertices.length/floats
    for(let i=0;i<=n;i++){
      const a=i/n*Math.PI*2,x=Math.cos(a),z=Math.sin(a)
      vertex(cx+x*r,y,cz+z*r,x,0,z,a*r,0,SURFACE.tank);vertex(cx+x*r,y+h,cz+z*r,x,0,z,a*r,h,SURFACE.tank)
    }
    for(let i=0;i<n;i++){const a=first+i*2;indices.push(a,a+1,a+3,a,a+3,a+2)}
    const top=vertices.length/floats
    vertex(cx,y+h+.18,cz,0,1,0,0,0,SURFACE.tank)
    for(let i=0;i<=n;i++){const a=i/n*Math.PI*2;vertex(cx+Math.cos(a)*r,y+h,cz+Math.sin(a)*r,Math.cos(a)*.5,.86,Math.sin(a)*.5,0,0,SURFACE.tank)}
    for(let i=0;i<n;i++)indices.push(top,top+2+i,top+1+i)
  }

  for(const b of buildings){
    const fh=floorHeight(b), g=groundHeight(b)
    // Packed for the shader: x = style + 8·shop, y = round(10·ground height) + seed.
    style=b.style+(b.shop?8:0); seed=Math.round(g*10)+hash(b.id,9)*.999
    packed=b.kind*8+fh
    const outlines=[b.ring,...b.holes]
    const flatRoof=b.kind!==KIND.canopy
    const parapet=flatRoof&&b.floors>=2?(b.kind===KIND.tower||b.kind===KIND.office?1.2:.95):0
    let u0=0
    for(const [ringNumber,line] of outlines.entries()){
      const ringArea=line.reduce((s,[x,z],i)=>{const [dx,dz]=line[(i+1)%line.length];return s+x*dz-dx*z},0)
      const sign=(ringArea>=0?1:-1)*(ringNumber===0?1:-1)
      for(let i=0;i<line.length;i++){
        const [ax,az]=line[i],[bx,bz]=line[(i+1)%line.length]
        const len=Math.hypot(bx-ax,bz-az)
        if(len<.1) continue
        if(b.kind===KIND.canopy){ wall(ax,az,bx,bz,b.base,b.height,u0,sign,SURFACE.canopy) }
        else {
          if(g>.01) wall(ax,az,bx,bz,0,g,u0,sign,SURFACE.ground)
          if(b.height-g>.01) wall(ax,az,bx,bz,g,b.height,u0,sign,SURFACE.facade)
          if(parapet){ wall(ax,az,bx,bz,b.height,b.height+parapet,u0,sign,SURFACE.parapet); wall(ax,az,bx,bz,b.height,b.height+parapet,u0,-sign,SURFACE.parapet) }
        }
        u0+=len
      }
    }
    cap(outlines,b.height,b.kind===KIND.canopy?SURFACE.canopy:SURFACE.roof)
    if(b.kind===KIND.canopy) cap(outlines,b.base,SURFACE.canopy,true)
    // Rooftops of Lima: a stair/elevator box and black water tanks on almost every flat roof.
    if(flatRoof && b.floors>=3){
      const xs=b.ring.map(p=>p[0]),zs=b.ring.map(p=>p[1])
      const cx=(Math.min(...xs)+Math.max(...xs))/2,cz=(Math.min(...zs)+Math.max(...zs))/2
      const [p0,p1]=b.ring, yaw=Math.atan2(p1[1]-p0[1],p1[0]-p0[0])
      const fits=(x:number,z:number,r:number)=>[[0,0],[r,0],[-r,0],[0,r],[0,-r]].every(([dx,dz])=>pointInRing([x+dx,z+dz],b.ring))
      const span=Math.min(Math.max(...xs)-Math.min(...xs),Math.max(...zs)-Math.min(...zs))
      if(span>9 && fits(cx,cz,3.2)) box(cx,cz,b.height,3.2+hash(b.id,11)*2,2.7,3.4,yaw,SURFACE.penthouse)
      const tanks=1+Math.floor(hash(b.id,12)*(span>14?4:2))
      for(let k=0;k<tanks;k++){
        const a=yaw+k*1.9+hash(b.id,13)*3, r=span>9?3.6+k*.7:Math.min(1.6,span*.25)
        const x=cx+Math.cos(a)*r, z=cz+Math.sin(a)*r
        if(fits(x,z,1.1)) tank(x,z,b.height+(span>9&&k===0?2.7:0),.62,1.25)
      }
    }
  }

  const attrs=new Float32Array(vertices), idx32=new Uint32Array(indices)
  const enc=(v:Float32Array|Uint32Array,count:number,size:number,mode:string)=>Buffer.from(MeshoptEncoder.encodeGltfBuffer(new Uint8Array(v.buffer as ArrayBuffer),count,size,mode,0))
  const count=attrs.length/floats
  const pos=enc(attrs,count,stride,'ATTRIBUTES'), idx=enc(idx32,idx32.length,4,'TRIANGLES')
  const bin=Buffer.alloc(pad4(pos.length)+pad4(idx.length))
  pos.copy(bin);idx.copy(bin,pad4(pos.length))
  const accessors=[
    {bufferView:0,byteOffset:0,componentType:5126,count,type:'VEC3',min:min.map(Math.fround),max:max.map(Math.fround)},
    {bufferView:0,byteOffset:12,componentType:5126,count,type:'VEC3'},
    {bufferView:0,byteOffset:24,componentType:5126,count,type:'VEC2'},
    {bufferView:0,byteOffset:32,componentType:5126,count,type:'VEC4'},
    {bufferView:1,byteOffset:0,componentType:5125,count:idx32.length,type:'SCALAR'},
  ]
  const gltf={
    asset:{version:'2.0',generator:'Lima Nocturna / Miraflores'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2,_FACADE:3},indices:4,material:0}]}],
    materials:[{name:'fachada',pbrMetallicRoughness:{baseColorFactor:[.8,.78,.74,1],roughnessFactor:.85,metallicFactor:0}}],
    extensionsRequired:[ext],extensionsUsed:[ext],
    buffers:[{byteLength:bin.length},{byteLength:attrs.byteLength+idx32.byteLength,extensions:{[ext]:{fallback:true}}}],
    bufferViews:[
      {buffer:1,byteOffset:0,byteLength:attrs.byteLength,byteStride:stride,target:34962,extensions:{[ext]:{buffer:0,byteOffset:0,byteLength:pos.length,byteStride:stride,count,mode:'ATTRIBUTES'}}},
      {buffer:1,byteOffset:attrs.byteLength,byteLength:idx32.byteLength,target:34963,extensions:{[ext]:{buffer:0,byteOffset:pad4(pos.length),byteLength:idx.length,byteStride:4,count:idx32.length,mode:'TRIANGLES'}}},
    ],accessors,
  }
  const json=Buffer.from(JSON.stringify(gltf))
  const jsonLen=pad4(json.length), out=Buffer.alloc(12+8+jsonLen+8+bin.length)
  out.write('glTF');out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);out.writeUInt32LE(jsonLen,12);out.write('JSON',16)
  out.fill(0x20,20,20+jsonLen);json.copy(out,20)
  out.writeUInt32LE(bin.length,jsonLen+20);out.write('BIN\0',jsonLen+24);bin.copy(out,jsonLen+28)
  return out
}

/** Minimum-area oriented rectangle of a footprint: [cx, cz, width, depth, yaw]. */
export function orientedBox(ring:Point[]) {
  let best=[0,0,0,0,0], bestArea=Infinity
  for(let i=0;i<ring.length;i++){
    const [ax,az]=ring[i],[bx,bz]=ring[(i+1)%ring.length]
    const yaw=Math.atan2(bz-az,bx-ax),c=Math.cos(yaw),s=Math.sin(yaw)
    let u0=Infinity,u1=-Infinity,v0=Infinity,v1=-Infinity
    for(const [x,z] of ring){const u=x*c+z*s,v=-x*s+z*c;u0=Math.min(u0,u);u1=Math.max(u1,u);v0=Math.min(v0,v);v1=Math.max(v1,v)}
    const a=(u1-u0)*(v1-v0)
    if(a<bestArea){bestArea=a;const um=(u0+u1)/2,vm=(v0+v1)/2;best=[um*c-vm*s,um*s+vm*c,u1-u0,v1-v0,yaw]}
  }
  return best
}
