import {Component,Suspense,useCallback,useEffect,useMemo,useRef,type ReactNode} from 'react';
import {useFrame,useLoader} from '@react-three/fiber';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import manifest from '../../public/resort/plants/manifest.json';
import {plantPlacements,type Plant,type PlantPlace,type PlantTier} from './resortPlantPlacements';
import {wind} from './resortFinishes';

/** Real palms and shrubs; see public/resort/plants/manifest.json for sources. */
const plants=Object.keys(manifest.plants) as Plant[];
/** Metres within which the detailed version is drawn, and beyond which the plant is skipped.
 * The smaller the plant, the sooner the difference stops being visible. */
const reach={
 // Even Low swaps a date palm for the detailed one up close: its far leaves are flat blades.
 low:{near:{royal:0,date:10,shrub:0,cover:0},far:{royal:400,date:40,shrub:30,cover:16}},
 medium:{near:{royal:22,date:9,shrub:6,cover:4},far:{royal:400,date:75,shrub:50,cover:28}},
 high:{near:{royal:28,date:13,shrub:9,cover:5},far:{royal:400,date:100,shrub:70,cover:38}},
} as const;
/** Plants are drawn in patches this wide: fewer, larger groups cost less per frame. */
const cellSize:Record<Plant,number>={royal:40,date:28,shrub:24,cover:20};

/** Fronds and leaves move; trunks and stems stay put. */
function sway(material:T.MeshStandardMaterial,plant:Plant){
 const amount=plant==='royal'?.014:plant==='date'?.022:.018;
 material.onBeforeCompile=shader=>{
  shader.uniforms.plantWind=wind;
  shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nuniform float plantWind;').replace('#include <begin_vertex>',`#include <begin_vertex>
#ifdef USE_INSTANCING
float plantPhase=instanceMatrix[3].x*.37+instanceMatrix[3].z*.29;
float plantReach=${plant==='royal'?'max(0.,length(position.xz)-.7)':'length(position.xz)*position.y'};
transformed.y+=sin(plantWind*1.5+plantPhase+length(position.xz))*plantReach*${amount.toFixed(4)};
transformed.x+=sin(plantWind*1.1+plantPhase*1.7+position.y*.4)*plantReach*${(amount*.7).toFixed(4)};
#endif`);
 };
 material.customProgramCacheKey=()=>'resort-plant-sway-'+plant;
}

interface Part{geometry:T.BufferGeometry;material:T.MeshStandardMaterial}
interface Batch{key:string;plant:Plant;places:PlantPlace[];near:Part[];far:Part[]}

function Instances({part,places,shadow,visible,mountKey,register}:{part:Part;places:PlantPlace[];shadow:boolean;visible:boolean;mountKey:string;register:(key:string,mesh:T.InstancedMesh|null)=>void}){
 const mount=useCallback((mesh:T.InstancedMesh|null)=>{
  register(mountKey,mesh);
  if(!mesh)return;
  const o=new T.Object3D();
  places.forEach((p,i)=>{o.position.set(p.x,p.y,p.z);o.rotation.set(0,p.yaw,0);o.scale.setScalar(p.scale);o.updateMatrix();mesh.setMatrixAt(i,o.matrix);});
  mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();mesh.visible=visible;
 },[places,register,mountKey,visible]);
 return <instancedMesh ref={mount} args={[part.geometry,part.material,places.length]} castShadow={shadow} receiveShadow dispose={null}/>;
}

function Loaded({tier}:{tier:PlantTier}){
 const files=useLoader(GLTFLoader,plants.map(name=>`${import.meta.env.BASE_URL}resort/plants/${manifest.plants[name].file}?v=${manifest.plants[name].sha256.slice(0,10)}`));
 const meshes=useRef(new Map<string,T.InstancedMesh>()),next=useRef(0);
 const {batches,materials}=useMemo(()=>{
  const parts=new Map<string,Part>(),materials:T.Material[]=[];
  plants.forEach((plant,index)=>{
   const copies=new Map<T.Material,T.MeshStandardMaterial>();
   files[index].scene.traverse(o=>{
    const mesh=o as T.Mesh;if(!mesh.isMesh)return;
    const source=mesh.material as T.MeshStandardMaterial;
    const trunk=mesh.name.endsWith('_trunk'),key=trunk?source.clone():source;
    let material=copies.get(key);
    if(!material){
     material=source.clone();material.side=T.DoubleSide;material.roughness=trunk?.9:.68;
     // Open sky lights real leaves from behind too; a little lift stands in for that.
     if(!trunk){material.emissive.set(plant==='royal'||plant==='date'?'#0c1606':'#101a08');sway(material,plant);}
     // The scanned shrubs are a dusty olive; watered resort planting is greener.
     if(plant==='shrub'||plant==='cover')material.color.setRGB(.92,1.4,.78);
     copies.set(key,material);materials.push(material);
    }
    parts.set(plant+':'+mesh.name,{geometry:mesh.geometry,material});
   });
  });
  const grouped=new Map<string,{plant:Plant;variant:number;places:PlantPlace[]}>();
  for(const place of plantPlacements(tier)){
   const size=cellSize[place.plant];
   const key=`${place.plant}:${place.variant}:${Math.floor(place.x/size)}:${Math.floor(place.z/size)}`;
   let group=grouped.get(key);if(!group)grouped.set(key,group={plant:place.plant,variant:place.variant,places:[]});
   group.places.push(place);
  }
  const batches:Batch[]=[...grouped].map(([key,{plant,variant,places}])=>{
   const names=plant==='royal'||plant==='date'?['foliage','trunk']:['ab'[variant]];
   const pick=(version:'near'|'far')=>names.map(name=>parts.get(`${plant}:${version}_${name}`)).filter((p):p is Part=>!!p);
   return {key,plant,places,near:reach[tier].near[plant]>0?pick('near'):[],far:pick('far')};
  });
  return {batches,materials};
 },[files,tier]);
 useEffect(()=>()=>materials.forEach(m=>m.dispose()),[materials]);
 const register=useCallback((key:string,mesh:T.InstancedMesh|null)=>{if(mesh)meshes.current.set(key,mesh);else meshes.current.delete(key);},[]);
 useFrame(({camera,clock})=>{
  if(clock.elapsedTime<next.current)return;next.current=clock.elapsedTime+.3;
  for(const batch of batches){
   // The nearest plant decides, so one right beside the camera is never the distant version.
   let distance=Infinity;
   for(const p of batch.places)distance=Math.min(distance,(camera.position.x-p.x)**2+(camera.position.z-p.z)**2);
   distance=Math.sqrt(distance);
   const near=batch.near.length>0&&distance<reach[tier].near[batch.plant],far=!near&&distance<reach[tier].far[batch.plant];
   batch.near.forEach((_,i)=>{const m=meshes.current.get(batch.key+':near:'+i);if(m)m.visible=near;});
   batch.far.forEach((_,i)=>{const m=meshes.current.get(batch.key+':far:'+i);if(m)m.visible=far;});
  }
 });
 return <group name="Resort plants">{batches.flatMap(batch=>(['near','far'] as const).flatMap(version=>batch[version].map((part,i)=>
  <Instances key={batch.key+':'+version+':'+i} mountKey={batch.key+':'+version+':'+i} part={part} places={batch.places} shadow={batch.plant==='royal'} visible={version==='far'} register={register}/>)))}</group>;
}

class Optional extends Component<{children:ReactNode},{failed:boolean}>{
 state={failed:false};static getDerivedStateFromError(){return {failed:true};}
 render(){return this.state.failed?null:this.props.children;}
}
export function ResortPlants({tier}:{tier:PlantTier}){return <Optional><Suspense fallback={null}><Loaded tier={tier}/></Suspense></Optional>;}
