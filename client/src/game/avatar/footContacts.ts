import { AnimationClip, AnimationMixer, Bone, Group, Vector3 } from 'three';
import type { Rig } from './rig';
import type { FootContact } from '../../audio/footsteps';

/** Calibrate the two contacts on a bone-only copy; never change the visible rig or allocate another mesh. */
export function footContacts(rig: Rig, clip: AnimationClip): FootContact[] {
  const feet: Bone[]=[];
  function copyBone(source: Bone): Bone {
    const bone=new Bone();
    bone.name=source.name;
    bone.position.copy(source.position); bone.quaternion.copy(source.quaternion); bone.scale.copy(source.scale);
    if(source===rig.bones.leftFoot) feet[0]=bone;
    if(source===rig.bones.rightFoot) feet[1]=bone;
    for(const child of source.children) if(child instanceof Bone) bone.add(copyBone(child));
    return bone;
  }
  const root=new Group();
  root.add(copyBone(rig.bones.hips));
  const mixer=new AnimationMixer(root), action=mixer.clipAction(clip);
  action.play();
  const count=120, heights=[[] as number[],[] as number[]], point=new Vector3();
  for(let frame=0;frame<count;frame++) {
    mixer.setTime(frame/count*clip.duration);
    root.updateMatrixWorld(true);
    feet.forEach((foot,i) => heights[i].push(foot.getWorldPosition(point).y));
  }
  mixer.stopAllAction(); mixer.uncacheRoot(root);
  return heights.map((values,foot) => {
    const min=Math.min(...values), max=Math.max(...values), threshold=min+(max-min)*.12;
    let frame=values.indexOf(min);
    for(let back=0;back<count-1;back++) {
      const previous=(frame+count-1)%count;
      if(values[previous]>threshold) break;
      frame=previous;
    }
    return {foot:foot===0 ? 'left' : 'right',phase:frame/count} as FootContact;
  }).sort((a,b)=>a.phase-b.phase);
}
