import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aboutAll, calledHoles, goMatters, readLocks, scanPackages } from '../lib/packages.mjs';
import { judge, settingsOf } from '../lib/settings.mjs';
import { say } from '../lib/report.mjs';
import { ScanError } from '../lib/run.mjs';
import { holesOf } from '../scan.mjs';
import { HOME, program, repo } from './kit.mjs';

// Stand-ins for the two scanners, which answer in the form the real ones have: what a service knows today is no ground for a test. Each reads its answer from the files of the commit it is given.
// A package-lock.json of the test says its packages and holes itself: {"packages": [["name", "1.0.0", ["GHSA-1", "CVE-1"], "1.0.1"]]}
const osvOf = (r) => program(r, 'osv', `const fs = require('fs'), path = require('path');
const dir = process.argv.at(-1), results = [];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => { const p = path.join(d, e.name); if (e.isDirectory()) return walk(p);
  if (e.name === 'package-lock.json') results.push({ source: { path: p }, packages: JSON.parse(fs.readFileSync(p)).packages.map(([name, version, ids, fixed]) => ({ package: { ecosystem: 'npm', name, version }, ...(ids ? { groups: [{ ids: [ids[0]], aliases: ids, max_severity: '7.5' }], vulnerabilities: [{ id: ids[0], affected: [{ package: { name }, ranges: [{ events: [{ introduced: '0' }, { fixed }] }] }] }] } : {}) })) }); });
walk(dir); console.log(JSON.stringify({ results })); process.exit(results.some((x) => x.packages.some((p) => p.groups)) ? 1 : 0);`);
// holes.txt of the test says what our code calls: a line "GO-1 GHSA-1 example.com/mod v1.0.0 v1.0.1" for each, and "only-required" at its end for one that is not called
const vulnOf = (r) => program(r, 'vuln', `const fs = require('fs'); console.log(JSON.stringify({ config: { scanner_name: 'govulncheck' } }, null, 2));
for (const l of fs.existsSync('holes.txt') ? fs.readFileSync('holes.txt', 'utf8').trim().split('\\n') : []) { const [osv, alias, module, version, fixed, only] = l.split(' ');
  console.log(JSON.stringify({ osv: { id: osv, aliases: [alias] } }, null, 2)); console.log(JSON.stringify({ finding: { osv, fixed_version: fixed, trace: [{ module, version, ...(only ? {} : { package: module, function: 'Read' }) }] } }, null, 2)); }`);
const NOW = Date.parse('2026-12-23T12:00:00Z');
const look = async (list) => list.map((p) => ({ ...p, mark: p.name === 'known' ? 7.5 : null, days: p.name === 'young' ? 0.4 : 400 }));
const lock = (...packages) => JSON.stringify({ packages });
const read = async (r, over = {}) => {
  const p = await scanPackages({ root: r.root, base: r.git('merge-base', 'origin/main', 'HEAD'), head: r.git('rev-parse', 'HEAD'), osv: () => osvOf(r), vulncheck: () => vulnOf(r), look, now: NOW, ...over });
  const lines = [];
  const blocks = say({ judged: judge(p.found, settingsOf(HOME)), ...p }, { log: (l) => lines.push(l), env: {} });
  return { ...p, lines, blocks };
};

test('a package with a known hole is reported with the version that closes it, and does not block', async (t) => {
  const r = repo(t, { 'web/package-lock.json': lock(['old', '1.0.0', ['GHSA-old', 'CVE-old'], '1.0.1']) });
  r.commit({ 'web/package-lock.json': lock(['old', '1.0.0', ['GHSA-old', 'CVE-old'], '1.0.1'], ['bad', '2.0.0', ['GHSA-new', 'CVE-new'], '2.0.1']) });
  const p = await read(r);
  assert.equal(p.blocks, 0);
  assert.equal(p.lines[0], 'REPORT holes/new-hole web/package-lock.json: a known hole that this change brings in, bad 2.0.0: GHSA-new, severity 7.5 of 10, fixed in 2.0.1');
  assert.equal(p.lines.some((l) => l.includes('GHSA-old')), false, 'main has that one');
});

test('a new package is said with its Scorecard mark and its age, a version of today is reported, and a newer version of a package we have is not "new"', async (t) => {
  const r = repo(t, { 'package-lock.json': lock(['here', '1.0.0']) });
  r.commit({ 'package-lock.json': lock(['here', '1.1.0'], ['known', '1.0.0'], ['young', '3.0.0']) });
  const p = await read(r);
  assert.deepEqual(p.lines, [
    'REPORT packages/young-version package-lock.json: a version that is less than a day old, young 3.0.0',
    'NEW PACKAGE known 1.0.0 (npm, package-lock.json): Scorecard 7.5 of 10, published 400 days ago',
    'NEW PACKAGE young 3.0.0 (npm, package-lock.json): Scorecard has no mark for it, published today',
    'pr-scan: nothing blocks, 1 reported',
  ]);
});

test('a change that touches no lock file asks no service', async (t) => {
  const r = repo(t, { 'package-lock.json': lock(['here', '1.0.0']) });
  r.commit({ 'README.md': 'Something else.\n' });
  const never = () => assert.fail('a scanner was started');
  assert.deepEqual((await read(r, { osv: never, vulncheck: never })).found, []);
});

const GO_MOD = 'module example.org/ours\n\ngo 1.22\n\nrequire example.com/mod v1.0.0\n';
test('Go is asked only when the change can bring in a call: go.mod, go.sum, or an import of somebody else\'s package that the file did not have', (t) => {
  const main = 'package a\n\nimport (\n\t"fmt"\n\n\t"example.com/mod"\n)\n';
  const cases = {
    'a changed go.mod': [{ 'go.mod': `${GO_MOD}\n// x\n` }, true],
    'a changed go.sum': [{ 'go.sum': 'x\n' }, true],
    'a new import': [{ 'a.go': main.replace('"example.com/mod"', '"example.com/mod"\n\tother "example.com/mod/other"') }, true],
    'a new file with an import': [{ 'b.go': 'package a\n\nimport "example.com/mod"\n' }, true],
    'other code': [{ 'a.go': `${main}\nfunc f() { fmt.Println("example.com/x") }\n` }, false],
    'the standard library and our own packages': [{ 'a.go': main.replace('"fmt"', '"fmt"\n\t"net/http"\n\t"example.org/ours/b"') }, false],
    'a test': [{ 'a_test.go': 'package a\n\nimport "example.com/new"\n' }, false],
    'no Go file': [{ 'x.md': 'import "example.com/new"\n' }, false],
  };
  for (const [name, [files, want]] of Object.entries(cases)) {
    const r = repo(t, { 'go.mod': GO_MOD, 'a.go': main });
    r.commit(files);
    assert.equal(goMatters({ root: r.root, base: r.git('rev-parse', 'origin/main'), head: r.git('rev-parse', 'HEAD') }), want, name);
  }
  const none = repo(t);
  none.commit({ 'a.go': main });
  assert.equal(goMatters({ root: none.root, base: none.git('rev-parse', 'origin/main'), head: none.git('rev-parse', 'HEAD') }), false, 'a repository without a Go module');
});

test('a hole that the pull request brings in and our code calls stops it; one that main calls already, or that nobody calls, does not', async (t) => {
  const r = repo(t, { 'go.mod': GO_MOD, 'holes.txt': 'GO-1 GHSA-1 example.com/mod v1.0.0 v1.0.1\n' });
  r.commit({ 'go.sum': 'x\n', 'holes.txt': 'GO-1 GHSA-1 example.com/mod v1.0.0 v1.0.1\nGO-3 GHSA-3 example.com/far v1.0.0 v1.0.1 only-required\n' });
  assert.deepEqual((await read(r)).found, []);
  r.commit({ 'holes.txt': 'GO-1 GHSA-1 example.com/mod v1.0.0 v1.0.1\nGO-2 GHSA-2 example.com/new v0.1.0 v0.2.0\n' });
  const p = await read(r);
  assert.equal(p.blocks, 1);
  assert.equal(p.lines[0], 'BLOCKS holes/called-hole go.mod: a known hole that this change brings in and our code calls, example.com/new v0.1.0: GO-2, fixed in v0.2.0');
});

test('a hole that our code calls is said once, though the lock files show it under another name', async (t) => {
  const r = repo(t, { 'go.mod': GO_MOD });
  r.commit({ 'go.sum': 'x\n', 'holes.txt': 'GO-2 GHSA-2 bad v0.1.0 v0.2.0\n', 'package-lock.json': lock(['bad', '0.1.0', ['GHSA-2'], '0.2.0']) });
  assert.deepEqual((await read(r)).found.map((f) => f.rule), ['called-hole']);
});

test('a service that does not answer stops nobody: what could not be read is said, and the other part is still read', async (t) => {
  const r = repo(t, { 'go.mod': GO_MOD, 'package-lock.json': lock(['here', '1.0.0']) });
  r.commit({ 'go.sum': 'x\n', 'package-lock.json': lock(['bad', '2.0.0', ['GHSA-new'], '2.0.1']) });
  const down = () => { throw new ScanError('it did not answer'); };
  const one = await read(r, { vulncheck: down });
  assert.deepEqual([one.blocks, one.found.map((f) => f.rule)], [0, ['new-hole']]);
  assert.ok(one.lines.includes('NOT CHECKED which known holes our Go code calls: it did not answer'));
  const two = await read(r, { osv: () => program(r, 'down', 'process.exit(127)') });
  assert.ok(two.lines.includes('NOT CHECKED the lock files: OSV-Scanner could not read the lock files (exit 127)'));
});

test('every kind of lock file is read but those of tests and of installed packages, and an unreadable answer is no pass', (t) => {
  const r = repo(t, { 'a/package-lock.json': lock(['one', '1.0.0']), 'a/testdata/package-lock.json': lock(['two', '1.0.0']), 'node_modules/x/package-lock.json': lock(['three', '1.0.0']) });
  const at = { root: r.root, commit: 'HEAD' };
  assert.deepEqual([...readLocks({ ...at, program: osvOf(r) }).packages.values()].map((p) => `${p.name} ${p.file}`), ['one a/package-lock.json']);
  assert.throws(() => calledHoles({ ...at, program: program(r, 'bad', 'process.exit(1)') }), /govulncheck could not read our Go code \(exit 1\)/);
});

test('the daily read has every hole of main, those of the lock files and those our Go code calls, each once', async (t) => {
  const r = repo(t, { 'go.mod': GO_MOD, 'holes.txt': 'GO-2 GHSA-2 bad v0.1.0 v0.2.0\n', 'package-lock.json': lock(['bad', '0.1.0', ['GHSA-2'], '0.2.0'], ['other', '1.0.0', ['GHSA-3'], '1.0.1']) });
  const holes = await holesOf(r.root, 'HEAD', { osv: () => osvOf(r), vulncheck: () => vulnOf(r) });
  assert.deepEqual(holes.map((h) => [h.name, h.called ?? false]), [['bad', true], ['other', false]]);
});

test('deps.dev is asked for each new version, and one whose age it does not give is said', async (t) => {
  const r = repo(t, { 'package-lock.json': lock(['here', '1.0.0']) });
  r.commit({ 'package-lock.json': lock(['here', '1.1.0'], ['@a/b', '2.0.0']) });
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const asked = [];
  const answers = { 'systems/npm/packages/%40a%2Fb/versions/2.0.0': { publishedAt: '2026-12-23T06:00:00Z', relatedProjects: [{ relationType: 'SOURCE_REPO', projectKey: { id: 'github.com/a/b' } }] }, 'projects/github.com%2Fa%2Fb': { scorecard: { overallScore: 6.1 } } };
  globalThis.fetch = async (url) => {
    const path = url.replace('https://api.deps.dev/v3/', '');
    asked.push(path);
    return { ok: path in answers, json: async () => answers[path] };
  };
  const p = await read(r, { look: aboutAll });
  assert.deepEqual(asked.sort(), [...Object.keys(answers), 'systems/npm/packages/here/versions/1.1.0'].sort());
  assert.deepEqual(p.lines, [
    'REPORT packages/young-version package-lock.json: a version that is less than a day old, @a/b 2.0.0',
    'NEW PACKAGE @a/b 2.0.0 (npm, package-lock.json): Scorecard 6.1 of 10, published today',
    'NOT CHECKED the age of 1 new version, which deps.dev did not give: here 1.1.0',
    'pr-scan: nothing blocks, 1 reported',
  ]);
});
