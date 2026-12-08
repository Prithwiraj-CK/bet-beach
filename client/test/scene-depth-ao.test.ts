import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {GTAOPass} from 'three/addons/postprocessing/GTAOPass.js';
import {attachSceneDepth,SceneDepthAO} from '../src/game/SceneDepthAO';

test('AO follows the current ping-pong scene depth across swaps and resizes',t=>{
 const a=new T.WebGLRenderTarget(640,360),b=a.clone();attachSceneDepth([a,b]);
 assert.notEqual(a.depthTexture,b.depthTexture);assert.ok(a.depthBuffer&&b.depthBuffer);
 const pass=new SceneDepthAO(new T.Scene(),new T.PerspectiveCamera(),320,180);
 const seen:T.DepthTexture[]=[];
 t.mock.method(GTAOPass.prototype,'render',function(this:GTAOPass){
  seen.push(this.depthTexture);assert.equal(this.gtaoMaterial.uniforms.tDepth.value,this.depthTexture);
  assert.equal(this.gtaoMaterial.defines.NORMAL_VECTOR_TYPE,0,'normals come from scene depth, with no second geometry pass');
 });
 let disposed=0;a.depthTexture!.addEventListener('dispose',()=>disposed++);b.depthTexture!.addEventListener('dispose',()=>disposed++);
 pass.render({} as T.WebGLRenderer,b,a);pass.render({} as T.WebGLRenderer,a,b);
 a.setSize(800,450);b.setSize(800,450);pass.setSize(416,234);pass.render({} as T.WebGLRenderer,b,a);
 assert.deepEqual(seen,[a.depthTexture,b.depthTexture,a.depthTexture]);
 assert.equal(a.depthTexture!.image.width,640,'attachment keeps its own reference until renderer resize');
 pass.dispose();assert.equal(disposed,0,'AO must not dispose borrowed scene depth');a.dispose();b.dispose();
});
