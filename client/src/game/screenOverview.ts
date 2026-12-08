import type { HallTVState } from '../net/trading';
/** Large type and a small number of facts for a screen viewed across the room. */
export function paintScreenOverview(g:CanvasRenderingContext2D,s:HallTVState|null,error:string|null,now:number,hall=s?.hall??'predict',tv?:string) {
  g.textAlign='left';g.textBaseline='alphabetic';g.shadowBlur=0;g.globalAlpha=1;
  g.fillStyle='#0a1117';g.fillRect(0,0,1280,720);
  const text=(value:string,x:number,y:number,size:number,color='#e7f0f4')=>{g.fillStyle=color;g.font=`600 ${size}px system-ui,sans-serif`;g.fillText(value,x,y);};
  text(hall==='perps'?'PERPS ARENA':'PREDICTION HALL',42,68,52);
  // Which TV this is, big enough to read from the sofa.
  if(tv){g.fillStyle='#12303a';g.fillRect(1000,22,248,100);text(tv,1052,96,72,'#7fe3ff');}
  text(s?.trading?'Live markets · Jupiter':'Browse markets · Trading unavailable',44,108,26,'#a0b5c0');
  if(!s){text(error?'Feed temporarily unavailable':'Loading live markets…',44,240,34);return;}
  if(s.hall==='predict') {
    s.markets.slice(0,2).forEach((e,i)=>{
      const y=156+i*236;g.fillStyle='#111f28';g.fillRect(32,y,1216,210);
      const label=e.markets.length===2&&e.markets.every(m=>/^(up|down)$/i.test(m.title))?e.title.split(' - ')[0]:e.title;
      const title=label.length>38?label.slice(0,36)+'…':label;
      text(title,52,y+68,44);
      const m=e.markets[0];if(m){const other=e.markets[1]; const quote=(p:number)=>p>0?Math.round(p*100)+'¢':'—';text(other&&/^(up|down)$/i.test(m.title)?`${m.title} ${quote(m.buyYesUsd)}     ${other.title} ${quote(other.buyYesUsd)}`:`${m.title.slice(0,35)}   YES ${quote(m.buyYesUsd)}   NO ${quote(m.buyNoUsd)}`,52,y+145,42,'#b0db80');}
      if(e.closeTime&&e.closeTime>now){const secs=Math.ceil((e.closeTime-now)/1000);text(`${Math.floor(secs/60)}:${String(secs%60).padStart(2,'0')}`,1060,y+65,38,'#b7cbd5');}
    });
    if(!s.markets.length)text('No live markets returned by Jupiter',44,260,34);
  } else {
    s.markets.slice(0,3).forEach((m,i)=>{
      const y=166+i*142;g.fillStyle='#111f28';g.fillRect(32,y,1216,124);
      text(m.asset,56,y+52,40);text('$'+m.price.toLocaleString('en-US',{maximumFractionDigits:2}),300,y+57,42,'#b0db80');
      text(`${m.change24hPct>=0?'+':''}${m.change24hPct.toFixed(2)}% · 24h`,780,y+56,32,'#a9c1cd');
      text(`Long / Short · 24h range $${m.low24h.toLocaleString('en-US',{maximumFractionDigits:2})} to $${m.high24h.toLocaleString('en-US',{maximumFractionDigits:2})}`,56,y+98,26,'#a0b5c0');
    });
  }
  // Who is at a terminal and what they are doing (from the server, game names only), else the latest trade.
  const who=tv?null:s.presenter,others=s.alsoAtDesk??[],last=s.events?.[0];
  if(tv){g.fillStyle='#0f2a20';g.fillRect(32,636,1216,66);text(`${tv} is free · walk up and press T`,56,680,32,'#4be28a');}
  else if(who){
    g.fillStyle='#0f2a20';g.fillRect(32,636,1216,66);g.fillStyle='#4be28a';g.beginPath();g.arc(62,669,9,0,Math.PI*2);g.fill();
    const line=`${who.name} ${who.line}`+(others.length?`  ·  also at a screen: ${others.slice(0,2).join(', ')}`:'');
    text(line.length>66?line.slice(0,65)+'…':line,86,680,32,'#e7f0f4');
  } else if(last&&now-last.at<120000){
    text(`${last.name}: ${last.line}`.slice(0,70),44,692,27,'#b0db80');
  } else text('Walk up and click a TV to use its terminal',44,692,27,'#a0b5c0');
}
