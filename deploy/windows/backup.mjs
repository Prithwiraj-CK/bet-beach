// One encrypted file with everything that cannot be rebuilt: the game database, desk and pool-race records,
// server keys and settings. Windows runs this nightly. Copy the files off the server: a backup that only lives
// here is lost with it.
//   node backup.mjs --home C:\sol-resort                       make a backup
//   node backup.mjs --restore <file> --out <new folder>        unpack one (asks for nothing; reads BACKUP_PASSPHRASE)
import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { database, ensureSecrets, layout, readSettings } from './lib.mjs';

const MAGIC = Buffer.from('SOLBK1');
const KEEP = 14;

export function seal(files, passphrase) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(passphrase, salt, 32), iv);
  const plain = gzipSync(Buffer.from(JSON.stringify(files.map(([name, data]) => [name, data.toString('base64')]))));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function open(sealed, passphrase) {
  if (!sealed.subarray(0, 6).equals(MAGIC)) throw new Error('This is not a resort backup file.');
  const salt = sealed.subarray(6, 22);
  const decipher = createDecipheriv('aes-256-gcm', scryptSync(passphrase, salt, 32), sealed.subarray(22, 34));
  decipher.setAuthTag(sealed.subarray(34, 50));
  let plain;
  try {
    plain = Buffer.concat([decipher.update(sealed.subarray(50)), decipher.final()]);
  } catch {
    throw new Error('Wrong passphrase, or the file is damaged.');
  }
  return JSON.parse(gunzipSync(plain).toString()).map(([name, data]) => [name, Buffer.from(data, 'base64')]);
}

function pgTool(name) {
  const file = process.platform === 'win32' ? `${name}.exe` : name;
  for (const folder of [process.env.PGBIN, 'C:\\Program Files\\PostgreSQL\\16\\bin'])
    if (folder && existsSync(path.join(folder, file))) return path.join(folder, file);
  return name;
}

export function makeBackup(home, now = new Date()) {
  const paths = layout(home);
  const settings = readSettings(paths.settings);
  const passphrase = settings.BACKUP_PASSPHRASE || '';
  if (passphrase.length < 16) throw new Error('BACKUP_PASSPHRASE in settings.env must be at least 16 characters. No backup was made.');
  const secrets = ensureSecrets(paths.secrets);
  const db = database(settings, secrets);
  mkdirSync(paths.backups, { recursive: true });
  const scratch = [];
  const temporary = (name) => {
    const file = path.join(paths.backups, `.${process.pid}-${name}`);
    scratch.push(file);
    return file;
  };
  try {
    const files = [];
    const dump = temporary('game.dump');
    const result = spawnSync(pgTool('pg_dump'), ['-Fc', '-h', db.host, '-p', String(db.port), '-U', db.user, '-f', dump, db.name], {
      env: { ...process.env, PGPASSWORD: db.password },
      encoding: 'utf8',
    });
    if (result.status !== 0) throw new Error(`The database copy failed: ${(result.stderr || result.error?.message || '').trim()}`);
    files.push(['game.dump', readFileSync(dump)]);
    for (const [name, source] of [
      ['trading.sqlite', path.join(paths.tradingData, 'trading.sqlite')],
      ['markets.sqlite', path.join(paths.marketsData, 'markets.sqlite')],
    ]) {
      if (!existsSync(source)) continue;
      const copy = temporary(name);
      const source_ = new DatabaseSync(source);
      // A consistent copy even while the game is writing.
      source_.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
      source_.close();
      files.push([name, readFileSync(copy)]);
    }
    for (const [name, source] of [
      ['audit.jsonl', path.join(paths.tradingData, 'audit.jsonl')],
      ['secrets.json', paths.secrets],
      ['markets.private.json', paths.markets],
      ['settings.env', paths.settings],
    ])
      if (existsSync(source)) files.push([name, readFileSync(source)]);
    const out = path.join(paths.backups, `resort-${now.toISOString().replace(/[:.]/g, '-')}.solbk`);
    writeFileSync(out, seal(files, passphrase), { mode: 0o600 });
    const old = readdirSync(paths.backups).filter((f) => /^resort-.*\.solbk$/.test(f)).sort().slice(0, -KEEP);
    for (const file of old) rmSync(path.join(paths.backups, file));
    return { file: out, parts: files.map(([name]) => name) };
  } finally {
    for (const file of scratch) rmSync(file, { force: true });
  }
}

export function restore(file, out, passphrase) {
  if (existsSync(out) && readdirSync(out).length) throw new Error('Give --out a new or empty folder.');
  const files = open(readFileSync(file), passphrase);
  mkdirSync(out, { recursive: true });
  for (const [name, data] of files) writeFileSync(path.join(out, path.basename(name)), data, { mode: 0o600 });
  return files.map(([name]) => name);
}

// realpath: the server starts this through a "current" link, and import.meta.url is the real file.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const argument = (name, fallback) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : fallback;
  };
  const home = path.resolve(argument('--home', (process.platform === 'win32' ? 'C:\\sol-resort' : '/opt/sol-resort')));
  try {
    const from = argument('--restore');
    if (from) {
      const out = argument('--out');
      if (!out) throw new Error('Give --out a new folder to unpack into.');
      const passphrase = process.env.BACKUP_PASSPHRASE || readSettings(layout(home).settings).BACKUP_PASSPHRASE;
      console.log('Unpacked:', restore(from, path.resolve(out), passphrase).join(', '));
      console.log('Restore the database with: pg_restore --clean --if-exists -h 127.0.0.1 -U sol_resort -d sol_resort game.dump');
    } else {
      const made = makeBackup(home);
      console.log(`Backup written: ${made.file} (${made.parts.join(', ')})`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
