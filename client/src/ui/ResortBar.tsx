import {resortBarState} from '../game/resortBarState';
import {useEffect,useState} from 'react';
import {atResortBar,RESORT_MENU,RESORT_BAR,BARTENDER_ACTIONS,bartenderInteractionSpec,IMPORTED_ANIMATIONS,importedAvatarTarget,verifiedImportedPair} from '@afterlife/shared';
import type {RefreshmentId} from '@afterlife/shared';
import {useUI} from '../game/store';import {local} from '../game/state';import {clearKeys} from '../game/input';import {game} from '../net/game';import {GameDialog} from './GameDialog';
import './resort-bar.css';
export function openResortBar(){clearKeys();useUI.getState().set({showResortBar:true,menuTarget:null});}
export function ResortBarControls(){
 const zone=useUI(s=>s.zone),open=useUI(s=>s.showResortBar),held=useUI(s=>s.refreshment),cash=useUI(s=>s.life?.cash??0),online=useUI(s=>s.status==='online');
 const appearance=useUI(s=>s.players[s.myId]?.appearance),canManage=useUI(s=>s.canManageWorld);
 const lotusReady=!!appearance&&!!verifiedImportedPair(IMPORTED_ANIMATIONS,'standing-lotus-lagoon',importedAvatarTarget(appearance),'bartender-woman');
 const bartenderReply=useUI(s=>s.bartenderReply);
 const[tab,setTab]=useState<'order'|'social'>('order');
 const[nearMeeting,setNearMeeting]=useState(false),[staffBusy,setStaffBusy]=useState(false);
 const[near,setNear]=useState(false),[reply,setReply]=useState('Welcome to Lagoon Bar. What can I get you?'),[pending,setPending]=useState(false);
 useEffect(()=>{if(bartenderReply){setReply(bartenderReply);if(!bartenderReply.startsWith('Bartender: Your '))setPending(false);}},[bartenderReply]);

 useEffect(()=>{if(zone!=='sol-resort'){useUI.getState().set({showResortBar:false});return;}const update=()=>{setNear(atResortBar(zone,local.x,local.z));setNearMeeting(Math.hypot(local.x-RESORT_BAR.meeting.x,local.z-RESORT_BAR.meeting.z)<=2.2);setStaffBusy(!!resortBarState.staff?.interaction||!!resortBarState.staff?.walking||!!resortBarState.staff?.returning);};update();const t=setInterval(update,250);return()=>clearInterval(t);},[zone]);
 useEffect(()=>{if(held&&pending)useUI.getState().set({showResortBar:false});setPending(false);},[held]);
 useEffect(()=>{if(!pending)return;const t=setTimeout(()=>setPending(false),4000);return()=>clearTimeout(t);},[pending]);
 if(zone!=='sol-resort')return null;
 const working=online&&!pending,active=!!held?.action;
 return <>
 {!open&&held&&<div className="panel refreshment-tray" aria-label="Carried refreshment"><span>{RESORT_MENU[held.item].name} · {held.remaining} {RESORT_MENU[held.item].kind==='snack'?'bite':'sip'}{held.remaining===1?'':'s'}</span><button type="button" className="btn" onClick={openResortBar}>Cup &amp; plate</button></div>}
 {open&&<GameDialog title={RESORT_BAR.name} onClose={()=>useUI.getState().set({showResortBar:false})} className="resort-bar-menu">
  <p className="small muted">Poolside · tea, coolers &amp; snacks · prices use game cash</p>
  <p className="bar-reply" role="status">{reply}</p>
  <div className="row bar-actions" role="group" aria-label="Bartender options"><button className="btn" aria-pressed={tab==='order'} onClick={()=>setTab('order')}>Drinks &amp; snacks</button><button className="btn" aria-pressed={tab==='social'} onClick={()=>setTab('social')}>Chat &amp; interact</button></div>
  {tab==='order'&&(held?<section aria-labelledby="holding-title"><h3 id="holding-title">You’re holding {RESORT_MENU[held.item].name.toLowerCase()}</h3><p className="small muted">Walk to a lounger or sit with friends. Stand still to enjoy it. Drinks and snacks last for this visit.</p><div className="row bar-actions">
   <button className="btn primary" disabled={!working||active||held.remaining<=0} onClick={()=>{game.resortBar({action:'sip'});useUI.getState().set({showResortBar:false});}}>{RESORT_MENU[held.item].kind==='snack'?'Take a bite':'Take a sip'}</button>
   {RESORT_MENU[held.item].kind!=='snack'&&<button className="btn" disabled={!working||active||held.remaining<=0} onClick={()=>{game.resortBar({action:'toast'});useUI.getState().set({showResortBar:false});}}>Toast with nearby friends</button>}
   <button className="btn" disabled={!working} onClick={()=>game.resortBar({action:'discard'})}>Put away</button>
  </div></section>:<section aria-labelledby="bar-order-title"><h3 id="bar-order-title">Order at the counter</h3>{!near&&<p role="status" className="small">Walk to Lagoon Bar beside the pool to order.</p>}<div className="bar-menu-list">{(Object.keys(RESORT_MENU) as RefreshmentId[]).map(id=>{const item=RESORT_MENU[id];return <div className="bar-menu-row" key={id}><div><strong>{item.name}</strong><p className="small muted">{item.description}</p></div><button className="btn" disabled={!near||!working||staffBusy||cash<item.price} onClick={()=>{setPending(true);game.resortBar({action:'order',item:id});}}>Order · ${item.price}</button></div>;})}</div><p className="small muted">Your cash: ${cash}{pending?' · Sending order…':''}</p></section>)}
  {tab==='social'&&<><section aria-labelledby="bar-chat-title"><h3 id="bar-chat-title">Talk to the bartender</h3><div className="row bar-actions">{([['today','How are you today?'],['welcome','What can I order?'],['recommend','What do you recommend?'],['resort','What can we do here?'],['cheers','Here with friends']] as const).map(([topic,label])=><button className="btn" key={topic} disabled={!(near||nearMeeting)||!working} onClick={()=>{setReply('Asking the bartender…');game.resortBar({action:'talk',topic});}}>{label}</button>)}</div></section>
 <section aria-labelledby="bar-social-title"><h3 id="bar-social-title">Spend time together</h3><p className="small muted">Choose an action here. You and the bartender will walk around the counter to clear space. Press X or move to cancel.</p><div className="row bar-actions">{BARTENDER_ACTIONS.map(kind=><button className="btn" key={kind} disabled={!(near||nearMeeting)||!working||!!held||staffBusy||kind==='standingLotus'&&!lotusReady} onClick={()=>{if(kind==='standingLotus')void game.animateResident(RESORT_BAR.bartenderId,'standing-lotus-lagoon');else game.resortBar({action:'interact',kind});useUI.getState().set({showResortBar:false});}}>{bartenderInteractionSpec(kind).label}</button>)}</div>{!lotusReady&&<p className="small muted">Standing Lotus uses the base male or female avatar. Let both character models finish loading.</p>}{held&&<p className="small" role="status">Put away your cup or plate under Drinks &amp; snacks to free your hands.</p>}{!near&&!nearMeeting&&<p className="small" role="status">Stand near the counter to interact.</p>}{staffBusy&&<p className="small" role="status">The bartender is with a guest. Please wait until she returns.</p>}</section>
 </>}
 {canManage&&<button type="button" className="btn" onClick={()=>useUI.getState().set({showResortBar:false,menuTarget:RESORT_BAR.bartenderId})}>Admin · move bartender</button>}
 </GameDialog>}
 </>;
}
