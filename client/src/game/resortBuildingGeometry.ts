import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {RESORT_PAVILIONS} from '@afterlife/shared';

/** Shapes the island's buildings are finished with: turned columns and roof edges. */

/** A fluted stone column from floor to `height`: plinth, base mouldings, a shaft
 * that swells and tapers, neck, echinus and square abacus. The shaft stays inside
 * the 0.48 m collision box of each post. */
export function columnGeometry(height:number,segments:number){
 const profile:[number,number][]=[[.31,.22],[.33,.265],[.31,.31],[.265,.325],[.29,.37],[.25,.4]];
 for(let i=0;i<=4;i++){const t=i/4;profile.push([.232+Math.sin(t*Math.PI*.85)*.014-t*.034,.44+t*(height-1.08)]);}
 profile.push([.196,height-.6],[.24,height-.575],[.24,height-.53],[.2,height-.505],[.2,height-.4],[.235,height-.375],[.34,height-.22],[.345,height-.19]);
 const turned=new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),segments);
 const uv=turned.getAttribute('uv'),position=turned.getAttribute('position');
 // Nine shallow flutes down the shaft, when there are segments enough to show them.
 if(segments>=36)for(let i=0;i<position.count;i++){
  const y=position.getY(i);if(y<.46||y>height-.66)continue;
  const x=position.getX(i),z=position.getZ(i),groove=1-.085*Math.pow(Math.abs(Math.sin(Math.atan2(x,z)*4.5)),.6);
  position.setXYZ(i,x*groove,y,z*groove);
 }
 turned.computeVertexNormals();
 // Metres on both axes, so the stone's grain keeps its size whatever the height.
 for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*1.5/1.4,position.getY(i)/1.4);
 const plinth=new T.BoxGeometry(.7,.22,.7);plinth.translate(0,.11,0);
 const abacus=new T.BoxGeometry(.76,.2,.76);abacus.translate(0,height-.1,0);
 const parts=[turned.toNonIndexed(),plinth.toNonIndexed(),abacus.toNonIndexed()];
 const merged=mergeGeometries(parts)!;
 turned.dispose();plinth.dispose();abacus.dispose();parts.forEach(p=>p.dispose());
 merged.computeBoundingSphere();return merged;
}

export interface Placed{at:T.Vector3;turn:T.Quaternion;scale:T.Vector3}
const along=new T.Vector3(1,0,0);
/** A unit-length piece laid from `a` to `b` along its local x. */
function laid(a:T.Vector3,b:T.Vector3,thickness=1):Placed{
 const direction=b.clone().sub(a),length=direction.length();
 return {at:a.clone().add(b).multiplyScalar(.5),turn:new T.Quaternion().setFromUnitVectors(along,direction.normalize()),scale:new T.Vector3(length,thickness,thickness)};
}

/** Where every ridge cap, eave tile, gutter run and rafter end goes. The roof is the
 * hip frustum drawn for each pavilion: eaves 2.7 m wider than it, 2.4 m high. */
export function roofTrim(spacing=1){
 const caps:Placed[]=[],tiles:Placed[]=[],gutters:Placed[]=[],rafters:Placed[]=[];
 for(const{x,z,w,d,h,flat}of RESORT_PAVILIONS){
  if(flat)continue;
  const W=(w+2.7)/2,D=(d+2.7)/2,base=h+.36,top=h+2.76,ridge=.56*W;
  const point=(px:number,py:number,pz:number)=>new T.Vector3(x+px,py,z+pz);
  caps.push(laid(point(-ridge,top+.03,0),point(ridge,top+.03,0),1.15));
  for(const sx of[-1,1])for(const sz of[-1,1])caps.push(laid(point(sx*W,base+.07,sz*D),point(sx*ridge,top+.03,0)));
  for(const side of[0,1,2,3]){
   const alongX=side<2,sign=side%2?1:-1,half=alongX?W:D;
   const edge=(u:number,y:number,out:number)=>alongX?point(u,y,sign*(D+out)):point(sign*(W+out),y,u);
   gutters.push(laid(edge(-half-.08,base-.13,.06),edge(half+.08,base-.13,.06)));
   // Rounded tile ends overhanging the gutter, pointing down the slope.
   const turn=new T.Quaternion().setFromEuler(new T.Euler(0,alongX?(sign>0?0:Math.PI):sign*Math.PI/2,0));
   for(let u=-half+.18;u<half-.1;u+=.3*spacing)tiles.push({at:edge(u,base+.045,-.08),turn,scale:new T.Vector3(1,1,1)});
   for(let u=-half+1.5;u<half-1.4;u+=1.15*spacing)rafters.push({at:edge(u,h-.12,-.62),turn,scale:new T.Vector3(1,1,1)});
  }
 }
 return {caps,tiles,gutters,rafters};
}

export function trimGeometries(){
 const cap=new T.CylinderGeometry(.13,.13,1,8,1,false);cap.rotateZ(-Math.PI/2);
 // A half-round cover tile, 36 cm long, its open side down and tipped with the roof.
 const tile=new T.CylinderGeometry(.085,.1,.36,7,1,true,Math.PI/2,Math.PI);tile.rotateX(-Math.PI/2);tile.rotateX(.28);
 const gutter=new T.CylinderGeometry(.085,.085,1,8,1,true,0,Math.PI);gutter.rotateZ(-Math.PI/2);
 const rafter=new T.BoxGeometry(.11,.17,1.05);
 return {cap,tile,gutter,rafter};
}
