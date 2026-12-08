/** Enabled for new and migrated browsers; later explicit choices are remembered. */
export function soundEnabled(sound: 'ambience'): boolean {
  try { return localStorage.getItem(`afterlife.audio.${sound}-enabled`) !== '0'; }
  catch { return true; }
}

export function saveSoundEnabled(sound: 'ambience', enabled: boolean) {
  try { localStorage.setItem(`afterlife.audio.${sound}-enabled`, enabled ? '1' : '0'); }
  catch { /* Session controls still work without browser storage. */ }
}
