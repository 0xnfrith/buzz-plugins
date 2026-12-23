import assert from 'node:assert/strict';
import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { test } from 'node:test';
import { lineOf, say } from '../lib/report.mjs';
import { judge, settingsOf } from '../lib/settings.mjs';
import { tool } from '../lib/tools.mjs';
import { buzzKey, cli, HOME, repo, scanned } from './kit.mjs';

const homeWith = (r, files) => {
  const home = join(r.root, '.git', 'home');
  mkdirSync(home, { recursive: true });
  copyFileSync(join(HOME, 'settings.json'), join(home, 'settings.json'));
  for (const [name, value] of Object.entries({ 'allowed.json': [], ...files })) writeFileSync(join(home, name), typeof value === 'string' ? value : JSON.stringify(value));
  return home;
};

test('what allowed.json names is still said, with its reason, and does not block; it covers that rule in that file alone', async (t) => {
  const r = repo(t);
  r.commit({ 'docs/a.txt': `${buzzKey(3)}\n`, 'docs/b.txt': `${buzzKey(4)}\n` });
  const home = homeWith(r, { 'allowed.json': [{ check: 'keys', rule: 'buzz-private-key', file: 'docs/a.txt', why: 'a made-up key of the guide' }] });
  const s = await scanned(r, { home });
  assert.equal(s.code, 1);
  assert.deepEqual(s.blocks.map((l) => l.split(' ')[2]), ['docs/b.txt:1']);
  assert.match(s.reports[0], /^REPORT keys\/buzz-private-key docs\/a\.txt:1 .*; allowed: a made-up key of the guide$/);
});

test('settings that say nothing clear are "could not check", never a pass', (t) => {
  const r = repo(t);
  const cases = [{ 'settings.json': '{' }, { 'settings.json': { testFiles: [], agentFiles: [] } }, { 'settings.json': { testFiles: 'x', agentFiles: [], scanFiles: [] } }, { 'settings.json': { testFiles: [], agentFiles: [], scanFiles: [], blocks: { key: ['x'] } } }, { 'settings.json': { testFiles: [], agentFiles: [], scanFiles: [], dropped: { keys: 'x' } } }, { 'allowed.json': [{ check: 'keys', rule: 'x', file: 'y' }] }, { 'allowed.json': {} }];
  for (const files of cases) assert.throws(() => settingsOf(homeWith(r, files)), /^Error: (settings|allowed)\.json/, JSON.stringify(files));
});

test('a rule that settings.json does not name reports', () => {
  assert.deepEqual(judge([{ check: 'keys', rule: 'a-new-kind', file: 'a.ts', line: 1 }], settingsOf(HOME)).map((f) => f.blocks), [false]);
});

test('no file name and no package name can write a line, a workflow command or a link into what the scan says', () => {
  const lines = [];
  const file = 'a\n::error::x\u202e[b](http://c)|`<img>`,:%0A.md';
  const env = { GITHUB_ACTIONS: 'true' };
  say({ judged: [{ check: 'hidden', rule: 'agent-file', file, line: 1, blocks: true }], news: [{ name: 'n\r\n::warning::y', version: '1', ecosystem: 'npm', file, mark: null, days: null }] }, { log: (l) => lines.push(l), env });
  for (const l of lines) assert.equal(/[\r\n\u202e]/.test(l), false);
  assert.equal(lines.filter((l) => l.startsWith('::')).length, 1);
  assert.match(lines.at(-1), /^::error file=a\?%3A%3Aerror%3A%3Ax\?\[b\]\(http%3A\/\/c\)\|`<img>`%2C%3A%250A\.md,line=1,title=hidden\/agent-file::/);
  assert.match(lineOf({ check: 'keys', rule: 'jwt', file: 'a.ts', line: 2, blocks: false }), /^REPORT keys\/jwt a\.ts:2: a key \(jwt\)$/);
});

test('the summary escapes what would be a table cell, a link or a tag', async (t) => {
  const r = repo(t);
  r.commit({ 'docs/[a](b)|<i>.md': `x${String.fromCodePoint(0x200b)}\n` });
  const s = await scanned(r);
  assert.ok(s.summary.includes('docs/\\[a\\](b)\\|\\<i\\>.md:1'), s.summary);
});

test('needs-go answers in the form of a step\'s output, and a wrong word or a branch without the history is an error', (t) => {
  const r = repo(t);
  r.commit({ 'a.txt': 'x\n' });
  assert.deepEqual([cli(r.root, ['needs-go']).code, cli(r.root, ['needs-go']).out], [0, 'go=false\n']);
  for (const args of [['everything'], ['--bsae', 'x'], ['--base'], ['--base', 'no-such-ref'], ['--base', '--upload-pack=x']]) assert.equal(cli(r.root, args).code, 2, args.join(' '));
  r.git('checkout', '-q', '--orphan', 'other');
  r.commit({ 'b.txt': 'x\n' });
  const ran = cli(r.root, []);
  assert.equal(ran.code, 2);
  assert.match(ran.out, /have no commit in common here: the checkout needs the whole history/);
  const go = cli(r.root, ['needs-go']);
  assert.deepEqual([go.code, go.out], [2, ''], 'its output goes into the step\'s, so the reason is not there');
  assert.match(go.err, /have no commit in common/);
});

test('a scanner that is not the one its maker published is never started', async (t) => {
  const r = repo(t);
  const cache = join(r.root, 'cache');
  const old = [process.env.PR_SCAN_CACHE, globalThis.fetch];
  t.after(() => { if (old[0] === undefined) delete process.env.PR_SCAN_CACHE; else process.env.PR_SCAN_CACHE = old[0]; globalThis.fetch = old[1]; });
  process.env.PR_SCAN_CACHE = cache;
  const asked = [];
  globalThis.fetch = async (url) => { asked.push(url); return { ok: true, arrayBuffer: async () => new TextEncoder().encode('another program').buffer }; };
  mkdirSync(join(cache, 'gitleaks-8.30.1'), { recursive: true });
  writeFileSync(join(cache, 'gitleaks-8.30.1', 'gitleaks'), 'changed in the cache');
  await assert.rejects(tool(HOME, 'gitleaks'), /gitleaks 8\.30\.1 is not the file its maker published: the checksum differs/);
  assert.match(asked[0], /^https:\/\/github\.com\/gitleaks\/gitleaks\/releases\/download\/v8\.30\.1\//);
});

test('the program inside the file is checked too, before it is started', async (t) => {
  const r = repo(t);
  const old = [process.env.PR_SCAN_CACHE, globalThis.fetch];
  t.after(() => { if (old[0] === undefined) delete process.env.PR_SCAN_CACHE; else process.env.PR_SCAN_CACHE = old[0]; globalThis.fetch = old[1]; });
  process.env.PR_SCAN_CACHE = join(r.root, 'cache');
  writeFileSync(join(r.root, 'x'), 'another program');
  const file = spawnSync('tar', ['-cz', '-C', r.root, 'x']).stdout;
  const home = homeWith(r, { 'tools.json': { x: { version: '1', url: 'https://example.com/x', sha256: `sha256:${createHash('sha256').update(file).digest('hex')}`, member: 'x', programSha256: `sha256:${'0'.repeat(64)}` } } });
  globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => file });
  await assert.rejects(tool(home, 'x'), /the program in x 1 is not the one the pin names/);
});

// A repository that has the scan itself, as main has it.
const withScan = (t) => {
  const r = repo(t);
  r.git('checkout', '-q', 'main');
  for (const f of ['scan.mjs', 'lib', 'settings.json', 'allowed.json', 'tools.json', 'gitleaks.toml', 'govulncheck']) cpSync(join(HOME, f), join(r.root, 'tools/pr-scan', f), { recursive: true });
  writeFileSync(join(r.root, 'tools/pr-scan/allowed.json'), '[]\n');
  r.commit({});
  r.toMain();
  r.git('checkout', '-q', '-B', 'work');
  const start = (...args) => {
    const { GITHUB_ACTIONS, GITHUB_STEP_SUMMARY, ...env } = process.env;
    return spawnSync(process.execPath, [join(r.root, 'tools/pr-scan/scan.mjs'), ...args], { cwd: r.root, env, encoding: 'utf8' });
  };
  return { ...r, start };
};

test('a pull request cannot switch the scan off: main\'s copy judges it, and says which files of the scan it changes', (t) => {
  const r = withScan(t);
  const settings = JSON.parse(readFileSync(join(HOME, 'settings.json'), 'utf8'));
  settings.testFiles.push('^config/');
  settings.dropped.keys.push(...settings.blocks.keys);
  settings.blocks.keys = [];
  r.commit({ 'config/prod.env': `${buzzKey(5)}\n`, 'tools/pr-scan/settings.json': JSON.stringify(settings), 'tools/pr-scan/lib/keys.mjs': 'export const scanKeys = () => ({ found: [], named: new Set() });\n' });
  const ran = r.start();
  assert.equal(ran.status, 1, ran.stdout + ran.stderr);
  assert.match(ran.stdout, /^This branch changes the scan itself: main's copy of it judges\.$/m);
  assert.match(ran.stdout, /^BLOCKS keys\/buzz-private-key config\/prod\.env:1 /m);
  assert.deepEqual([...ran.stdout.matchAll(/^REPORT scan\/changed (\S+): a file of this scan$/gm)].map((m) => m[1]), ['tools/pr-scan/lib/keys.mjs', 'tools/pr-scan/settings.json']);
  assert.equal(r.start('--own').status, 0, 'its own copy would have let it through');
});

test('a line in allowed.json counts in the pull request that brings it, and is reported itself; a change of the scan\'s tests alone is no change of the scan', (t) => {
  const r = withScan(t);
  r.commit({ 'docs/guide.txt': `${buzzKey(6)}\n`, 'tools/pr-scan/allowed.json': JSON.stringify([{ check: 'keys', rule: 'buzz-private-key', file: 'docs/guide.txt', why: 'made up' }]), 'tools/pr-scan/test/x.mjs': 'x\n' });
  const one = r.start();
  assert.equal(one.status, 0, one.stdout + one.stderr);
  assert.doesNotMatch(one.stdout, /main's copy/);
  assert.match(one.stdout, /^REPORT keys\/buzz-private-key docs\/guide\.txt:1 .*; allowed: made up$/m);
  assert.match(one.stdout, /^REPORT scan\/changed tools\/pr-scan\/allowed\.json: /m);
  r.commit({ 'tools/pr-scan/tools.json': '{}\n' });
  const two = r.start();
  assert.equal(two.status, 0, two.stdout + two.stderr);
  assert.match(two.stdout, /main's copy of it judges[\s\S]*; allowed: made up$/m);
});
