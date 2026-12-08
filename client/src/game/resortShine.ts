import type * as T from 'three';

/**
 * Sky reflections only on polished surfaces. Reflecting the sky on every floor
 * and wall costs every pixel on screen for very little.
 * Returns what undoes the change; `done` remembers materials already handled.
 */
/** Characters and what they carry. */
function carried(object:T.Object3D){
 for(let at:T.Object3D|null=object;at;at=at.parent)if(at.userData.person||(at as T.Bone).isBone)return true;
 return !!(object as T.SkinnedMesh).isSkinnedMesh;
}

export function resortShine(scene:T.Object3D,sky:T.Texture,intensity:number,done:Map<T.MeshStandardMaterial,{envMap:T.Texture|null;envMapIntensity:number}>){
 scene.traverse(object=>{
  const mesh=object as T.Mesh;
  // Characters and what they carry were prepared without it.
  if(!mesh.isMesh||carried(mesh))return;
  for(const entry of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
   const material=entry as T.MeshStandardMaterial;
   if(!material.isMeshStandardMaterial||material.metalness<.3||material.envMap||done.has(material))continue;
   done.set(material,{envMap:material.envMap,envMapIntensity:material.envMapIntensity});
   material.envMap=sky;material.envMapIntensity=intensity;material.needsUpdate=true;
  }
 });
 return()=>{
  for(const[material,before]of done){if(material.envMap===sky){material.envMap=before.envMap;material.envMapIntensity=before.envMapIntensity;material.needsUpdate=true;}}
  done.clear();
 };
}
