import { Frustum, Matrix4, Sphere } from 'three';
import type { Camera } from 'three';

const cameraBounds = new Frustum();
const projection = new Matrix4();
const body = new Sphere();
body.radius = 2.4;
let ready = false;

export function updateAvatarCameraBounds(camera: Camera) {
  camera.updateMatrixWorld();
  projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  cameraBounds.setFromProjectionMatrix(projection, camera.coordinateSystem);
  ready = true;
}

export function avatarOnCamera(x: number, z: number): boolean {
  body.center.set(x, 1.05, z);
  return !ready || cameraBounds.intersectsSphere(body);
}
