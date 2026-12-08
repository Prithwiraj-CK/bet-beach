import * as T from 'three';
import manifest from '../../public/resort/floor/manifest.json';
import {RESORT_POOLS} from '@afterlife/shared';
import {wind} from './resortFinishes';

/** Limestone paving and teak-toned decking built from CC0 Poly Haven scans by
 * scripts/scenery/build-resort-floor.py. Each preset loads its own sizes. */
export type FloorTier='low'|'medium'|'high';
type SetName=keyof typeof manifest.sets;
interface Maps{albedo:T.Texture;normal:T.Texture;arm:T.Texture}
const cache=new Map<string,Maps>();

export function floorMaps(name:SetName,tier:FloorTier,baseUrl=import.meta.env.BASE_URL):Maps{
 const key=name+':'+tier;let found=cache.get(key);
 if(found)return found;
 // Changing preset releases the other preset's pixels.
 for(const[other,maps]of cache)if(other.startsWith(name+':')){Object.values(maps).forEach(t=>t.dispose());cache.delete(other);}
 const loader=new T.TextureLoader(),entry=manifest.sets[name].tiers[tier];
 const load=(file:string,color=false)=>{
  const t=loader.load(baseUrl+'resort/floor/'+file);t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=tier==='low'?4:8;
  if(color)t.colorSpace=T.SRGBColorSpace;
  return t;
 };
 found={albedo:load(entry.albedo.file,true),normal:load(entry.normal.file),arm:load(entry.arm.file)};
 cache.set(key,found);
 return found;
}

const glsl=(n:number)=>n.toFixed(3);
/** Metres from the nearest pool edge: the stone beside it is splashed. */
const poolDistance=`float poolDistance(vec2 p){float d=1e4;
${RESORT_POOLS.map(b=>`d=min(d,length(max(abs(p-vec2(${glsl((b.minX+b.maxX)/2)},${glsl((b.minZ+b.maxZ)/2)}))-vec2(${glsl((b.maxX-b.minX)/2)},${glsl((b.maxZ-b.minZ)/2)}),0.)));`).join('\n')}
return d;}`;

const helpers=`float fHash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float fNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(fHash(i),fHash(i+vec2(1,0)),f.x),mix(fHash(i+vec2(0,1)),fHash(i+1.),f.x),f.y);}`;

/** `uv` defines floorUv, its gradients floorDx/floorDy, and `colour` tints diffuseColor
 * from `stone` and `arm`. `basis` turns a tangent-space normal into world space for
 * upward faces, so relief doesn't depend on the stretched box UVs. */
function finish(material:T.MeshStandardMaterial,maps:Maps,key:string,uv:string,colour:string,rough:string,basis:string){
 material.map=maps.albedo;material.normalMap=maps.normal;material.roughnessMap=maps.arm;material.color.set('#ffffff');material.roughness=1;
 material.onBeforeCompile=shader=>{
  shader.uniforms.floorTime=wind;
  shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vFloor; varying vec3 vFloorNormal;')
   .replace('#include <project_vertex>',`vec4 floorPosition=vec4(transformed,1.);vec3 floorNormal=normal;
#ifdef USE_INSTANCING
vec3 floorScale=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
floorPosition=instanceMatrix*floorPosition;floorNormal=mat3(instanceMatrix)*(floorNormal/(floorScale*floorScale));
#endif
vFloor=(modelMatrix*floorPosition).xyz;vFloorNormal=normalize(mat3(modelMatrix)*floorNormal);
#include <project_vertex>`);
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>\nvarying vec3 vFloor; varying vec3 vFloorNormal;\n${helpers}\n${poolDistance}`)
   .replace('#include <map_fragment>',`${uv}
vec4 stone=textureGrad(map,floorUv,floorDx,floorDy);
vec3 arm=textureGrad(roughnessMap,floorUv,floorDx,floorDy).rgb;
${colour}`)
   .replace('#include <roughnessmap_fragment>',`float roughnessFactor=roughness*arm.g;\n${rough}`)
   .replace('#include <normal_fragment_maps>',`if(vFloorNormal.y>.5){
 vec3 tangentNormal=textureGrad(normalMap,floorUv,floorDx,floorDy).xyz*2.-1.;
 tangentNormal.xy*=normalScale;
 normal=normalize((viewMatrix*vec4(normalize(${basis}),0.)).xyz);
}`);
 };
 material.customProgramCacheKey=()=>key;
 material.needsUpdate=true;
}

/** Large limestone slabs. The scan's four courses are each slid sideways by their
 * own amount, so no block of floor repeats while every joint stays continuous. */
export function limestonePaving(material:T.MeshStandardMaterial,tier:FloorTier){
 material.normalScale.set(1,1);
 finish(material,floorMaps('paving',tier),'resort-limestone-paving',
 `vec2 p=vFloor.xz;
float poolside=max(step(abs(p.x),17.4)*step(-25.4,p.y)*step(p.y,6.4),step(abs(p.x),20.4)*step(-61.4,p.y)*step(p.y,-42.6));
float indoor=step(abs(p.x),26.)*step(18.,p.y)*step(p.y,46.);
vec2 metres=p/mix(3.6,2.4,poolside);
float along=fract(metres.y);
float course=along<.315?0.:along<.552?1.:along<.79?2.:3.;
vec2 floorUv=vec2(metres.x+fHash(vec2(floor(metres.y)*4.+course,7.3)),metres.y);
vec2 floorDx=dFdx(metres),floorDy=dFdy(metres);`,
 `float wear=fNoise(p*.17)*.6+fNoise(p*.83)*.4;
float wet=1.-smoothstep(.25,1.5,poolDistance(p)+(fNoise(p*1.7)-.5)*.9);
vec3 tone=mix(vec3(1.17,1.15,1.12),vec3(1.38,1.36,1.32),wear);
diffuseColor.rgb*=stone.rgb*tone*mix(1.,arm.r,.55)*mix(1.,.68,wet);`,
 `roughnessFactor=clamp(roughnessFactor*mix(1.15,.55,indoor)*mix(1.,.32,wet)+(wear-.5)*.2,.07,1.);`,
 'vec3(tangentNormal.x,tangentNormal.z,tangentNormal.y)');
}

/** Pool decks: real board gaps and grain. */
export function teakDeck(material:T.MeshStandardMaterial,tier:FloorTier){
 material.normalScale.set(.9,.9);
 finish(material,floorMaps('deck',tier),'resort-teak-deck',
 `vec3 face=abs(vFloorNormal);
vec2 floorUv=(face.y>.5?vFloor.zx:face.x>.5?vFloor.zy:vFloor.xy)/1.8;
vec2 floorDx=dFdx(floorUv),floorDy=dFdy(floorUv);`,
 `diffuseColor.rgb*=stone.rgb*mix(.88,1.1,fNoise(vFloor.xz*.35))*mix(1.,arm.r,.7);`,
 `roughnessFactor=clamp(roughnessFactor*.92,.25,1.);`,
 'vec3(tangentNormal.y,tangentNormal.z,tangentNormal.x)');
}
