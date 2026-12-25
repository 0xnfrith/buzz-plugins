// The scanners: each one program of one exact version, from its maker's own release, checked against the checksum published there. No version is ever "the latest".
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { failed, run, ScanError } from './run.mjs';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
// a pin is written as `sha256:<the checksum>`, so that nobody takes it for a key
const pinned = (data) => `sha256:${sha256(data)}`;
const cacheDir = () => process.env.PR_SCAN_CACHE || join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'pr-scan');

async function download(url) {
  let last = 'no answer';
  for (let i = 0; i < 3; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 2000 * i));
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      last = `HTTP ${res.status}`;
    } catch (e) {
      last = e.name;
    }
  }
  throw Object.assign(new ScanError(`could not fetch ${url} (${last})`), { killed: true });
}

export async function tool(home, name) {
  const pin = JSON.parse(readFileSync(join(home, 'tools.json'), 'utf8'))[name];
  if (process.platform !== 'linux' || process.arch !== 'x64') throw new ScanError(`${name} is pinned for Linux on x64 alone, and this machine is ${process.platform} on ${process.arch}`);
  // PR_SCAN_TOOLS is the folder that the job got from GitHub's cache (the workflow scan-tools fills that cache on main). A program that is kept, there or on this machine, is checked against the pin each time it is
  // used, so nobody has to trust what kept it; one that is not there, or is another one, is fetched from its maker.
  const place = `${name}-${pin.version}`;
  for (const kept of [process.env.PR_SCAN_TOOLS, cacheDir()].filter(Boolean)) {
    const program = join(kept, place, name);
    if (existsSync(program) && pinned(readFileSync(program)) === pin.programSha256) return program;
  }
  const dir = join(cacheDir(), place);
  const program = join(dir, name);
  const file = await download(pin.url);
  if (pinned(file) !== pin.sha256) throw new ScanError(`${name} ${pin.version} is not the file its maker published: the checksum differs`);
  mkdirSync(dir, { recursive: true });
  const work = mkdtempSync(join(dir, 'new-'));
  try {
    writeFileSync(join(work, 'download'), file);
    if (pin.member === null) renameSync(join(work, 'download'), join(work, name));
    else if (run('tar', ['-xzf', join(work, 'download'), '-C', work, pin.member]).code !== 0) throw new ScanError(`${name} ${pin.version} could not be unpacked`);
    if (pinned(readFileSync(join(work, name))) !== pin.programSha256) throw new ScanError(`the program in ${name} ${pin.version} is not the one the pin names`);
    chmodSync(join(work, name), 0o755);
    renameSync(join(work, name), program);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return program;
}

// Every scanner with a release file, checked, in a folder that the workflow scan-tools gives to GitHub's cache.
export async function keepTools(home, to) {
  const pins = JSON.parse(readFileSync(join(home, 'tools.json'), 'utf8'));
  for (const name of Object.keys(pins)) {
    const program = await tool(home, name);
    mkdirSync(join(to, `${name}-${pins[name].version}`), { recursive: true });
    copyFileSync(program, join(to, `${name}-${pins[name].version}`, name));
  }
  return Object.keys(pins);
}

// govulncheck has no release file: its maker publishes it as a Go module, so its pin is a module of its own (govulncheck/go.mod, with every checksum in go.sum), built here.
export function govulncheck(home) {
  const src = join(home, 'govulncheck');
  const go = run('go', ['env', 'GOVERSION'], { cwd: src, env: { GOWORK: 'off' } });
  if (go.code !== 0) throw new ScanError('Go is needed to see which known holes our Go code calls');
  const key = sha256(`${readFileSync(join(src, 'go.mod'))}${readFileSync(join(src, 'go.sum'))}${go.stdout}`).slice(0, 16);
  const program = join(cacheDir(), `govulncheck-${key}`, 'govulncheck');
  if (existsSync(program)) return program;
  const r = run('go', ['build', '-mod=readonly', '-o', program, 'golang.org/x/vuln/cmd/govulncheck'], { cwd: src, env: { GOFLAGS: '', GOENV: 'off', GOWORK: 'off' } });
  if (r.code !== 0) throw failed('govulncheck did not build', r);
  return program;
}
