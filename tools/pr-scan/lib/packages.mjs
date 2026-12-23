// Packages: what the lock files bring in. OSV-Scanner reads the lock files as main has them and as the pull request leaves them, and only what is new is said. For Go, govulncheck says whether our code really
// calls the part with the hole. Of each package that no lock file had before, the report gives its OpenSSF Scorecard mark.
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { blob, GIT_ENV, git, run, ScanError, treeOf, withTemp, writeFiles } from './run.mjs';

const isLock = (p) => /(^|\/)(pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lock|go\.mod|requirements[^/]*\.txt|uv\.lock|poetry\.lock|Cargo\.lock)$/.test(p) && !/(^|\/)(node_modules|testdata)\//.test(p);

// Every package of a commit's lock files, and every known hole of them.
export function readLocks({ root, commit, program }) {
  const tree = treeOf(root, commit);
  const locks = [...tree.keys()].filter(isLock);
  const packages = new Map();
  const holes = [];
  if (locks.length === 0) return { packages, holes };
  return withTemp((dir) => {
    writeFiles(root, tree, locks, dir);
    const r = run(program, ['scan', 'source', '--recursive', '--no-ignore', '--no-call-analysis=all', '--all-packages', '--format=json', dir], { cwd: dir });
    // 0: nothing found; 1: holes found; 128: no package in any file
    if (r.code !== 0 && r.code !== 1 && r.code !== 128) throw new ScanError(`OSV-Scanner could not read the lock files (exit ${r.code})`);
    if (r.code === 128) return { packages, holes };
    for (const { source, packages: list } of JSON.parse(r.stdout.toString('utf8')).results ?? []) {
      const file = source.path.startsWith(`${dir}/`) ? source.path.slice(dir.length + 1) : source.path;
      for (const p of list) {
        const { ecosystem, name, version } = p.package;
        packages.set(`${ecosystem}\0${name}\0${version}`, { ecosystem, name, version, file });
        for (const g of p.groups ?? []) {
          const fixed = new Set((p.vulnerabilities ?? []).filter((v) => g.ids.includes(v.id)).flatMap((v) => v.affected ?? []).filter((a) => a.package?.name === name).flatMap((a) => a.ranges ?? []).flatMap((x) => x.events ?? []).map((e) => e.fixed).filter((x) => typeof x === 'string' && !/^[0-9a-f]{40}$/.test(x)));
          holes.push({ ecosystem, name, version, file, ids: [...new Set([...g.ids, ...(g.aliases ?? [])])], severity: g.max_severity || null, fixed: [...fixed] });
        }
      }
    }
    return { packages, holes };
  });
}

// One hole has several names (GO-…, GHSA-…, CVE-…), and a database may learn another one later: two are the same when they share one.
export const sameHole = (a, b) => a.name === b.name && a.ids.some((id) => b.ids.includes(id));

const nameOf = (h) => h.ids.find((id) => id.startsWith('GO-')) ?? h.ids.find((id) => id.startsWith('GHSA-')) ?? h.ids[0];
export const sayHole = (h) => `${h.name} ${h.version}: ${nameOf(h)}${h.severity ? `, severity ${h.severity} of 10` : ''}${h.fixed?.length ? `, fixed in ${h.fixed.join(' and ')}` : ', no fixed version yet'}`;

// --- Go: which holes our code calls

const importsOf = (text) => new Set([...text.matchAll(/^\s*(?:import\s+)?(?:[\w.]+\s+)?"([^"\s]+)"\s*(?:\/\/.*)?$/gm)].map((m) => m[1]).filter((p) => p.split('/')[0].includes('.')));

// Whether a pull request can bring in a call of a hole: it changes go.mod or go.sum, or a Go file of ours that is no test imports a package of somebody else that it did not import before.
export function goMatters({ root, base, head }) {
  const before = treeOf(root, base);
  const after = treeOf(root, head);
  if (!after.has('go.mod')) return false;
  if (['go.mod', 'go.sum'].some((p) => before.get(p) !== after.get(p))) return true;
  const own = /^module\s+(\S+)/m.exec(blob(root, after.get('go.mod')).toString('utf8'))?.[1] ?? '';
  for (const [p, id] of after) {
    if (!p.endsWith('.go') || p.endsWith('_test.go') || before.get(p) === id) continue;
    const old = before.has(p) ? importsOf(blob(root, before.get(p)).toString('utf8')) : new Set();
    for (const i of importsOf(blob(root, id).toString('utf8'))) if (!old.has(i) && i !== own && !i.startsWith(`${own}/`)) return true;
  }
  return false;
}

// The known holes that our Go code calls at a commit.
export function calledHoles({ root, commit, program }) {
  return withTemp((dir) => {
    const src = join(dir, 'src');
    mkdirSync(src);
    const tar = git(root, ['archive', '--format=tar', commit]).stdout;
    if (spawnSync('tar', ['-x', '-C', src], { input: tar, env: { ...process.env, ...GIT_ENV } }).status !== 0) throw new ScanError('the tree could not be written out for govulncheck');
    // the memory limit is for the small machines of the fast lane, which have less than 2 GB: without it govulncheck takes all of that
    const r = run(program, ['-format=json', './...'], { cwd: src, env: { GOFLAGS: '-mod=readonly -buildvcs=false', GOGC: '50', GOMEMLIMIT: '1100MiB' } });
    if (r.code !== 0) throw new ScanError(`govulncheck could not read our Go code (exit ${r.code})`);
    const called = new Map();
    const aliases = new Map();
    for (const m of objects(r.stdout.toString('utf8'))) {
      if (m.osv) aliases.set(m.osv.id, m.osv.aliases ?? []);
      const at = m.finding?.trace?.[0];
      if (at?.function) called.set(`${m.finding.osv}\0${at.module}`, { ecosystem: 'Go', name: at.module, version: at.version, file: 'go.mod', ids: [m.finding.osv], severity: null, fixed: m.finding.fixed_version ? [m.finding.fixed_version] : [] });
    }
    for (const h of called.values()) h.ids = [...new Set([...h.ids, ...(aliases.get(h.ids[0]) ?? [])])];
    return [...called.values()];
  });
}

// govulncheck writes one JSON object after the other, and the last brace of each stands alone in the first column.
const objects = (text) => text.split(/^\}$/m).filter((t) => t.trim() !== '').map((t) => JSON.parse(`${t}}`));

// --- what is said of a new package

const SYSTEMS = { npm: 'npm', PyPI: 'pypi', Go: 'go', 'crates.io': 'cargo' };
const DAY = 86_400_000;
// null when deps.dev does not know it, or does not answer
async function ask(path) {
  try {
    const r = await fetch(`https://api.deps.dev/v3/${path}`, { signal: AbortSignal.timeout(10_000) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
async function about(p, now) {
  const system = SYSTEMS[p.ecosystem];
  const version = system === 'go' && !p.version.startsWith('v') ? `v${p.version}` : p.version;
  const v = system ? await ask(`systems/${system}/packages/${encodeURIComponent(p.name)}/versions/${encodeURIComponent(version)}`) : null;
  const project = v?.relatedProjects?.find((x) => x.relationType === 'SOURCE_REPO')?.projectKey?.id;
  const card = project ? (await ask(`projects/${encodeURIComponent(project)}`))?.scorecard?.overallScore : undefined;
  const published = Date.parse(v?.publishedAt ?? '');
  return { ...p, mark: typeof card === 'number' ? card : null, days: Number.isNaN(published) ? null : (now - published) / DAY };
}
export async function aboutAll(list, now) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (let i = next++; i < list.length; i = next++) out[i] = await about(list[i], now);
  }));
  return out;
}

const MOST = 150;

// What a pull request brings in: the new holes, the versions that are less than a day old, and the packages no lock file had before. What a program or a service could not say is in `unread`: the daily read of main
// sees it, and no pull request waits for somebody else's service.
export async function scanPackages({ root, base, head, osv, vulncheck, look = aboutAll, now = Date.now() }) {
  const before = treeOf(root, base);
  const after = treeOf(root, head);
  const found = [];
  const unread = [];
  const attempt = async (what, fn) => {
    try {
      await fn();
    } catch (e) {
      if (!(e instanceof ScanError)) throw e;
      unread.push(`${what}: ${e.message}`);
    }
  };
  let called = [];
  if (goMatters({ root, base, head })) {
    await attempt('which known holes our Go code calls', async () => {
      const program = await vulncheck();
      const holes = calledHoles({ root, commit: head, program });
      const old = holes.length > 0 ? calledHoles({ root, commit: base, program }) : [];
      called = holes.filter((h) => !old.some((o) => sameHole(o, h)));
      for (const h of called) found.push({ check: 'holes', rule: 'called-hole', file: h.file, note: sayHole(h) });
    });
  }
  let news = [];
  let left = 0;
  if ([...new Set([...before.keys(), ...after.keys()])].some((p) => isLock(p) && before.get(p) !== after.get(p))) {
    await attempt('the lock files', async () => {
      const program = await osv();
      const then = readLocks({ root, commit: base, program });
      const here = readLocks({ root, commit: head, program });
      const said = [...then.holes, ...called];
      for (const h of here.holes) {
        if (said.some((o) => sameHole(o, h))) continue;
        said.push(h);
        found.push({ check: 'holes', rule: 'new-hole', file: h.file, note: sayHole(h) });
      }
      const nameOfPackage = (p) => `${p.ecosystem}\0${p.name}`;
      const names = new Set([...then.packages.values()].map(nameOfPackage));
      const fresh = [...here.packages].filter(([k]) => !then.packages.has(k)).map(([, p]) => ({ ...p, isNew: !names.has(nameOfPackage(p)) }));
      fresh.sort((a, b) => Number(b.isNew) - Number(a.isNew) || (a.name < b.name ? -1 : 1));
      left = Math.max(0, fresh.length - MOST);
      const looked = await look(fresh.slice(0, MOST), now);
      for (const p of looked) if (p.days !== null && p.days < 1) found.push({ check: 'packages', rule: 'young-version', file: p.file, note: `${p.name} ${p.version}` });
      // a version of today may be one that deps.dev does not know yet
      const ageless = looked.filter((p) => p.days === null && SYSTEMS[p.ecosystem] && p.name !== 'stdlib').map((p) => `${p.name} ${p.version}`);
      if (ageless.length > 0) unread.push(`the age of ${ageless.length} new version${ageless.length === 1 ? '' : 's'}, which deps.dev did not give: ${ageless.slice(0, 5).join(', ')}${ageless.length > 5 ? ' and others' : ''}`);
      news = [...new Map(looked.filter((p) => p.isNew).map((p) => [nameOfPackage(p), p])).values()];
    });
  }
  return { found, news, left, unread };
}
