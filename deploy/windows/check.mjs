// Is the game up? Run any time:  node check.mjs --home C:\sol-resort
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { blockers, layout, ports, publicHost, readSettings, warnings } from './lib.mjs';

const i = process.argv.indexOf('--home');
const paths = layout(path.resolve(i > 0 ? process.argv[i + 1] : (process.platform === 'win32' ? 'C:\\sol-resort' : '/opt/sol-resort')));
if (!existsSync(paths.settings)) {
  console.log(`No settings at ${paths.settings}. Run the setup script first.`);
  process.exit(1);
}
const settings = readSettings(paths.settings);
const missing = blockers(settings);
if (missing.length) {
  console.log(`The game is closed until the settings are filled in:\n  - ${missing.join('\n  - ')}`);
  process.exit(1);
}
const p = ports(settings);

let failed = 0;
async function check(name, url, good, init) {
  let detail;
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    detail = (await good(response)) ? '' : `answered ${response.status}`;
  } catch (error) {
    detail = error.cause?.code || error.message;
  }
  if (detail) failed++;
  console.log(`${detail ? 'FAIL' : ' ok '}  ${name}${detail ? `  (${detail})` : ''}`);
}

const signIn = async (r) => r.ok && (await r.json()).required === true;
const page = async (r) => r.ok && (await r.text()).includes('<div id="root">');

await check('game server', `http://127.0.0.1:${p.nakama}/healthcheck`, (r) => r.ok);
await check('trading and sign-in', `http://127.0.0.1:${p.trading}/trading/sign-in`, signIn);
if (existsSync(paths.markets)) await check('pool race (test money)', `http://127.0.0.1:${p.markets}/race/now`, (r) => r.status < 500);
await check('web page', `http://127.0.0.1:${p.web}/`, page);

let address = publicHost(settings) && `https://${publicHost(settings)}`;
if (!address && existsSync(paths.link)) address = readFileSync(paths.link, 'utf8').match(/https:\/\/\S+/)?.[0];
if (address) {
  await check(`public address ${address}`, `${address}/`, page);
  await check('public sign-in', `${address}/trading/sign-in`, signIn);
} else {
  failed++;
  console.log('FAIL  no public address yet (see link.txt)');
}
for (const warning of warnings(settings)) console.log(`note  ${warning}`);
process.exit(failed ? 1 : 0);
