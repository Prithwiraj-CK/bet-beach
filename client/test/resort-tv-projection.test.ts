import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { RESORT_TV_SCREEN } from '@afterlife/shared';
import { tvProjection } from '../src/game/villaTVProjection';
import {tvRoomVisible,nearTVRemote,tvMenuObscuresPicture} from '../src/game/tvAccess';
import { Matrix4 } from 'three';

test('turning away or standing behind the TV parks its persistent player',()=>{
 const s=RESORT_TV_SCREEN,camera=new PerspectiveCamera(60,1.6,.1,200);camera.position.set(s.x-6,2,s.z);
 for(const target of [new Vector3(s.x-20,2,s.z),new Vector3(s.x-6,2,s.z+9)]){camera.lookAt(target);camera.updateMatrixWorld();assert.equal(tvProjection(camera,1280,800),undefined);}
 camera.position.x=s.x+6;camera.lookAt(s.x,s.y,s.z);camera.updateMatrixWorld();assert.equal(tvProjection(camera,1280,800),undefined);
});

test('resort TV picture matches its rotated physical screen and parks behind it',()=>{
 const s=RESORT_TV_SCREEN,camera=new PerspectiveCamera(60,1.6,.1,200);
 camera.position.set(-40,2,24);camera.lookAt(s.x,s.y,s.z);camera.updateMatrixWorld();
 const value=tvProjection(camera,1280,800,s);assert.ok(value);const e=value.slice(9,-1).split(',').map(Number);
 for(const[x,y]of[[0,0],[960,0],[0,540],[960,540]]){
  const u=(x/960-.5)*s.width,v=(.5-y/540)*s.height;
  const p=new Vector3(s.x+Math.cos(s.ry)*u,s.y+v,s.z-Math.sin(s.ry)*u).project(camera),w=e[3]*x+e[7]*y+e[15];
  assert.ok(Math.abs((e[0]*x+e[4]*y+e[12])/w-(p.x+1)*640)<.001);
  assert.ok(Math.abs((e[1]*x+e[5]*y+e[13])/w-(1-p.y)*400)<.001);
 }
 camera.position.x=-20;camera.lookAt(s.x,s.y,s.z);camera.updateMatrixWorld();assert.equal(tvProjection(camera,1280,800,s),undefined);
});

test('a suite camera looking directly at the resort TV cannot draw its DOM picture through the wall',()=>{
 const s=RESORT_TV_SCREEN,camera=new PerspectiveCamera(60,1.6,.1,200);
 camera.position.set(-41,2,-7);camera.lookAt(s.x,s.y,s.z);camera.updateMatrixWorld();
 assert.ok(tvProjection(camera,1280,800,s),'the old projection alone leaks into the garden suite');
 assert.equal(tvRoomVisible('sol-resort',-41,-7,camera.position.x,camera.position.z),false);
 assert.equal(tvRoomVisible('sol-resort',-40,28,-41,-7),false,'orbit camera across a partition also hides the picture');
 assert.equal(tvRoomVisible('sol-resort',-41,-7,-40,28),false,'orbit camera entering the lounge cannot leak a picture to a suite player');
 assert.equal(tvRoomVisible('sol-resort',-40,28,-45,30),true,'viewing from the actual Members lounge remains available');
});
test('resort TV remote is local to the TV, not the entire resort or lounge',()=>{
 for(const [x,z]of[[-41,-7],[-50.5,28],[-29,28],[40,28]])assert.equal(nearTVRemote('sol-resort',x,z),false,`${x},${z}`);
 // As far back as the lounge sofas (x -37 and -47).
 for(const [x,z]of[[-32,28],[-37,28],[-35,31],[-40,22],[-47,20],[-47,28],[-47,36]])assert.equal(nearTVRemote('sol-resort',x,z),true,`${x},${z}`);
 assert.equal(nearTVRemote('sol-resort',RESORT_TV_SCREEN.x-20,28),true);
 assert.equal(nearTVRemote('sol-resort',RESORT_TV_SCREEN.x-20.01,28),false);
});
test('map, phone and foreground panels hide the TV picture until closed',()=>{
 const ui={showMap:false,showPhone:false,showHelp:false,showCreator:false,showGameMenu:false,showResortBar:false,moderation:null};
 assert.equal(tvMenuObscuresPicture(ui),false);
 for(const key of['showMap','showPhone','showHelp','showCreator','showGameMenu','showResortBar'])assert.equal(tvMenuObscuresPicture({...ui,[key]:true}),true,key);
 assert.equal(tvMenuObscuresPicture({...ui,moderation:{}}),true);
 assert.equal(tvMenuObscuresPicture(ui),false,'closing the panel restores the wall projection');
});
