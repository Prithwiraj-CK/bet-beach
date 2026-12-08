import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Local state for the trading desk, in SQLite under `.tools/trading` (outside git). It holds no
 * secrets: Privy keeps the wallet keys. A quote row briefly holds the secret key of a brand-new
 * position account (needed for its one signature); it is wiped when the quote finishes or expires.
 */
export interface Account {
  user_id: string;
  privy_user_id: string;
  wallet_id: string;
  address: string;
  created_at: number;
  adult_at: number | null;
  risk_at: number | null;
  referral_code: string;
  referred_by: string | null;
  withdraw_address: string | null;
  withdraw_set_at: number | null;
}

export type QuoteStatus = 'quoted' | 'signing' | 'confirmed' | 'failed' | 'expired';

export interface QuoteRow {
  id: string;
  user_id: string;
  request_id: string;
  kind: string;
  pool: string | null;
  position: string | null;
  payload: string;
  summary: string;
  spend_lamports: number;
  created_at: number;
  expires_at: number;
  status: QuoteStatus;
  signatures: string | null;
  error: string | null;
}

export interface AuditEntry {
  at: number;
  user_id: string;
  action: string;
  quote_id?: string;
  status: string;
  signatures?: string[];
  details?: Record<string, unknown>;
}

export class TradingStore {
  readonly db: DatabaseSync;
  private readonly auditFile: string | null;

  constructor(dataDir: string | null) {
    if (dataDir) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(dataDir ? path.join(dataDir, 'trading.sqlite') : ':memory:');
    this.auditFile = dataDir ? path.join(dataDir, 'audit.jsonl') : null;
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS accounts (
        user_id TEXT PRIMARY KEY, privy_user_id TEXT NOT NULL UNIQUE, wallet_id TEXT NOT NULL,
        address TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, adult_at INTEGER, risk_at INTEGER,
        referral_code TEXT NOT NULL UNIQUE, referred_by TEXT, withdraw_address TEXT, withdraw_set_at INTEGER);
      CREATE TABLE IF NOT EXISTS quotes (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, request_id TEXT NOT NULL, kind TEXT NOT NULL,
        pool TEXT, position TEXT, payload TEXT NOT NULL, summary TEXT NOT NULL, spend_lamports INTEGER NOT NULL,
        created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, status TEXT NOT NULL,
        signatures TEXT, error TEXT, UNIQUE(user_id, request_id));
      CREATE TABLE IF NOT EXISTS positions (
        position TEXT PRIMARY KEY, user_id TEXT NOT NULL, pool TEXT NOT NULL, opened_at INTEGER NOT NULL,
        closed_at INTEGER, open_signature TEXT, pool_name TEXT);
      CREATE TABLE IF NOT EXISTS open_fee_paid (
        user_id TEXT NOT NULL, wallet TEXT NOT NULL, pool TEXT NOT NULL, until INTEGER NOT NULL, signature TEXT,
        PRIMARY KEY (user_id, wallet, pool));
      CREATE TABLE IF NOT EXISTS spend (user_id TEXT NOT NULL, day TEXT NOT NULL, lamports INTEGER NOT NULL,
        PRIMARY KEY (user_id, day));
      CREATE TABLE IF NOT EXISTS referral_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
        referrer_user TEXT NOT NULL, referred_user TEXT NOT NULL, lamports INTEGER NOT NULL, kind TEXT NOT NULL,
        signature TEXT, note TEXT);
      CREATE TABLE IF NOT EXISTS tv_prefs (user_id TEXT PRIMARY KEY, share INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS fees_owed (user_id TEXT PRIMARY KEY, micro INTEGER NOT NULL, since INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, user_id TEXT NOT NULL,
        action TEXT NOT NULL, quote_id TEXT, status TEXT NOT NULL, signatures TEXT, details TEXT);
    `);
  }

  account(userId: string): Account | undefined {
    return this.db.prepare('SELECT * FROM accounts WHERE user_id = ?').get(userId) as Account | undefined;
  }
  accountByPrivy(privyUserId: string): Account | undefined {
    return this.db.prepare('SELECT * FROM accounts WHERE privy_user_id = ?').get(privyUserId) as Account | undefined;
  }
  accountByCode(code: string): Account | undefined {
    return this.db.prepare('SELECT * FROM accounts WHERE referral_code = ?').get(code) as Account | undefined;
  }
  insertAccount(a: Pick<Account, 'user_id' | 'privy_user_id' | 'wallet_id' | 'address' | 'referral_code'>, now: number): void {
    this.db
      .prepare('INSERT INTO accounts (user_id, privy_user_id, wallet_id, address, created_at, referral_code) VALUES (?, ?, ?, ?, ?, ?)')
      .run(a.user_id, a.privy_user_id, a.wallet_id, a.address, now, a.referral_code);
  }
  acknowledge(userId: string, now: number): void {
    this.db.prepare('UPDATE accounts SET adult_at = COALESCE(adult_at, ?), risk_at = COALESCE(risk_at, ?) WHERE user_id = ?').run(now, now, userId);
  }
  setReferrer(userId: string, referrerUserId: string): boolean {
    return Number(this.db.prepare('UPDATE accounts SET referred_by = ? WHERE user_id = ? AND referred_by IS NULL').run(referrerUserId, userId).changes) === 1;
  }
  setWithdrawAddress(userId: string, address: string, now: number): void {
    this.db.prepare('UPDATE accounts SET withdraw_address = ?, withdraw_set_at = ? WHERE user_id = ?').run(address, now, userId);
  }

  quoteByRequest(userId: string, requestId: string): QuoteRow | undefined {
    return this.db.prepare('SELECT * FROM quotes WHERE user_id = ? AND request_id = ?').get(userId, requestId) as QuoteRow | undefined;
  }
  quote(id: string): QuoteRow | undefined {
    return this.db.prepare('SELECT * FROM quotes WHERE id = ?').get(id) as QuoteRow | undefined;
  }
  insertQuote(q: Omit<QuoteRow, 'status' | 'signatures' | 'error'>): void {
    this.db
      .prepare(`INSERT INTO quotes (id, user_id, request_id, kind, pool, position, payload, summary, spend_lamports, created_at, expires_at, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'quoted')`)
      .run(q.id, q.user_id, q.request_id, q.kind, q.pool, q.position, q.payload, q.summary, q.spend_lamports, q.created_at, q.expires_at);
  }
  /** Moves a quote from `quoted` to `signing` exactly once. A retry or a second tab gets false. */
  claimQuoteForSigning(id: string, userId: string, now: number): boolean {
    return Number(
      this.db.prepare("UPDATE quotes SET status = 'signing' WHERE id = ? AND user_id = ? AND status = 'quoted' AND expires_at > ?").run(id, userId, now).changes,
    ) === 1;
  }
  finishQuote(id: string, status: QuoteStatus, signatures: string[], error: string | null): void {
    // The payload (with any position secret key) is not needed after this point.
    this.db.prepare("UPDATE quotes SET status = ?, signatures = ?, error = ?, payload = '' WHERE id = ?").run(status, JSON.stringify(signatures), error, id);
  }
  expireQuotes(now: number): void {
    this.db.prepare("UPDATE quotes SET status = 'expired', payload = '' WHERE status = 'quoted' AND expires_at <= ?").run(now);
  }
  /** One signing at a time per player. */
  signingInProgress(userId: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM quotes WHERE user_id = ? AND status = 'signing'").get(userId);
  }
  /** After a crash, a quote stuck in `signing` would block the player forever. Mark it for review. */
  recoverStuckSigning(now: number, olderThanMs: number): number {
    return Number(
      this.db.prepare("UPDATE quotes SET status = 'failed', error = 'interrupted; check the audit log and the chain', payload = '' WHERE status = 'signing' AND created_at < ?").run(now - olderThanMs).changes,
    );
  }

  /** Whether the player's desk activity shows on the villa TV. On unless they turned it off. */
  tvShare(userId: string): boolean {
    const row = this.db.prepare('SELECT share FROM tv_prefs WHERE user_id = ?').get(userId) as { share: number } | undefined;
    return row ? row.share === 1 : true;
  }
  setTvShare(userId: string, on: boolean): void {
    this.db.prepare('INSERT INTO tv_prefs (user_id, share) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET share = excluded.share').run(userId, on ? 1 : 0);
  }
  positionName(positionOrPool: string): string | null {
    const row = this.db.prepare('SELECT pool_name FROM positions WHERE (position = ? OR pool = ?) AND pool_name IS NOT NULL LIMIT 1').get(positionOrPool, positionOrPool) as { pool_name: string } | undefined;
    return row?.pool_name ?? null;
  }

  addPosition(position: string, userId: string, pool: string, now: number, signature: string, poolName: string | null = null): void {
    this.db.prepare('INSERT OR IGNORE INTO positions (position, user_id, pool, opened_at, open_signature, pool_name) VALUES (?, ?, ?, ?, ?, ?)').run(position, userId, pool, now, signature, poolName);
  }
  closePosition(position: string, now: number): void {
    this.db.prepare('UPDATE positions SET closed_at = ? WHERE position = ?').run(now, position);
  }
  openPositions(userId: string): { position: string; pool: string; opened_at: number; pool_name: string | null }[] {
    return this.db.prepare('SELECT position, pool, opened_at, pool_name FROM positions WHERE user_id = ? AND closed_at IS NULL ORDER BY opened_at').all(userId) as any;
  }
  ownsPosition(userId: string, position: string, pool: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM positions WHERE user_id = ? AND position = ? AND pool = ? AND closed_at IS NULL').get(userId, position, pool);
  }

  openFeeExempt(userId: string, wallet: string, pool: string, now: number): boolean {
    return !!this.db.prepare('SELECT 1 FROM open_fee_paid WHERE user_id = ? AND wallet = ? AND pool = ? AND until > ?').get(userId, wallet, pool, now);
  }
  /** Called only after a transaction carrying a positive open fee confirmed, as in the bot. */
  markOpenFeePaid(userId: string, wallet: string, pool: string, until: number, signature: string): void {
    this.db.prepare('INSERT OR REPLACE INTO open_fee_paid (user_id, wallet, pool, until, signature) VALUES (?, ?, ?, ?, ?)').run(userId, wallet, pool, until, signature);
  }

  spentToday(userId: string, day: string): bigint {
    const row = this.db.prepare('SELECT lamports FROM spend WHERE user_id = ? AND day = ?').get(userId, day) as { lamports: number } | undefined;
    return BigInt(row?.lamports ?? 0);
  }
  addSpend(userId: string, day: string, lamports: bigint): void {
    this.db.prepare('INSERT INTO spend (user_id, day, lamports) VALUES (?, ?, ?) ON CONFLICT(user_id, day) DO UPDATE SET lamports = lamports + excluded.lamports').run(userId, day, Number(lamports));
  }

  /** A fee that could not be collected after a confirmed trade; it is added to the next trade's fee. */
  owedFee(userId: string): bigint {
    const r = this.db.prepare('SELECT micro FROM fees_owed WHERE user_id = ?').get(userId) as { micro: number } | undefined;
    return BigInt(r?.micro ?? 0);
  }
  addOwedFee(userId: string, micro: bigint, now: number): void {
    this.db.prepare('INSERT INTO fees_owed (user_id, micro, since) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET micro = micro + excluded.micro').run(userId, Number(micro), now);
  }
  clearOwedFee(userId: string, micro: bigint): void {
    this.db.prepare('UPDATE fees_owed SET micro = MAX(0, micro - ?) WHERE user_id = ?').run(Number(micro), userId);
    this.db.prepare('DELETE FROM fees_owed WHERE micro <= 0').run();
  }

  recordReferral(at: number, referrer: string, referred: string, lamports: bigint, kind: string, signature: string | null, note: string | null): void {
    this.db.prepare('INSERT INTO referral_payments (at, referrer_user, referred_user, lamports, kind, signature, note) VALUES (?, ?, ?, ?, ?, ?, ?)').run(at, referrer, referred, Number(lamports), kind, signature, note);
  }
  referralTotals(referrerUserId: string): { players: number; lamports: number } {
    const players = (this.db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE referred_by = ?').get(referrerUserId) as { n: number }).n;
    const lamports = (this.db.prepare("SELECT COALESCE(SUM(lamports), 0) AS n FROM referral_payments WHERE referrer_user = ? AND note IS NULL").get(referrerUserId) as { n: number }).n;
    return { players, lamports };
  }

  /** Every signing attempt, success or not, without secrets. Also appended to audit.jsonl. */
  audit(e: AuditEntry): void {
    const details = e.details ? JSON.stringify(e.details, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)) : null;
    this.db.prepare('INSERT INTO audit (at, user_id, action, quote_id, status, signatures, details) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      e.at, e.user_id, e.action, e.quote_id ?? null, e.status, e.signatures ? JSON.stringify(e.signatures) : null, details,
    );
    if (this.auditFile) {
      appendFileSync(this.auditFile, JSON.stringify({ ...e, details: details ? JSON.parse(details) : undefined, time: new Date(e.at).toISOString() }) + '\n', { mode: 0o600 });
    }
  }
  auditRows(userId?: string): AuditEntry[] {
    const rows = (userId ? this.db.prepare('SELECT * FROM audit WHERE user_id = ? ORDER BY id').all(userId) : this.db.prepare('SELECT * FROM audit ORDER BY id').all()) as any[];
    return rows.map((r) => ({ ...r, signatures: r.signatures ? JSON.parse(r.signatures) : undefined, details: r.details ? JSON.parse(r.details) : undefined }));
  }
}
