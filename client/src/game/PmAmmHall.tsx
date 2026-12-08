import { useEffect, useMemo } from 'react';
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PM_AMM_HALL as H, PM_AMM_WALLS, PM_AMM_FITTINGS } from '@afterlife/shared';
import { MarketsBoard } from './MarketsBoard';

type Finish = 'shell' | 'floor' | 'brass' | 'green' | 'glass' | 'light';

/** Fixed architecture is merged by finish; no extra dynamic lights or downloaded assets. */
function architecture() {
  const parts: Record<Finish, T.BufferGeometry[]> = { shell: [], floor: [], brass: [], green: [], glass: [], light: [] };
  const box = (f: Finish, x: number, y: number, z: number, w: number, h: number, d: number) => {
    const g = new T.BoxGeometry(w,h,d).toNonIndexed(); g.translate(x,y,z); parts[f].push(g);
  };
  box('shell',0,-.18,H.cz,36,.36,21);
  box('floor',0,.015,H.cz,35.6,.03,20.6);
  // A flush approach joins the north terrace behind the infinity pool to the entrance.
  box('floor',0,-.005,-65,44,.02,8);
  for(const x of [-21,21]) box('brass',x,.018,-65,.07,.018,8);
  for(const b of PM_AMM_WALLS) {
    const x=(b.minX+b.maxX)/2,z=(b.minZ+b.maxZ)/2,w=b.maxX-b.minX,d=b.maxZ-b.minZ;
    box('shell',x,H.height/2,z,w,H.height,d);
    box('brass',x,.25,z,w+.025,.08,d+.025);
    box('brass',x,H.height-.3,z,w+.025,.08,d+.025);
  }
  // Dark green inset panels and brass fins give this hall its own facade.
  for(const side of [-1,1]) {
    box('green',side*11,2.8,-68.95,12,4.7,.08);
    for(const x of [6,9,12,15]) box('brass',side*x,2.8,-68.85,.035,4.7,.06);
    // Side-wall glass panels are backed by the solid shared wall.
    for(const z of [-74,-80,-86]) {
      box('glass',side*17.52,3.5,z,.05,3.9,4.5);
      for(const dz of [-2.3,2.3]) box('brass',side*17.45,3.5,z+dz,.08,4,.06);
    }
    box('light',side*4.04,2.7,-68.8,.06,5.4,.08);
  }
  box('shell',0,6.7,H.cz,38,.4,23);
  box('brass',0,6.95,H.cz,37,.1,22);
  box('shell',0,5.95,-68.95,8,1.1,.3);
  for(const z of [-68.1,-90.9]) box('light',0,6.48,z,37.8,.06,.08);
  for(const x of [-18.9,18.9]) box('light',x,6.48,H.cz,.08,.06,23);
  for(const z of [-74,-80,-86]) box('light',0,6.45,z,26,.035,.1);
  // Floor lines lead through the entrance to the screen, leaving a clear central aisle.
  for(const x of [-4,4]) box('brass',x,.038,H.cz,.055,.014,20);
  for(const z of [-72,-76,-80,-84,-88]) box('green',0,.034,z,35.4,.008,.025);
  for(const b of PM_AMM_FITTINGS) {
    const x=(b.minX+b.maxX)/2,z=(b.minZ+b.maxZ)/2,w=b.maxX-b.minX,d=b.maxZ-b.minZ;
    box('green',x,.48,z,w,.96,d);
    box('brass',x,1,z,w+.12,.08,d+.12);
  }
  return Object.entries(parts).map(([finish,gs]) => {
    const geometry=mergeGeometries(gs)!; gs.forEach(g=>g.dispose());
    return {finish:finish as Finish,geometry};
  });
}

function sign(title: string, subtitle: string) {
  const c=Object.assign(document.createElement('canvas'),{width:2048,height:256});
  const g=c.getContext('2d')!;
  g.fillStyle='#0e302a';g.fillRect(0,0,c.width,c.height);
  g.strokeStyle='#d8bd81';g.lineWidth=5;g.strokeRect(12,12,c.width-24,c.height-24);
  g.textAlign='center';g.textBaseline='middle';g.fillStyle='#f2dba4';g.font='600 92px Georgia, serif';g.fillText(title,1024,101);
  g.fillStyle='#d6e7df';g.font='36px system-ui, sans-serif';g.fillText(subtitle,1024,193);
  const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;return t;
}

function Sign({title,subtitle,at,width=13,height=1.625}:{title:string;subtitle:string;at:[number,number,number];width?:number;height?:number}) {
  const texture=useMemo(()=>sign(title,subtitle),[title,subtitle]);
  useEffect(()=>()=>texture.dispose(),[texture]);
  return <mesh position={at}><planeGeometry args={[width,height]}/><meshBasicMaterial map={texture} toneMapped={false}/></mesh>;
}

export function PmAmmHall() {
  const meshes=useMemo(architecture,[]);
  const materials=useMemo<Record<Finish,T.Material>>(()=>({
    shell:new T.MeshStandardMaterial({color:'#182c2b',roughness:.55}),
    floor:new T.MeshStandardMaterial({color:'#c3b69b',roughness:.65}),
    brass:new T.MeshStandardMaterial({color:'#d5b979',metalness:.65,roughness:.35}),
    green:new T.MeshStandardMaterial({color:'#123d35',roughness:.55}),
    glass:new T.MeshStandardMaterial({color:'#32655d',metalness:.3,roughness:.22}),
    light:new T.MeshBasicMaterial({color:'#b7efd0',toneMapped:false}),
  }),[]);
  useEffect(()=>()=>{meshes.forEach(m=>m.geometry.dispose());Object.values(materials).forEach(m=>m.dispose());},[meshes,materials]);
  return <group name="pm-AMM Hall">
    {meshes.map(m=><mesh key={m.finish} geometry={m.geometry} material={materials[m.finish]} receiveShadow={m.finish==='floor'}/>)}
    <Sign title="pm-AMM HALL" subtitle="FRIENDS' MARKETS · SOLANA DEVNET · TEST MONEY" at={[0,5.9,-68.7]} width={17} height={2.125}/>
    <Sign title="CREATE · TRADE" subtitle="YES / NO · Test USDC" at={[-11.7,3.6,-89.45]} width={9} height={1.6}/>
    <Sign title="RESOLVE · VOTE" subtitle="Friends’ questions · Press G" at={[11.7,3.6,-89.45]} width={9} height={1.6}/>
    <MarketsBoard/>
  </group>;
}
