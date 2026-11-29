import { CanvasTexture, Color, ConeGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, TorusGeometry, Vector3 } from 'three/webgpu'
import { box, cylinder, cone, round, StreetShapes } from './geometry'
import { POI, type Point } from './geography'
import type { CityIndex } from './city-index'

const cream='#f2d6a5', trim='#fff0d3', stone='#c4a784', ink='#28404b', bronze='#697f72'
const plain=new MeshStandardMaterial({color:0xffffff,roughness:.82})
const lamp=new MeshStandardMaterial({color:'#fff2cf',emissive:'#ffba6b',roughness:.32})
const metal=new MeshStandardMaterial({color:'#ffffff',roughness:.53,metalness:.26})
const glass=new MeshStandardMaterial({color:'#ffffff',roughness:.24,metalness:.34})
const bellRoof=new ConeGeometry(1,1,4)
const arch=new TorusGeometry(1,.11,8,28,Math.PI)
const fullRing=new TorusGeometry(1,.12,8,40)
const canopy = new ConeGeometry(1,1,12)
const treeColors=['#527347','#557941','#486a49','#617948','#456743','#72844c']

function plaque(parent:Group,words:string,base:string,color:string,x:number,y:number,z:number,width:number,yaw=0) {
  const c=document.createElement('canvas')
  c.width=768;c.height=128
  const ctx=c.getContext('2d')!
  ctx.fillStyle=base;ctx.fillRect(0,0,c.width,c.height)
  ctx.strokeStyle=color;ctx.lineWidth=2;ctx.strokeRect(10,10,748,108)
  ctx.fillStyle=color;ctx.font='bold 54px Georgia';ctx.textAlign='center';ctx.textBaseline='middle'
  ctx.fillText(words,384,63,716)
  const texture=new CanvasTexture(c);texture.colorSpace=SRGBColorSpace
  const m=new Mesh(new PlaneGeometry(width,width/6),new MeshBasicMaterial({map:texture,side:DoubleSide}))
  m.position.set(x,y,z);m.rotation.y=yaw;parent.add(m)
}

export function buildLandmarks(index:CityIndex, edge:(x:number)=>number) {
  const group=new Group(), shapes=new StreetShapes(), catGroups:Group[]=[]
  const B=(x:number,y:number,z:number,w:number,h:number,d:number,c:string,yaw=0)=>shapes.put(box,plain,x,y,z,w,h,d,c,yaw)
  const C=(x:number,y:number,z:number,r:number,h:number,c:string)=>shapes.put(cylinder,plain,x,y,z,r,h,r,c)
  const S=(x:number,y:number,z:number,w:number,h:number,d:number,c:string)=>shapes.put(round,plain,x,y,z,w,h,d,c)
  function bench(x:number,z:number,yaw=0) {
    for(const y of [.47,.9,1.08])shapes.put(box,plain,x,y,z+(y>.5?.23:0),2.5,.14,y===.47?.62:.13,'#9b6c46',yaw)
    for(const j of [-.87,.87])B(x+Math.cos(yaw)*j,.26,z-Math.sin(yaw)*j,.13,.52,.57,bronze,yaw)
  }
  const lamps:Point[]=[]
  function lantern(x:number,z:number,modern=false) {
    lamps.push([x,z])
    C(x,.12,z,.39,.24,ink);C(x,2.15,z,.09,4.2,ink);C(x,4.15,z,.25,.18,bronze)
    shapes.put(cylinder,lamp,x,4.54,z,.31,.61,.31)
    shapes.put(cone,metal,x,4.99,z,.5,.36,.5,modern?'#5b6868':ink)
    C(x,5.22,z,.04,.19,ink)
  }
  function tree(x:number,z:number,id:number) {
    const n=Math.abs(Math.sin(x*125.7+z*51.5)),h=6+n*2.8
    C(x,h*.35,z,.22+n*.13,h*.7,'#756858')
    if(id%9===1) {
      for(let j=0;j<11;j++) {
        const a=j*2.4,r=1.5+.3*Math.sin(j)
        shapes.put(round,plain,x+Math.sin(a)*r,h*.75+.15*Math.cos(a),z+Math.cos(a)*r,.46,.23,2.45,'#577b48',a,0,.22)
        shapes.put(round,plain,x+Math.sin(a)*r*1.85,h*.62,z+Math.cos(a)*r*1.85,.28,.13,1.08,'#657f46',a,0,.7)
      }
    } else for(let j=0;j<6;j++) {
      const a=j*2.4+.3,r=j===0?0:1.45
      shapes.put(round,plain,x+Math.sin(a)*r,h*(j===0?.92:.79)+Math.sin(a)*.44,z+Math.cos(a)*r,2.45+n,1.83+n,2.46+n,treeColors[(id+j)%treeColors.length])
    }
  }
  for(let i=0;i<index.trees.length;i++)tree(...index.trees[i],i)
  for(let i=0;i<index.furniture.length;i++){
    const [x,z]=index.furniture[i]
    if(i%3===0)bench(x,z,i*.8)
    else lantern(x,z,i%3===2)
  }
  for (let i=0;i<index.signals.length;i++){
    const [x,z]=index.signals[i]
    C(x,2.6,z,.09,5.2,'#6e716d')
    B(x+.67,5.1,z,1.5,.12,.12,ink);B(x+1.32,4.62,z,.4,1.1,.38,ink)
    for(let j=0;j<3;j++)S(x+1.32,4.98-j*.34,z+.19,.11,.11,.045,['#df7155','#c6a35d','#75ae92'][j])
  }
  // Detailed cream bell towers and arcaded façade. Local outward normal faces the park.
  const [cx,cz]=POI.iglesia
  const facade=(u:number,y:number,v:number,w:number,h:number,d:number,c:string)=>B(cx-v,y,cz+u,d,h,w,c)
  const oval=(u:number,y:number,v:number,w:number,h:number,d:number,c:string)=>S(cx-v,y,cz+u,d,h,w,c)
  facade(0,6,-10,23,12,24,cream);facade(0,5.6,2,21,11.2,2,trim)
  for(const u of [-11.3,11.3]) {
    for(const [bottom,height,width] of [[0,11.1,5.2],[11.1,4.8,4.8],[15.9,4.9,4.3],[20.8,1,4.7]]) {
      facade(u,bottom+height/2,2,width,height,4.8,cream)
      facade(u,bottom+height-.18,2,width+.52,.36,5.18,trim)
    }
    for(const du of [-1.74,1.74])facade(u+du,17.7,4.43,.41,4.25,.34,trim)
    facade(u,17.3,4.5,1.5,2.35,.13,ink);oval(u,18.48,4.6,.78,.76,.1,ink)
    facade(u,13.0,4.5,1.11,1.6,.13,'#9a8772')
    shapes.put(bellRoof,plain,cx-2,23.6,cz+u,3.55,3.8,3.55,'#a88767',Math.PI*.25)
    facade(u,26.1,2,.12,1.4,.12,'#78654e');facade(u,26.35,2,.75,.12,.12,'#78654e')
  }
  facade(0,12.01,2,15,.72,3,trim)
  for(let k=0;k<8;k++)facade(0,12.6+k*.48,2,14-k*1.6,.5,2,cream)
  for(const u of [-6.3,0,6.3]){
    facade(u,2.3,3.15,3.42,4.6,.2,'#594c41');oval(u,4.68,3.28,1.71,1.7,.12,'#594c41')
    shapes.put(arch,plain,cx-3.55,4.69,cz+u,1.88,1.88,1.65,trim,-Math.PI/2)
    for(const side of [-1.9,1.9])facade(u+side,2.39,3.4,.39,4.78,.65,trim)
    for(const side of [-1,1])facade(u+side*.94,2.1,3.45,.11,3.9,.11,stone)
  }
  oval(0,10,3.2,1.18,1.18,.1,ink)
  shapes.put(fullRing,plain,cx-3.42,10,cz,1.33,1.33,1.2,stone,-Math.PI/2)
  for(let i=0;i<3;i++)facade(0,.12+i*.15,6-i*.8,27-i*.65,.23,5-i*.8,stone)
  // Park rotunda and semicircular audience tiers.
  const [kx,kz]=POI.kennedy
  for(let i=0;i<4;i++) {
    const r=5.5+i*1.14
    for(let k=0;k<23;k++) {
      const a=Math.PI*(.03+.94*k/22)
      B(kx-16+Math.cos(a)*r,.19+i*.21,kz-22+Math.sin(a)*r,1.37,.36+i*.36,1.06,'#b69c84',-a-Math.PI/2)
    }
  }
  C(kx-16,.12,kz-22,5.1,.24,'#d6bf9f')
  for(let i=0;i<10;i++){
    const a=i*.628
    bench(kx+Math.sin(a)*13,kz+Math.cos(a)*13,a)
    if(i%2===0)lantern(kx+Math.sin(a)*16,kz+Math.cos(a)*16)
  }
  plaque(group,'PARQUE KENNEDY','#294b45','#f6e4ba',kx+9,1.57,kz+11,4.8,.35)
  for(const x of [kx+6.8,kx+11.2])B(x,.78,kz+11,.13,1.55,.13,bronze)
  // Striped café awnings, lamps and terraces.
  const shops=['Café Malecón 7','Taller Jacarandá','Bodega La Esquina','Casa Bruma']
  for(let i=0;i<4;i++) {
    const [x,z]=i<2?POI.pizzas:POI.larco
    const px=x+(i%2)*11,pz=z+5.4
    for(let j=0;j<12;j++)shapes.put(box,plain,px-3.8+j*.68,3.0,pz,.68,.13,2.0,j%2?'#ead7ae':'#ac705d',0,0,-.11)
    plaque(group,shops[i],'#344541','#fae7bf',px,3.72,pz-.65,8)
    for(let k=-1;k<=1;k++) {
      const tx=px+k*3.4,tz=pz+2.1
      C(tx,.92,tz,.72,.12,'#a58059');C(tx,.46,tz,.09,.92,ink)
      shapes.put(canopy,plain,tx,2.37,tz,1.38,.53,1.38,'#cf9f77')
      C(tx,1.5,tz,.035,1.9,ink)
      for(const s of [-1,1])B(tx+s*.85,.46,tz,.42,.12,.43,bronze)
    }
  }
  // Stepped adobe archaeology; abstract landscape silhouette with recessed corners.
  const [hx,hz]=POI.huaca
  for(let i=0;i<9;i++) {
    const h=2.16,w=95-i*8,d=54-i*4.7
    B(hx+2*i,i*h+h/2,hz,w,h,d,'#b28d65',.15)
    B(hx+2*i,i*h+h,hz,w+.35,.19,d+.45,'#c19c73',.15)
  }
  const [ax,az]=POI.amor
  for(let j=0;j<42;j++){
    const a=j*.14
    B(ax+Math.cos(a)*10,.57,az+Math.sin(a)*8,1.52,1.12,1.05,['#588789','#d78765','#d8ae70','#809a7a'][j%4],-a-Math.PI/2)
  }
  shapes.put(fullRing,metal,ax,2.8,az,2.36,2.7,2.15,'#ab7757',.45,.48)
  shapes.put(fullRing,metal,ax+1.1,2.9,az+.3,1.63,2.8,1.65,'#78918d',1.4,-.48)
  const mx=POI.centro[0]
  for(let i=0;i<5;i++) {
    const mz=edge(mx)+5+i*7,y=-4-i*6
    B(mx,y,mz,75-i*3,7,13,cream,.1)
    shapes.put(box,glass,mx,y+1,mz+6.5,70-i*3,3.42,.23,'#6e9596',.1)
    B(mx,y+3.7,mz+.7,77-i*3,.61,15,trim,.1)
  }
  const [ox,oz]=POI.ovalo
  C(ox,.16,oz,7.4,.32,stone);C(ox,.34,oz,6.9,.25,'#76915a')
  C(ox,1.6,oz,.74,2.8,cream);S(ox,3.3,oz,1.07,1.07,1.07,bronze)
  for(let x=-1140;x<600;x+=8) {
    const z=edge(x),next=edge(x+8),length=Math.hypot(8,next-z),yaw=-Math.atan2(next-z,8)
    B(x,.7,z-1,.14,1.4,.14,ink)
    for(const y of [.52,1.22])B(x+4,y,(z+next)/2-1,length,.09,.09,bronze,yaw)
  }
  for(let i=0;i<5;i++){
    const cat=new Group(), form=new StreetShapes(), color=['#9b7657','#a1a098','#d0ad78','#e7d9c4','#645d55'][i]
    form.put(round,plain,0,.32,0,.18,.22,.34,color)
    form.put(round,plain,0,.54,.23,.17,.16,.16,color)
    for(const side of [-1,1])form.put(cone,plain,.105*side,.69,.23,.07,.17,.07,color)
    form.put(round,plain,.05,.53,-.32,.055,.25,.07,color,0,0,-.53)
    form.finish(cat);cat.position.set(kx+3.1+i*1.7,.035,kz-2+Math.cos(i)*3.1);cat.rotation.y=i*1.7
    group.add(cat);catGroups.push(cat)
  }
  shapes.finish(group)
  function update(dt:number,camera:Vector3,night:number){
    lamp.emissiveIntensity=.06+night*3.4
    for(const [i,cat] of catGroups.entries()){
      const dx=cat.position.x-camera.x,dz=cat.position.z-camera.z,d=Math.hypot(dx,dz)
      if(d<4 && d>.01){cat.position.x+=dt*1.6*dx/d;cat.position.z+=dt*1.6*dz/d;cat.rotation.y=Math.atan2(dx,dz)}
      else if(d>12){cat.position.x+=(kx+3.1+i*1.7-cat.position.x)*dt*.045;cat.position.z+=(kz-2+Math.cos(i)*3.1-cat.position.z)*dt*.045}
    }
  }
  return {group,lamps,update}
}
