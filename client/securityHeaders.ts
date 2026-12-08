/** HTTP policy for the game document. No credentials or RPC URLs with API keys belong here. */
export function gameSecurityHeaders(host: string | undefined, development = false): Record<string, string> {
  // Restrict websocket connections to this game host. Reject header syntax instead of reflecting it.
  const ownSocket = host && /^(?:[a-z0-9.-]+|\[::1\])(?::\d{1,5})?$/i.test(host)
    ? [`ws://${host}`, `wss://${host}`] : [];
  // The self-hosted voice server lives at rtc.<the game's domain> (deploy/linux/livekit.sh). Only for a real domain name.
  const name = (host ?? '').replace(/:\d{1,5}$/, '').toLowerCase();
  const voice = /^(?:[a-z0-9-]+\.){2,}[a-z]{2,}$/.test(name) ? [`https://rtc.${name.split('.').slice(1).join('.')}`, `wss://rtc.${name.split('.').slice(1).join('.')}`] : [];
  const captcha = ['https://challenges.cloudflare.com', 'https://hcaptcha.com', 'https://*.hcaptcha.com'];
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    // Three's local Draco decoder needs WebAssembly. Only Vite's development refresh needs inline JS.
    'script-src': ["'self'", "'wasm-unsafe-eval'", ...(development ? ["'unsafe-inline'"] : []), ...captcha, 'https://www.youtube.com', 'https://s.ytimg.com', 'https://player.twitch.tv'],
    'style-src': ["'self'", "'unsafe-inline'", 'https://hcaptcha.com', 'https://*.hcaptcha.com'],
    // Market thumbnails and user-selected public media are HTTPS resources.
    'img-src': ["'self'", 'data:', 'blob:', 'https:'],
    'font-src': ["'self'", 'data:'],
    'media-src': ["'self'", 'blob:', 'https:'],
    // Internet-on-TV intentionally embeds public HTTPS websites. Their own scripts remain isolated.
    'frame-src': ["'self'", 'https:'],
    'child-src': ['https://auth.privy.io', 'https://verify.walletconnect.com', 'https://verify.walletconnect.org', ...captcha],
    'connect-src': ["'self'", 'blob:', ...ownSocket, 'https://auth.privy.io', 'https://*.rpc.privy.systems',
      'wss://relay.walletconnect.com', 'wss://relay.walletconnect.org', 'wss://www.walletlink.org', 'https://explorer-api.walletconnect.com',
      'https://api.mainnet-beta.solana.com', 'https://api.devnet.solana.com',
      'https://*.livekit.cloud', 'wss://*.livekit.cloud', ...voice, ...captcha],
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    'manifest-src': ["'self'"],
  };
  return {
    'Content-Security-Policy': Object.entries(directives).map(([k, v]) => k + ' ' + v.join(' ')).join('; '),
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  };
}
