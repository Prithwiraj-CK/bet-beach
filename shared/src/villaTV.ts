import { TICK_RATE } from './constants';

export interface TVScreen { x: number; y: number; z: number; ry: number; width: number; height: number }
export const RESORT_TV_SCREEN: TVScreen = { x: -29.765, y: 2.65, z: 28, ry: -Math.PI / 2, width: 6.2, height: 3.4875 };
/** Public remote access uses the server's members-lounge coordinates. */
export function atResortTV(zone: string, x: number, z: number): boolean {
  return zone === 'sol-resort' && x >= -54.5 && x <= -30.2 && z >= 17 && z <= 41;
}

export type TVSource = { kind: 'youtube'; id: string } | { kind: 'twitch'; channel: string } | { kind: 'audio' | 'video' | 'website'; url: string } | { kind: 'villa-mix' };
export interface VillaTVState { source: TVSource | null; playing: boolean; position: number; startedTick: number; loop: boolean; revision: number }
/** Nakama snapshots may reorder object keys. Decoder identity must not depend on JSON key order. */
export function tvSourceKey(source: TVSource | null | undefined): string {
  return !source ? '' : source.kind === 'youtube' ? 'youtube:' + source.id : source.kind === 'twitch' ? 'twitch:' + source.channel : source.kind === 'villa-mix' ? 'villa-mix' : source.kind + ':' + source.url;
}
export function sameVillaTV(a: VillaTVState | undefined, b: VillaTVState | undefined): boolean {
  return a?.revision === b?.revision && a?.playing === b?.playing && a?.position === b?.position && a?.startedTick === b?.startedTick && a?.loop === b?.loop && tvSourceKey(a?.source) === tvSourceKey(b?.source);
}
export type TVControl = { action: 'tv'; revision: number } & (
  { operation: 'load'; source: TVSource } | { operation: 'play' | 'pause' | 'restart' | 'stop' } |
  { operation: 'seek'; position: number } | { operation: 'loop'; loop: boolean }
);
export function emptyVillaTV(): VillaTVState { return { source: null, playing: false, position: 0, startedTick: 0, loop: false, revision: 0 }; }
export function tvPosition(tv: VillaTVState, tick: number): number {
  return tv.position + (tv.playing ? Math.max(0, tick - tv.startedTick) / TICK_RATE : 0);
}
/** A live Twitch channel or a website has no shared timeline: everyone watches now, so there is nothing to seek or repeat. */
export function tvHasTimeline(source: TVSource | null | undefined): boolean { return !!source && source.kind !== 'website' && source.kind !== 'twitch'; }
/** Twitch pages that look like twitch.tv/<channel> but are not channels. */
const TWITCH_PAGES = ['about', 'bits', 'clip', 'clips', 'directory', 'downloads', 'drops', 'embed', 'event', 'friends', 'inventory', 'jobs', 'login', 'logout', 'messages', 'moderator', 'p', 'popout', 'prime', 'products', 'search', 'settings', 'signup', 'store', 'subs', 'subscriptions', 'team', 'turbo', 'user', 'videos', 'wallet'];
export function twitchChannel(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_]{2,24}$/i.test(value)) return;
  const channel = value.toLowerCase();
  return TWITCH_PAGES.indexOf(channel) < 0 ? channel : undefined;
}
/** Public HTTPS only. The server never fetches these URLs. */
export function publicMediaURL(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 1024 || /[\s\\\x00-\x1f]/.test(value)) return;
  const match = /^https:\/\/([a-z0-9.-]+)(?::443)?(\/[^#]*)?(?:#.*)?$/i.exec(value);
  if (!match) return;
  const host = match[1].toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(host) || /\.(local|internal|localhost|test|invalid)$/.test(host)) return;
  return 'https://' + host + (match[2] || '/');
}
export function parseTVSource(value: unknown): TVSource | undefined {
  if (!value || typeof value !== 'object') return;
  const source = value as Record<string, unknown>;
  if (source.kind === 'villa-mix') return { kind: 'villa-mix' };
  if (source.kind === 'youtube' && typeof source.id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(source.id)) return { kind: 'youtube', id: source.id };
  if (source.kind === 'twitch') {
    const channel = twitchChannel(source.channel);
    return channel ? { kind: 'twitch', channel } : undefined;
  }
  if (source.kind === 'audio' || source.kind === 'video' || source.kind === 'website') {
    const url = publicMediaURL(source.url);
    if (url) return { kind: source.kind, url };
  }
}
export function tvSourceFromLink(input: string): TVSource | undefined {
  const url = publicMediaURL(input.trim());
  if (!url) return;
  const youtube = /^https:\/\/(?:(?:www\.|m\.|music\.)?youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})(?:[?&#/]|$)/.exec(url);
  if (youtube) return { kind: 'youtube', id: youtube[1] };
  // Live channels only: twitch.tv/<channel>. Past broadcasts and clips have longer paths and are refused.
  const twitch = /^https:\/\/(?:(?:www\.|m\.|go\.)?twitch\.tv\/([^/?#]+)\/?(?:[?#]|$)|player\.twitch\.tv\/\?(?:[^#]*&)?channel=([^&#]+))/.exec(url);
  if (twitch) { const channel = twitchChannel(twitch[1] ?? twitch[2]); return channel ? { kind: 'twitch', channel } : undefined; }
  if (/\.(mp3|ogg|wav|m4a|aac)(?:\?|$)/i.test(url)) return { kind: 'audio', url };
  if (/\.(mp4|webm|ogv|m4v)(?:\?|$)/i.test(url)) return { kind: 'video', url };
}
export function parseTVControl(value: Record<string, unknown> | null | undefined): TVControl | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  if (value.action !== 'tv' || !Number.isInteger(value.revision) || (value.revision as number) < 0) return;
  const base = { action: 'tv' as const, revision: value.revision as number };
  if (value.operation === 'load') { const source = parseTVSource(value.source); if (source) return { ...base, operation: 'load', source }; }
  if (value.operation === 'play' || value.operation === 'pause' || value.operation === 'restart' || value.operation === 'stop') return { ...base, operation: value.operation };
  if (value.operation === 'seek' && typeof value.position === 'number' && Number.isFinite(value.position) && value.position >= 0 && value.position <= 86400) return { ...base, operation: 'seek', position: value.position };
  if (value.operation === 'loop' && typeof value.loop === 'boolean') return { ...base, operation: 'loop', loop: value.loop };
}
