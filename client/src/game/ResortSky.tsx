import {useEffect,useMemo,useRef} from 'react';
import {useFrame,useThree} from '@react-three/fiber';
import * as THREE from 'three';
import {resortDaylight,sampleResortDaylight} from './resortDaylight';

const vertex=`varying vec3 vDirection;void main(){vDirection=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
const fragment=`uniform vec3 zenith;uniform vec3 horizon;uniform vec3 sunColor;uniform vec3 sunDirection;uniform float time;uniform float night;uniform float clouds;uniform float overcast;varying vec3 vDirection;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
void main(){
 vec3 d=normalize(vDirection);float h=max(d.y,0.);
 vec3 color=mix(horizon,zenith,pow(h,.55));
 float s=max(dot(d,sunDirection),0.);
 color+=sunColor*(pow(s,900.)*4.+pow(s,24.)*.22)*(1.-night*.75);
 if(clouds>.5&&d.y>.015){
  vec2 q=d.xz/(d.y+.16)*1.7+vec2(time*.006,time*.0025);
  float f=noise(q)*.55+noise(q*2.13)*.28+noise(q*4.37)*.17;
  float cover=smoothstep(.54-overcast*.42,.78-overcast*.36,f)*smoothstep(.015,.16,d.y);
  vec3 lit=mix(mix(horizon*1.05,sunColor*.96,.55+.45*s),horizon*(.55+.5*f),overcast)*(1.-night*.82);
  color=mix(color,lit,cover*.85);
 }
 color+=vec3(step(.9989,hash(floor(d.xz/(d.y+.3)*300.))))*smoothstep(.55,.9,night)*step(.08,d.y)*.7*(1.-overcast);
 // Hazy neighbouring islands on the horizon.
 float a=atan(d.z,d.x);float ridge=(noise(vec2(a*7.,1.))*.7+noise(vec2(a*23.,4.))*.3)*.045*smoothstep(.45,.75,noise(vec2(a*2.3,9.)));
 if(d.y>-.004&&d.y<ridge)color=mix(horizon,vec3(.07,.2,.19)*(1.-night*.8),.42);
 gl_FragColor=vec4(color,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`;

/** Gradient sky with sun, drifting clouds, stars and distant islands in one draw. */
export function ResortSky({clouds}:{clouds:boolean}){
 const renderer=useThree(s=>s.gl),dome=useRef<THREE.Mesh>(null),next=useRef(0);
 const material=useMemo(()=>renderer instanceof THREE.WebGLRenderer?new THREE.ShaderMaterial({vertexShader:vertex,fragmentShader:fragment,side:THREE.BackSide,depthWrite:false,depthTest:false,fog:false,
  uniforms:{zenith:{value:new THREE.Color()},horizon:{value:new THREE.Color()},sunColor:{value:new THREE.Color()},sunDirection:{value:new THREE.Vector3(0,1,0)},time:{value:0},night:{value:0},clouds:{value:0},overcast:{value:0}}}):null,[renderer]);
 useEffect(()=>()=>material?.dispose(),[material]);
 // Runs after DistrictLight so the haze takes the sky's own horizon colour.
 useFrame(({camera,clock,scene})=>{
  if(clock.elapsedTime>=next.current){next.current=clock.elapsedTime+.25;sampleResortDaylight();}
  const light=resortDaylight,fog=scene.fog;
  if(fog instanceof THREE.Fog){fog.color.copy(light.horizon);fog.near=95;fog.far=430;}
  if(!material)return;
  const u=material.uniforms;
  u.zenith.value.copy(light.zenith);u.horizon.value.copy(light.horizon);u.sunColor.value.copy(light.sun);u.sunDirection.value.copy(light.direction);
  u.night.value=light.night;u.time.value=clock.elapsedTime;u.clouds.value=clouds?1:0;u.overcast.value=light.cloud;
  dome.current?.position.copy(camera.position);
 },-.7);
 return material?<mesh ref={dome} material={material} frustumCulled={false} renderOrder={-100}><sphereGeometry args={[500,32,16]}/></mesh>:null;
}
