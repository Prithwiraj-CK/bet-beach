import { Vector3, type Camera } from 'three';

const forward = new Vector3();
const up = new Vector3();
const smoothingSeconds = .03;

function setParam(param: AudioParam, value: number, time: number, snap: boolean): void {
  if (snap) {
    param.cancelScheduledValues(time);
    param.setValueAtTime(value, time);
  } else {
    param.setTargetAtTime(value, time, smoothingSeconds);
  }
}

/** The camera sets the direction of hearing. The caller supplies the listening position. */
export function setSpatialListener(context: AudioContext, camera: Camera, position: Vector3, snap = false): void {
  const listener = context.listener;
  camera.getWorldDirection(forward);
  up.set(0, 1, 0).applyQuaternion(camera.quaternion);
  const time = context.currentTime;
  if (listener.positionX) {
    setParam(listener.positionX, position.x, time, snap);
    setParam(listener.positionY, position.y, time, snap);
    setParam(listener.positionZ, position.z, time, snap);
    setParam(listener.forwardX, forward.x, time, snap);
    setParam(listener.forwardY, forward.y, time, snap);
    setParam(listener.forwardZ, forward.z, time, snap);
    setParam(listener.upX, up.x, time, snap);
    setParam(listener.upY, up.y, time, snap);
    setParam(listener.upZ, up.z, time, snap);
  } else {
    listener.setPosition(position.x, position.y, position.z);
    listener.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
  }
}
