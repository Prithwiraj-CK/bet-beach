/** What Google (through Privy) adds to the game's address when it sends a player back. Null on an ordinary visit. */
export function readProviderReturn(href: string) {
  const url = new URL(href);
  const added = [...url.searchParams.keys()].filter((key) => key.startsWith('privy_oauth_'));
  if (!added.length) return null;
  const code = url.searchParams.get('privy_oauth_code');
  const state = url.searchParams.get('privy_oauth_state');
  for (const key of added) url.searchParams.delete(key);
  return { code, state, cleanPath: url.pathname + url.search + url.hash };
}
