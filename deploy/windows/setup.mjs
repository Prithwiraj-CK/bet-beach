// Installs or updates the game on a Windows server. Run it through setup.ps1, from an administrator PowerShell.
// Safe to run again: it keeps your settings, keys and data, and installs this copy of the game beside the last one.
// --dry-run prints what it would do, on any computer, and changes nothing.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { SETTINGS_TEMPLATE, database, ensureMarketsConfig, ensureSecrets, layout, ports, readSettings } from './lib.mjs';

const dry = process.argv.includes('--dry-run');
const i = process.argv.indexOf('--home');
const home = i > 0 ? process.argv[i + 1] : 'C:\\sol-resort';
const paths = layout(home);
const source = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const downloads = JSON.parse(readFileSync(new URL('./downloads.json', import.meta.url), 'utf8'));
const systemRoot = process.env.SystemRoot || 'C:\\Windows';
const pgBin = 'C:\\Program Files\\PostgreSQL\\16\\bin';
const PG_SERVICE = 'postgresql-sol';
const LOCAL_SERVICE = '*S-1-5-19';
const notes = [];

const title = (text) => console.log(`\n== ${text}`);

function run(command, args, { env, input, capture = false, optional = false, cwd } = {}) {
  if (dry) {
    console.log(`   would run: ${[command, ...args].join(' ')}${input ? '  (with input, not shown)' : ''}`);
    return { status: 0, stdout: '' };
  }
  const result = spawnSync(command, args, { cwd, env: env ?? process.env, input, encoding: 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', capture ? 'pipe' : 'inherit', capture ? 'pipe' : 'inherit'], maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0 && !optional) throw new Error(`${path.basename(command)} failed. ${(result.stderr || result.error?.message || '').trim()}`);
  return result;
}
function powershell(script, options) {
  const full = `$ErrorActionPreference='Stop'\n$ProgressPreference='SilentlyContinue'\n${script}`;
  if (dry) {
    console.log(`   would run in PowerShell:\n${script.replace(/^/gm, '     ')}`);
    return { status: 0, stdout: '' };
  }
  return run(path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(full, 'utf16le').toString('base64')], options);
}
const q = (text) => `'${String(text).replaceAll("'", "''")}'`; // a PowerShell string

async function sha256(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/** Downloads from the publisher and refuses anything that is not byte-for-byte (or signed as) what is expected. */
async function download(item) {
  const folder = path.join(paths.tools, 'downloads');
  const file = path.join(folder, item.file);
  if (dry) {
    console.log(`   would download ${item.url} and check its ${item.sha256 ? 'SHA-256' : 'signature'}`);
    return file;
  }
  mkdirSync(folder, { recursive: true });
  const good = async (candidate) => {
    if (item.sha256) return (await sha256(candidate)) === item.sha256;
    const result = powershell(`$s = Get-AuthenticodeSignature -LiteralPath ${q(candidate)}; "$($s.Status)|$($s.SignerCertificate.Subject)"`, { capture: true });
    const [status, subject = ''] = result.stdout.trim().split('|');
    return status === 'Valid' && subject.includes(item.signer);
  };
  if (existsSync(file) && (await good(file))) return file;
  console.log(`   downloading ${item.file} …`);
  const response = await fetch(item.url);
  if (!response.ok) throw new Error(`${item.url} answered ${response.status}`);
  const part = path.join(folder, `part-${item.file}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(part));
  if (!(await good(part))) {
    rmSync(part, { force: true });
    throw new Error(`${item.file} did not match the publisher's ${item.sha256 ? 'checksum' : 'signature'}. Nothing was installed from it.`);
  }
  renameSync(part, file);
  return file;
}

async function tools() {
  title('Tools (each checked against its publisher)');
  const tar = path.join(systemRoot, 'System32', 'tar.exe');
  // The web server's native module needs Microsoft's C++ runtime, which a fresh server may lack.
  const runtime = await download(downloads.vcredist);
  const installed = run(runtime, ['/install', '/quiet', '/norestart'], { optional: true });
  if (![0, 1638, 3010].includes(installed.status)) throw new Error(`Microsoft's C++ runtime did not install (code ${installed.status}).`);
  const unpack = async (item, folder, proof) => {
    const file = await download(item);
    const marker = path.join(folder, `version-${item.version}`);
    if (!dry && existsSync(path.join(folder, proof)) && existsSync(marker)) return;
    if (!dry) mkdirSync(folder, { recursive: true });
    run(tar, ['-xf', file, '-C', folder]);
    if (!dry) writeFileSync(marker, '');
  };
  await unpack(downloads.nakama, path.join(paths.tools, 'nakama'), 'nakama.exe');
  await unpack(downloads.git, path.join(paths.tools, 'git'), 'cmd\\git.exe');
  const tunnel = await download(downloads.cloudflared);
  const target = path.join(paths.tools, 'cloudflared.exe');
  // The tunnel service holds its program open; replace it only when it changed.
  if (!dry && (!existsSync(target) || (await sha256(target)) !== downloads.cloudflared.sha256)) cpSync(tunnel, target);
}

async function postgres(settings, secrets) {
  title('Database (PostgreSQL 16, this machine only)');
  const psql = path.join(pgBin, 'psql.exe');
  if (dry || !existsSync(psql)) {
    const installer = await download(downloads.postgres);
    const options = path.join(paths.tools, 'postgres-options.txt');
    // An options file keeps the password off the command line; it is removed straight afterwards.
    if (!dry) writeFileSync(options, ['mode=unattended', 'unattendedmodeui=none', `superpassword=${secrets.dbAdminPassword}`, `servicename=${PG_SERVICE}`, `serverport=${ports(settings).db}`, 'enable-components=server,commandlinetools', ''].join('\r\n'), { mode: 0o600 });
    try {
      console.log('   installing PostgreSQL (a few minutes)…');
      run(installer, ['--optionfile', options]);
    } finally {
      if (!dry) rmSync(options, { force: true });
    }
  }
  const db = database(settings, secrets);
  const admin = { ...process.env, PGPASSWORD: process.env.PGADMIN_PASSWORD || secrets.dbAdminPassword };
  const sql = (text, capture = false) => run(psql, ['-h', db.host, '-p', String(db.port), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-w', '-tA', '-f', '-'], { env: admin, input: text, capture });
  const has = (query) => sql(query, true).stdout.trim() === '1';
  sql(has(`SELECT 1 FROM pg_roles WHERE rolname = '${db.user}';`) ? `ALTER ROLE ${db.user} WITH LOGIN PASSWORD '${db.password}';` : `CREATE ROLE ${db.user} LOGIN PASSWORD '${db.password}';`, true);
  if (!has(`SELECT 1 FROM pg_database WHERE datname = '${db.name}';`)) sql(`CREATE DATABASE ${db.name} OWNER ${db.user};`);
  sql(`ALTER SYSTEM SET listen_addresses = 'localhost';`, true);
  powershell(`$s = Get-Service -Name '${PG_SERVICE}', 'postgresql*' -ErrorAction SilentlyContinue | Select-Object -First 1; Restart-Service -Name $s.Name -Force; Set-Service -Name $s.Name -StartupType Automatic`);
}

function install() {
  title('Game files');
  if (path.dirname(source).toLowerCase() === path.resolve(paths.releases).toLowerCase()) return source;
  const release = path.join(paths.releases, new Date().toISOString().replace(/[-:]/g, '').slice(0, 15));
  console.log(`   copying to ${release}`);
  if (!dry) cpSync(source, release, { recursive: true, filter: (from) => !/[\\/](node_modules|\.tools|\.git)([\\/]|$)/.test(from.slice(source.length)) });
  const npm = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const env = {
    ...process.env,
    Path: `${path.join(paths.tools, 'git', 'cmd')};${path.dirname(process.execPath)};${process.env.Path ?? process.env.PATH ?? ''}`,
    // One development package is listed as an SSH address; fetch it over HTTPS, so no GitHub sign-in is needed.
    SCARF_ANALYTICS: 'false', // no install statistics are sent anywhere
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'url.https://github.com/.insteadOf',
    GIT_CONFIG_VALUE_0: 'ssh://git@github.com/',
    GIT_CONFIG_KEY_1: 'url.https://github.com/.insteadOf',
    GIT_CONFIG_VALUE_1: 'git@github.com:',
  };
  console.log('   installing packages (several minutes)…');
  run(process.execPath, [npm, 'ci', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: release, env });
  return release;
}

function privateFiles(release) {
  title('Settings and keys');
  if (dry) return console.log(`   would create ${paths.settings} (empty template), server keys and the pool-race wallet if missing`);
  if (!existsSync(paths.settings)) writeFileSync(paths.settings, SETTINGS_TEMPLATE.replaceAll('\n', '\r\n'), { mode: 0o600 });
  if (!existsSync(paths.link)) writeFileSync(paths.link, '');
  if (ensureMarketsConfig(paths)) {
    console.log('   asking the devnet faucet for pool-race test money…');
    const result = run(process.execPath, ['--import', 'tsx', 'markets/scripts/setup-devnet.ts'], { cwd: release, env: { ...process.env, MARKETS_CONFIG: paths.markets }, optional: true });
    if (result.status !== 0) notes.push('The pool race got no test money yet (devnet faucets are often busy). The rest of the game works without it.');
  }
}

function permissions() {
  title('Who may read the files');
  const me = dry ? 'S-1-5-21-example' : run(path.join(systemRoot, 'System32', 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { capture: true }).stdout.match(/S-1-[0-9-]+/)[0];
  const icacls = path.join(systemRoot, 'System32', 'icacls.exe');
  run(icacls, [paths.home, '/inheritance:r', '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '*S-1-5-18:(OI)(CI)F', `*${me}:(OI)(CI)F`, `${LOCAL_SERVICE}:(OI)(CI)RX`, '/q']);
  for (const folder of [paths.data, paths.logs, paths.backups]) run(icacls, [folder, '/grant:r', `${LOCAL_SERVICE}:(OI)(CI)M`, '/q']);
  run(icacls, [paths.link, '/grant:r', `${LOCAL_SERVICE}:M`, '/q']);
}

function secure(settings) {
  title('Locking the server down');
  const step = (what, script) => {
    const result = powershell(script, { optional: true, capture: true });
    if (result.status === 0) console.log(`   done: ${what}`);
    else notes.push(`Could not do this, so check it by hand: ${what}. ${(result.stderr || '').trim().split('\n')[0]}`);
  };
  const p = ports(settings);
  const closed = [p.db, p.nakama - 1, p.nakama, p.console, p.trading, p.markets, p.web].join(',');
  const from = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(settings.RDP_ALLOW_FROM ?? '') ? settings.RDP_ALLOW_FROM : '';
  if (settings.RDP_ALLOW_FROM && !from) notes.push('RDP_ALLOW_FROM is not an IP address, so Remote Desktop was left open to any address.');
  // Remote Desktop gets its own rule first, on whatever port this server uses, so the firewall cannot lock you out.
  step(
    `firewall on, incoming connections refused except Remote Desktop${from ? ` from ${from}` : ''}`,
    [
      "$port = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp').PortNumber",
      "Get-NetFirewallRule -DisplayName 'Sol Resort Remote Desktop' -ErrorAction SilentlyContinue | Remove-NetFirewallRule",
      `New-NetFirewallRule -DisplayName 'Sol Resort Remote Desktop' -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow -RemoteAddress ${q(from || 'Any')} | Out-Null`,
      from ? `Set-NetFirewallRule -Group '@FirewallAPI.dll,-28752' -RemoteAddress ${q(from)}` : '',
      'Set-NetFirewallProfile -All -Enabled True -DefaultInboundAction Block',
    ].join('\n'),
  );
  step('game and database ports closed to the internet', `Get-NetFirewallRule -DisplayName 'Sol Resort closed ports' -ErrorAction SilentlyContinue | Remove-NetFirewallRule\nNew-NetFirewallRule -DisplayName 'Sol Resort closed ports' -Direction Inbound -Protocol TCP -LocalPort ${closed} -Action Block | Out-Null`);
  step('Remote Desktop asks for sign-in before it connects', "Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp' -Name UserAuthentication -Value 1");
  step('ten wrong passwords lock an account for 15 minutes', 'net accounts /lockoutthreshold:10 /lockoutduration:15 /lockoutwindow:15 | Out-Null; if ($LASTEXITCODE) { throw "net accounts failed" }');
  step(
    'Windows installs updates every day at 04:00',
    "$k = 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate\\AU'; New-Item -Path $k -Force | Out-Null\nforeach ($v in @(@('NoAutoUpdate',0), @('AUOptions',4), @('ScheduledInstallDay',0), @('ScheduledInstallTime',4))) { Set-ItemProperty -Path $k -Name $v[0] -Value $v[1] -Type DWord }",
  );
}

function schedule(release) {
  title('Start at boot, restart after crashes, nightly backup');
  const script = (name) => path.join(release, 'deploy', 'windows', name);
  powershell(
    [
      `$action = New-ScheduledTaskAction -Execute ${q(process.execPath)} -Argument ${q(`"${script('supervise.mjs')}" --release "${release}" --home "${home}"`)} -WorkingDirectory ${q(release)}`,
      '$boot = New-ScheduledTaskTrigger -AtStartup',
      // If it ever stops, this brings it back within five minutes; while it runs, nothing happens.
      '$watch = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)',
      '$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -StartWhenAvailable',
      "$who = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\\LOCALSERVICE' -LogonType ServiceAccount",
      "Register-ScheduledTask -TaskName 'SolResort' -Action $action -Trigger $boot, $watch -Settings $settings -Principal $who -Force | Out-Null",
      `$backup = New-ScheduledTaskAction -Execute ${q(process.execPath)} -Argument ${q(`"${script('backup.mjs')}" --home "${home}"`)} -WorkingDirectory ${q(release)}`,
      "Register-ScheduledTask -TaskName 'SolResortBackup' -Action $backup -Trigger (New-ScheduledTaskTrigger -Daily -At '03:30') -Principal $who -Force | Out-Null",
    ].join('\n'),
  );
  // Short commands in the game folder, always pointing at the copy just installed.
  const shortcut = (name, lines) => !dry && writeFileSync(path.join(paths.home, name), ['@echo off', ...lines, 'pause', ''].join('\r\n'));
  shortcut('check.cmd', [`"${process.execPath}" "${script('check.mjs')}" --home "${home}"`]);
  shortcut('backup.cmd', [`"${process.execPath}" "${script('backup.mjs')}" --home "${home}"`]);
  shortcut('restart.cmd', ['schtasks /End /TN SolResort', 'timeout /t 5 /nobreak >nul', 'schtasks /Run /TN SolResort']);
}

async function main() {
  if (!dry) {
    if (process.platform !== 'win32') throw new Error('This installs on Windows. To see what it would do, add --dry-run.');
    if (spawnSync(path.join(systemRoot, 'System32', 'net.exe'), ['session'], { stdio: 'ignore' }).status !== 0) throw new Error('Run this from an administrator PowerShell (right-click, Run as administrator).');
    for (const folder of [paths.home, paths.data, paths.logs, paths.backups, paths.tools, paths.releases]) mkdirSync(folder, { recursive: true });
  }
  const settings = !dry && existsSync(paths.settings) ? readSettings(paths.settings) : {};
  const secrets = dry ? { dbPassword: 'x', dbAdminPassword: 'x' } : ensureSecrets(paths.secrets);
  powershell("Stop-ScheduledTask -TaskName 'SolResort' -ErrorAction SilentlyContinue; Start-Sleep -Seconds 5", { optional: true });
  await tools();
  await postgres(settings, secrets);
  const release = install();
  privateFiles(release);
  permissions();
  secure(settings);
  schedule(release);
  title('Starting');
  powershell("Start-ScheduledTask -TaskName 'SolResort'");
  console.log(`
Installed.${notes.length ? `\n\nPlease note:\n  - ${notes.join('\n  - ')}` : ''}

Next:
  1. notepad ${paths.settings}          fill it in and save; the game restarts by itself
  2. ${path.join(paths.home, 'check.cmd')}                 shows what is working
  3. ${paths.link}                      the address to share`);
}

main().catch((error) => {
  console.error(`\nStopped: ${error.message}\nNothing of yours was removed. Fix the cause and run setup.ps1 again.`);
  // If a version was already installed, put it back to work.
  if (!dry && process.platform === 'win32') powershell("Start-ScheduledTask -TaskName 'SolResort'", { optional: true, capture: true });
  process.exit(1);
});
