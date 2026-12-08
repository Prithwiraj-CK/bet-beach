export interface BrowserAccountBackup { format: 'afterlife-account-v1'; username: string; device: string }
export function parseBrowserAccountBackup(text: string): BrowserAccountBackup {
  if(text.length>2048)throw Error('Choose a Bet Beach sign-in backup file.');
  let value:unknown;try{value=JSON.parse(text);}catch{throw Error('Choose a Bet Beach sign-in backup file.');}
  const b=value as Partial<BrowserAccountBackup>|null;
  if(!b||b.format!=='afterlife-account-v1'||typeof b.username!=='string'||!/^[a-z0-9_]{3,16}$/.test(b.username)||typeof b.device!=='string'||!/^[A-Za-z0-9_.:-]{10,128}$/.test(b.device))throw Error('This is not a valid Bet Beach sign-in backup.');
  return {format:b.format,username:b.username,device:b.device};
}
interface LoginSession { username?: string; token: string; refresh_token?: string }
/** Authenticate the existing device before writing anything to this origin. Never create an account. */
export async function restoreBrowserAccount<S extends LoginSession>(text:string,authenticate:(device:string,create:boolean)=>Promise<S>,storage:Pick<Storage,'setItem'>,sessionKey:string):Promise<S>{
  const backup=parseBrowserAccountBackup(text),session=await authenticate(backup.device,false);
  if(session.username?.toLowerCase()!==backup.username)throw Error('That backup belongs to a different account.');
  storage.setItem(`${sessionKey}.device.${backup.username}`,backup.device);
  storage.setItem(sessionKey,JSON.stringify({token:session.token,refresh:session.refresh_token}));
  return session;
}
