import * as THREE from 'three';
import type { Rig } from './rig';
export function seatedClip(clip: THREE.AnimationClip, rig: Rig, hipHeight: number): THREE.AnimationClip {
  const localHeight = hipHeight - (rig.hipOffsetY ?? 0);
  const tracks = clip.tracks.map(track => {
    if (track.name !== 'hips.position') return track;
    const position = track.clone(), correction = localHeight - position.values[1];
    for (let i=1;i<position.values.length;i+=3) position.values[i] += correction;
    return position;
  });
  return new THREE.AnimationClip(clip.name,clip.duration,tracks);
}
