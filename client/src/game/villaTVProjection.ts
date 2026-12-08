import { Matrix4, Vector4 } from 'three';
import type { Camera } from 'three';
import { RESORT_TV_SCREEN } from '@afterlife/shared';
import type { TVScreen } from '@afterlife/shared';

const planes=new Map<TVScreen,Matrix4>();
const clip=new Matrix4(),point=new Vector4();
/** CSS projection of the physical TV. Distance and viewport clipping must not
 * detach its player into a separate window. The browser clips the projected plane.
 */
export function tvProjection(camera:Camera,width:number,height:number,screen:TVScreen=RESORT_TV_SCREEN):string|undefined {
  const sin=Math.sin(screen.ry),cos=Math.cos(screen.ry);
  if((camera.position.x-screen.x)*sin+(camera.position.z-screen.z)*cos<=0)return;
  let plane=planes.get(screen);
  if(!plane){
    plane=new Matrix4().set(cos*screen.width/960,0,sin,screen.x-cos*screen.width/2,
      0,-screen.height/540,0,screen.y+screen.height/2,
      -sin*screen.width/960,0,cos,screen.z+sin*screen.width/2, 0,0,0,1);
    planes.set(screen,plane);
  }
  clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(plane);
  const corners=[];
  for(const [x,y] of [[0,0],[960,0],[0,540],[960,540]]){
    point.set(x,y,0,1).applyMatrix4(clip);
    if(point.w<=0||point.z/point.w< -1||point.z/point.w>1)return;
    corners.push({x:(point.x/point.w+1)*width/2,y:(1-point.y/point.w)*height/2});
  }
  const minX=Math.min(...corners.map(p=>p.x)),maxX=Math.max(...corners.map(p=>p.x));
  const minY=Math.min(...corners.map(p=>p.y)),maxY=Math.max(...corners.map(p=>p.y));
  if(maxX<=0||maxY<=0||minX>=width||minY>=height)return;
  const e=clip.elements,values=[];
  for(let i=0;i<16;i+=4)values.push((e[i]+e[i+3])*width/2,(e[i+3]-e[i+1])*height/2,0,e[i+3]);
  // CSS rejects singular 4x4 matrices, even when their 2D homography is valid.
  values[8]=0;values[9]=0;values[10]=1;values[11]=0;
  return `matrix3d(${values.join(',')})`;
}
