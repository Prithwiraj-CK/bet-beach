import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement,useLayoutEffect,useRef} from 'react';
import {create} from '@react-three/test-renderer';
import * as T from 'three';
import {ResortBatch} from '../src/game/ResortBatch';
import type {ResortPart} from '../src/game/resortDesign';

Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
if(typeof self==='undefined')Object.defineProperty(globalThis,'self',{value:{requestAnimationFrame:()=>0,cancelAnimationFrame(){}},configurable:true});

const placements:ResortPart[]=[
 {at:[-8,1,0],size:[5,2,4],rx:0,ry:0,rz:0,shape:'box',mat:'stone'},
 {at:[1,2,-3],size:[3,4,2],rx:0,ry:Math.PI/2,rz:0,shape:'box',mat:'stone'},
];
const expected=[
 [5,0,0,0, 0,2,0,0, 0,0,4,0, -8,1,0,1],
 [0,0,-3,0, 0,4,0,0, 2,0,0,0, 1,2,-3,1],
];
function check(mesh:T.InstancedMesh){
 assert.equal(mesh.count,2);const matrix=new T.Matrix4();
 for(let i=0;i<2;i++){mesh.getMatrixAt(i,matrix);matrix.elements.forEach((value,j)=>assert.ok(Math.abs(value-expected[i][j])<1e-5,`instance ${i}, matrix ${j}: ${value} expected ${expected[i][j]}`));}
 assert.ok(mesh.boundingSphere&&mesh.boundingSphere.radius>5,'transformed bounds must survive for frustum culling');
}

test('real R3F mesh reconstruction preserves resort placements through repeated geometry and material changes',async()=>{
 let geometry=new T.BoxGeometry(),material=new T.MeshStandardMaterial();
 const renderer=await create(createElement(ResortBatch,{values:placements,geometry,material}));
 try{
  let mesh=renderer.scene.find(node=>(node.instance as T.InstancedMesh).isInstancedMesh).instance as T.InstancedMesh;check(mesh);
  for(let i=0;i<12;i++){
   const old=mesh,oldGeometry=geometry,oldMaterial=material;
   if(i%2===0)geometry=new T.BoxGeometry(1,1,1,i%3+1,i%3+1,i%3+1);else material=new T.MeshStandardMaterial({color:i%3?'#0b8178':'#e9dfc9'});
   await renderer.update(createElement(ResortBatch,{values:placements,geometry,material}));
   mesh=renderer.scene.find(node=>(node.instance as T.InstancedMesh).isInstancedMesh).instance as T.InstancedMesh;
   assert.notEqual(mesh,old,'the renderer must exercise constructor replacement, not a simulated callback');check(mesh);
   if(oldGeometry!==geometry)oldGeometry.dispose();if(oldMaterial!==material)oldMaterial.dispose();
  }
  const expanded=[...placements,{...placements[0],at:[16,2,9] as [number,number,number]}];
  await renderer.update(createElement(ResortBatch,{values:expanded,geometry,material}));
  mesh=renderer.scene.find(node=>(node.instance as T.InstancedMesh).isInstancedMesh).instance as T.InstancedMesh;
  const last=new T.Matrix4();mesh.getMatrixAt(2,last);assert.equal(mesh.count,3);assert.equal(last.elements[12],16);assert.equal(last.elements[14],9);
  await renderer.update(createElement(ResortBatch,{values:placements,geometry,material}));check(renderer.scene.find(node=>(node.instance as T.InstancedMesh).isInstancedMesh).instance as T.InstancedMesh);
 }finally{await renderer.unmount();geometry.dispose();material.dispose();}
});

/** Frozen pre-fix lifecycle, included only to prove the cause on the same reconciler. */
function LegacyBatch({values,geometry,material}:Parameters<typeof ResortBatch>[0]){
 const ref=useRef<T.InstancedMesh>(null);
 useLayoutEffect(()=>{const object=new T.Object3D();values.forEach((p,i)=>{object.position.set(...p.at);object.rotation.set(p.rx,p.ry,p.rz);object.scale.set(...p.size);object.updateMatrix();ref.current!.setMatrixAt(i,object.matrix);});ref.current!.instanceMatrix.needsUpdate=true;ref.current!.computeBoundingSphere();},[values]);
 return createElement('instancedMesh',{ref,args:[geometry,material,values.length]});
}
test('frozen old lifecycle reproduces collapsed resort geometry when only the graphics resources change',async()=>{
 const low=new T.BoxGeometry(),high=new T.BoxGeometry(1,1,1,2,2,2),material=new T.MeshStandardMaterial();
 const renderer=await create(createElement(LegacyBatch,{values:placements,geometry:low,material}));
 try{
  const before=renderer.scene.find(node=>(node.instance as T.InstancedMesh).isInstancedMesh).instance as T.InstancedMesh;check(before);
  await renderer.update(createElement(LegacyBatch,{values:placements,geometry:high,material}));
  const after=renderer.scene.find(node=>(node.instance as T.InstancedMesh).isInstancedMesh).instance as T.InstancedMesh,matrix=new T.Matrix4();
  assert.notEqual(after,before);after.getMatrixAt(0,matrix);
  assert.deepEqual(matrix.elements,new T.Matrix4().elements,'old placement effect never repopulates the new mesh');
  assert.notEqual(matrix.elements[12],expected[0][12]);
 }finally{await renderer.unmount();low.dispose();high.dispose();material.dispose();}
});
