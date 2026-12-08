import {useCallback,useEffect,useMemo} from 'react';
import * as T from 'three';
import {chairCushions,chairFrame} from './resortModelGeometry';
import {resortPlacements,type ModelKind,type Placement} from './resortPlacements';

function Model({places,geometry,material}:{places:Placement[];geometry:T.BufferGeometry;material:T.Material}){
 // R3F builds a new mesh when args change, so fill matrices from the ref itself.
 const mount=useCallback((mesh:T.InstancedMesh|null)=>{
  if(!mesh)return;
  const o=new T.Object3D(),tint=new T.Color();
  places.forEach((p,i)=>{o.position.set(p.x,p.y,p.z);o.rotation.set(0,p.yaw,0);o.scale.set(...p.scale);o.updateMatrix();mesh.setMatrixAt(i,o.matrix);if(p.tint)mesh.setColorAt(i,tint.set(p.tint));});
  mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;mesh.computeBoundingSphere();
 },[places]);
 if(!places.length)return null;
 return <instancedMesh ref={mount} args={[geometry,material,places.length]} castShadow receiveShadow dispose={null}/>;
}

/** The island's modelled chairs. */
export function ResortModels({reduced,full}:{reduced:boolean;full:boolean}){
 const detail=reduced?0:full?2:1;
 const places=useMemo(resortPlacements,[]);
 const assets=useMemo(()=>{
  const geometries:Record<ModelKind,T.BufferGeometry>={chair:chairFrame(),cushion:chairCushions(detail)};
  const make=(roughness:number)=>new T.MeshStandardMaterial({vertexColors:true,roughness});
  const materials:Record<ModelKind,T.MeshStandardMaterial>={chair:make(.5),cushion:make(.92)};
  return {geometries,materials};
 },[detail]);
 useEffect(()=>()=>{Object.values(assets.geometries).forEach(g=>g.dispose());Object.values(assets.materials).forEach(m=>m.dispose());},[assets]);
 return <group name="Resort models">{(Object.keys(places)as ModelKind[]).map(kind=>
  <Model key={kind} places={places[kind]} geometry={assets.geometries[kind]} material={assets.materials[kind]}/>)}</group>;
}
