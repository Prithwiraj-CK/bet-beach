// Shares the game from this computer through a free Cloudflare quick tunnel.
// Usage: npm run share
//
// 1. Builds the server module and the client (production build).
// 2. Reuses a running backend (npm run backend / npm run dev), or starts one.
// 3. Serves the built client with `vite preview`, which also proxies Nakama (/v2, /ws).
// 4. Opens a Cloudflare quick tunnel and prints the public https://….trycloudflare.com link.
//
// Voice for remote players needs a public LiveKit server (for example LiveKit Cloud's free plan):
// put LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET in .env before starting the backend.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PREVIEW_PORT = 4173;
const children = [];

function readEnvFile() {
  const out = {};
  const file = path.join(root, '.env');
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function step(cmd, args, label) {
  console.log(`\x1b[2m› ${label}\x1b[0m`);
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`${label} failed.`);
    process.exit(1);
  }
}

function run(name, cmd, args, color, onLine) {
  const child = spawn(cmd, args, { cwd: root, env: process.env });
  const tag = `\x1b[${color}m[${name}]\x1b[0m `;
  const pipe = (stream) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) {
        if (!l.trim()) continue;
        if (onLine ? onLine(l) !== false : true) process.stdout.write(tag + l + '\n');
      }
    });
  };
  pipe(child.stdout);
  pipe(child.stderr);
  child.on('exit', (code) => {
    console.log(`${tag}exited with code ${code}`);
    shutdown(code ?? 1);
  });
  children.push(child);
  return child;
}

function shutdown(code) {
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  setTimeout(() => process.exit(code), 300);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

async function nakamaUp() {
  try {
    return (await fetch('http://127.0.0.1:7350/healthcheck')).ok;
  } catch {
    return false;
  }
}

if (spawnSync('cloudflared', ['--version']).status !== 0) {
  console.error('cloudflared is not installed. Install it with: brew install cloudflared');
  process.exit(1);
}

step('npm', ['run', 'build', '-w', 'server'], 'Building the server module');
step('npm', ['run', 'build', '-w', 'client'], 'Building the client');

if (await nakamaUp()) {
  console.log('\x1b[2m› Using the backend that is already running\x1b[0m');
} else {
  run('backend', 'node', ['scripts/backend.mjs'], '36');
  process.stdout.write('\x1b[2m› Waiting for Nakama…\x1b[0m\n');
  for (let i = 0; i < 60 && !(await nakamaUp()); i++) await new Promise((r) => setTimeout(r, 1000));
  if (!(await nakamaUp())) {
    console.error('Nakama did not start. See the [backend] output above.');
    shutdown(1);
  }
}

run('preview', 'npm', ['run', 'preview', '-w', 'client', '--', '--port', String(PREVIEW_PORT), '--strictPort'], '33');

let announced = false;
run('tunnel', 'cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PREVIEW_PORT}`], '35', (line) => {
  const url = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
  if (url && !announced) {
    announced = true;
    const env = { ...readEnvFile(), ...process.env };
    const voice = env.LIVEKIT_API_KEY
      ? 'Voice: using the LiveKit server from .env.'
      : 'Voice: OFF for friends (no public LiveKit server in .env; see README → Share with friends).';
    console.log(
      [
        '',
        '\x1b[1m  AFTERLIFE is live at:\x1b[0m',
        '',
        `  \x1b[1;32m${url}\x1b[0m`,
        '',
        '  Send this link to friends. It works while this computer is awake and this command runs.',
        `  ${voice}`,
        '  Press Ctrl+C to stop sharing.',
        '',
      ].join('\n'),
    );
  }
  // cloudflared is chatty: only show warnings and errors after the link is up.
  return /ERR|WRN/.test(line);
});
