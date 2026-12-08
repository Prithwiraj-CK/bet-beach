import {useEffect,useMemo} from 'react';
import {useThree} from '@react-three/fiber';
import * as T from 'three';
import {barGeometries} from './lagoonBarGeometry';
import {lagoonBarParts,type BarMaterial} from './lagoonBarDesign';

function surface(kind:'marble'|'wood'){
 const c=document.createElement('canvas');c.width=c.height=512;const g=c.getContext('2d')!;let seed=kind==='marble'?141:73;
 const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
 g.fillStyle=kind==='marble'?'#ede9e1':'#c2a481';g.fillRect(0,0,512,512);
 if(kind==='marble'){
  for(let i=0;i<38;i++){
   const x=random()*850-200,y=random()*512;g.beginPath();g.moveTo(x,y-200);
   g.bezierCurveTo(x+100,y-80,x-45,y+90,x+210,y+350);g.lineWidth=i%5===0?3:.45+random()*1.1;g.strokeStyle=i%5===0?'rgba(90,97,98,.12)':'rgba(70,80,83,.19)';g.stroke();
   g.lineWidth=.5;g.strokeStyle='rgba(183,151,99,.23)';g.stroke();
  }
 }else for(let i=0;i<420;i++){
  const x=random()*512;g.beginPath();g.moveTo(x,0);g.bezierCurveTo(x+12,190,x-15,340,x+5,512);g.lineWidth=.5+random()*1.5;g.strokeStyle=i%4?'rgba(49,26,12,.12)':'rgba(250,228,190,.16)';g.stroke();
 }
 const image=g.getImageData(0,0,512,512);for(let i=0;i<image.data.length;i+=4){const noise=(random()-.5)*6;for(let j=0;j<3;j++)image.data[i+j]+=noise;}g.putImageData(image,0,0);
 const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;map.wrapS=map.wrapT=T.RepeatWrapping;map.repeat.set(kind==='marble'?3:2,kind==='marble'?1:4);map.anisotropy=4;
 return map;
}
function makeBar(reduced:boolean){
 const wood=surface('wood'),marble=surface('marble');
 const geometry=barGeometries(reduced);
 const standard=(color:string,roughness=.65,metalness=0)=>new T.MeshStandardMaterial({color,roughness,metalness,envMapIntensity:.65});
 const material:Record<BarMaterial,T.Material>={
  wood:new T.MeshStandardMaterial({color:'#715038',roughness:.57,map:wood}),green:standard('#092d29',.48),
  brass:standard('#c4a266',.29,reduced?.42:.72),stone:new T.MeshStandardMaterial({color:'#f0eadd',map:marble,roughness:.26,metalness:.03,envMapIntensity:.7}),
  dark:standard('#143e37',.7),light:new T.MeshBasicMaterial({color:'#ffda9d',toneMapped:false}),
  amber:standard('#a75d25',.22,.18),bottleGreen:standard('#23604c',.2,.18),bottleBlue:standard('#487c82',.23,.15),
  label:standard('#decda3',.9),glass:standard('#aec8be',.2,.25),steel:standard('#a9aeab',.3,.65),ceramic:standard('#eee7d6',.28),leaf:standard('#2e6250',.85),lime:standard('#98ad40',.72),
 };
 const root=new T.Group();root.name='Original Lagoon Bar';const groups=new Map<string,ReturnType<typeof lagoonBarParts>>();
 for(const p of lagoonBarParts()){const key=p.shape+':'+p.mat;if(!groups.has(key))groups.set(key,[]);groups.get(key)!.push(p);}
 const object=new T.Object3D();let triangles=0;
 for(const parts of groups.values()){
  const g=geometry[parts[0].shape],mesh=new T.InstancedMesh(g,material[parts[0].mat],parts.length);mesh.name=parts[0].shape+'-'+parts[0].mat;
  parts.forEach((p,i)=>{object.position.set(...p.at);object.rotation.set(p.rx,p.ry,p.rz);object.scale.set(...p.size);object.updateMatrix();mesh.setMatrixAt(i,object.matrix);});
  mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();mesh.receiveShadow=true;mesh.castShadow=!reduced;triangles+=(g.index?.count??g.attributes.position.count)/3*parts.length;root.add(mesh);
 }
 const c=document.createElement('canvas');c.width=1024;c.height=192;const g=c.getContext('2d')!;
 g.fillStyle='#092d29';g.fillRect(0,0,1024,192);g.strokeStyle='#c9ad73';g.lineWidth=3;g.strokeRect(12,12,1000,168);g.fillStyle='#e9dfc9';g.font='54px Georgia,serif';g.textAlign='center';g.fillText('LAGOON BAR',512,87);g.fillStyle='#c9ad73';g.font='21px sans-serif';g.fillText('BET BEACH  /  POOLSIDE',512,136);
 const signMap=new T.CanvasTexture(c);signMap.colorSpace=T.SRGBColorSpace;const signGeometry=new T.PlaneGeometry(4.1,.77),signMaterial=new T.MeshStandardMaterial({map:signMap,roughness:.6,emissive:'#9b7b43',emissiveIntensity:.12});
 const sign=new T.Mesh(signGeometry,signMaterial);sign.position.set(0,3,-33.68);root.add(sign);
 // Keep the sign over the middle bay, with its top shelf/bottles omitted below it.
 root.visible=false;
 return {root,triangles,draws:groups.size+1,textures:[wood,marble,signMap],dispose(){Object.values(geometry).forEach(g=>g.dispose());Object.values(material).forEach(m=>m.dispose());signGeometry.dispose();signMaterial.dispose();signMap.dispose();wood.dispose();marble.dispose();}};
}
/** Original instanced architecture. No GLB download, reflection probes or per-frame React work. */
export function PoolsideBar({reduced,lamps=!reduced}:{reduced:boolean;lamps?:boolean}){
 const resources=useMemo(()=>makeBar(reduced),[reduced]),{gl,camera,scene}=useThree();
 useEffect(()=>{let cancelled=false;gl.domElement.dataset.resortBar='loading';
  const warm=async()=>{if(gl instanceof T.WebGLRenderer){for(const t of resources.textures){gl.initTexture(t);await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));}await gl.compileAsync(resources.root,camera,scene);}if(!cancelled){resources.root.visible=true;gl.domElement.dataset.resortBar='ready';gl.domElement.dataset.resortBarDesign='original';gl.domElement.dataset.resortBarTriangles=String(resources.triangles);gl.domElement.dataset.resortBarDraws=String(resources.draws);}};
  void warm().catch(()=>{if(!cancelled){resources.root.visible=true;gl.domElement.dataset.resortBar='ready';}});return()=>{cancelled=true;};
 },[resources,gl,camera,scene]);
 useEffect(()=>()=>resources.dispose(),[resources]);
 return <><primitive object={resources.root} dispose={null}/>{lamps&&[-3.4,3.4].map(x=><pointLight key={x} position={[x,2.6,-30.8]} color="#ffd295" intensity={5} distance={7} decay={2}/>)}</>;
}
