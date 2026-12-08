import * as T from 'three';
import type {Seat} from '@afterlife/shared';
import {solveTwoBone} from './ik';
import {loungerSupportHeight} from '../loungerSupport';
import {BENCH_SEAT_HEIGHT} from '@afterlife/shared';
import {BONES,type BoneName,type Rig} from './rig';
import {seatedClip} from './seatedClip';

let base:T.AnimationClip|undefined;
/** A supported chaise pose: reclined torso, extended thighs and gently bent knees.
 * Ordinary animation tracks allow sit/stand fades to restore every joint normally. */
export function loungerClip(rig:Rig):T.AnimationClip{
 if(!base){
  const pose:Partial<Record<BoneName,[number,number,number]>>={
   hips:[-.94,0,0],spine:[.015,0,0],chest:[.015,0,0],head:[.06,0,0],
   leftUpperLeg:[-.63,0,.025],rightUpperLeg:[-.63,0,-.025],
   leftLowerLeg:[.32,0,0],rightLowerLeg:[.32,0,0],leftFoot:[.12,0,0],rightFoot:[.12,0,0],
   leftUpperArm:[.35,0,.13],rightUpperArm:[.35,0,-.13],
   leftLowerArm:[-1.18,0,.06],rightLowerArm:[-1.18,0,-.06],
  };
  const tracks:T.KeyframeTrack[]=[],e=new T.Euler(),q=new T.Quaternion();
  for(const bone of BONES){const values:number[]=[];for(const time of[0,2,4]){const r=pose[bone]??[0,0,0];e.set(r[0]+(bone==='chest'&&time===2?.006:0),r[1],r[2]);q.setFromEuler(e);values.push(q.x,q.y,q.z,q.w);}tracks.push(new T.QuaternionKeyframeTrack(bone+'.quaternion',[0,2,4],values));}
  tracks.push(new T.VectorKeyframeTrack('hips.position',[0,4],[0,.52,0,0,.52,0]));
  base=new T.AnimationClip('lounger-recline',4,tracks);
 }
 return seatedClip(base,rig,BENCH_SEAT_HEIGHT/rig.root.scale.y+.10);
}

const hip=new T.Vector3(),knee=new T.Vector3(),foot=new T.Vector3(),target=new T.Vector3(),pole=new T.Vector3(),forward=new T.Vector3(),desired=new T.Quaternion(),parent=new T.Quaternion(),pitch=new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),-1.1);
/** Support heels on the chaise contour rather than planting the feet on the floor. */
export function reclinedFeet(rig:Rig,seat:Seat,yaw:number,floor:number){
 forward.set(Math.sin(yaw),0,Math.cos(yaw));desired.setFromAxisAngle(T.Object3D.DEFAULT_UP,yaw).multiply(pitch);
 for(const side of['left','right']as const){
  const upper=rig.bones[`${side}UpperLeg`],lower=rig.bones[`${side}LowerLeg`],end=rig.bones[`${side}Foot`];
  upper.getWorldPosition(hip);lower.getWorldPosition(knee);end.getWorldPosition(foot);
  const reach=(hip.distanceTo(knee)+knee.distanceTo(foot))*.96;
  target.copy(hip).addScaledVector(forward,reach);
  const along=(target.x-seat.x)*Math.sin(seat.ry)+(target.z-seat.z)*Math.cos(seat.ry);
  target.y=floor+loungerSupportHeight(along)+.075*rig.root.scale.y;
  pole.copy(hip).addScaledVector(forward,reach*.45);pole.y+=.4*rig.root.scale.y;
  solveTwoBone(upper,lower,end,target,pole,1);
  lower.getWorldQuaternion(parent).invert();end.quaternion.copy(parent.multiply(desired));end.updateMatrixWorld(true);
 }
}
