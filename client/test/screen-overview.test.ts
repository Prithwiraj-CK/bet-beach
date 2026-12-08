import test from 'node:test';
import assert from 'node:assert/strict';
import {paintScreenOverview} from '../src/game/screenOverview';
import type {HallTVState} from '../src/net/trading';
test('distant overview resets inherited text alignment and never shows an unavailable zero-cent quote',()=>{
 const labels:{text:string;align:string}[]=[];
 const g={textAlign:'center',textBaseline:'middle',shadowBlur:20,globalAlpha:.4,fillRect(){},fillText(text:string){labels.push({text,align:this.textAlign});}};
 const state={hall:'predict',trading:false,markets:[{title:'Bitcoin Up or Down - source date',markets:[{title:'Up',buyYesUsd:.4,buyNoUsd:0},{title:'Down',buyYesUsd:.61,buyNoUsd:0}]}]} as HallTVState;
 paintScreenOverview(g as unknown as CanvasRenderingContext2D,state,null,0);
 assert.ok(labels.every(l=>l.align==='left'),'old canvas alignment must not crop headings off the left edge');
 assert.ok(labels.some(l=>l.text==='Bitcoin Up or Down'));
 assert.ok(labels.some(l=>l.text.includes('Up 40¢')&&l.text.includes('Down 61¢')));
 assert.ok(!labels.some(l=>/NO 0¢/.test(l.text)));
});
