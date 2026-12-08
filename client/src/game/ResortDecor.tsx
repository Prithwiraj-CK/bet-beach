import { Component, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import * as T from 'three';
import { RESORT_ASSET_FILES } from './resortAssets';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RESORT_CHAIRS, RESORT_TABLES, RESORT_URNS, RESORT_PARASOLS, RESORT_LADDERS } from '@afterlife/shared';

type Placement={x:number;y?:number;z:number;ry?:number;sx?:number;sz?:number};
const kinds=['lounger','parasol','table','urn','ladder'] as const;
const placements:Record<typeof kinds[number],Placement[]>={
 lounger:RESORT_CHAIRS.filter(s=>s.kind==='lounger'),parasol:RESORT_PARASOLS,urn:RESORT_URNS,ladder:RESORT_LADDERS,
 table:RESORT_TABLES.map(b=>({x:(b.minX+b.maxX)/2,z:(b.minZ+b.maxZ)/2,sx:b.maxX-b.minX,sz:b.maxZ-b.minZ})),
};
const scratch=new T.Object3D();
function prepare(models:T.Group[]){
 const root=new T.Group(),geometries:T.BufferGeometry[]=[],materials:T.Material[]=[];
 root.name='Sketchfab resort decorations';
 const lods:{high:T.InstancedMesh[];low:T.InstancedMesh[];x:number;z:number;radius:number}[]=[];
 for(const [index,kind]of kinds.entries()){
  const buckets=new Map<string,Placement[]>();for(const p of placements[kind]){const key=Math.floor(p.x/48)+':'+Math.floor(p.z/48);if(!buckets.has(key))buckets.set(key,[]);buckets.get(key)!.push(p);}
  const pieces:{geometry:T.BufferGeometry;material:T.Material;low:boolean}[]=[];
  models[index].updateMatrixWorld(true);
  models[index].traverse(o=>{const mesh=o as T.Mesh;if(!mesh.isMesh)return;
   const geometry=mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);geometries.push(geometry);
   const material=(Array.isArray(mesh.material)?mesh.material[0]:mesh.material).clone() as T.MeshStandardMaterial;
   if(kind==='urn'&&material.name.toLowerCase().includes('flower')){material.alphaTest=.5;material.transparent=false;material.depthWrite=true;material.side=T.DoubleSide;}
   materials.push(material);pieces.push({geometry,material,low:mesh.name.startsWith('low_')});
  });
  for(const values of buckets.values()){
   const x=values.reduce((n,p)=>n+p.x,0)/values.length,z=values.reduce((n,p)=>n+p.z,0)/values.length;
   const lod={high:[] as T.InstancedMesh[],low:[] as T.InstancedMesh[],x,z,radius:Math.max(...values.map(p=>Math.hypot(p.x-x,p.z-z)))+3};
   for(const piece of pieces){
    const mesh=new T.InstancedMesh(piece.geometry,piece.material,values.length);mesh.name=kind+(piece.low?'-low':'-high');
    values.forEach((p,i)=>{scratch.position.set(p.x,(p.y??0)+.012,p.z);scratch.rotation.set(0,p.ry??0,0);scratch.scale.set(p.sx??1,1,p.sz??1);scratch.updateMatrix();mesh.setMatrixAt(i,scratch.matrix);});
    mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingBox();mesh.computeBoundingSphere();mesh.castShadow=false;mesh.receiveShadow=true;
    root.add(mesh);(piece.low?lod.low:lod.high).push(mesh);
   }
   lods.push(lod);
  }
 }
 return {root,lods,dispose(){geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());}};
}
function LoadedDecor({reduced,onReady}:{reduced:boolean;onReady:()=>void}){
 const models=useLoader(GLTFLoader,kinds.map(kind=>import.meta.env.BASE_URL+'resort/cc/'+RESORT_ASSET_FILES[kind]));
 const resources=useMemo(()=>prepare(models.map(g=>g.scene)),[models]);
 const {gl,camera,scene}=useThree(),[ready,setReady]=useState(false);
 useEffect(()=>{let cancelled=false;gl.domElement.dataset.resortDecor='loading';
  // Warm both instanced LOD shaders in the current light/environment context before
  // replacing working fallback furniture. The scene never waits on these downloads.
  const warm=(async()=>{
   if(!(gl instanceof T.WebGLRenderer))return;
   const textures=new Set<T.Texture>();for(const material of resources.root.children.map(o=>(o as T.Mesh).material as T.MeshStandardMaterial)){
    for(const value of Object.values(material))if(value instanceof T.Texture)textures.add(value);
   }
   // Upload one shared map per paint instead of bursting all maps into the first ride frame.
   for(const texture of textures){if(cancelled)return;gl.initTexture(texture);await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));}
   if(!cancelled)await gl.compileAsync(resources.root,camera,scene);
  })();
  warm.then(()=>{if(!cancelled){setReady(true);onReady();gl.domElement.dataset.resortDecor='ready';}}).catch(()=>{/* Keep original furniture if preparation fails. */});
  return()=>{cancelled=true;};
 },[resources,gl,camera,scene,onReady]);
 useEffect(()=>()=>resources.dispose(),[resources]);
 let elapsed=1;
 useFrame((_,dt)=>{if(!ready)return;elapsed+=dt;if(elapsed<.16)return;elapsed=0;
  for(const lod of resources.lods){const distance=Math.hypot(camera.position.x-lod.x,camera.position.z-lod.z)-lod.radius;
   const high=!reduced&&distance<30;for(const m of lod.high)m.visible=high;for(const m of lod.low)m.visible=!high;
  }
 });
 return ready?<primitive object={resources.root} dispose={null}/>:null;
}
class DecorFallback extends Component<{children:ReactNode},{failed:boolean}>{
 state={failed:false};static getDerivedStateFromError(){return {failed:true};}
 render(){return this.state.failed?null:this.props.children;}
}
export function ResortDecor(props:{reduced:boolean;onReady:()=>void}){
 return <DecorFallback><Suspense fallback={null}><LoadedDecor {...props}/></Suspense></DecorFallback>;
}
