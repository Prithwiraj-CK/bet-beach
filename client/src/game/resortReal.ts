import * as T from 'three';
import manifest from '../../public/resort/real/manifest.json';
import {wind} from './resortFinishes';

/** Photo-scanned CC0 finishes (ambientCG). See public/resort/real/manifest.json. */
export type SurfaceName=keyof typeof manifest.textures;
export interface Surface{albedo:T.Texture;normal:T.Texture;roughness:T.Texture}
const cache=new Map<SurfaceName,Surface>();

/** Shared by every resort mount; four small textures sets stay resident. */
export function surface(name:SurfaceName,baseUrl=import.meta.env.BASE_URL):Surface{
 let found=cache.get(name);
 if(found)return found;
 const loader=new T.TextureLoader(),entry=manifest.textures[name];
 const load=(file:string,color=false)=>{
  const t=loader.load(baseUrl+'resort/real/'+file);t.wrapS=t.wrapT=T.RepeatWrapping;t.anisotropy=8;
  if(color)t.colorSpace=T.SRGBColorSpace;
  return t;
 };
 found={albedo:load(entry.albedo,true),normal:load(entry.normal),roughness:load(entry.roughness)};
 cache.set(name,found);
 return found;
}

const noise=`float rHash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float rNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(rHash(i),rHash(i+vec2(1,0)),f.x),mix(rHash(i+vec2(0,1)),rHash(i+1.),f.x),f.y);}`;

/** World position and normal for finishes that ignore mesh UVs. */
function worldVaryings(shader:T.WebGLProgramParametersWithUniforms){
 shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vReal; varying vec3 vRealNormal;')
  .replace('#include <project_vertex>',`vec4 realPosition=vec4(transformed,1.);vec3 realNormal=normal;
#ifdef USE_INSTANCING
vec3 realScale=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
realPosition=instanceMatrix*realPosition;realNormal=mat3(instanceMatrix)*(realNormal/(realScale*realScale));
#endif
vReal=(modelMatrix*realPosition).xyz;vRealNormal=normalize(mat3(modelMatrix)*realNormal);
#include <project_vertex>`);
 shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>\nvarying vec3 vReal; varying vec3 vRealNormal;\nuniform float realTime;\n${noise}`);
 shader.uniforms.realTime=wind;
}

function mapped(material:T.MeshStandardMaterial,set:Surface,uv:string,albedo:string,rough:string,key:string){
 material.map=set.albedo;material.normalMap=set.normal;material.roughnessMap=set.roughness;
 material.onBeforeCompile=shader=>{
  worldVaryings(shader);
  shader.fragmentShader=shader.fragmentShader
   .replace('#include <map_fragment>',`${uv}\n${albedo}`)
   .replace('#include <roughnessmap_fragment>',`float roughnessFactor=roughness*texture2D(roughnessMap,realUv).g;\n${rough}`)
   .replace('#include <normal_fragment_maps>',T.ShaderChunk.normal_fragment_maps.replaceAll('vNormalMapUv','realUv'));
 };
 material.customProgramCacheKey=()=>key;
 material.needsUpdate=true;
}

export function deckFinish(material:T.MeshStandardMaterial,tint:string,key:string){
 material.color.set(tint);material.roughness=1;material.normalScale.set(.5,.5);
 mapped(material,surface('deck'),'vec3 axis=abs(vRealNormal);\nvec2 realUv=(axis.y>.5?vReal.zx:axis.x>.5?vReal.zy:vReal.xy)/2.4;',
  'diffuseColor*=texture2D(map,realUv);','roughnessFactor=clamp(roughnessFactor*.95,.2,1.);',key);
}

/** Pool floor and walls: glazed tiles that waver and catch light under water. */
export function poolTileFinish(material:T.MeshStandardMaterial){
 material.color.set('#7fd6c8');material.roughness=1;material.normalScale.set(.45,.45);
 mapped(material,surface('tiles'),`vec3 axis=abs(vRealNormal);
float under=step(vReal.y,-.13);
vec2 flat2=axis.y>.5?vReal.xz:axis.x>.5?vReal.zy:vReal.xy;
// Cheap refraction: the tile grid wavers as the surface above moves.
flat2+=under*.035*vec2(sin(flat2.y*3.1+realTime*1.7),sin(flat2.x*2.7-realTime*1.4));
vec2 realUv=flat2/3.4;`,
 `vec4 tile=texture2D(map,realUv);
vec2 q=flat2*1.25+vec2(rNoise(flat2*1.1+realTime*.22),rNoise(flat2*1.1-realTime*.19))*1.7;
float web=pow(max(0.,1.-.5*abs(sin(q.x*2.2+realTime*.55)+sin(q.y*2.45-realTime*.47))),7.);
float depth=smoothstep(.1,1.3,-vReal.y);
tile.rgb*=mix(vec3(1.),vec3(.45,.72,.78),depth);
diffuseColor*=tile;
float realCaustic=web*under*(.55-.25*depth);`,
 'roughnessFactor=clamp(roughnessFactor*.6,.1,1.);','resort-pool-tile');
 const base=material.onBeforeCompile;
 material.onBeforeCompile=(shader,renderer)=>{
  base.call(material,shader,renderer);
  shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>','outgoingLight+=vec3(.55,.9,.82)*realCaustic*(reflectedLight.directDiffuse.g*1.6+.12);\n#include <opaque_fragment>');
 };
}

export function sandFinish(material:T.MeshStandardMaterial){
 material.color.set('#fff4de');material.roughness=1;material.normalScale.set(.8,.8);
 mapped(material,surface('sand'),'vec2 realUv=vReal.xz/3.2;',
  `vec4 grain=texture2D(map,realUv);
grain.rgb*=1.25*mix(.9,1.1,rNoise(vReal.xz*.07));
// Darker, wetter sand where the beach slopes into the sea.
grain.rgb*=mix(.62,1.,smoothstep(-.88,-.5,vReal.y));
diffuseColor*=grain;`,'','resort-sand');
}
