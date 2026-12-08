import { AnimationClip, AnimationMixer, LoopRepeat, Object3D, PropertyBinding, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { ImportedClip } from '@afterlife/shared';
import { TICK_RATE } from '@afterlife/shared';

export interface NativeMotionTarget {
  asset: string;
  root: Object3D;
  /** Original glTF names -> actual nodes (canonical bones are renamed by createRig). */
  nodes: Map<string, Object3D>;
  active: boolean;
}

/** Reject incomplete/wrong-target assets before anything takes control of the avatar. */
export function bindImportedClip(clip: AnimationClip, spec: ImportedClip, target: NativeMotionTarget): AnimationClip {
  if (clip.name!==spec.name || Math.abs(clip.duration-spec.duration)>1e-5 || clip.tracks.length===0) throw Error('Imported clip metadata mismatch');
  const bound=clip.clone();
  for(const track of bound.tracks){
    const parsed=PropertyBinding.parseTrackName(track.name);
    if(parsed.objectName || parsed.propertyIndex!==undefined || !['position','quaternion','scale'].includes(parsed.propertyName)) throw Error('Unsupported imported track');
    const node=parsed.nodeName==='__afterlife_motion_root'?target.root:target.nodes.get(parsed.nodeName);
    if(!node)throw Error('Imported clip addresses missing node: '+parsed.nodeName);
    if(!track.validate() || !Array.from(track.values).every(Number.isFinite)) throw Error('Invalid imported keyframes');
    if(track.times[0]!==0 || Math.abs(track.times[track.times.length-1]-spec.duration)>1e-5)throw Error('Imported track has incomplete timing');
    track.name=node.uuid+'.'+parsed.propertyName;
  }
  return bound;
}

async function fetchImportedClip(spec: ImportedClip, target: NativeMotionTarget, base: string): Promise<AnimationClip> {
  const asset=spec.targets[target.asset];
  if(spec.status!=='verified' || !asset)throw Error('Animation is not verified for '+target.asset);
  const url=new URL(asset.url,new URL(base,window.location.href));
  if(url.origin!==window.location.origin)throw Error('Imported clips must be hosted with the game');
  if(!globalThis.crypto?.subtle)throw Error('Open the HTTPS game link and try this animation again.');
  const [response,modelResponse]=await Promise.all([fetch(url),fetch(new URL(`avatars/${target.asset}.glb`,new URL(base,window.location.href)))]);
  if(!response.ok || !modelResponse.ok)throw Error('Could not load animation or target model');
  const [bytes,modelBytes]=await Promise.all([response.arrayBuffer(),modelResponse.arrayBuffer()]);
  const hash=async(b:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');
  if(await hash(bytes)!==asset.sha256 || await hash(modelBytes)!==asset.targetSha256)throw Error('Animation or target model hash mismatch');
  const gltf=await new GLTFLoader().parseAsync(bytes,new URL('.',url).href);
  if(gltf.animations.length!==1)throw Error('Expected exactly one imported animation');
  return bindImportedClip(gltf.animations[0],spec,target);
}

// Reuse the verified preflight for this exact skeleton instance when playback starts.
const verifiedClips = new WeakMap<NativeMotionTarget, Map<string, Promise<AnimationClip>>>();
export function loadImportedClip(spec: ImportedClip, target: NativeMotionTarget, base: string): Promise<AnimationClip> {
  const asset = spec.targets[target.asset];
  if (spec.status !== 'verified' || !asset) return Promise.reject(new Error('Animation is not verified for ' + target.asset));
  const key = `${base}:${spec.id}:${spec.name}:${asset.url}:${asset.sha256}:${asset.targetSha256}`;
  let clips = verifiedClips.get(target);
  if (!clips) { clips = new Map(); verifiedClips.set(target, clips); }
  const cached = clips.get(key);
  if (cached) return cached;
  const request = fetchImportedClip(spec, target, base).catch(error => { clips!.delete(key); throw error; });
  clips.set(key, request);
  return request;
}

/** Source-time sampling: late joins and long frames land on the same server time.
 * No procedural pose is silently substituted when a requested import fails.
 */
export class ImportedPlayback {
  private mixer: AnimationMixer;
  private saved: {node:Object3D;position:Vector3;rotation:Quaternion;scale:Vector3}[]=[];
  private duration=0;
  constructor(private target:NativeMotionTarget){this.mixer=new AnimationMixer(target.root);}
  hold(){
    this.stop();
    this.saved=[this.target.root,...new Set(this.target.nodes.values())].map(node=>({node,position:node.position.clone(),rotation:node.quaternion.clone(),scale:node.scale.clone()}));
    this.target.active=true;
  }
  start(bound:AnimationClip){
    this.hold();
    this.duration=bound.duration;
    this.mixer.clipAction(bound).setLoop(LoopRepeat,Infinity).play();
  }
  sample(elapsed:number){
    if(!this.target.active || this.duration<=0)return;
    if(!Number.isFinite(elapsed)){this.stop();return;}
    this.mixer.setTime(Math.max(0,elapsed)%this.duration);
  }
  sampleServerTick(tick:number,startedTick:number){
    this.sample((tick-startedTick)/TICK_RATE);
  }
  stop(){
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.target.root);
    for(const {node,position,rotation,scale} of this.saved){node.position.copy(position);node.quaternion.copy(rotation);node.scale.copy(scale);}
    this.saved=[];this.target.active=false;this.duration=0;
  }
}
