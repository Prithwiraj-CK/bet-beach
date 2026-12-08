import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {resortShine} from '../src/game/resortShine';
import {resortPresence} from '../src/game/avatar/resortPresence';

test('only polished surfaces reflect the sky, never characters, and leaving restores them',()=>{
 const scene=new T.Group(),person=new T.Group(),apron=new T.MeshStandardMaterial({metalness:.4}),sky=new T.Texture(),gold=new T.MeshStandardMaterial({metalness:.67}),floor=new T.MeshStandardMaterial();
 scene.add(new T.Mesh(new T.BoxGeometry(),gold),new T.Mesh(new T.BoxGeometry(),floor));
 person.userData.person=true;person.add(new T.Mesh(new T.BoxGeometry(),apron));scene.add(person);
 const undo=resortShine(scene,sky,.36,new Map());
 assert.equal(apron.envMap,null);
 assert.equal(gold.envMap,sky);assert.equal(floor.envMap,null);
 undo();assert.equal(gold.envMap,null);assert.equal(gold.envMapIntensity,1);
});
test('island lighting can run before preparation and again for held things, then restores all',()=>{
 const root=new T.Group(),own=new T.MeshStandardMaterial(),body=new T.Mesh(new T.BoxGeometry(),own),rig={root} as never;
 root.add(body);
 const undo=resortPresence(rig),first=body.material;assert.notEqual(first,own);
 const held=new T.MeshStandardMaterial(),cup=new T.Mesh(new T.BoxGeometry(),held);root.add(cup);
 assert.equal(resortPresence(rig),undo);assert.equal(body.material,first,'not copied twice');assert.notEqual(cup.material,held);
 undo();assert.equal(body.material,own);assert.equal(cup.material,held);
 resortPresence(rig);assert.notEqual(body.material,own,'can be applied again after undoing');
});
