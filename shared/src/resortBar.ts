import {Anim,PAIR_KINDS,PAIR_SPECS} from './protocol';
/** Resort-only menu and authoritative carry state. Prices are in-game cash. */
export const RESORT_BAR={name:'Lagoon Bar',x:0,z:-31,bartenderId:-33,home:{x:3.5,z:-29.05,ry:0},meeting:{x:8.4,z:-24.2},service:{x:3.5,z:-26.3},range:2.5} as const;
export const RESORT_MENU={
 chai:{name:'Masala chai',description:'Hot tea in a clay cup',price:3,uses:3,kind:'tea',color:'#b87539'},
 lime:{name:'Lime & mint cooler',description:'Lime, mint and soda · alcohol-free',price:6,uses:3,kind:'mocktail',color:'#a8bd61'},
 berry:{name:'Berry cooler',description:'Berry and lime · alcohol-free',price:6,uses:3,kind:'mocktail',color:'#ae4562'},
 samosa:{name:'Samosa plate',description:'Two vegetable samosas on a small plate',price:4,uses:2,kind:'snack',color:'#c78f43'},
} as const;
export type RefreshmentId=keyof typeof RESORT_MENU;
export type CarriedRefreshment={item:RefreshmentId;remaining:number;action?:'sip'|'toast';startedTick?:number};
export const BARTENDER_ACTIONS=[...PAIR_KINDS,'standingLotus'] as const;
export type BartenderInteractionKind=typeof BARTENDER_ACTIONS[number];
export function bartenderInteractionSpec(kind:BartenderInteractionKind){return kind==='standingLotus'?{label:'Standing Lotus',distance:.4,duration:0,anim:Anim.Cuddle}:PAIR_SPECS[kind];}
export type ResortStaffSnapshot={x:number;z:number;ry:number;walking:boolean;returning?:boolean;interaction?:{customer:number;kind:BartenderInteractionKind;stage:'approaching'|'active';startedTick:number;importedPair?:string}};
export type ResortBarSnapshot={held:Record<number,CarriedRefreshment>;servingUntil:number;staff?:ResortStaffSnapshot};
export type ResortBarRequest={action:'order';item:RefreshmentId}|{action:'sip'|'toast'|'discard'}|{action:'talk';topic:'welcome'|'today'|'recommend'|'resort'|'cheers'}|{action:'interact';kind:BartenderInteractionKind};
/** Fixed, AI-generated dialogue. The server sends IDs; clients never accept arbitrary audio URLs. */
export const BAR_VOICES={
 welcome:'What can I get you, sir?',today:'How are you doing today, sir?',
 ready:'Here you are, sir. Enjoy your drink.',snack:'Here you are, sir. Enjoy your samosas.',
 meet:'Of course. Meet me at the right side of the bar.',cheers:'Cheers, sir. Enjoy your stay.',
 recommend:'Try our lime and mint cooler, or a warm masala chai.',
 resort:'Both pools are open. Make yourself comfortable.'
} as const;
export type BarVoice=keyof typeof BAR_VOICES;
export const BAR_REPLIES={welcome:'Bartender: '+BAR_VOICES.welcome,today:'Bartender: '+BAR_VOICES.today,recommend:'Bartender: '+BAR_VOICES.recommend,resort:'Bartender: '+BAR_VOICES.resort,cheers:'Bartender: '+BAR_VOICES.cheers} as const;
export function atResortBar(zone:string,x:number,z:number){return zone==='sol-resort'&&Math.hypot(x-RESORT_BAR.service.x,z-RESORT_BAR.service.z)<=RESORT_BAR.range;}
export function isRefreshment(value:unknown):value is RefreshmentId{return typeof value==='string'&&Object.prototype.hasOwnProperty.call(RESORT_MENU,value);}
