/** Avatar appearance. Every colour must come from its palette so the server can validate it. */
export interface Appearance {
  body: BodyStyle;
  /** Optional named costume; omitted for the two original avatars. */
  character?: 'riya' | 'riya-club' | 'maya' | 'tara';
  /** Overall height multiplier. */
  height: number;
  /** 0 = narrow … 1 = broad. */
  build: number;
  skin: string;
  hairStyle: HairStyle;
  hairColor: string;
  top: TopStyle;
  topColor: string;
  bottomColor: string;
  shoeColor: string;
}

export const BODY_STYLES = ['male', 'female'] as const;
export type BodyStyle = (typeof BODY_STYLES)[number];

export const HAIR_STYLES = ['short', 'long', 'buzz', 'bun', 'curly'] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

export const TOP_STYLES = ['tee', 'longsleeve', 'jacket'] as const;
export type TopStyle = (typeof TOP_STYLES)[number];

export const SKIN_TONES = ['#f6d7c3', '#eac0a1', '#d9a27e', '#b97c56', '#8d5a3b', '#5e3a26'];
export const HAIR_COLORS = ['#1d1a18', '#3b2a20', '#6b4a2e', '#a8743f', '#d9b27a', '#8a8f96', '#b5452f'];
export const CLOTH_COLORS = [
  '#f2efe9', '#2b2d31', '#4a5563', '#1f3a5f', '#3f6e8c', '#6d7f5a', '#2f4a3a',
  '#8c3b3b', '#b9773e', '#d8c39a', '#7b5ea7', '#c45c7a', '#e0b43c', '#5b4636',
];
export const SHOE_COLORS = ['#f2efe9', '#1d1d1f', '#6b4a2e', '#4a5563', '#8c3b3b'];

export const HEIGHT_MIN = 0.9;
export const HEIGHT_MAX = 1.1;

function pick<T>(list: readonly T[], rnd: () => number): T {
  return list[Math.floor(rnd() * list.length) % list.length];
}

export function randomAppearance(rnd: () => number = Math.random): Appearance {
  const top = pick(CLOTH_COLORS, rnd);
  let bottom = pick(CLOTH_COLORS, rnd);
  if (bottom === top) bottom = '#2b2d31';
  return {
    body: pick(BODY_STYLES, rnd),
    height: Math.round((HEIGHT_MIN + rnd() * (HEIGHT_MAX - HEIGHT_MIN)) * 100) / 100,
    build: Math.round(rnd() * 100) / 100,
    skin: pick(SKIN_TONES, rnd),
    hairStyle: pick(HAIR_STYLES, rnd),
    hairColor: pick(HAIR_COLORS, rnd),
    top: pick(TOP_STYLES, rnd),
    topColor: top,
    bottomColor: bottom,
    shoeColor: pick(SHOE_COLORS, rnd),
  };
}

/** Returns a valid appearance, or null if the input is not acceptable. */
export function validateAppearance(input: unknown, allowLegacyBody = false): Appearance | null {
  if (!input || typeof input !== 'object') return null;
  const a = input as Record<string, unknown>;
  const num = (v: unknown, min: number, max: number) => typeof v === 'number' && isFinite(v) && v >= min && v <= max;
  const inList = (v: unknown, list: readonly string[]) => typeof v === 'string' && list.indexOf(v) !== -1;
  const body = a.body === undefined && allowLegacyBody ? 'male' : a.body;
  if (!inList(body, BODY_STYLES)) return null;
  if (a.character !== undefined && (a.character !== 'riya' || body !== 'female')) return null;
  if (!num(a.height, HEIGHT_MIN, HEIGHT_MAX) || !num(a.build, 0, 1)) return null;
  if (!inList(a.skin, SKIN_TONES) || !inList(a.hairColor, HAIR_COLORS)) return null;
  if (!inList(a.hairStyle, HAIR_STYLES) || !inList(a.top, TOP_STYLES)) return null;
  if (!inList(a.topColor, CLOTH_COLORS) || !inList(a.bottomColor, CLOTH_COLORS) || !inList(a.shoeColor, SHOE_COLORS)) return null;
  return {
    body: body as BodyStyle,
    ...(a.character === 'riya' ? { character: 'riya' as const } : {}),
    height: a.height as number,
    build: a.build as number,
    skin: a.skin as string,
    hairStyle: a.hairStyle as HairStyle,
    hairColor: a.hairColor as string,
    top: a.top as TopStyle,
    topColor: a.topColor as string,
    bottomColor: a.bottomColor as string,
    shoeColor: a.shoeColor as string,
  };
}
