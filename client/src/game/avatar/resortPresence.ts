import * as T from 'three';
import type {Rig} from './rig';

/** Shared daylight strength for the character rim, updated each frame. */
export const presenceLight={value:1};
type Swap={mesh:T.Mesh;original:T.Material;copy:T.Material};
const applied=new WeakMap<Rig,{swapped:Swap[];undo:()=>void}>();

/**
 * Island-only character lighting: lift shaded skin and cloth with bounced light
 * and catch a soft edge, so people don't read as dark cut-outs under the roofs.
 * Materials are copied, never edited in place; call the result to put them back.
 * Calling again only adds meshes that arrived since, so it can run before the
 * character is prepared on the GPU and again once held things are attached.
 */
export function resortPresence(rig:Rig):()=>void{
 let entry=applied.get(rig);
 if(!entry){
  const swapped:Swap[]=[];
  entry={swapped,undo(){for(const{mesh,original,copy}of swapped){if(mesh.material===copy)mesh.material=original;copy.dispose();}swapped.length=0;applied.delete(rig);}};
  applied.set(rig,entry);
 }
 const swapped=entry.swapped,done=new Set(swapped.map(s=>s.mesh));
 rig.root.traverse(object=>{
  const mesh=object as T.Mesh,original=mesh.material as T.MeshStandardMaterial;
  if(!mesh.isMesh||done.has(mesh)||Array.isArray(original)||!original.isMeshStandardMaterial)return;
  const copy=original.clone(),skin=mesh.name.startsWith('Skin_');
  copy.onBeforeCompile=shader=>{
   shader.uniforms.presence=presenceLight;
   shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nuniform float presence;')
    .replace('#include <opaque_fragment>',`float presenceRim=pow(1.-clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.),3.);
outgoingLight+=diffuseColor.rgb*${skin?'vec3(.20,.145,.115)':'vec3(.13,.125,.12)'}*(.35+.65*presence);
outgoingLight+=vec3(1.,.9,.78)*presenceRim*${skin?'.11':'.075'}*presence;
#include <opaque_fragment>`);
  };
  copy.customProgramCacheKey=()=>skin?'resort-presence-skin':'resort-presence';
  mesh.material=copy;swapped.push({mesh,original,copy});
 });
 return entry.undo;
}
