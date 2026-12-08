import {useEffect,useMemo,useRef} from 'react';
import {useFrame} from '@react-three/fiber';
import * as T from 'three';
import type {ResortPart} from './resortDesign';
import {resortDaylight} from './resortDaylight';

function halo(){
 const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d')!;
 const v=g.createRadialGradient(32,32,0,32,32,32);
 v.addColorStop(0,'rgba(255,230,180,1)');v.addColorStop(.18,'rgba(255,190,110,.55)');v.addColorStop(1,'rgba(255,150,60,0)');
 g.fillStyle=v;g.fillRect(0,0,64,64);
 const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;return t;
}

/** Soft light around the island's lamps after dark: one draw, standing in for
 * full-screen bloom, which this class of machine cannot spare. */
export function ResortGlow({parts}:{parts:ResortPart[]}){
 const points=useRef<T.Points>(null),material=useRef<T.PointsMaterial>(null),texture=useMemo(halo,[]);
 const geometry=useMemo(()=>{
  const lamps=parts.filter(p=>p.mat==='lamp'&&p.shape==='sphere'&&p.at[1]>1.5);
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(lamps.flatMap(p=>p.at),3));g.computeBoundingSphere();return g;
 },[parts]);
 useEffect(()=>()=>geometry.dispose(),[geometry]);
 useEffect(()=>()=>texture.dispose(),[texture]);
 useFrame(()=>{
  const night=resortDaylight.night;
  if(points.current)points.current.visible=night>.04;
  if(material.current)material.current.opacity=night*.8;
 });
 return <points ref={points} geometry={geometry} visible={false} dispose={null}>
  <pointsMaterial ref={material} map={texture} size={.85} sizeAttenuation transparent opacity={0} depthWrite={false} blending={T.AdditiveBlending}/>
 </points>;
}
