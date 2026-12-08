import { useEffect, useState } from 'react';

/** The actual site, without proxying its embedding restrictions or sharing sign-ins. */
export function VillaTVWebsite({url, playing, visible, revision}:{url:string;playing:boolean;visible:boolean;revision:number}) {
  const [tabVisible,setTabVisible]=useState(document.visibilityState==='visible');
  useEffect(()=>{
    const changed=()=>setTabVisible(document.visibilityState==='visible');
    document.addEventListener('visibilitychange',changed);
    return ()=>document.removeEventListener('visibilitychange',changed);
  },[]);
  return <div className="villa-tv-browser">
    {playing&&visible&&tabVisible?<iframe key={revision} title="Resort TV website" src={url}
      sandbox="allow-scripts allow-forms allow-presentation"
      allow="autoplay; fullscreen; picture-in-picture" allowFullScreen referrerPolicy="no-referrer"/>
      :<div className="villa-tv-idle"><strong>{playing?'Look at the TV to browse':'Website closed'}</strong></div>}
    <p className="small muted">The address is shared; browsing and site audio controls are personal. Some sites block embedding or require browser storage. Use individual YouTube or media links for synchronized playback and distance-based sound. Looking away stops this page.</p>
  </div>;
}
