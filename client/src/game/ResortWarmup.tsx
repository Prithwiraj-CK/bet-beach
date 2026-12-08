import {useRef} from 'react';
import {useFrame} from '@react-three/fiber';
import type * as T from 'three';

/**
 * Draw every island mesh once, shortly after arrival. Otherwise each part
 * compiles and uploads the first time it comes into view, which stalls a frame
 * exactly while the player is walking toward it.
 */
export function ResortWarmup({ready}:{ready:boolean}){
 const state=useRef({wait:0,step:0,hidden:[] as T.Object3D[],culled:[] as T.Object3D[]});
 useFrame(({scene},dt)=>{
  const s=state.current;
  if(!ready||s.step>1)return;
  if(s.step===0){
   // Late arrivals (planting, bar, furniture) need a moment to mount.
   s.wait+=Math.min(dt,.1);if(s.wait<2.5)return;
   scene.traverse(o=>{
    if(!(o as T.Mesh).isMesh)return;
    if(!o.visible){s.hidden.push(o);o.visible=true;}
    if(o.frustumCulled){s.culled.push(o);o.frustumCulled=false;}
   });
   s.step=1;return;
  }
  for(const o of s.hidden)o.visible=false;
  for(const o of s.culled)o.frustumCulled=true;
  s.hidden=[];s.culled=[];s.step=2;
 },-.5);
 return null;
}
