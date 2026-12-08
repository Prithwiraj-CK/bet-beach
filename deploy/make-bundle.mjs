// Packs the game into one zip (Windows) and one .tar.gz (Linux) to copy to the server. Run on your own computer:
//   node deploy/make-bundle.mjs              builds the game, then packs it
//   node deploy/make-bundle.mjs --no-build   packs the build that is already there
// Private files (.env, .tools, keys, databases) are never included.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: root, stdio: 'inherit', ...options });

if (!process.argv.includes('--no-build')) {
  run('npm', ['run', 'build', '-w', 'server']);
  run('npm', ['run', 'build', '-w', 'client']);
}
for (const needed of ['client/dist/index.html', 'server/nakama/build/index.js'])
  if (!existsSync(path.join(root, needed))) throw new Error(`${needed} is missing. Run without --no-build.`);

function walk(folder) {
  return readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const name = `${folder}/${entry.name}`;
    return entry.isDirectory() ? walk(name) : entry.name === '.DS_Store' ? [] : [name];
  });
}

const sources = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, maxBuffer: 32 * 1024 * 1024 })
  .toString()
  .split('\0')
  .filter((file) => file && existsSync(path.join(root, file)))
  // The built page already holds the public assets; tests and bots are not needed on the server.
  .filter((file) => !/^(client\/(public|src|test)\/|server\/bots\/|trading\/test\/|markets\/test\/|scripts\/animations\/)/.test(file));
const files = [...new Set([...sources, ...walk('client/dist'), 'server/nakama/build/index.js'])].sort();

// A last guard: nothing that could hold a secret leaves this computer.
const forbidden = files.filter((file) => /(^|\/)(\.env(\.(?!example$).*)?|\.tools\/.*|node_modules\/.*|secrets\.json|[^/]*\.(sqlite|pem|key|secret|solbk))$|(?<!\.example)\.private\.json$|(^|\/)[^/]*\.private\.(?!example\.)[^/]*$/.test(file));
if (forbidden.length) throw new Error(`Refusing to pack: ${forbidden.join(', ')}`);

const folder = path.join(root, '.tools/bundle');
mkdirSync(folder, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);
const out = path.join(folder, `sol-resort-${stamp}.zip`);
const part = path.join(folder, `part-${process.pid}.zip`);
run('zip', ['-q', '-X', part, '-@'], { input: files.join('\n'), stdio: ['pipe', 'inherit', 'inherit'] });
renameSync(part, out);
// The same files as a .tar.gz, for Linux servers (which have no unzip until setup installs it).
const tarOut = out.replace(/\.zip$/, '.tar.gz');
execFileSync('tar', ['-czf', tarOut, '-T', '-'], { cwd: root, input: files.join('\n'), env: { ...process.env, COPYFILE_DISABLE: '1' } });
const digest = createHash('sha256').update(readFileSync(out)).digest('hex');
console.log(`\n${out}\n${files.length} files, ${(statSync(out).size / 1e6).toFixed(1)} MB\nSHA-256 ${digest}\n${tarOut} (for Linux)`);
