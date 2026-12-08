import {Component,Suspense,useCallback,useEffect,useMemo,useRef,type ReactNode} from 'react';
import {useFrame,useLoader} from '@react-three/fiber';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import manifest from '../../public/resort/real/manifest.json';
import {floraPlacements,type Flora,type FloraModel} from './resortFloraPlacements';
import {resortDaylight} from './resortDaylight';

/** CC0 Poly Haven scans; see public/resort/real/manifest.json. */
const models=['fern','anthurium','calathea','pot','lantern'] as const satisfies readonly FloraModel[];
const cell=24;

interface Batch{key:string;geometry:T.BufferGeometry;material:T.Material;places:Flora[];x:number;z:number}

function Batched({batch,register}:{batch:Batch;register:(key:string,mesh:T.InstancedMesh|null)=>void}){
 const mount=useCallback((mesh:T.InstancedMesh|null)=>{
  register(batch.key,mesh);
  if(!mesh)return;
  const o=new T.Object3D();
  batch.places.forEach((p,i)=>{o.position.set(p.x,p.y,p.z);o.rotation.set(0,p.yaw,0);o.scale.set(...p.scale);o.updateMatrix();mesh.setMatrixAt(i,o.matrix);});
  mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();
 },[batch,register]);
 return <instancedMesh ref={mount} args={[batch.geometry,batch.material,batch.places.length]} receiveShadow dispose={null}/>;
}

function Loaded({reach}:{reach:number}){
 const files=useLoader(GLTFLoader,models.map(name=>import.meta.env.BASE_URL+'resort/real/'+manifest.models[name].file));
 const meshes=useRef(new Map<string,T.InstancedMesh>()),next=useRef(0),glows=useRef<T.MeshStandardMaterial[]>([]);
 const batches=useMemo(()=>{
  const sources=new Map<FloraModel,T.Mesh[][]>();
  glows.current=[];
  models.forEach((name,index)=>{
   // Each top-level node is one variant (the lantern's parts form a single one).
   const parts=files[index].scene.children.map(node=>{const found:T.Mesh[]=[];node.traverse(o=>{if((o as T.Mesh).isMesh)found.push(o as T.Mesh);});return found;});
   for(const mesh of parts.flat()){
    const material=mesh.material as T.MeshStandardMaterial;
    if(name==='lantern'){material.emissive.set('#ffb35c');glows.current.push(material);}
    // Indoor scans read almost black under open sky without a little lift.
    else{material.side=T.DoubleSide;material.color.setScalar(1.7);material.emissive.set('#12240c');}
   }
   sources.set(name,name==='lantern'?[parts.flat()]:parts);
  });
  const grouped=new Map<string,Batch>();
  for(const place of floraPlacements()){
   const variants=sources.get(place.model)!,variant=place.model==='pot'?variants.length-1:place.variant%variants.length;
   const x=Math.floor(place.x/cell),z=Math.floor(place.z/cell);
   // A pot is its soil, plant and vessel nodes together.
   const list=place.model==='pot'?variants.flat():variants[variant];
   list.forEach((mesh,part)=>{
    const key=`${place.model}:${variant}:${part}:${x}:${z}`;
    let batch=grouped.get(key);
    if(!batch)grouped.set(key,batch={key,geometry:mesh.geometry,material:mesh.material as T.Material,places:[],x:(x+.5)*cell,z:(z+.5)*cell});
    batch.places.push(place);
   });
  }
  return [...grouped.values()];
 },[files]);
 const register=useCallback((key:string,mesh:T.InstancedMesh|null)=>{if(mesh)meshes.current.set(key,mesh);else meshes.current.delete(key);},[]);
 useEffect(()=>()=>{meshes.current.clear();},[]);
 // Distant planting is a few pixels across: skip it entirely.
 useFrame(({camera,clock})=>{
  if(clock.elapsedTime<next.current)return;next.current=clock.elapsedTime+.3;
  for(const batch of batches){const mesh=meshes.current.get(batch.key);if(mesh)mesh.visible=Math.hypot(camera.position.x-batch.x,camera.position.z-batch.z)<reach;}
  for(const material of glows.current)material.emissiveIntensity=.08+resortDaylight.night*.9;
 });
 return <group name="Resort scanned planting">{batches.map(batch=><Batched key={batch.key} batch={batch} register={register}/>)}</group>;
}

class Optional extends Component<{children:ReactNode},{failed:boolean}>{
 state={failed:false};static getDerivedStateFromError(){return {failed:true};}
 render(){return this.state.failed?null:this.props.children;}
}
export function ResortFlora({full}:{full:boolean}){return <Optional><Suspense fallback={null}><Loaded reach={full?46:34}/></Suspense></Optional>;}
