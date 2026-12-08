import {useCallback,useEffect,useMemo} from 'react';
import * as T from 'three';
import {RESORT_COLUMNS,RESORT_PAVILIONS} from '@afterlife/shared';
import manifest from '../../public/resort/building/manifest.json';
import {columnGeometry,roofTrim,trimGeometries,type Placed} from './resortBuildingGeometry';

export type BuildingTier='low'|'medium'|'high';
type Name='roof'|'roof-normal'|'plaster'|'plaster-normal'|'ground-shade';
const cache=new Map<string,T.Texture>();
/** CC0 Poly Haven textures and the Blender-baked ground shading. Low takes half size. */
export function buildingTexture(name:Name,tier:BuildingTier){
 const key=`${name}-${tier==='low'?'low':'full'}` as keyof typeof manifest.files;
 let found=cache.get(key);
 if(!found){
  const entry=manifest.files[key];
  found=new T.TextureLoader().load(`${import.meta.env.BASE_URL}resort/building/${entry.file}?v=${entry.sha256.slice(0,10)}`);
  found.wrapS=found.wrapT=T.RepeatWrapping;found.anisotropy=tier==='low'?4:8;
  if(!name.endsWith('normal'))found.colorSpace=T.SRGBColorSpace;
  cache.set(key,found);
 }
 return found;
}

/** Multiplies the baked sky visibility onto the ground, rugs and decks alike. */
export function ResortShade({tier}:{tier:BuildingTier}){
 const texture=useMemo(()=>{const t=buildingTexture('ground-shade',tier);t.wrapS=t.wrapT=T.ClampToEdgeWrapping;return t;},[tier]);
 const {minX,maxX,minZ,maxZ}=manifest.ground;
 return <mesh name="Resort ground shading" position={[(minX+maxX)/2,.042,(minZ+maxZ)/2]} rotation-x={-Math.PI/2} renderOrder={-1}>
  <planeGeometry args={[maxX-minX,maxZ-minZ]}/>
  <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} fog={false}
   blending={T.CustomBlending} blendSrc={T.ZeroFactor} blendDst={T.SrcColorFactor}/>
 </mesh>;
}

function Instances({items,geometry,material,shadow=false}:{items:Placed[];geometry:T.BufferGeometry;material:T.Material;shadow?:boolean}){
 const mount=useCallback((mesh:T.InstancedMesh|null)=>{
  if(!mesh)return;
  const matrix=new T.Matrix4();
  items.forEach((p,i)=>mesh.setMatrixAt(i,matrix.compose(p.at,p.turn,p.scale)));
  mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();
 },[items]);
 return <instancedMesh ref={mount} args={[geometry,material,items.length]} castShadow={shadow} receiveShadow dispose={null}/>;
}

/** Turned columns under every pavilion, and finished roof edges above them. */
export function ResortBuilding({tier}:{tier:BuildingTier}){
 const low=tier==='low';
 const columns=useMemo(()=>{
  const heights=new Map(RESORT_PAVILIONS.flatMap(p=>[-1,1].flatMap(a=>[-1,1].map(b=>[`${p.x+a*(p.w/2-.5)},${p.z+b*(p.d/2-.5)}`,p.h]as const))));
  const byHeight=new Map<number,Placed[]>();
  for(const c of RESORT_COLUMNS){
   const height=heights.get(`${c.x},${c.z}`)??5.4;
   let list=byHeight.get(height);if(!list)byHeight.set(height,list=[]);
   list.push({at:new T.Vector3(c.x,0,c.z),turn:new T.Quaternion(),scale:new T.Vector3(1,1,1)});
  }
  return [...byHeight].map(([height,items])=>({height,items,geometry:columnGeometry(height,low?12:36)}));
 },[low]);
 const trim=useMemo(()=>({places:roofTrim(low?2:1.35),geometry:trimGeometries()}),[low]);
 const materials=useMemo(()=>{
  const stone=new T.MeshStandardMaterial({color:'#ecd9b8',map:buildingTexture('plaster',tier),roughness:.62});
  if(!low){stone.normalMap=buildingTexture('plaster-normal',tier);stone.normalScale.set(.5,.5);}
  return {stone,
   clay:new T.MeshStandardMaterial({color:'#9c5334',roughness:.78,side:T.DoubleSide}),
   metal:new T.MeshStandardMaterial({color:'#3a3d3b',roughness:.42,metalness:.55,side:T.DoubleSide}),
   timber:new T.MeshStandardMaterial({color:'#5a3a27',roughness:.7})};
 },[tier,low]);
 useEffect(()=>()=>columns.forEach(c=>c.geometry.dispose()),[columns]);
 useEffect(()=>()=>Object.values(trim.geometry).forEach(g=>g.dispose()),[trim]);
 useEffect(()=>()=>Object.values(materials).forEach(m=>m.dispose()),[materials]);
 return <group name="Resort building finish">
  {columns.map(c=><Instances key={c.height} items={c.items} geometry={c.geometry} material={materials.stone} shadow/>)}
  <Instances items={trim.places.caps} geometry={trim.geometry.cap} material={materials.clay} shadow/>
  <Instances items={trim.places.tiles} geometry={trim.geometry.tile} material={materials.clay}/>
  <Instances items={trim.places.gutters} geometry={trim.geometry.gutter} material={materials.metal}/>
  <Instances items={trim.places.rafters} geometry={trim.geometry.rafter} material={materials.timber}/>
 </group>;
}
