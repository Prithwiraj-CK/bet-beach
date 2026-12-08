import {MathUtils,Vector3} from 'three';
import type {Rig} from './rig';
import {solveTwoBone} from './ik';
const target=new Vector3(),pole=new Vector3();
const ease=(t:number,a:number,b:number)=>MathUtils.smoothstep(t,a,b);
/** Three-second preparation: collect, gently mix, pour, present, return to rest. */
export function bartenderHands(t:number) {
 const pour=ease(t,1.25,1.7),present=ease(t,2,2.45),settle=ease(t,2.65,3);
 const mixing=ease(t,.3,.55)*(1-ease(t,1.1,1.4));
 const sway=Math.sin((t-.4)*Math.PI*5)*.025*mixing;
 return {weight:ease(t,0,.55)*(1-settle),
  right:{x:-.22,y:1.25+.035*present,z:.38+.10*present},
  left:{x:.13-.27*pour+sway,y:1.40+.04*mixing,z:.27+.12*pour},
  tilt:-.95*pour*(1-ease(t,2.05,2.4)),visible:t>.5&&t<2.85};
}
/** Targets are relative to this avatar's feet and scale, so the fitted GLB's arms stay bounded. */
export function applyBartenderPose(rig:Rig,t:number) {
 const pose=bartenderHands(t);
 rig.root.updateWorldMatrix(true,true);
 for(const side of ['left','right'] as const){
  const hand=pose[side];rig.root.localToWorld(target.set(hand.x,hand.y,hand.z));
  rig.root.localToWorld(pole.set(side==='left'?.5:-.5,1,.12));
  solveTwoBone(rig.bones[`${side}UpperArm`],rig.bones[`${side}LowerArm`],rig.bones[`${side}Hand`],target,pole,pose.weight);
 }
}
