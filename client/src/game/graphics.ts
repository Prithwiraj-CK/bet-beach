import { create } from 'zustand';

import type {Quality} from './graphicsProfiles';
export {profileFor,isWeakGpu,type Quality,type GraphicsProfile} from './graphicsProfiles';
type Choice = Quality | 'auto';
export const qualityChoices: readonly Choice[] = ['auto', 'low', 'medium', 'high', 'ultra'];
const preferenceKey = 'afterlife.graphics';

function choiceOf(input: string | null): Choice | undefined {
  return qualityChoices.find((choice) => choice === input);
}

function initialChoice(): Choice {
  const requested = new URLSearchParams(window.location.search).get('quality');
  const mapped = requested === 'full' ? 'high' : requested === 'cinematic' ? 'ultra' : requested === 'mobile' ? 'low' : choiceOf(requested);
  if (mapped) return mapped;
  try { return choiceOf(localStorage.getItem(preferenceKey)) ?? 'auto'; }
  catch { return 'auto'; }
}

export const useGraphics = create<{ choice: Choice; effective: Quality | null; select: (choice: Choice) => void }>((set) => ({
  choice: initialChoice(),
  effective: null,
  select: (choice) => {
    try { localStorage.setItem(preferenceKey, choice); } catch { /* a session override still works */ }
    // A launch link must not override a later in-game choice on reload.
    const url = new URL(window.location.href);
    if (url.searchParams.has('quality')) {
      url.searchParams.delete('quality');
      window.history.replaceState(window.history.state, '', url);
    }
    set({ choice });
  },
}));

/** The graphics chip's name, read once from a throwaway context so the real canvas can be set up for it. */
export function gpuName(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return '';
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch { return ''; }
}

/** Auto means High; phones, software renderers and weak graphics chips start on Low. */
export function resolveGraphics(choice: Choice, touch: boolean, preferLowRenderer: boolean): Quality {
  if (choice !== 'auto') return choice;
  return preferLowRenderer || touch ? 'low' : 'high';
}
