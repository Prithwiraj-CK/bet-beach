export const CALL_LIMIT = 8;
export const CALL_RING_MS = 30000;
export const CALL_LEASE_MS = 45000;
export interface CallPreferences { incoming:'friends'|'nobody'; proximity:'quiet'|'normal'|'off'; volume:number }
export const DEFAULT_CALL_PREFERENCES:CallPreferences={incoming:'friends',proximity:'quiet',volume:.8};
export type CallMemberStatus='joined'|'ringing'|'left'|'declined'|'missed';
export interface CallPerson { id:string; name:string; username:string }
export interface CallParticipant extends CallPerson { status:CallMemberStatus; invitedAt:number; joinedAt?:number }
export interface CallView { id:string; epoch:number; ownerId:string; createdAt:number; startedAt:number; selfStatus:'joined'|'ringing'; participants:CallParticipant[]; ringUntil:number; serverNow:number; mediaBlocked:boolean }
export interface CallHistory { id:string; owner:CallPerson; participants:CallPerson[]; createdAt:number; startedAt:number; endedAt:number; incoming:boolean; outcome:'active'|'missed'|'declined'|'cancelled'|'ended'|'interrupted'; unread:boolean; reason:string }
export interface CallStateResult { current:CallView|null; preferences:CallPreferences; history?:CallHistory[] }
export interface CallToken { url:string; token:string; room:string; epoch:number }
