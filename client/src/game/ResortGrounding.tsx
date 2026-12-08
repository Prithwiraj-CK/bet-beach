import {useEffect,useLayoutEffect,useMemo,useRef} from 'react';
import * as T from 'three';
import {RESORT_PALMS} from '@afterlife/shared';

function soft(){
 const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d')!;
 const v=g.createRadialGradient(32,32,2,32,32,32);
 v.addColorStop(0,'rgba(20,12,6,1)');v.addColorStop(.35,'rgba(20,12,6,.7)');v.addColorStop(1,'rgba(20,12,6,0)');
 g.fillStyle=v;g.fillRect(0,0,64,64);return new T.CanvasTexture(c);
}
interface Patch{x:number;z:number;w:number;d:number;ry:number}
function Patches({patches,opacity}:{patches:Patch[];opacity:number}){
 const ref=useRef<T.InstancedMesh>(null),texture=useMemo(soft,[]);
 useLayoutEffect(()=>{
  const o=new T.Object3D();
  patches.forEach((p,i)=>{o.position.set(p.x,.053,p.z);o.rotation.set(-Math.PI/2,0,p.ry);o.scale.set(p.w,p.d,1);o.updateMatrix();ref.current!.setMatrixAt(i,o.matrix);});
  ref.current!.instanceMatrix.needsUpdate=true;ref.current!.computeBoundingSphere();
 },[patches]);
 useEffect(()=>()=>texture.dispose(),[texture]);
 return <instancedMesh ref={ref} args={[undefined,undefined,patches.length]} renderOrder={1}>
  <planeGeometry args={[1,1]}/><meshBasicMaterial map={texture} transparent opacity={opacity} depthWrite={false} polygonOffset polygonOffsetFactor={-2}/>
 </instancedMesh>;
}

/** Soft darkening round each palm trunk. Walls, columns and furniture are covered by
 * the baked ground shading. */
export function ResortGrounding(){
 const points=useMemo(()=>RESORT_PALMS.map(p=>({x:p.x,z:p.z,w:2.6,d:2.6,ry:0})),[]);
 return <Patches patches={points} opacity={.34}/>;
}
