import { create } from 'zustand';
import type { Session, Socket, ChannelMessage } from '@heroiclabs/nakama-js';
import type { SocialConversation, SocialMessage, SocialPerson, SocialState } from '@afterlife/shared';
import { DEFAULT_SOCIAL_PREFERENCES } from '@afterlife/shared';
import { nakama, errorText } from './nakama';
import { useUI } from '../game/store';
import { calls } from './calls';
import { clearKeys } from '../game/input';

export type PhoneApp = 'home' | 'friends' | 'messages' | 'settings' | 'calls';
interface PhoneState extends SocialState {
  app: PhoneApp; selected: string | null; messages: Record<string,SocialMessage[]>; cursors: Record<string,string | undefined>;
  busy: boolean; error: string; userId: string;
}
export const useSocial = create<PhoneState>(()=>({ preferences:DEFAULT_SOCIAL_PREFERENCES, people:[], conversations:[],
  app:'home',selected:null,messages:{},cursors:{},busy:false,error:'',userId:'' }));
const merge = (old:SocialMessage[], incoming:SocialMessage[]) => [...new Map([...old,...incoming].map(m=>[m.id,m])).values()].sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id));
function parseMessage(m: Partial<ChannelMessage>): SocialMessage | null {
  const content=typeof m.content==='string' ? JSON.parse(m.content) : m.content;
  if (typeof content?.text !== 'string' || !m.message_id || !m.sender_id) return null;
  return { id:m.message_id,senderId:m.sender_id,name:m.username || 'Player',text:content.text,createdAt:Date.parse(m.create_time || '') || Date.now() };
}
class SocialConnection {
  private session:Session|null=null;
  private socket:Socket|null=null;
  private generation=0;
  private timer:ReturnType<typeof setInterval>|undefined;
  private refreshJob:Promise<void>|null=null;
  private refreshAgain=false;
  private retry:{channelId:string;text:string;nonce:string}|undefined;
  private joined=new Set<string>();
  attach(session:Session,socket:Socket) {
    this.stop(); this.session=session;this.socket=socket;calls.attach(session);
    useSocial.setState({userId:session.user_id || ''});
    socket.onnotification=note=>{
      if (this.socket!==socket) return;
      if (note.code===113||note.code===114) { calls.notification(note.content as {callId?:string;event?:string},note.code===114); return; }
      if (note.code===111) {
        const data=note.content as {channelId?:string;name?:string;text?:string};
        if (!useUI.getState().showPhone) useUI.getState().toast(`${data.name || 'Player'}: ${(data.text || '').slice(0,90)}`);
      }
      if (note.code===110||note.code===111) void this.refresh();
    };
    socket.onchannelmessage=message=>{
      if(this.socket!==socket)return;
      const parsed=parseMessage(message);if(!parsed)return;
      useSocial.setState(s=>({messages:{...s.messages,[message.channel_id]:merge(s.messages[message.channel_id]||[],[parsed])}}));
      if(useUI.getState().showPhone&&useSocial.getState().app==='messages'&&useSocial.getState().selected===message.channel_id)void this.read(message.channel_id).catch(()=>{});
    };
    void this.refresh();
    this.timer=setInterval(()=>void this.refresh(),10000);
  }
  stop() {
    calls.stop();
    this.generation++;if(this.timer)clearInterval(this.timer);this.timer=undefined;
    this.session=null;this.socket=null;this.refreshJob=null;this.refreshAgain=false;this.joined.clear();this.retry=undefined;
    useSocial.setState({people:[],conversations:[],messages:{},cursors:{},preferences:DEFAULT_SOCIAL_PREFERENCES,selected:null,app:'home',busy:false,error:'',userId:''});
  }
  private signedIn() { if(!this.session||!this.socket)throw Error('Reconnect to the game first.');return this.session; }
  private current(generation:number) { if(generation!==this.generation)throw Error('Session changed. Reopen the phone.'); }
  async act<T=any>(action:string,data:object={}):Promise<T> {
    const gen=this.generation;
    const response=await nakama.rpc(this.signedIn(),'social_action',{action,...data});
    this.current(gen);return response.payload as T;
  }
  refresh():Promise<void> {
    if(!this.session)return Promise.resolve();
    if(this.refreshJob){this.refreshAgain=true;return this.refreshJob;}
    const gen=this.generation,session=this.session;
    this.refreshJob=(async()=>{
      try { const result=await nakama.rpc(session,'social_state',{});if(gen!==this.generation)return;
        useSocial.setState({...result.payload as SocialState,error:''});
        const selected=useSocial.getState().selected;
        if(selected&&!useSocial.getState().conversations.some(c=>c.channelId===selected))useSocial.setState({selected:null});
      } catch(e) { if(gen===this.generation)useSocial.setState({error:await errorText(e)}); }
      finally { if(gen===this.generation){this.refreshJob=null;if(this.refreshAgain){this.refreshAgain=false;void this.refresh();}} }
    })();return this.refreshJob;
  }
  async friend(person:SocialPerson,remove=false) {
    const session=this.signedIn(),gen=this.generation;
    if(remove)await nakama.deleteFriends(session,[person.id]);else await nakama.addFriends(session,[person.id]);
    this.current(gen);await this.refresh();
  }
  async openPerson(person:SocialPerson) {
    const gen=this.generation;
    const thread=await this.act<SocialConversation>('conversation',{target:person.id});
    await this.refresh();this.current(gen);await this.open(thread);
  }
  async open(thread:SocialConversation) {
    const session=this.signedIn(),socket=this.socket!,gen=this.generation;
    useSocial.setState({app:'messages',selected:thread.channelId,busy:true,error:''});
    try {
      if(thread.unavailable)throw Error(thread.unavailable);
      if(!this.joined.has(thread.channelId)){
        const joined=await socket.joinChat(thread.target,thread.type,true,false);
        if(joined.id!==thread.channelId)throw Error('The conversation changed. Reopen it.');
        this.joined.add(thread.channelId);
      }
      const page=await nakama.listChannelMessages(session,thread.channelId,30,false);
      if(gen!==this.generation)return;
      const incoming=(page.messages||[]).map(parseMessage).filter((m):m is SocialMessage=>!!m);
      useSocial.setState(s=>({messages:{...s.messages,[thread.channelId]:merge(s.messages[thread.channelId]||[],incoming)},cursors:{...s.cursors,[thread.channelId]:page.next_cursor}}));
      await this.read(thread.channelId);
    } catch(e) { if(gen===this.generation)useSocial.setState({error:await errorText(e)}); throw e; } finally { if(gen===this.generation)useSocial.setState({busy:false}); }
  }
  async older(thread:SocialConversation) {
    const gen=this.generation;
    const cursor=useSocial.getState().cursors[thread.channelId];if(!cursor)return;
    const page=await nakama.listChannelMessages(this.signedIn(),thread.channelId,30,false,cursor);
    this.current(gen);
    const incoming=(page.messages||[]).map(parseMessage).filter((m):m is SocialMessage=>!!m);
    useSocial.setState(s=>({messages:{...s.messages,[thread.channelId]:merge(s.messages[thread.channelId]||[],incoming)},cursors:{...s.cursors,[thread.channelId]:page.next_cursor}}));
  }
  async read(channelId:string) {
    await this.act('read',{channelId});
    useSocial.setState(s=>({conversations:s.conversations.map(c=>c.channelId===channelId?{...c,unread:false}:c)}));
  }
  async send(text:string) {
    const gen=this.generation;
    const channelId=useSocial.getState().selected;if(!channelId)throw Error('Open a conversation first.');
    text=text.trim();
    if(!this.retry||this.retry.channelId!==channelId||this.retry.text!==text)this.retry={channelId,text,nonce:crypto.randomUUID()};
    const result=await nakama.rpc(this.signedIn(),'social_send',this.retry),message=result.payload as SocialMessage;
    this.current(gen);this.retry=undefined;
    useSocial.setState(s=>({messages:{...s.messages,[channelId]:merge(s.messages[channelId]||[],[message])}}));
    await this.refresh();await this.read(channelId);
  }
  async createGroup(title:string,users:string[],nonce:string) {
    const gen=this.generation;
    const thread=await this.act<SocialConversation>('group.create',{title,users,nonce});await this.refresh();this.current(gen);await this.open(thread);
  }
  async joinFriend(target:string) {
    const gen=this.generation;
    const result=await nakama.rpc(this.signedIn(),'join_friend',{target});
    this.current(gen);
    const destination=result.payload as {matchId:string;zone?:string};
    if(destination.matchId===useUI.getState().matchId){useUI.getState().toast('You are already in the same instance.');return;}
    if(destination.zone!==undefined&&destination.zone!=='sol-resort'){useUI.getState().toast('Your friend is not at the resort right now.');return;}
    const url=new URL(window.location.href);
    url.searchParams.set('friend',target);window.location.assign(url.href);
  }
}
export const social=new SocialConnection();

export function openPhone(app:PhoneApp='home') {
  clearKeys(); useSocial.setState({app}); useUI.getState().set({showPhone:true,showGameMenu:false,showHelp:false,showMap:false,chatOpen:false,menuTarget:null});
}
