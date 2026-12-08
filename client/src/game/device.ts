import { useSyncExternalStore } from 'react';

const pointer = window.matchMedia('(pointer: coarse)');
const subscribe = (onChange: () => void) => {
  pointer.addEventListener('change', onChange);
  return () => pointer.removeEventListener('change', onChange);
};
const coarsePointer = () => pointer.matches;

export function useTouchDevice(): boolean {
  return useSyncExternalStore(subscribe, coarsePointer);
}

export function mobileQualityFor(touch: boolean): boolean {
  const choice = new URLSearchParams(window.location.search).get('quality');
  if (choice === 'full' || choice === 'mobile') return choice === 'mobile';
  return touch;
}
