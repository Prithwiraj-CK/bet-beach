import {DepthTexture,UnsignedIntType,type WebGLRenderer,type WebGLRenderTarget} from 'three';
import {GTAOPass} from 'three/addons/postprocessing/GTAOPass.js';

/** Give both ping-pong buffers their own depth attachment. The renderer/targets
 * own their lifetime. This avoids another full scene render for resort AO. */
export function attachSceneDepth(targets:readonly WebGLRenderTarget[]) {
 for(const target of targets){
  target.depthBuffer=true;
  target.depthTexture=new DepthTexture(target.width,target.height,UnsignedIntType);
 }
}

/** Reconstruct normals from the scene pass's actual current depth buffer. */
export class SceneDepthAO extends GTAOPass {
 override render(renderer:WebGLRenderer,writeBuffer:WebGLRenderTarget,readBuffer:WebGLRenderTarget){
  if(!readBuffer.depthTexture)throw Error('Scene depth attachment is required for resort AO.');
  this.setGBuffer(readBuffer.depthTexture);
  super.render(renderer,writeBuffer,readBuffer,0,false);
 }
}
