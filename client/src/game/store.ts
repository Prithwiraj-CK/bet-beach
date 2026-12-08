import type { Hall, TradingTab } from '../net/trading';
import type { TvKind } from './tradingTVCanvas';
import { create } from 'zustand';
import { DEFAULT_WORLD_CONDITIONS } from '@afterlife/shared';
import type { Session } from '@heroiclabs/nakama-js';
import type { BlockState, PairKind, PlayerLife, PlayerMeta, WorldConditionsState, ZoneId } from '@afterlife/shared';

export interface ChatLine {
  key: number;
  id: number;
  name: string;
  text: string;
  at: number;
}

export interface Toast {
  key: number;
  text: string;
  tone: 'info' | 'warn';
}

export interface IncomingInvite {
  inviteId: number;
  from: number;
  kind: PairKind;
  /** Local time (ms) when it expires. */
  expiresAt: number;
}

export type ConnStatus = 'idle' | 'connecting' | 'online' | 'disconnected' | 'error';
export type VoiceStatus = 'off' | 'connecting' | 'on' | 'error';

interface UIState {
  refreshment:import('@afterlife/shared').CarriedRefreshment|null;
  showResortBar:boolean;
  resortInteraction:import('@afterlife/shared').ResortStaffSnapshot['interaction']|null;
  bartenderReply:string;
  placedCharacterIds:number[];
  adminGrab: import('@afterlife/shared').CharacterGrab | null;
  session: Session | null;
  /** Signs out and shows the sign-in screen. */
  leave: (() => void) | null;
  status: ConnStatus;
  statusText: string;
  myId: number;
  life: PlayerLife | null;
  canManageWorld: boolean;
  worldConditions: WorldConditionsState;
  matchId: string;
  players: Record<number, PlayerMeta>;
  onlinePlayers: number | null;
  residents: boolean;
  zone: ZoneId;
  revision: number;
  zoneFade: number;
  avatarReady: boolean;
  avatarStage: 'waiting' | 'downloading' | 'fitting' | 'gpu' | 'ready' | 'error';
  sceneReady: boolean;
  resortTV: import('@afterlife/shared').VillaTVState | null;
  showVillaTV: boolean;
  landmark: { name: string; x: number; z: number } | null;
  chat: ChatLine[];
  bubbles: Record<number, { text: string; until: number }>;
  toasts: Toast[];
  invites: IncomingInvite[];
  menuTarget: number | null;
  blocks: BlockState | null;
  moderation: { kind: 'blocked' } | { kind: 'report'; userId: string; name: string } | null;
  prompt: string | null;
  area: string;
  chatOpen: boolean;
  voice: VoiceStatus;
  voiceText: string;
  micMuted: boolean;
  /** True while the talk key (Z) or the Hold to talk button is held. */
  talking: boolean;
  privateCallActive: boolean;
  speaking: Record<string, boolean>;
  mutedUsers: Record<string, boolean>;
  showCreator: boolean;
  showHelp: boolean;
  showGameMenu: boolean;
  showMap: boolean;
  showPhone: boolean;
  /** Trading desk (Jupiter predictions or perps, real money), the hall it was opened in and the tab it opens on. */
  showTrading: boolean;
  /** Personal camera choice for the current TV session; every new session starts in third person. */
  tradingScreen: TvKind;
  /** Lagoon Bar devnet markets. */
  showMarkets: boolean;
  /** Call It Arena's panel (devnet test money), the round it opens on and its tab. */
  showArena: boolean;
  arenaFocus: string | null;
  arenaTab: 'live' | 'wallet' | 'leaders' | null;
  /** The Privy account dialog, opened away from a trading screen. */
  showAccount: boolean;
  /** The camera has arrived at a TV, so its terminal can show. */
  deskReady: boolean;
  marketFocus: string | null;
  tradingHall: Hall;
  tradingTab: TradingTab;
  /** The hall screen the player is standing at, and who else has a screen in that hall. */
  nearScreen: TvKind | null;
  /** The list of the hall's four TVs is open. */
  showTvPicker: boolean;
  /** A TV picked from that list, to open on arrival. */
  tvWanted: TvKind | null;
  nearHall: Hall | null;
  screenUsers: Partial<Record<string, string>>;

  set: (patch: Partial<UIState>) => void;
  addChat: (id: number, text: string) => void;
  addBubble: (id: number, text: string) => void;
  toast: (text: string, tone?: 'info' | 'warn') => void;
}

let key = 1;

export const PLAYER_CUSTOMIZATION_ENABLED = true;

export const useUI = create<UIState>((set, get) => ({
  resortInteraction:null,refreshment:null,showResortBar:false,bartenderReply:'',
  session: null,
  leave: null,
  status: 'idle',
  statusText: '',
  myId: -1,
  life: null,
  canManageWorld: false,
  adminGrab:null,
  placedCharacterIds:[],
  worldConditions: DEFAULT_WORLD_CONDITIONS,
  matchId: '',
  players: {},
  onlinePlayers: null,
  residents: false,
  zone: 'sol-resort',
  revision: 0,
  zoneFade: 0,
  avatarReady: false,
  avatarStage: 'waiting',
  sceneReady: false,
  resortTV: null,
  showVillaTV: false,
  showTrading: false,
  tradingScreen: 'tv1',
  showMarkets: false,
  showArena: false,
  arenaFocus: null,
  arenaTab: null,
  showAccount: false,
  deskReady: false,
  marketFocus: null,
  tradingHall: 'predict',
  tradingTab: 'markets',
  nearScreen: null,
  showTvPicker: false,
  tvWanted: null,
  nearHall: null,
  screenUsers: {},
  landmark: null,
  chat: [],
  bubbles: {},
  toasts: [],
  invites: [],
  menuTarget: null,
  blocks: null,
  moderation: null,
  prompt: null,
  area: '',
  chatOpen: false,
  voice: 'off',
  voiceText: '',
  micMuted: false,
  talking: false,
  privateCallActive: false,
  speaking: {},
  mutedUsers: {},
  showCreator: false,
  showHelp: false,
  showGameMenu: false,
  showMap: false,
  showPhone: false,

  set: (patch) => set(patch),

  addChat: (id, text) => {
    const name = get().players[id]?.name ?? 'Someone';
    showBubble(id, text, { key: key++, id, name, text, at: Date.now() });
  },
  addBubble: showBubble,

  toast: (text, tone = 'info') => {
    const t: Toast = { key: key++, text, tone };
    set((s) => ({ toasts: [...s.toasts.slice(-3), t] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((x) => x.key !== t.key) })), 4500);
  },
}));

function showBubble(id: number, text: string, line?: ChatLine): void {
  const until = Date.now() + 6000;
  useUI.setState((s) => ({
    chat: line ? [...s.chat.slice(-59), line] : s.chat,
    bubbles: { ...s.bubbles, [id]: { text, until } },
  }));
  setTimeout(() => {
    useUI.setState((s) => {
      if (s.bubbles[id]?.until !== until) return s;
      const bubbles = { ...s.bubbles };
      delete bubbles[id];
      return { bubbles };
    });
  }, 6100);
}
