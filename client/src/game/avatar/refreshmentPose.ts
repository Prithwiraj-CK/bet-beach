import * as T from 'three';
import type {Rig} from './rig';
import {solveTwoBone} from './ik';
const cupAxis=new T.Vector3(1,0,0),rimOffset=new T.Vector3();
const target=new T.Vector3(),pole=new T.Vector3(),start=new T.Vector3(),mouth=new T.Vector3(),rotation=new T.Quaternion(),parent=new T.Quaternion();
const smooth=(t:number)=>{const x=T.MathUtils.clamp(t,0,1);return x*x*(3-2*x);};
/** A single 2.4 second serving action: lift, contact, then return without a jump. */
export function biteWeight(age:number){return age<.65?smooth(age/.65):age<1.15?1:1-smooth((age-1.15)/.85);}
export const REFRESHMENT_ANCHOR={cup:[.025,-.085,.065],plate:[0,-.045,.055],bite:[0,-.045,.045]} as const;
function reach(rig:Rig,side:'left'|'right',point:T.Vector3){
 const b=rig.bones,sign=side==='left'?1:-1;
 b.chest.localToWorld(pole.set(sign*.52,-.24,.15));
 solveTwoBone(b[`${side}UpperArm`],b[`${side}LowerArm`],b[`${side}Hand`],point,pole,1);
 rig.root.getWorldQuaternion(rotation);b[`${side}LowerArm`].getWorldQuaternion(parent).invert();
 b[`${side}Hand`].quaternion.copy(parent.multiply(rotation));b[`${side}Hand`].updateMatrixWorld(true);
}
/** Keep the plate in the left hand. Only the small bite reaches the lips. */
export function eatingPose(rig:Rig,weight:number){
 const b=rig.bones;
 b.chest.localToWorld(target.set(.27,-.22,.34));reach(rig,'left',target);
 b.chest.localToWorld(start.set(-.25,-.19,.34));
 b.head.localToWorld(mouth.set(0,rig.motion ? .06 : .035,.19));
 rig.root.getWorldQuaternion(rotation);
 target.copy(mouth).sub(pole.set(...REFRESHMENT_ANCHOR.bite).multiplyScalar(rig.root.scale.y).applyQuaternion(rotation));
 target.lerpVectors(start,target,weight);reach(rig,'right',target);
}
/** Fit the actual cup rim to the mouth instead of burying the whole cup in the head. */
export function refreshmentDrinkPose(rig:Rig,weight:number,toast=0,tall=false,pitch=0){
 const b=rig.bones;b.chest.localToWorld(start.set(-.27,-.16+toast*.32,.32));
 b.head.localToWorld(mouth.set(0,rig.motion ? .06 : .035,.20));
 rig.root.getWorldQuaternion(rotation);
 // Carried cups have no additional wrist-local rotation. Rim is in model metres.
 rimOffset.set(0,tall?.086:.053,0).applyAxisAngle(cupAxis,pitch);
 rimOffset.add(pole.set(...REFRESHMENT_ANCHOR.cup));
 target.copy(mouth).sub(rimOffset.multiplyScalar(rig.root.scale.y).applyQuaternion(rotation));
 target.lerpVectors(start,target,weight);reach(rig,'right',target);
}
