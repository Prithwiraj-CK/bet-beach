import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

/** Original models built in code, so they cost no download. Colours are baked into
 * vertices; one material draws every instance of a model. */
const colour=new T.Color();
function painted(source:T.BufferGeometry,hex:string|((p:T.Vector3)=>string)){
 const g=source.index?source.toNonIndexed():source;if(g!==source)source.dispose();
 const position=g.getAttribute('position'),data=new Float32Array(position.count*3),p=new T.Vector3();
 for(let i=0;i<position.count;i++){colour.set(typeof hex==='string'?hex:hex(p.fromBufferAttribute(position,i)));data.set([colour.r,colour.g,colour.b],i*3);}
 g.setAttribute('color',new T.BufferAttribute(data,3));
 if(!g.getAttribute('uv'))g.setAttribute('uv',new T.BufferAttribute(new Float32Array(position.count*2),2));
 return g;
}
function merge(parts:T.BufferGeometry[]){const g=mergeGeometries(parts)!;parts.forEach(p=>p.dispose());g.computeBoundingSphere();return g;}

/** Low, High and Ultra detail: `true` means low, `false` full. */
export type Detail=boolean|0|1|2;
const level=(d:Detail)=>typeof d==='number'?d:d?0:2;
const tube=(points:[number,number,number][],radius:number,hex:string,segments=8)=>painted(new T.TubeGeometry(new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p))),segments,radius,5,false),hex);
const block=(size:[number,number,number],at:[number,number,number],radius:number,hex:string,detail=1,tilt=0)=>{
 const g=new RoundedBoxGeometry(...size,detail,radius);if(tilt)g.rotateX(tilt);g.translate(...at);return painted(g,hex);
};

/** Open-armed lounge chair. Faces +z with its cushion top at the 0.46 m seat height. */
export function chairFrame(){
 const wood='#6b4128',brass='#c9a25c',parts:T.BufferGeometry[]=[];
 for(const x of[-.52,.52]){
  parts.push(tube([[x*1.04,0,.47],[x,.3,.44],[x,.66,.41]],.038,wood));
  parts.push(tube([[x*1.04,0,-.5],[x,.34,-.42],[x*.96,.76,-.45],[x*.9,1.12,-.52]],.038,wood,10));
  parts.push(tube([[x*.97,.72,-.45],[x*1.04,.7,-.08],[x*1.03,.665,.3],[x,.65,.5]],.044,wood,10));
  for(const[z,fx]of[[.47,x*1.04],[-.5,x*1.04]]){const cap=new T.CylinderGeometry(.043,.043,.07,6);cap.translate(fx,.035,z);parts.push(painted(cap,brass));}
 }
 parts.push(block([1.08,.09,.98],[0,.29,0],.03,wood));
 parts.push(tube([[-.47,1.1,-.52],[0,1.16,-.57],[.47,1.1,-.52]],.045,wood));
 for(const x of[-.3,-.15,0,.15,.3])parts.push(tube([[x,.34,-.43],[x,.75,-.49],[x,1.13,-.555]],.017,wood,5));
 return merge(parts);
}
/** Seat and back cushions, white so each chair can take its own fabric colour. */
export function chairCushions(detail:Detail=false){
 const d=level(detail)===2?2:1;
 return merge([block([.99,.14,.91],[0,.39,.015],.065,'#ffffff',d),block([.84,.44,.13],[0,.75,-.4],.062,'#ffffff',d,-.13),
  block([.5,.26,.11],[.12,.61,-.29],.052,'#d9c39a',d,-.2)]);
}
