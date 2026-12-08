/** Server-only LiveKit management. Never include tokens or API responses in logs. */
export function signMediaToken(nk:nkruntime.Nakama,claims:Record<string,unknown>,secret:string):string {
 const header=nk.base64UrlEncode(JSON.stringify({alg:'HS256',typ:'JWT'}),false);
 const body=nk.base64UrlEncode(JSON.stringify(claims),false);
 return header+'.'+body+'.'+nk.base64UrlEncode(nk.hmacSha256Hash(header+'.'+body,secret),false);
}
export function mediaConfig(ctx:nkruntime.Context) {
 const env=ctx.env||{},url=env.LIVEKIT_URL,key=env.LIVEKIT_API_KEY,secret=env.LIVEKIT_API_SECRET;
 if(!url||!key||!secret)throw Error('Private calls are not configured on this server.');
 return{url,key,secret};
}
export function manageCallRoom(ctx:nkruntime.Context,nk:nkruntime.Nakama,method:'CreateRoom'|'DeleteRoom',room:string):void {
 const {url,key,secret}=mediaConfig(ctx),now=Math.floor(Date.now()/1000);
 const token=signMediaToken(nk,{iss:key,nbf:now-5,exp:now+30,video:{roomCreate:true}},secret);
 const target=url.replace(/^wss:/,'https:').replace(/^ws:/,'http:').replace(/\/$/,'')+'/twirp/livekit.RoomService/'+method;
 const payload=method==='CreateRoom'?{name:room,maxParticipants:8,emptyTimeout:60,departureTimeout:15}:{room};
 let response:nkruntime.HttpResponse;
 try{response=nk.httpRequest(target,'post',{'Authorization':'Bearer '+token,'Content-Type':'application/json'},JSON.stringify(payload),5000);}
 catch(_e){throw Error('The call audio service is unavailable. Try again.');}
 if(response.code>=200&&response.code<300)return;
 if(method==='DeleteRoom'&&response.code===404)return;
 throw Error('The call audio service could not update the private room.');
}
