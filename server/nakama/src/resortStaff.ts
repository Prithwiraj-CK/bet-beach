import {Anim,BARTENDER_ACTIONS,bartenderInteractionSpec,PLAYER_RADIUS,RESORT_BAR,TICK_RATE,resolveCircle,stepToward,atResortBar} from '@afterlife/shared';
import type {AnimId,CollisionWorld,BartenderInteractionKind,ImportedPair,ResortStaffSnapshot,Vec2} from '@afterlife/shared';
import {findPairPose} from './pairPlacement';

export interface StaffCustomer {
 id:number;zone:string;x:number;z:number;ry:number;vx:number;vz:number;
 pair:{partner:number;until:number;anim:AnimId;initiator?:boolean}|null;
 anim:AnimId;animStart:number;inputs:unknown[];crouched:boolean;lastMoveTick?:number;walking?:boolean;
}
interface Task {customer:number;kind:BartenderInteractionKind;stage:'approaching'|'active';startedTick:number;until:number;route:Vec2[];customerRoute:Vec2[];first:Vec2;second:Vec2;playerYaw:number;npcYaw:number;importedPair?:string;}
export interface ResortStaffState {x:number;z:number;ry:number;walking:boolean;task?:Task;returnRoute?:Vec2[];}
export interface StaffContext {
 tick:number;world:CollisionWorld;players:StaffCustomer[];servingUntil:number;
 unavailable:(p:StaffCustomer)=>boolean;displaced:boolean;lotus?:(p:StaffCustomer)=>ImportedPair|undefined;
 notice:(p:StaffCustomer,text:string)=>void;
}
const corner={x:8,z:RESORT_BAR.home.z};
const aisle={x:8,z:RESORT_BAR.meeting.z};
export function createResortStaff():ResortStaffState {return {...RESORT_BAR.home,walking:false};}
export function staffAway(s:ResortStaffState|undefined){return !!s&&(!!s.task||!!s.returnRoute);}
export function staffSnapshot(s:ResortStaffState|undefined):ResortStaffSnapshot|undefined {
 if(!s)return undefined;
 return {x:s.x,z:s.z,ry:s.ry,walking:s.walking,returning:!!s.returnRoute,...(s.task?{interaction:{customer:s.task.customer,kind:s.task.kind,stage:s.task.stage,startedTick:s.task.startedTick,...(s.task.importedPair?{importedPair:s.task.importedPair}:{})}}:{})};
}
function free(point:Vec2,c:StaffContext,except:number){
 const q=resolveCircle(point.x,point.z,PLAYER_RADIUS+.001,c.world);
 return Math.hypot(q.x-point.x,q.z-point.z)<.0003&&!c.players.some(p=>p.zone==='sol-resort'&&p.id!==except&&Math.hypot(p.x-point.x,p.z-point.z)<.65);
}
export function requestStaffInteraction(s:ResortStaffState,c:StaffContext,p:StaffCustomer,kind:unknown):boolean {
 if(p.zone!=='sol-resort'||!BARTENDER_ACTIONS.includes(kind as BartenderInteractionKind))return false;
 if(c.unavailable(p)) {c.notice(p,'Stand up with your hands free before interacting.');return false;}
 if(c.displaced){c.notice(p,'The bartender is being moved. Please try again when she is back at the bar.');return false;}
 if(staffAway(s)||c.servingUntil>c.tick){c.notice(p,'The bartender is busy. Please wait a moment.');return false;}
 const fromCounter=atResortBar(p.zone,p.x,p.z);
 if(!fromCounter&&Math.hypot(p.x-RESORT_BAR.meeting.x,p.z-RESORT_BAR.meeting.z)>2.2){c.notice(p,'Meet the bartender at the right-hand end of the counter, beside the beach path.');return false;}
 const imported=kind==='standingLotus'?c.lotus?.(p):undefined;
 if(kind==='standingLotus'&&!imported){c.notice(p,'This animation is not ready for these avatars. Reload the game and select a base avatar.');return false;}
 const spec=bartenderInteractionSpec(kind as BartenderInteractionKind);
 const customerMeet=fromCounter?{x:9.2,z:-24.0}:p;
 const pose=findPairPose(customerMeet,RESORT_BAR.meeting,p.ry,spec.distance,c.world);
 if(!pose||!free(pose.first,c,p.id)||!free(pose.second,c,p.id)){c.notice(p,'Move to clear space beside the right-hand end of the bar and try again.');return false;}
 const customerRoute=fromCounter?[{x:p.x,z:p.z<=-25.2?-26.55:-24.2},{x:9.2,z:p.z<=-25.2?-26.55:-24.2},pose.first]:[pose.first];
 let from:Vec2=p;for(const to of customerRoute){const reached=stepToward(from,to,Math.hypot(to.x-from.x,to.z-from.z),c.world);if(Math.hypot(reached.x-to.x,reached.z-to.z)>.01){c.notice(p,'Move clear of the stools and try again.');return false;}from=to;}
 const yaw=Math.atan2(pose.dx,pose.dz),sideBySide=kind==='cuddle'||kind==='holdhands';
 s.task={customer:p.id,kind:kind as BartenderInteractionKind,stage:'approaching',startedTick:c.tick,until:0,route:[corner,aisle,pose.second],customerRoute,first:pose.first,second:pose.second,playerYaw:yaw+(sideBySide?Math.PI/2:0),npcYaw:imported?yaw+(imported.placement?.yaw??0):sideBySide?yaw+Math.PI/2:yaw+Math.PI,...(imported?{importedPair:imported.id}:{})};
 p.pair={partner:RESORT_BAR.bartenderId,until:0,anim:Anim.Walk};p.inputs=[];p.vx=p.vz=0;p.animStart=c.tick;
 c.notice(p,'Walking together to clear space beside the counter. Press X or move to cancel.');return true;
}
export function releaseStaff(s:ResortStaffState,c:Pick<StaffContext,'players'|'world'>,customer?:number):boolean {
 if(!s.task||(customer!==undefined&&s.task.customer!==customer))return false;
 const p=c.players.find(p=>p.id===s.task!.customer);
 if(p?.pair?.partner===RESORT_BAR.bartenderId)p.pair=null;
 const active=s.task.stage==='active';
 s.task=undefined;s.walking=false;
 // Reverse only the corridor already reached; never cut diagonally through the counter.
 s.returnRoute=active?returnAroundGuest(s,c):s.z<RESORT_BAR.home.z+.03?[{...RESORT_BAR.home}]:[aisle,corner,{...RESORT_BAR.home}];
 return true;
}
/** The close spacing of a hug is intentional. Leave it by moving away first, then pass
 * the guest on the open east side instead of targeting a waypoint under their feet. */
function returnAroundGuest(s:ResortStaffState,c:Pick<StaffContext,'players'|'world'>):Vec2[] {
 const people=c.players.filter(p=>p.zone==='sol-resort');
 const clearLeg=(from:Vec2,to:Vec2,escaping=false)=>{
  const length=Math.hypot(to.x-from.x,to.z-from.z),steps=Math.ceil(length/.1);
  for(let n=1;n<=steps;n++){
   const q={x:from.x+(to.x-from.x)*n/steps,z:from.z+(to.z-from.z)*n/steps};
   const clear=resolveCircle(q.x,q.z,PLAYER_RADIUS+.001,c.world);
   if(Math.hypot(clear.x-q.x,clear.z-q.z)>.0003)return false;
   for(const p of people){const d=Math.hypot(q.x-p.x,q.z-p.z),start=Math.hypot(from.x-p.x,from.z-p.z);
    if(d<.68&&!(escaping&&start<.68&&d>=start-.00001))return false;}
  }
  return true;
 };
 for(const distance of[.8,1.2,1.6])for(let n=0;n<16;n++){
  const angle=n*Math.PI/8,escape={x:s.x+Math.cos(angle)*distance,z:s.z+Math.sin(angle)*distance};
  if(escape.z>-23.4)continue; // Stay on the paved side of the pool.
  const east={x:10.4,z:escape.z};
  if(clearLeg(s,escape,true)&&clearLeg(escape,east)&&clearLeg(east,corner)&&clearLeg(corner,RESORT_BAR.home))return[escape,east,corner,{...RESORT_BAR.home}];
 }
 // A crowd may occupy every exit. Do not move through visitors; retry once it clears.
 return [aisle,corner,{...RESORT_BAR.home}];
}
function advance(s:{x:number;z:number;ry:number;walking?:boolean},c:StaffContext,route:Vec2[],except:number){
 const to=route[0];if(!to){s.walking=false;return true;}
 const next=stepToward(s,to,1.65/TICK_RATE,c.world);
 const clear=resolveCircle(next.x,next.z,PLAYER_RADIUS+.001,c.world);
 const blocked=Math.hypot(clear.x-next.x,clear.z-next.z)>.0003||c.players.some(p=>{if(p.zone!=='sol-resort'||p.id===except)return false;const before=Math.hypot(s.x-p.x,s.z-p.z),after=Math.hypot(next.x-p.x,next.z-p.z);return after<.65&&!(before<.65&&after>before+.000001);});
 if(blocked){s.walking=false;return false;}
 const travelled=Math.hypot(next.x-s.x,next.z-s.z);
 s.walking=travelled>.00001;
 if(s.walking){s.ry=Math.atan2(next.x-s.x,next.z-s.z);s.x=next.x;s.z=next.z;}
 if(Math.hypot(to.x-s.x,to.z-s.z)<.002)route.shift();
 return !route.length;
}
export function stepResortStaff(s:ResortStaffState,c:StaffContext):void {
 const task=s.task;
 if(c.displaced){releaseStaff(s,c);s.walking=false;return;}
 if(task){
  const p=c.players.find(p=>p.id===task.customer);
  if(!p||p.zone!=='sol-resort'||(task.stage==='active'&&Math.hypot(p.x-task.first.x,p.z-task.first.z)>3)||
    (task.stage==='active'&&(!p.pair||p.pair.partner!==RESORT_BAR.bartenderId||!!task.until&&c.tick>=task.until))||
    (task.stage==='approaching'&&((c.unavailable(p)&&p.pair?.partner!==RESORT_BAR.bartenderId)||c.tick-task.startedTick>30*TICK_RATE))){releaseStaff(s,c);return;}
  if(task.stage==='approaching'){
   const arrived=advance(p,c,task.customerRoute,p.id);p.pair!.anim=arrived?Anim.Idle:Anim.Walk;p.vx=p.vz=0;p.inputs=[];if(!arrived)p.lastMoveTick=c.tick;
   const staffArrived=advance(s,c,task.route,p.id);
   if(!arrived||!staffArrived)return;
   // Recheck the two final positions. A visitor may have entered this space while she walked.
   if(!free(task.first,c,p.id)||!free(task.second,c,p.id)||Math.hypot(p.x-task.first.x,p.z-task.first.z)>1.8){c.notice(p,'The space became occupied. Please try again.');releaseStaff(s,c);return;}
   const spec=bartenderInteractionSpec(task.kind);task.stage='active';task.startedTick=c.tick;task.until=spec.duration?c.tick+Math.round(spec.duration*TICK_RATE):0;
   p.x=task.first.x;p.z=task.first.z;p.ry=task.playerYaw;p.inputs=[];p.vx=p.vz=0;p.crouched=false;
   const anim=task.kind==='holdhands'?Anim.Idle:spec.anim;
   p.pair={partner:RESORT_BAR.bartenderId,until:task.until,anim,initiator:true};p.anim=anim;p.animStart=c.tick;
   s.x=task.second.x;s.z=task.second.z;s.ry=task.npcYaw;s.walking=false;
   c.notice(p,spec.label+'. Press X or walk to stop.');
  }
 }else if(s.returnRoute&&advance(s,c,s.returnRoute,-1)){s.returnRoute=undefined;s.ry=RESORT_BAR.home.ry;s.walking=false;}
}
