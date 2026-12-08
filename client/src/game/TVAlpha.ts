import {WebGLRenderTarget} from 'three';
import {SavePass} from 'three/addons/postprocessing/SavePass.js';
import {ShaderPass} from 'three/addons/postprocessing/ShaderPass.js';

/** Bloom/Bokeh replace alpha. Retain scene coverage for the browser TV window.
 * No media pixels are captured; only our scene's own coverage is used. */
export function createTVAlphaPasses(){
 const coverage=new SavePass(new WebGLRenderTarget(1,1,{depthBuffer:false}));
 const restore=new ShaderPass({
  uniforms:{tDiffuse:{value:null},tCoverage:{value:null}},
  vertexShader:'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
  fragmentShader:'uniform sampler2D tDiffuse;uniform sampler2D tCoverage;varying vec2 vUv;void main(){float a=texture2D(tCoverage,vUv).a;gl_FragColor=vec4(texture2D(tDiffuse,vUv).rgb*a,a);}',
 });
 restore.uniforms.tCoverage.value=coverage.renderTarget.texture;
 coverage.enabled=false;restore.enabled=false;
 return{coverage,restore};
}
