import {BufferGeometry,Float32BufferAttribute} from 'three';

/** One continuous, open fabric sheet. Unit width/height/depth; instanced at the
 * existing windows. Analytic pleat normals avoid hundreds of capped cylinders. */
export function resortCurtain(reduced=false){
 const folds=reduced?16:48,segments=folds*4,p:number[]=[],n:number[]=[],uv:number[]=[],indices:number[]=[];
 for(let x=0;x<=segments;x++){
  const u=x/segments,phase=u*folds*Math.PI*2,z=Math.cos(phase)*.5;
  // Instanced normal-matrix scaling converts this unit derivative to metres.
  const slope=-Math.sin(phase)*.5*folds*Math.PI*2,len=Math.hypot(slope,1);
  for(const y of[-.5,.5]){p.push(u-.5,y,z);n.push(-slope/len,0,1/len);uv.push(u,y+.5);}
  if(x<segments){const a=x*2;indices.push(a,a+2,a+1,a+1,a+2,a+3);}
 }
 return new BufferGeometry().setAttribute('position',new Float32BufferAttribute(p,3))
  .setAttribute('normal',new Float32BufferAttribute(n,3)).setAttribute('uv',new Float32BufferAttribute(uv,2)).setIndex(indices);
}
