import { createElement, useCallback } from 'react';
import * as THREE from 'three';
import type { ResortPart } from './resortDesign';

/** R3F constructs a new mesh when args change (including a graphics-tier switch).
 * Populate every new ref, even when the placement array itself is unchanged. */
export function ResortBatch({values,geometry,material}:{values:ResortPart[];geometry:THREE.BufferGeometry;material:THREE.Material}) {
  const mount=useCallback((mesh:THREE.InstancedMesh|null)=>{
    if(!mesh)return;
    const object=new THREE.Object3D();
    values.forEach((part,index)=>{
      object.position.set(...part.at);object.rotation.set(part.rx,part.ry,part.rz);object.scale.set(...part.size);
      object.updateMatrix();mesh.setMatrixAt(index,object.matrix);
    });
    mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();
  },[values]);
  // Glass and textiles don't need opaque silhouette shadows. Chair frames and
  // the existing contact shadows still anchor cushions to the floor.
  // Small planting and blossom (the 'bud' shape) is skipped too.
  const castShadow=values[0].shape!=='bud'&&!['glass','linen','velvet','lamp','blue','gold','leafLight','bloom','coral'].includes(values[0].mat);
  return createElement('instancedMesh',{ref:mount,args:[geometry,material,values.length],castShadow,receiveShadow:true});
}
