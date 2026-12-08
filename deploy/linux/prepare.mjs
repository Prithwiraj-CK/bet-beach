// Creates what must exist before the game starts, without ever overwriting it: the settings file (an empty
// template), the server's random keys and the pool race's private file. Run by setup.sh as root.
//   node prepare.mjs --home /opt/sol-resort [--host play.example.com]
import { chownSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { SETTINGS_TEMPLATE, ensureMarketsConfig, ensureSecrets, layout, publicHost, parseSettings } from '../windows/lib.mjs';

const argument = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const home = argument('--home') ?? '/opt/sol-resort';
const host = argument('--host');
const [uid, gid] = [Number(argument('--uid')), Number(argument('--gid'))];
const paths = layout(home);

if (!existsSync(paths.settings)) writeFileSync(paths.settings, SETTINGS_TEMPLATE, { mode: 0o600 });
if (host) {
  // Fill PUBLIC_HOST only when it is empty, so a later run never undoes a change made by hand.
  const text = readFileSync(paths.settings, 'utf8');
  if (!parseSettings(text).PUBLIC_HOST) {
    publicHost({ PUBLIC_HOST: host }); // refuses anything but a plain host name
    writeFileSync(paths.settings, /^PUBLIC_HOST=.*$/m.test(text) ? text.replace(/^PUBLIC_HOST=.*$/m, `PUBLIC_HOST=${host}`) : `PUBLIC_HOST=${host}\n${text}`, { mode: 0o600 });
  }
}
ensureSecrets(paths.secrets);
const fresh = ensureMarketsConfig(paths);
if (!existsSync(paths.link)) writeFileSync(paths.link, '');
if (Number.isInteger(uid) && Number.isInteger(gid))
  for (const file of [paths.settings, paths.secrets, paths.markets, paths.link]) if (existsSync(file)) chownSync(file, uid, gid);
console.log(fresh ? 'pool-race-private-file: new' : 'pool-race-private-file: kept');
