import { useEffect, useState } from 'react';

/** The hashed entry script of a page, e.g. "/assets/index-DmI8xyzU.js". Every build gets a new name. */
export function entryScript(html: string): string | null {
  const match = /<script\b[^>]*\ssrc=["']([^"']*\/assets\/index-[\w-]+\.js)["']/i.exec(html);
  return match ? match[1] : null;
}

/** True only when both are known and differ: a dev server or a failed read never counts as an update. */
export function isNewVersion(running: string | null, latest: string | null): boolean {
  return !!running && !!latest && running !== latest;
}

const CHECK_MS = 60_000;

/** The entry script this tab was started from, or null on a dev server. */
function runningScript(): string | null {
  const tag = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]');
  return tag ? new URL(tag.src, location.href).pathname : null;
}

/**
 * Whether the site has been updated since this tab loaded. The page is asked for once a minute, when the tab comes back
 * into view, and right away when the connection drops (the usual sign of a restart). Failed checks are ignored.
 */
export function useNewVersion(recheckKey: string): boolean {
  const [newer, setNewer] = useState(false);
  useEffect(() => {
    const running = runningScript();
    if (!running || newer) return;
    let alive = true;
    const check = async () => {
      try {
        const res = await fetch('/', { cache: 'no-store', headers: { accept: 'text/html' } });
        if (!res.ok) return;
        const latest = entryScript(await res.text());
        if (alive && isNewVersion(running, latest ? new URL(latest, location.href).pathname : null)) setNewer(true);
      } catch { /* offline or restarting: try again later */ }
    };
    void check();
    const timer = window.setInterval(() => { if (!document.hidden) void check(); }, CHECK_MS);
    const onVisible = () => { if (!document.hidden) void check(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [recheckKey, newer]);
  return newer;
}
