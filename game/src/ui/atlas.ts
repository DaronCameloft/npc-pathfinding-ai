import { type Point } from '../world/geography'
import type { CityIndex } from '../world/city-index'
export function drawAtlas(canvas:HTMLCanvasElement,index:CityIndex,point:Point) {
  const ctx=canvas.getContext('2d')
  if (!ctx) return
  const {width:w,height:h}=canvas
  const scale=.68
  ctx.fillStyle='#21382e';ctx.fillRect(0,0,w,h)
  ctx.save(); ctx.translate(w/2,h/2);ctx.scale(scale,scale);ctx.translate(-point[0],-point[1])
  const draw=(p:Point[])=>{ctx.beginPath();p.forEach(([x,z],i)=>i?ctx.lineTo(x,z):ctx.moveTo(x,z))}
  ctx.fillStyle='#516943'
  for(const park of index.parks){draw(park);ctx.fill()}
  for(const road of index.roads){ctx.strokeStyle=road.drive?'#9c9f7e':'#788d69';ctx.lineWidth=road.drive?2:1;draw(road.points);ctx.stroke()}
  ctx.restore();ctx.fillStyle='#f4e7c3';ctx.beginPath();ctx.arc(w/2,h/2,7,0,Math.PI*2);ctx.fill();ctx.strokeStyle='#e4a45f';ctx.lineWidth=2;ctx.beginPath();ctx.arc(w/2,h/2,15,0,Math.PI*2);ctx.stroke()
}
