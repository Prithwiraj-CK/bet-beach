import type {CallView} from '@afterlife/shared';
/** A temporary authority failure must never send private speech back to nearby voice. */
export function shouldPauseNearby(call:CallView|null,consent:boolean):boolean {
 return !!call?.startedAt&&call.selfStatus==='joined'&&consent;
}
/** Action refusals can be shown without muting an authorized, consented call. */
export function canConnectCall(call:CallView|null,consent:boolean,authorityAvailable:boolean):boolean {
 return shouldPauseNearby(call,consent)&&authorityAvailable;
}
