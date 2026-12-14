import * as T from 'three';
import { pavement, parks, type Strip } from './district.js';

function paving(name:string){
  const loader=new T.TextureLoader();
  function texture(suffix:string){
    const map=loader.load('/assets/aftergrowth/'+name+'-'+suffix+'.webp');
    if(suffix==='color')map.colorSpace=T.SRGBColorSpace;
    map.wrapS=map.wrapT=T.RepeatWrapping;
    map.anisotropy=8;
    return map;
  }
  return new T.MeshStandardMaterial({
    map:texture('color'),normalMap:texture('normal'),normalScale:new T.Vector2(.72,.72),
    roughness:.79,vertexColors:true
  });
}

export function createPavement(scene:T.Scene,random:()=>number){
  const plane=new T.BoxGeometry(1,1,1).toNonIndexed();
  function batch(material:T.Material){
    const points:number[]=[],normals:number[]=[],uv:number[]=[],colors:number[]=[];
    function block(x:number,y:number,z:number,w:number,h:number,d:number,col:number,factor=1){
      const c=new T.Color(col).multiplyScalar(factor);
      const {position:p,normal:n}=plane.attributes;
      for(let i=0;i<p!.count;i++){
        const px=x+w*p!.getX(i),py=y+h*p!.getY(i),pz=z+d*p!.getZ(i);
        points.push(px,py,pz);
        const u=n!.getX(i),v=n!.getY(i),b=n!.getZ(i);
        normals.push(u,v,b);
        uv.push((u?pz:px)/3.25,(v?pz:py)/3.25);
        colors.push(c.r,c.g,c.b);
      }
    }
    function mount(){
      const geo=new T.BufferGeometry();
      for(const [name,data] of Object.entries({position:points,normal:normals,uv,color:colors})){
        geo.setAttribute(name,new T.Float32BufferAttribute(data,name==='uv'?2:3));
      }
      const mesh=new T.Mesh(geo,material);
      mesh.receiveShadow=true;
      scene.add(mesh);
    }
    return {block,mount};
  }
  const concrete=batch(paving('concrete_pavement')),moss=batch(paving('mossy_cobblestone'));
  const paint=batch(new T.MeshStandardMaterial({vertexColors:true,roughness:.83}));
  const iron=0x222f2d,ochre=0xc58431;
  function strip([x,z,w,d]:Strip){
    const horizontal=w>d;
    const length=Math.max(w,d),width=Math.min(w,d),n=Math.ceil(length/1.62),tile=length/n;
    const part=(u:number,v:number,y:number,a:number,b:number,h:number,col:number,join=false)=>{
      const batch=join?paint:concrete;
      batch.block(x+(horizontal?u:v),y,z+(horizontal?v:u),horizontal?a:b,h,horizontal?b:a,col);
    };
    part(length/2,width/2,.023,length,width,.085,iron,true);
    for(let i=0;i<n;i++){
      const mid=(i+.5)*tile;
      const chipped=random()<.085;
      const top=chipped?.071:.109+.005*random();
      part(mid,width/2,top/2,tile-.012,width-.38,top,chipped?0xb8b19b:0xeee5d3);
      for(const side of [.1,width-.1]){
        for(let j=0;j<2;j++){
          const a=mid+(j-.5)*tile*.5;
          const edge=.12-.04*Number(random()<.06);
          part(a,side,.5*edge,tile*.5-.014,.175,edge,random()<.27?0x948e77:0xddd9bf);
          if(i%5===1||i%5===2){
            part(a,side,edge+.002,tile*.5-.05,.09,.004,random()<.6?ochre:0x795a2c,true);
          }
        }
      }
      if(i%9===4){
        for(let j=0;j<10;j++)part(mid+(j-5)*.047,.36,top+.002,.025,.185,.005,iron,true);
      }
    }
  }
  for(const p of pavement)strip(p);
  for(const [x,z,w,d] of parks){
    moss.block(x+w/2,.014,z+d/2,1.66,.083,d,0xc2c3a2);
    moss.block(x+w/2,.01,z+d/2,w,.08,1.66,0xc2c3a2);
    for(const sx of [-1,1])for(const sz of [-1,1]){
      const u=x+w/2+sx*(w/2-.26),v=z+d/2+sz*(d/2-.26);
      concrete.block(u,.1,v,.5,.27,.5,0xafa48b);
      paint.block(u,.53,v,.12,.63,.12,iron);
      paint.block(u,.79,v,.165,.08,.165,0xfcd888);
    }
  }
  concrete.mount();moss.mount();paint.mount();plane.dispose();
}
