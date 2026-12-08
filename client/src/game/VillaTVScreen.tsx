import {useEffect,useRef} from 'react';
import { useFrame,useThree } from '@react-three/fiber';
import {NoBlending} from 'three';
import type {Mesh} from 'three';
import { useUI } from './store';
import { local } from './state';
import { nearTVRemote,tvMenuObscuresPicture, tvRoomVisible } from './tvAccess';
import {clearKeys} from './input';
import { tvProjection } from './villaTVProjection';
import { RESORT_TV_SCREEN } from '@afterlife/shared';
import type { TVScreen } from '@afterlife/shared';

/** Position the persistent DOM player without moving/recreating its iframe. */
export function VillaTVScreen({screen=RESORT_TV_SCREEN}:{screen?:TVScreen}) {
  const depth=useRef<Mesh>(null),canvas=useThree(s=>s.gl.domElement);
  useEffect(()=>()=>{delete canvas.dataset.tvDepth;},[canvas]);
  const cutout=(visible:boolean)=>{
    if(depth.current)depth.current.visible=visible;
    if(visible){if(canvas.dataset.tvDepth!=='media')canvas.dataset.tvDepth='media';}
    else if(canvas.dataset.tvDepth)delete canvas.dataset.tvDepth;
  };
  useFrame(({camera,size})=>{
    const ui=useUI.getState(),surface=document.getElementById('villa-tv-surface');
    if(!surface||ui.showVillaTV){cutout(false);return;}
    const projection=!tvMenuObscuresPicture(ui)&&tvRoomVisible(ui.zone,local.rx,local.rz,camera.position.x,camera.position.z)
      ?tvProjection(camera,size.width,size.height,screen):undefined;
    cutout(!!projection);
    if(projection && (surface.dataset.mode!=='wall'||surface.dataset.projection!==projection)){
      surface.dataset.mode='wall';
      surface.dataset.projection=projection;
      surface.inert=false;surface.removeAttribute('aria-hidden');
      const style=`left:0;top:0;right:auto;bottom:auto;width:960px;height:540px;transform-origin:0 0;transform:${projection};`;
      surface.style.cssText=style;
    }else if(!projection && surface.dataset.mode!=='parked'){
      surface.dataset.mode='parked';delete surface.dataset.projection;surface.removeAttribute('style');
      surface.inert=true;surface.setAttribute('aria-hidden','true');
    }
  });
  return <mesh ref={depth} name="media-tv-depth-window" visible={false}
    position={[screen.x+Math.sin(screen.ry)*.001,screen.y,screen.z+Math.cos(screen.ry)*.001]} rotation-y={screen.ry}
    onClick={event=>{if(event.delta>6)return;const ui=useUI.getState();if(nearTVRemote(ui.zone,local.rx,local.rz)){event.stopPropagation();clearKeys();ui.set({showVillaTV:true});}}}>
    <planeGeometry args={[screen.width,screen.height]}/>
    {/* Browser media stays behind the canvas. Zero-alpha pixels expose it only
        where the physical screen passes normal scene depth testing. */}
    <meshBasicMaterial color="black" transparent opacity={0} blending={NoBlending} depthWrite toneMapped={false}/>
  </mesh>;
}
