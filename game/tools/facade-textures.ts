import { deflateSync } from 'node:zlib'
import { writeFile } from 'node:fs/promises'
import { cityDir } from './city-data.ts'

type RGB = [number,number,number]
const walls:RGB[]=[[207,195,169],[181,110,92],[167,180,186],[222,208,178],[171,164,148],[151,181,176],[187,167,161],[175,184,192]]
const glass:RGB[]=[[53,82,90],[49,70,78],[45,85,100],[79,98,96],[66,83,88],[63,95,102],[69,82,82],[55,86,101]]

function chunk(tag:string,bytes:Buffer){
  const body=Buffer.concat([Buffer.from(tag),bytes])
  let crc=0xffffffff
  for(const byte of body){
    crc^=byte
    for(let bit=0;bit<8;bit++) crc=(crc>>>1)^((crc&1)?0xedb88320:0)
  }
  const len=Buffer.alloc(4),sum=Buffer.alloc(4)
  len.writeUInt32BE(bytes.length);sum.writeUInt32BE((crc^0xffffffff)>>>0)
  return Buffer.concat([len,body,sum])
}
function png(width:number,height:number,pixel:(x:number,y:number)=>RGB) {
  const data=Buffer.alloc((width*3+1)*height)
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const clr=pixel(x,y), offset=y*(width*3+1)+1+x*3
    for(let k=0;k<3;k++) data[offset+k]=Math.max(0,Math.min(255,Math.round(clr[k])))
  }
  const header=Buffer.alloc(13)
  header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(data)),chunk('IEND',Buffer.alloc(0))])
}
function scaled(color:RGB,scale:number):RGB { return [color[0]*scale,color[1]*scale,color[2]*scale] }

export async function writeTextures() {
  for(let style=0;style<9;style++) {
    const base=walls[style%8], pane=glass[style%8], store=style===8
    const continuous=style===2||style===7
    const bytes=png(128,128,(x,y)=>{
      const fx=x/128,fy=y/128
      const side=store?.04:continuous?.035:.15
      const top=store?.21:continuous?.08:.18, bottom=store?.94:continuous?.93:.76
      const noise=1+(Math.sin(x*53.1+y*37.5)*.018)
      if(fy<.043) return scaled(base,.72*noise)
      if(fy>.965) return scaled(base,.85*noise)
      if(fx<side||fx>1-side||fy<top||fy>bottom){
        if(!continuous&&fy>bottom&&fy<bottom+.045&&fx>side-.035&&fx<1-side+.035) return scaled(base,1.13)
        if(store && fy>.10&&fy<.18) return [79,108,102]
        return scaled(base,noise)
      }
      if(fx<side+.02||fx>1-side-.02||fy<top+.025||fy>bottom-.023||Math.abs(fx-.5)<.012) return scaled(pane,.51)
      if(store&&Math.abs(fy-.47)<.008) return [165,170,155]
      const reflection=.80+(1-fy)*.43+((fx+fy*.70)%1>.57?.13:0)
      if(!continuous&&!store&&style%3===0&&fy>.63){
        if(fy<.65||Math.floor(fx*64)%6===0) return [80,83,77]
      }
      return scaled(pane,reflection)
    })
    await writeFile(new URL((store?'vitrina':'fachada-'+style)+'.png',cityDir),bytes)
  }
}
