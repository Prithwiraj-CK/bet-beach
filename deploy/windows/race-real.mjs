/**
 * What the private trading file holds. Real races are off unless settings.env says RACE_REAL_ENABLED=true; they are then open
 * only to the account IDs in RACE_REAL_ALLOW (comma separated; the owner's AFTERLIFE_ADMIN_USER_ID when empty; * means every signed-in player), with the caps below.
 */
export function realFileContent(settings) {
  const out = { tradingEnabled: true };
  if (String(settings.RACE_REAL_ENABLED || '').trim().toLowerCase() === 'true') {
    const ids = String(settings.RACE_REAL_ALLOW || settings.AFTERLIFE_ADMIN_USER_ID || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (ids.length) {
      out.raceRealEnabled = true;
      out.raceRealAllow = ids;
      const bet = Number(settings.RACE_REAL_MAX_BET_USD);
      const day = Number(settings.RACE_REAL_MAX_DAILY_USD);
      if (Number.isFinite(bet) && bet > 0) out.raceRealMaxBetUsd = bet;
      if (Number.isFinite(day) && day > 0) out.raceRealMaxDailyUsd = day;
    }
  }
  // The Bookie Booth (real USDC put into pools as liquidity) works the same way: off unless settings.env says BOOKIE_REAL_ENABLED=true,
  // then only for BOOKIE_REAL_ALLOW (the owner when empty; * for everyone), with a cap on one deposit.
  if (String(settings.BOOKIE_REAL_ENABLED || '').trim().toLowerCase() === 'true') {
    const ids = String(settings.BOOKIE_REAL_ALLOW || settings.AFTERLIFE_ADMIN_USER_ID || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (ids.length) {
      out.bookieRealEnabled = true;
      out.bookieRealAllow = ids;
      const cap = Number(settings.BOOKIE_REAL_MAX_DEPOSIT_USD);
      if (Number.isFinite(cap) && cap > 0) out.bookieRealMaxDepositUsd = cap;
    }
  }
  return out;
}
