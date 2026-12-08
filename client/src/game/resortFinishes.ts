import * as T from 'three';

/** Shared clock for the swaying foliage shader. */
export const wind={value:0};

/** Sway frond tips; the stem at the origin stays put. */
export function applyWind(material:T.MeshStandardMaterial){
 material.onBeforeCompile=shader=>{
  shader.uniforms.resortWind=wind;
  shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nuniform float resortWind;').replace('#include <begin_vertex>',`#include <begin_vertex>
#ifdef USE_INSTANCING
float sway=clamp(position.z/4.8,0.,1.);sway*=sway;
float phase=instanceMatrix[3].x*.37+instanceMatrix[3].z*.29;
transformed.y+=(sin(resortWind*1.5+phase+position.z*.4)*.2+sin(resortWind*3.7+phase*2.+position.x*3.)*.045)*sway;
transformed.x+=sin(resortWind*1.1+phase*1.7)*.16*sway;
#endif`);
 };
 material.customProgramCacheKey=()=>'resort-foliage-wind';
}

