import assert from 'node:assert/strict';
import test from 'node:test';
import type {CallView} from '@afterlife/shared';
import {canConnectCall,shouldPauseNearby} from '../src/voice/callPolicy';
const accepted={startedAt:100,selfStatus:'joined'} as CallView;
test('an accepted call remains eligible when an unrelated action is refused',()=>assert.equal(canConnectCall(accepted,true,true),true));
test('a loss of authoritative call state closes media even after prior consent',()=>assert.equal(canConnectCall(accepted,true,false),false));
test('an invitation cannot open audio before acceptance',()=>assert.equal(canConnectCall({...accepted,selfStatus:'ringing'},true,true),false));
test('a reloaded call needs renewed browser audio consent',()=>assert.equal(canConnectCall(accepted,false,true),false));
test('an ended or unanswered call cannot retain audio',()=>{assert.equal(canConnectCall(null,true,true),false);assert.equal(canConnectCall({...accepted,startedAt:0},true,true),false);});

test('nearby microphone remains paused when authoritative state is temporarily unavailable',()=>{assert.equal(shouldPauseNearby(accepted,true),true);assert.equal(canConnectCall(accepted,true,false),false);assert.equal(shouldPauseNearby(null,true),false);});
