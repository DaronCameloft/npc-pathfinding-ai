import earcut from 'earcut'
import { MeshoptEncoder } from 'meshoptimizer/encoder'
import type { Building } from './city-data.ts'
import type { Point } from '../src/world/geography.ts'

const ext='EXT_meshopt_compression'
const stride=32
const pad4=(size:number)=>(size+3)&~3

/** A chunk is one glTF mesh. Every material shares the interleaved vertex buffer. */
export async function buildingChunk(buildings:Building[]) {
  await MeshoptEncoder.ready
  const vertices:number[]=[], groups:number[][]=Array.from({length:10},()=>[])
  const min=[Infinity,Infinity,Infinity], max=[-Infinity,-Infinity,-Infinity]
  function vertex(x:number,y:number,z:number,nx:number,ny:number,nz:number,u:number,v:number){
    const idx=vertices.length/8
    vertices.push(x,y,z,nx,ny,nz,u,v)
    for (const [i,n] of [x,y,z].entries()){min[i]=Math.min(min[i],n);max[i]=Math.max(max[i],n)}
    return idx
  }
  for(const b of buildings){
    const outlines=[b.ring,...b.holes]
    for(const [ringNumber,line] of outlines.entries()){
      const area=line.reduce((s,[x,z],i)=>{const [dx,dz]=line[(i+1)%line.length];return s+x*dz-dx*z},0)
      const sign=(area>=0?1:-1)*(ringNumber===0?1:-1)
      for(let i=0;i<line.length;i++){
        const [ax,az]=line[i],[bx,bz]=line[(i+1)%line.length]
        const dx=bx-ax,dz=bz-az,len=Math.hypot(dx,dz)
        if(len<.1) continue
        const nx=dz/len*sign,nz=-dx/len*sign
        const shopHeight=Math.min(b.height,3.1)
        for(const [lo,hi,mat] of [[0,shopHeight,8],[shopHeight,b.height,b.style]]){
          if(hi-lo<.01) continue
          const u=Math.max(1,Math.round(len/(mat===8?4:3.5))),v=Math.max(1,Math.round((hi-lo)/3.1))
          const a=vertex(ax,lo,az,nx,0,nz,0,v)
          vertex(ax,hi,az,nx,0,nz,0,0);vertex(bx,hi,bz,nx,0,nz,u,0);vertex(bx,lo,bz,nx,0,nz,u,v)
          if(sign>0) groups[mat].push(a,a+1,a+2,a,a+2,a+3)
          else groups[mat].push(a,a+2,a+1,a,a+3,a+2)
        }
      }
    }
    const flat:Point[]=[],holes:number[]=[]
    for(const ring of outlines){if(flat.length) holes.push(flat.length);flat.push(...ring)}
    const first=vertices.length/8
    for(const [x,z] of flat) vertex(x,b.height,z,0,1,0,x*.15,z*.15)
    const roof=earcut(flat.flat(),holes,2)
    for(let i=0;i<roof.length;i+=3) groups[9].push(first+roof[i],first+roof[i+2],first+roof[i+1])
  }

  const attrs=new Float32Array(vertices), indices=new Uint32Array(groups.flat())
  const enc=(v:Float32Array|Uint32Array,count:number,size:number,mode:string)=>Buffer.from(MeshoptEncoder.encodeGltfBuffer(new Uint8Array(v.buffer as ArrayBuffer),count,size,mode,0))
  const pos=enc(attrs,attrs.length/8,stride,'ATTRIBUTES'), idx=enc(indices,indices.length,4,'TRIANGLES')
  const bin=Buffer.alloc(pad4(pos.length)+pad4(idx.length))
  pos.copy(bin);idx.copy(bin,pad4(pos.length))
  const accessorBase=[
    {bufferView:0,byteOffset:0,componentType:5126,count:attrs.length/8,type:'VEC3',min:min.map(Math.fround),max:max.map(Math.fround)},
    {bufferView:0,byteOffset:12,componentType:5126,count:attrs.length/8,type:'VEC3'},
    {bufferView:0,byteOffset:24,componentType:5126,count:attrs.length/8,type:'VEC2'},
  ]
  const used=groups.map((g,i)=>({g,i})).filter(e=>e.g.length>0)
  let offset=0
  const accessors=[...accessorBase,...used.map(({g})=>{
    const value={bufferView:1,byteOffset:offset,componentType:5125,count:g.length,type:'SCALAR'}
    offset+=g.length*4
    return value
  })]
  const names=Array.from({length:9},(_,i)=>i===8?'vitrina':'fachada-'+i)
  const gltf={
    asset:{version:'2.0',generator:'Lima Nocturna / Miraflores'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:used.map(({i},j)=>({attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2},indices:j+3,material:i}))}],
    samplers:[{magFilter:9729,minFilter:9987,wrapS:10497,wrapT:10497}],images:names.map(n=>({uri:n+'.png'})),
    textures:names.map((_,i)=>({sampler:0,source:i})),
    materials:[...names.map((name,i)=>({name,pbrMetallicRoughness:{baseColorTexture:{index:i},roughnessFactor:i===8?.34:.77,metallicFactor:i===8?.18:.06}})),{name:'azotea',pbrMetallicRoughness:{baseColorFactor:[.40,.35,.29,1],roughnessFactor:.92,metallicFactor:0}}],
    extensionsRequired:[ext],extensionsUsed:[ext],
    buffers:[{byteLength:bin.length},{byteLength:attrs.byteLength+indices.byteLength,extensions:{[ext]:{fallback:true}}}],
    bufferViews:[
      {buffer:1,byteOffset:0,byteLength:attrs.byteLength,byteStride:stride,target:34962,extensions:{[ext]:{buffer:0,byteOffset:0,byteLength:pos.length,byteStride:stride,count:attrs.length/8,mode:'ATTRIBUTES'}}},
      {buffer:1,byteOffset:attrs.byteLength,byteLength:indices.byteLength,target:34963,extensions:{[ext]:{buffer:0,byteOffset:pad4(pos.length),byteLength:idx.length,byteStride:4,count:indices.length,mode:'TRIANGLES'}}},
    ],accessors,
  }
  const json=Buffer.from(JSON.stringify(gltf))
  const jsonLen=pad4(json.length), out=Buffer.alloc(12+8+jsonLen+8+bin.length)
  out.write('glTF');out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);out.writeUInt32LE(jsonLen,12);out.write('JSON',16)
  out.fill(0x20,20,20+jsonLen);json.copy(out,20)
  out.writeUInt32LE(bin.length,jsonLen+20);out.write('BIN\0',jsonLen+24);bin.copy(out,jsonLen+28)
  return out
}
