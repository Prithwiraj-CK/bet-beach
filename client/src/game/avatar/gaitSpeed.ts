import {AnimationClip,AnimationMixer,Bone,Group,Vector3} from 'three';
import type {Rig} from './rig';

/** How fast the ground must move under this rig for a clip's planted foot not to
 * slide, measured on a bone-only copy in the rig's own unscaled units. */
export function gaitSpeed(rig: Rig, clip: AnimationClip): { speed: number } {
  const feet: Bone[] = [];
  function copy(source: Bone): Bone {
    const bone = new Bone();
    bone.name = source.name;
    bone.position.copy(source.position); bone.quaternion.copy(source.quaternion); bone.scale.copy(source.scale);
    if (source === rig.bones.leftFoot) feet[0] = bone;
    if (source === rig.bones.rightFoot) feet[1] = bone;
    for (const child of source.children) if (child instanceof Bone) bone.add(copy(child));
    return bone;
  }
  const root = new Group();
  root.add(copy(rig.bones.hips));
  const mixer = new AnimationMixer(root);
  mixer.clipAction(clip).play();
  const count = 96, step = clip.duration / count, point = new Vector3();
  const tracks = [[] as Vector3[], [] as Vector3[]];
  for (let frame = 0; frame < count; frame++) {
    mixer.setTime(frame * step);
    root.updateMatrixWorld(true);
    feet.forEach((foot, i) => tracks[i].push(foot.getWorldPosition(point).clone()));
  }
  mixer.stopAllAction(); mixer.uncacheRoot(root);
  const speeds: number[] = [];
  for (const track of tracks) {
    const heights = track.map(p => p.y), min = Math.min(...heights), max = Math.max(...heights), low = min + (max - min) * .16;
    for (let i = 0; i < count; i++) {
      const a = track[i], b = track[(i + 1) % count];
      // Planted: near the floor and travelling backwards under the body.
      if (a.y <= low && b.y <= low && b.z < a.z) speeds.push((a.z - b.z) / step);
    }
  }
  speeds.sort((a, b) => a - b);
  return { speed: speeds.length ? speeds[speeds.length >> 1] : 0 };
}
