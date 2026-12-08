import type * as T from 'three';

/** Clay tiles laid in true size on a roof drawn as one stretched shape: across the
 * slope and up it are worked out from each face's own direction. */
export function clayRoof(material:T.MeshStandardMaterial,colour:T.Texture,normal:T.Texture){
 material.color.set('#bda497');material.map=colour;material.normalMap=normal;material.normalScale.set(1.6,1.6);material.bumpMap=null;material.roughness=.82;
 material.onBeforeCompile=shader=>{
  shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vRoof; varying vec3 vRoofNormal;')
   .replace('#include <project_vertex>',`vec4 roofPosition=vec4(transformed,1.);vec3 roofNormal=normal;
#ifdef USE_INSTANCING
vec3 roofScale=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
roofPosition=instanceMatrix*roofPosition;roofNormal=mat3(instanceMatrix)*(roofNormal/(roofScale*roofScale));
#endif
vRoof=(modelMatrix*roofPosition).xyz;vRoofNormal=normalize(mat3(modelMatrix)*roofNormal);
#include <project_vertex>`);
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vRoof; varying vec3 vRoofNormal;')
   .replace('#include <map_fragment>',`vec3 roofFace=normalize(vRoofNormal);
vec3 roofAcross=normalize(cross(vec3(0.,1.,0.),roofFace)+vec3(1e-5,0.,0.));
vec3 roofUp=normalize(cross(roofFace,roofAcross));
vec2 roofUv=vec2(dot(vRoof,roofAcross),dot(vRoof,roofUp))/3.5;
diffuseColor*=texture2D(map,roofUv);
// A shadow under each course keeps the rows readable once the tiles are tiny.
float roofCourse=fract(dot(vRoof,roofUp)/.62);
float roofBlur=clamp(fwidth(dot(vRoof,roofUp)/.62),.02,.5);
diffuseColor.rgb*=1.-.34*(1.-smoothstep(0.,.22+roofBlur,roofCourse))*(1.-smoothstep(.25,.6,roofBlur));`)
   .replace('#include <normal_fragment_maps>',`vec3 tileNormal=texture2D(normalMap,roofUv).xyz*2.-1.;
tileNormal.xy*=normalScale;
normal=normalize((viewMatrix*vec4(normalize(roofAcross*tileNormal.x+roofUp*tileNormal.y+roofFace*tileNormal.z),0.)).xyz)*faceDirection;`);
 };
 material.customProgramCacheKey=()=>'resort-clay-roof';
 material.needsUpdate=true;
}
