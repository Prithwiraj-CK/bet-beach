import {useEffect,useMemo} from 'react';
import {useFrame,useThree} from '@react-three/fiber';
import * as THREE from 'three';
import {resortDaylight} from './resortDaylight';

const vertex=`varying vec3 vPos;void main(){vec4 w=modelMatrix*vec4(position,1.);vPos=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`;
const fragment=`uniform float time;uniform float ocean;uniform float night;uniform vec4 bounds;uniform vec3 zenith;uniform vec3 horizon;uniform vec3 sunColor;uniform vec3 sunDirection;varying vec3 vPos;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
vec2 slope(vec2 q,float t){
 return vec2(cos(q.x*1.4+t*.9)*.7+cos(q.x*.6+q.y*1.1+t*.45)*.3+cos(q.x*3.1-q.y*1.7+t*1.6)*.22,
             cos(q.y*1.8-t*.7)*.55+cos(q.x*.6+q.y*1.1+t*.45)*.45+cos(q.y*2.9+q.x*1.3+t*1.3)*.22);
}
float caustics(vec2 p,float t){
 vec2 q=p+vec2(noise(p*.9+t*.21),noise(p*.9-t*.17))*1.5;
 float a=1.-abs(sin(q.x*2.1+t*.5)+sin(q.y*2.3-t*.42))*.5;
 return pow(max(a,0.),9.);
}
void main(){
 vec3 view=cameraPosition-vPos;float distance=length(view);view/=distance;
 // Fine ripples alias far away; flatten them with distance.
 float calm=1.-smoothstep(20.,120.,distance);
 vec2 s=slope(vPos.xz*mix(1.15,.34,ocean),time)*mix(.055,.085,ocean)*(.18+.82*calm);
 vec3 n=normalize(vec3(-s.x,1.,-s.y));
 float fresnel=.03+.97*pow(1.-max(dot(view,n),0.),5.);
 vec3 reflected=reflect(-view,n);
 vec3 sky=mix(horizon,zenith,pow(max(reflected.y,0.),.5));
 float glint=pow(max(dot(reflected,sunDirection),0.),mix(220.,140.,ocean))*(1.-night*.7);
 float light=1.-night*.82;
 vec3 body;float alpha=1.;
 if(ocean<.5){
  float edge=min(min(vPos.x-bounds.x,bounds.z-vPos.x),min(vPos.z-bounds.y,bounds.w-vPos.z));
  float depth=smoothstep(0.,6.,edge);
  body=mix(vec3(.09,.50,.47),vec3(.004,.17,.22),depth)*light;
  body+=vec3(.55,.9,.8)*caustics(vPos.xz*.8,time)*(.1-.05*depth)*calm*light;
  body*=.82+.18*smoothstep(0.,.55,edge);
  body+=vec3(.35,.5,.45)*(1.-smoothstep(.04,.2,edge))*light;
  body+=vec3(.02,.32,.38)*night*.35;
  // Clear enough to see the tiled floor from above, mirror-like at a glancing angle.
  alpha=clamp(mix(.10,.30,depth)+fresnel*.72+glint,0.,1.);
 }else{
  float shore=length(vec2(vPos.x/113.8,(vPos.z+4.)/103.8))-1.;
  body=mix(vec3(.07,.55,.52),vec3(.008,.12,.27),smoothstep(0.,.55,shore))*light;
  float wave=noise(vPos.xz*.45+vec2(time*.35,-time*.22));
  float foam=(1.-smoothstep(.004,.03+.012*sin(time*.9),abs(shore-.012)))*smoothstep(.3,.75,wave);
  foam+=(1.-smoothstep(.0,.008,abs(shore-.07-.012*sin(time*.55))))*smoothstep(.55,.85,wave)*.6;
  body=mix(body,vec3(.86,.93,.92)*light,clamp(foam,0.,1.));
 }
 vec3 color=mix(body,sky,fresnel*mix(.55,.8,ocean))+sunColor*glint*1.6;
 if(ocean>.5)color=mix(color,horizon,smoothstep(160.,640.,distance));
 gl_FragColor=vec4(color,alpha);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`;

export function ResortWater({ocean=false,at,size}:{ocean?:boolean;at:[number,number,number];size:[number,number]}){
 const renderer=useThree(s=>s.gl);
 const material=useMemo(()=>renderer instanceof THREE.WebGLRenderer?new THREE.ShaderMaterial({vertexShader:vertex,fragmentShader:fragment,transparent:!ocean,depthWrite:ocean,
  uniforms:{time:{value:0},ocean:{value:ocean?1:0},night:{value:0},bounds:{value:new THREE.Vector4(at[0]-size[0]/2,at[2]-size[1]/2,at[0]+size[0]/2,at[2]+size[1]/2)},zenith:{value:new THREE.Color()},horizon:{value:new THREE.Color()},sunColor:{value:new THREE.Color()},sunDirection:{value:new THREE.Vector3(0,1,0)}}})
  :new THREE.MeshStandardMaterial({color:ocean?'#287981':'#42b4aa',roughness:.23,metalness:.1,transparent:!ocean,opacity:ocean?1:.68,depthWrite:ocean}),[ocean,renderer,at[0],at[2],size[0],size[1]]);
 useEffect(()=>()=>material.dispose(),[material]);
 useFrame(({clock})=>{
  if(!(material instanceof THREE.ShaderMaterial))return;
  const u=material.uniforms,light=resortDaylight;
  u.time.value=clock.elapsedTime;u.night.value=light.night;u.zenith.value.copy(light.zenith);u.horizon.value.copy(light.horizon);u.sunColor.value.copy(light.sun);u.sunDirection.value.copy(light.direction);
 });
 return <mesh material={material} position={at} rotation-x={-Math.PI/2} renderOrder={ocean?0:2}><planeGeometry args={size}/></mesh>;
}
