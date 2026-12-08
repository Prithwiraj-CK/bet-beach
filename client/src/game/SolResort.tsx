import {PoolsideBar} from './PoolsideBar';
import { Suspense, useCallback, useEffect, useState, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RESORT_CHAIRS, RESORT_TABLES, RESORT_POOLS, GRAND_SUITE, PERPS_HALL } from '@afterlife/shared';
import { ResortDecor } from './ResortDecor';
import { resortParts } from './resortDesign';
import type { ResortMaterial, ResortPart, ResortShape } from './resortDesign';
import { ResortBatch } from './ResortBatch';
import { DistrictLight } from './DistrictLight';
import { VillaTVScreen } from './VillaTVScreen';
import { PmAmmHall } from './PmAmmHall';
import { PoolRace } from './PoolRace';
import { CallItArena } from './CallItArena';
import { GrandSuite } from './GrandSuite';
import { SafeBoundary } from '../ui/SafeBoundary';
import { RESORT_TV_SCREEN } from '@afterlife/shared';
import {loadResortSurfaces} from './resortSurfaces';
import {resortAccents} from './resortAccents';
import type {Quality} from './graphics';
import {resortCurtain} from './resortCurtain';
import {resortHospitality} from './resortHospitality';
import {resortLuxury} from './resortLuxury';
import {resortGarden} from './resortGarden';
import {resortArchitecture} from './resortArchitecture';
import {deckFinish,poolTileFinish,sandFinish} from './resortReal';
import {ResortGrounding} from './ResortGrounding';
import {resortShine} from './resortShine';
import {ResortTone} from './ResortTone';
import {ResortPlants} from './ResortPlants';
import {buildingTexture,ResortBuilding,ResortShade} from './ResortBuilding';
import {clayRoof} from './resortRoof';
import {limestonePaving,teakDeck,type FloorTier} from './resortFloor';
import {ResortModels} from './ResortModels';
import {ResortFlora} from './ResortFlora';
import {ResortGlow} from './ResortGlow';
import {ResortWarmup} from './ResortWarmup';
import {ResortSky} from './ResortSky';
import {ResortWater} from './resortWater';
import {DistrictRain} from './DistrictRain';
import {RESORT_PAVILIONS} from '@afterlife/shared';
import {applyWind,wind} from './resortFinishes';
import {resortDaylight} from './resortDaylight';

// Base colours; the island palette brightens a few of them.
const entrancePalette:Record<ResortMaterial,string>={soil:'#33261b',stone:'#E9DFC9',teak:'#77523A',green:'#092D29',sand:'#D8C39A',gold:'#C9AD73',ink:'#081311',leaf:'#27634D',linen:'#E8E1CF',blue:'#0B8178',ceramic:'#EDE7D8',glass:'#8ABDB5',velvet:'#234238',lamp:'#ffdeaf',leafLight:'#79A845',coral:'#E8744A',bloom:'#D94F86',shingle:'#77523A',paving:'#E9DFC9',deck:'#77523A',tile:'#0B8178',soffit:'#77523A'};
const islandPalette:Record<ResortMaterial,string>={...entrancePalette,green:'#2A7561',ink:'#222E2C',leaf:'#3C8C48',velvet:'#3A7058',gold:'#D6B56E',shingle:'#ffffff'};
function timber(){const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d')!;g.fillStyle='#b7a18b';g.fillRect(0,0,256,256);let seed=83;
 for(let n=0;n<190;n++){seed=(Math.imul(seed,1664525)+1013904223)|0;const x=(seed>>>0)%256;g.strokeStyle=n%3?'rgba(58,31,16,.13)':'rgba(242,225,201,.15)';g.lineWidth=n%7===0?2:.5;g.beginPath();g.moveTo(x,0);g.bezierCurveTo(x+5,90,x-4,160,x+2,256);g.stroke();}
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(3,1);return t;}
function leafGeometry(){const p:number[]=[],uv:number[]=[],index:number[]=[];
 const quad=(v:number[][])=>{const n=p.length/3;for(const a of v){p.push(...a);uv.push(a[0],a[2]);}index.push(n,n+1,n+2,n,n+2,n+3);};
 for(let i=0;i<14;i++){const t=i/14,z=t*4.8,y=-1.7*t*t,w=.12+Math.sin(t*Math.PI)*1.3;
  quad([[-.025,y,z],[.025,y,z],[.02,y-.16,z+.36],[-.02,y-.16,z+.36]]);
  for(const side of[-1,1])quad([[0,y,z],[side*w*.62,y-.08,z+.22],[side*w,y-.32,z+.62],[side*w*.62,y-.08,z+.35]]);
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(index);g.computeVertexNormals();return g;}
function roofGeometry(){const g=new THREE.BufferGeometry(),p=[-.5,0,-.5,.5,0,-.5,.5,0,.5,-.5,0,.5,-.28,1,0,.28,1,0];g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,1,1,0,1,.22,.5,.78,.5],2));g.setIndex([0,4,5,0,5,1,1,5,2,2,5,4,2,4,3,3,4,0]);g.computeVertexNormals();return g;}
function limestone(){const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d')!;g.fillStyle='#f1eee4';g.fillRect(0,0,256,256);for(let n=0;n<20;n++){g.strokeStyle='rgba(128,117,91,.035)';g.lineWidth=1;g.beginPath();g.moveTo(n*19-40,0);g.bezierCurveTo(n*19+35,80,n*19-35,170,n*19+20,256);g.stroke();}g.strokeStyle='#dad5c7';g.lineWidth=.9;g.strokeRect(0,0,256,256);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(5,5);return t;}
function Beach(){const geometry=useMemo(()=>{const p:number[]=[],uv:number[]=[],indices:number[]=[];for(let i=0;i<=80;i++){const a=i/80*Math.PI*2,c=Math.cos(a),s=Math.sin(a),r=62/Math.max(Math.abs(c),Math.abs(s));for(const k of[0,1,2]){const x=k===0?r*c:(k===1?108:114)*c,z=-4+(k===0?r*s:(k===1?98:104)*s);p.push(x,k===2?-.9:-.035,z);uv.push(x/8,z/8);}}for(let i=0;i<80;i++)for(let k=0;k<2;k++){const a=i*3+k;indices.push(a,a+3,a+1,a+1,a+3,a+4);}const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(indices);g.computeVertexNormals();return g;},[]);useEffect(()=>()=>geometry.dispose(),[geometry]);const material=useMemo(()=>{const m=new THREE.MeshStandardMaterial({color:'#e3d1a9',roughness:.97,side:THREE.DoubleSide});sandFinish(m);return m;},[]);useEffect(()=>()=>material.dispose(),[material]);return <mesh geometry={geometry} material={material} receiveShadow dispose={null}/>;}
/** Twenty faces with rounded normals: soft foliage at very little cost. */
function roundedBud(){const g=new THREE.IcosahedronGeometry(1,0);g.setAttribute('normal',g.getAttribute('position').clone());return g;}
/** Scanned stone, wood and tile; these replace the flat colours. */
function realFinishes(m:Record<ResortMaterial,THREE.MeshStandardMaterial>,tier:FloorTier){
 limestonePaving(m.paving,tier);teakDeck(m.deck,tier);clayRoof(m.shingle,buildingTexture('roof',tier),buildingTexture('roof-normal',tier));deckFinish(m.soffit,'#fff1dc','resort-soffit');poolTileFinish(m.tile);
 m.soffit.emissive.set('#6e4a2a');m.soffit.emissiveIntensity=.5;
}
function Instances({parts,reduced,tier='low'}:{parts:ResortPart[];reduced:boolean;tier?:FloorTier}){
 const {gl,camera,scene}=useThree();
 const [surfaces,setSurfaces]=useState<{owner:object;value:Awaited<ReturnType<typeof loadResortSurfaces>>}|null>(null);
 const resources=useMemo(()=>{
  const wood=timber(),stone=limestone();stone.wrapS=stone.wrapT=THREE.RepeatWrapping;stone.repeat.set(5,5);stone.colorSpace=THREE.SRGBColorSpace;stone.needsUpdate=true;
  const geometries:Record<ResortShape,THREE.BufferGeometry>={box:new THREE.BoxGeometry(1,1,1),round:reduced?new THREE.BoxGeometry(1,1,1):new RoundedBoxGeometry(1,1,1,1,.06),cylinder:new THREE.CylinderGeometry(1,1,1,reduced?8:12),sphere:new THREE.SphereGeometry(1,10,6),cone:new THREE.ConeGeometry(1,1,reduced?8:16),leaf:leafGeometry(),roof:roofGeometry(),drape:resortCurtain(reduced),bud:roundedBud(),ring:new THREE.TorusGeometry(.5,.018,5,reduced?16:24),vase:new THREE.LatheGeometry([[.08,0],[.12,.03],[.16,.12],[.15,.23],[.08,.31],[.06,.4],[.07,.43]].map(([x,y])=>new THREE.Vector2(x,y-.215)),reduced?8:12)};
  const materials=Object.fromEntries(Object.entries(islandPalette).map(([key,color])=>[key,new THREE.MeshStandardMaterial({color,roughness:key==='gold'?.29:key==='glass'?.16:.83,metalness:key==='gold'?.67:0,map:key==='teak'?wood:key==='stone'?stone:null,side:key==='leaf'?THREE.DoubleSide:THREE.FrontSide,transparent:key==='glass',opacity:key==='glass'?.28:1,depthWrite:key!=='glass'})])) as Record<ResortMaterial,THREE.MeshStandardMaterial>;
  materials.stone.onBeforeCompile=shader=>{
   shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vResortWorld;').replace('#include <project_vertex>',`vec4 resortWorld=vec4(transformed,1.);
#ifdef USE_INSTANCING
resortWorld=instanceMatrix*resortWorld;
#endif
vResortWorld=(modelMatrix*resortWorld).xyz;
#include <project_vertex>`);
   shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vResortWorld;').replace('#include <map_fragment>',THREE.ShaderChunk.map_fragment.replaceAll('vMapUv','(vResortWorld.xz*.35)'));
  };
  materials.stone.customProgramCacheKey=()=> 'resort-limestone-metric-uv';
  materials.linen.side=THREE.DoubleSide;
  materials.leaf.roughness=.62;materials.leafLight.roughness=.62;materials.leafLight.side=THREE.DoubleSide;
  materials.glass.roughness=.05;materials.glass.metalness=.55;materials.glass.opacity=.34;
  materials.bloom.roughness=materials.coral.roughness=.65;
  applyWind(materials.leaf);applyWind(materials.leafLight);
  realFinishes(materials,tier);
  materials.ceramic.roughness=.32;
  materials.lamp.color.set('#d9b78d');materials.lamp.emissive.set('#ffce8b');materials.lamp.emissiveIntensity=.35;
  return {geometries,materials,wood,stone};
 },[reduced,tier]);
 const groups=useMemo(()=>{const result=new Map<string,ResortPart[]>();for(const part of parts){const key=part.shape+':'+part.mat;if(!result.has(key))result.set(key,[]);result.get(key)!.push(part);}return result;},[parts]);
 useEffect(()=>{
  let cancelled=false,prepared:Awaited<ReturnType<typeof loadResortSurfaces>>|undefined;
  gl.domElement.dataset.resortSurfaces='loading';
  void loadResortSurfaces(resources.materials,!reduced,import.meta.env.BASE_URL,next=>{applyWind(next.leaf);applyWind(next.leafLight);realFinishes(next,tier);}).then(async next=>{
   prepared=next;
   if(cancelled){next.dispose();return;}
   if(gl instanceof THREE.WebGLRenderer){
    for(const t of next.textures){if(cancelled)return;gl.initTexture(t);await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));}
    const warm=new THREE.Group();
    for(const values of groups.values())warm.add(new THREE.InstancedMesh(resources.geometries[values[0].shape],next.materials[values[0].mat],1));
    await gl.compileAsync(warm,camera,scene);
    for(const mesh of warm.children)(mesh as THREE.InstancedMesh).dispose();
   }
   if(!cancelled){setSurfaces({owner:resources,value:next});gl.domElement.dataset.resortSurfaces='ready';}
  }).catch(()=>{prepared?.dispose();prepared=undefined;if(!cancelled)gl.domElement.dataset.resortSurfaces='fallback';});
  return()=>{cancelled=true;prepared?.dispose();};
 // Imported furniture can remove fallback batches; it does not change material
 // programs. Keep the prepared finish set alive through that placement change.
 },[resources,gl,camera,scene,reduced,tier]);
 useEffect(()=>()=>{Object.values(resources.geometries).forEach(g=>g.dispose());Object.values(resources.materials).forEach(m=>m.dispose());resources.wood.dispose();resources.stone.dispose();},[resources]);
 const active=surfaces?.owner===resources?surfaces.value:resources;
 useFrame(({clock})=>{
  wind.value=clock.elapsedTime;
  active.materials.lamp.emissiveIntensity=.35+resortDaylight.night*2.2;
 });
 return <>{[...groups].map(([key,values])=><ResortBatch key={key} values={values} geometry={resources.geometries[values[0].shape]} material={active.materials[values[0].mat]}/>)}</>;
}
function Contacts(){const ref=useRef<THREE.InstancedMesh>(null);const texture=useMemo(()=>{const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d')!,v=g.createRadialGradient(32,32,1,32,32,32);v.addColorStop(0,'rgba(0,0,0,.20)');v.addColorStop(1,'rgba(0,0,0,0)');g.fillStyle=v;g.fillRect(0,0,64,64);return new THREE.CanvasTexture(c);},[]);const points=useMemo(()=>[...RESORT_CHAIRS.map(s=>({x:s.x,z:s.z,w:1.7,d:s.kind==='lounger'?3.3:1.7,ry:s.ry})),...RESORT_TABLES.map(b=>({x:(b.minX+b.maxX)/2,z:(b.minZ+b.maxZ)/2,w:b.maxX-b.minX+1,d:b.maxZ-b.minZ+1,ry:0}))],[]);useLayoutEffect(()=>{const o=new THREE.Object3D();points.forEach((p,i)=>{o.position.set(p.x,.042,p.z);o.rotation.set(-Math.PI/2,0,p.ry);o.scale.set(p.w,p.d,1);o.updateMatrix();ref.current!.setMatrixAt(i,o.matrix);});ref.current!.instanceMatrix.needsUpdate=true;},[points]);useEffect(()=>()=>texture.dispose(),[texture]);return <instancedMesh ref={ref} args={[undefined,undefined,points.length]}><planeGeometry args={[1,1]}/><meshBasicMaterial map={texture} transparent depthWrite={false}/></instancedMesh>;}
const words=['Bet Beach','THE DEFI ISLAND.','Your capital. Your strategy. Your territory.','RECEPTION','MEMBERS LOUNGE','OCEAN DINING','PREDICTION HALL','LIVE ODDS · JUPITER PREDICTIONS','PERPS ARENA','LIVE PRICES · JUPITER PERPS','LAGOON POOL','INFINITY POOL','BET BEACH','THE TRADING VILLAS','SOLANA ECOSYSTEM','WELCOME TO YOUR TERRITORY'];
function useSignAtlas(){return useMemo(()=>{const c=document.createElement('canvas');c.width=c.height=1024;const g=c.getContext('2d')!;g.fillStyle='#092D29';g.fillRect(0,0,1024,1024);words.forEach((text,i)=>{g.fillStyle=i===0?'#E9DFC9':'#C9AD73';g.font=i===0?'48px Georgia,serif':i===2?'25px Helvetica,Arial,sans-serif':'500 35px Helvetica,Arial,sans-serif';g.textBaseline='middle';g.textAlign='center';g.fillText(text,512,i*64+32,980);});const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.minFilter=THREE.LinearMipmapLinearFilter;return t;},[]);}
function Plaque({atlas,row,at,width,ry=0,flat=false}:{atlas:THREE.Texture;row:number;at:[number,number,number];width:number;ry?:number;flat?:boolean}){
 const geometry=useMemo(()=>{const g=new THREE.PlaneGeometry(width,width/16),uv=g.getAttribute('uv');for(let i=0;i<uv.count;i++)uv.setY(i,(15-row+uv.getY(i))/16);return g;},[row,width]);useEffect(()=>()=>geometry.dispose(),[geometry]);return <mesh geometry={geometry} position={at} rotation={[flat?-Math.PI/2:0,ry,0]}><meshStandardMaterial map={atlas} roughness={.7} /></mesh>;
}
/** True beneath a pavilion roof, where no rain should be drawn. */
const underRoof=(x:number,y:number,z:number)=>RESORT_PAVILIONS.some(p=>y<p.h+1.5&&Math.abs(x-p.x)<p.w/2+1.2&&Math.abs(z-p.z)<p.d/2+1.2);
/** Sky reflections. They add shine only: every preset is lit by the same lights, so
 * choosing a higher one never changes the colour of the day. */
function Reflections({everywhere}:{everywhere:boolean}){
 const texture=useLoader(HDRLoader,import.meta.env.BASE_URL+'scenery/daylight-sky.hdr'),scene=useThree(s=>s.scene);
 const done=useRef(new Map()),undo=useRef<(()=>void)|null>(null),next=useRef(0),settle=useRef(0);
 useEffect(()=>{
  texture.mapping=THREE.EquirectangularReflectionMapping;
  if(!everywhere)return()=>{undo.current?.();undo.current=null;};
  const old=scene.environment,intensity=scene.environmentIntensity;scene.environment=texture;
  return()=>{if(scene.environment===texture){scene.environment=old;scene.environmentIntensity=intensity;}};
 },[texture,scene,everywhere]);
 useFrame(({clock})=>{
  if(clock.elapsedTime<next.current)return;next.current=clock.elapsedTime+1;
  // The picture of the sky is a daytime one, so it fades as the sun goes.
  const strength=.36*(.12+.88*resortDaylight.day)*(1-.5*resortDaylight.dusk);
  if(everywhere){scene.environmentIntensity=strength;return;}
  // Furniture and the bar arrive late; stop searching once they have.
  if(settle.current++<20)undo.current=resortShine(scene,texture,strength,done.current);
  for(const material of done.current.keys())material.envMapIntensity=strength;
 });
 return null;
}
export function SolResort({reduced=false,shadowHz=0,quality}:{reduced?:boolean;shadowHz?:number;quality?:Quality}){
 const level=quality??(reduced?'low':'medium');
 const [decorReady,setDecorReady]=useState(false),onDecorReady=useCallback(()=>setDecorReady(true),[]);
 const parts=useMemo(()=>[...resortParts(decorReady,true),...resortAccents(level),...resortHospitality(reduced,true),...resortLuxury(reduced),...resortGarden(reduced),...resortArchitecture(reduced)],[decorReady,level,reduced]),atlas=useSignAtlas();useEffect(()=>()=>atlas.dispose(),[atlas]);
 return <>
  <color attach="background" args={['#b6d6d6']}/><ResortTone/><DistrictLight shadowHz={shadowHz} mapSize={1536}/><ambientLight color="#fff0d4" intensity={level==='ultra'?.09:.34}/><ResortSky clouds={level!=='low'}/><DistrictRain drops={level==='low'?90:level==='medium'?220:420} clearerStreaks sheltered={underRoof}/>
  {!reduced&&<Suspense fallback={null}><Reflections everywhere={level==='ultra'}/></Suspense>}
  <PoolsideBar reduced={reduced} lamps={level==='ultra'}/><ResortDecor reduced={reduced} onReady={onDecorReady}/><Instances parts={parts} reduced={reduced} tier={level==='ultra'?'high':level}/><VillaTVScreen screen={RESORT_TV_SCREEN}/><SafeBoundary><PmAmmHall/></SafeBoundary><SafeBoundary><PoolRace/></SafeBoundary><SafeBoundary><CallItArena reduced={reduced}/></SafeBoundary><SafeBoundary><GrandSuite reduced={reduced}/></SafeBoundary><Contacts/><ResortGrounding/><ResortModels reduced={reduced} full={level==='ultra'}/>{!reduced&&<ResortFlora full={level==='ultra'}/>}<ResortPlants tier={level==='ultra'?'high':level}/><ResortBuilding tier={level==='ultra'?'high':level}/><ResortShade tier={level==='ultra'?'high':level}/><ResortGlow parts={parts}/><ResortWarmup ready={decorReady}/><Beach/><ResortWater ocean at={[0,-.86,-10]} size={[1600,1600]}/>
  {RESORT_POOLS.map((p,i)=><ResortWater key={i} at={[(p.minX+p.maxX)/2,-.14,(p.minZ+p.maxZ)/2]} size={[p.maxX-p.minX,p.maxZ-p.minZ]}/>)}
  <Plaque atlas={atlas} row={0} at={[-17,4.1,39.72]} width={11}/><Plaque atlas={atlas} row={1} at={[-17,3.25,39.72]} width={7}/><Plaque atlas={atlas} row={2} at={[-17,2.55,39.72]} width={11}/>
  {/* Wayfinding above head height on the reception posts. */}
  <Plaque atlas={atlas} row={10} at={[-25,3.1,18.22]} width={4.2} ry={Math.PI}/><Plaque atlas={atlas} row={4} at={[-25,2.82,18.22]} width={4.2} ry={Math.PI}/>
  <Plaque atlas={atlas} row={11} at={[25,3.1,18.22]} width={4.2} ry={Math.PI}/><Plaque atlas={atlas} row={5} at={[25,2.82,18.22]} width={4.2} ry={Math.PI}/>
  <Plaque atlas={atlas} row={4} at={[-42,4.1,41.55]} width={13}/><Plaque atlas={atlas} row={5} at={[42,4.1,41.55]} width={11}/>
  {/* Over the grand entrance, outside the east wall. */}
  <Plaque atlas={atlas} row={6} at={[GRAND_SUITE.maxX+.2,5.9,GRAND_SUITE.cz]} width={15} ry={Math.PI/2}/>
  <Plaque atlas={atlas} row={7} at={[GRAND_SUITE.maxX+.2,5.05,GRAND_SUITE.cz]} width={11} ry={Math.PI/2}/>
  <Plaque atlas={atlas} row={8} at={[PERPS_HALL.minX-.2,5.9,PERPS_HALL.cz]} width={15} ry={-Math.PI/2}/>
  <Plaque atlas={atlas} row={9} at={[PERPS_HALL.minX-.2,5.05,PERPS_HALL.cz]} width={11} ry={-Math.PI/2}/>
  <Plaque atlas={atlas} row={10} at={[0,.028,5]} width={6} flat/><Plaque atlas={atlas} row={11} at={[0,.028,-42]} width={9} flat/>
  <Plaque atlas={atlas} row={12} at={[0,3.2,54.32]} width={12} ry={Math.PI}/>
 </>;
}
