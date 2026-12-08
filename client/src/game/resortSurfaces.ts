import * as T from 'three';
import type { ResortMaterial } from './resortDesign';

type Materials = Record<ResortMaterial,T.MeshStandardMaterial>;
/** One sample per map, with metre-scaled dominant-face UVs instead of stretching
 * a single tile over an entire building. Native derivatives orient normal maps. */
export function metricResortSurface(material:T.MeshStandardMaterial, metres:number, world=false, vary=false) {
 material.onBeforeCompile=shader=>{
  shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
varying vec3 vResortSurface; varying vec3 vResortNormal;`)
   .replace('#include <project_vertex>',`vec3 resortScale=vec3(1.);
vec4 resortPosition=vec4(transformed,1.); vec3 resortNormal=normal;
#ifdef USE_INSTANCING
resortScale=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
resortPosition=instanceMatrix*resortPosition; resortNormal=mat3(instanceMatrix)*(resortNormal/(resortScale*resortScale));
#endif
vResortSurface=${world?'(modelMatrix*resortPosition).xyz':'transformed*resortScale'};
vResortNormal=${world?'normalize(mat3(modelMatrix)*resortNormal)':'normalize(normal/resortScale)'};
#include <project_vertex>`);
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
varying vec3 vResortSurface; varying vec3 vResortNormal;`)
   .replace('#include <map_fragment>',`vec3 resortAxis=abs(normalize(vResortNormal));
vec2 resortUv=(resortAxis.y>resortAxis.x && resortAxis.y>resortAxis.z)?vResortSurface.xz:
 (resortAxis.x>resortAxis.z?vResortSurface.zy:vResortSurface.xy);
resortUv/=${metres.toFixed(3)};
${T.ShaderChunk.map_fragment.replaceAll('vMapUv','resortUv')}`)
   .replace('#include <roughnessmap_fragment>',T.ShaderChunk.roughnessmap_fragment.replaceAll('vRoughnessMapUv','resortUv'))
   .replace('#include <normal_fragment_maps>',T.ShaderChunk.normal_fragment_maps.replaceAll('vNormalMapUv','resortUv'));
 };
 if(vary){
  const base=material.onBeforeCompile;
  // Broad soft mottling breaks up the repeating tile without another texture.
  material.onBeforeCompile=(shader,renderer)=>{
   base.call(material,shader,renderer);
   shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
float resortHash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453);}
float resortNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(resortHash(i),resortHash(i+vec2(1,0)),f.x),mix(resortHash(i+vec2(0,1)),resortHash(i+1.),f.x),f.y);}`)
    .replace('#include <color_fragment>',`#include <color_fragment>
float mottle=resortNoise(vResortSurface.xz*.13)*.65+resortNoise(vResortSurface.xz*.71)*.35;
diffuseColor.rgb*=mix(vec3(.84,.82,.79),vec3(1.09,1.07,1.03),mottle);`);
  };
 }
 material.customProgramCacheKey=()=>`resort-metric-v3-${metres}-${world}-${vary}`;
}

export async function loadResortSurfaces(base:Materials, detail:boolean, baseUrl:string, finish?:(materials:Materials)=>void) {
 const loader=new T.TextureLoader(),owned:T.Texture[]=[];
 const load=async(file:string,color=false)=>{
  const t=await loader.loadAsync(baseUrl+file);owned.push(t);
  t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=4;
  if(color)t.colorSpace=T.SRGBColorSpace;
  return t;
 };
 const files=[
  ['resort/surfaces/stone-albedo.webp',true],['scenery/wood-albedo.webp',true],
  ['resort/surfaces/linen-albedo.webp',true],['resort/surfaces/pool-albedo.webp',true],
  ...(detail?[
   ['resort/surfaces/stone-normal.webp',false],['resort/surfaces/stone-roughness.webp',false],
   ['scenery/wood-normal.webp',false],['scenery/wood-roughness.webp',false],
   ['resort/surfaces/linen-normal.webp',false],['resort/surfaces/pool-normal.webp',false],
   ['resort/surfaces/pool-roughness.webp',false],
  ]:[]),
 ] as [string,boolean][];
 const results=await Promise.allSettled(files.map(([file,color])=>load(file,color)));
 if(results.some(r=>r.status==='rejected')){owned.forEach(t=>t.dispose());throw Error('Resort surface download failed; original finishes retained.');}
 const maps=results.map(r=>(r as PromiseFulfilledResult<T.Texture>).value);
 const materials=Object.fromEntries(Object.entries(base).map(([key,m])=>[key,m.clone()])) as Materials;
 for(const [key,index,metres,world] of [['stone',0,6,true],['teak',1,2,false],['linen',2,.38,false],['blue',3,1.6,true]] as const){
  const m=materials[key];m.map=maps[index];m.roughness=key==='blue'?.65:key==='linen'?.98:key==='teak'?.82:.88;
  // Wood051 already contains dark walnut colour; avoid multiplying it by a
  // second brown tint (which crushed the shaded beams and chair arms).
  if(key==='teak')m.color.set('#f2e8da');
  if(key==='blue')m.color.set('#c3e5dc');
  metricResortSurface(m,metres,world,key==='stone');
 }
 materials.velvet.map=maps[2];materials.velvet.roughness=.96;metricResortSurface(materials.velvet,.38);
 if(detail){
  materials.stone.normalMap=maps[4];materials.stone.normalScale.set(.36,.36);materials.stone.roughnessMap=maps[5];
  materials.teak.normalMap=maps[6];materials.teak.normalScale.set(.24,.24);materials.teak.roughnessMap=maps[7];
  materials.linen.normalMap=maps[8];materials.linen.normalScale.set(.18,.18);
  materials.velvet.normalMap=maps[8];materials.velvet.normalScale.set(.12,.12);
  materials.blue.normalMap=maps[9];materials.blue.normalScale.set(.3,.3);materials.blue.roughnessMap=maps[10];
 }
 // clone() drops shader hooks; the caller re-applies its own.
 finish?.(materials);
 return {materials,textures:owned,dispose(){Object.values(materials).forEach(m=>m.dispose());owned.forEach(t=>t.dispose());}};
}
