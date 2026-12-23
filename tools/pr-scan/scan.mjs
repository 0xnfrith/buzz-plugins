#!/usr/bin/env node
// The scan of a pull request: keys, workflow files, hidden characters, known holes and new packages. It is the same program in each of our repositories; settings.json, allowed.json and known-holes.json are the
// repository's own. The README beside it says what each part does. It holds no key and prints no found value.
//
//   scan.mjs [--base <ref>] [--head <commit>]   what this branch brings, against main (origin/main and HEAD when nothing is given). Exit 1: something to fix. Exit 2: it could not check.
//                                               A branch that changes the scan itself is judged by main's copy of it; --own: by its own
//   scan.mjs needs-go [--base ...] [--head ...] prints go=true when the branch can bring in a call of a known hole, so that the job gets Go only then
//   scan.mjs main [--record]                    the known holes of the commit that is checked out, against known-holes.json, and with GitHub's token the reviewers' marks of the last 100 merges. Exit 1: a hole that
//                                               is not in the file, or a rule that the marks say must change. --record writes the file. For a repository that is checked out elsewhere, with its list here:
//                                               main --root <folder> --repository <owner/name> --list <file>
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanHidden } from './lib/hidden.mjs';
import { scanKeys } from './lib/keys.mjs';
import { countMarks, dueOf, reviewsOf } from './lib/marks.mjs';
import { calledHoles, goMatters, readLocks, sameHole, sayHole, scanPackages } from './lib/packages.mjs';
import { say } from './lib/report.mjs';
import { git, gitText, run, ScanError, treeOf, withTemp, writeFiles } from './lib/run.mjs';
import { judge, settingsOf } from './lib/settings.mjs';
import { govulncheck, tool } from './lib/tools.mjs';
import { scanWorkflows } from './lib/workflows.mjs';

export const HOME = dirname(fileURLToPath(import.meta.url));

const commitOf = (root, ref) => gitText(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]);
export function range(root, { base = 'origin/main', head = 'HEAD' }) {
  const to = commitOf(root, head);
  const main = commitOf(root, base);
  const from = git(root, ['merge-base', main, to], { allowFail: true });
  if (from.code !== 0) throw new ScanError(`${base} and ${head} have no commit in common here: the checkout needs the whole history`);
  return { root, main, base: from.stdout.toString('utf8').trim(), head: to };
}

// The files of the scan itself that this branch changes: nobody else would say that a pull request changes its own judge.
function scanChanged({ root, base, head, scanFiles }) {
  const before = treeOf(root, base);
  const after = treeOf(root, head);
  if (![...before.keys()].some((p) => p.endsWith('pr-scan/scan.mjs'))) return [];
  return [...new Set([...before.keys(), ...after.keys()])].filter((p) => scanFiles.test(p) && before.get(p) !== after.get(p)).map((file) => ({ check: 'scan', rule: 'changed', file }));
}

// A branch that changes the scan can't be judged by its own copy: main's copy does it, with the branch's allowed.json, whose lines are in the diff and in the report. null when there is nothing to hand over.
export function judgedByMain({ root, main, base, head }, home = HOME) {
  const own = relative(root, home);
  const before = treeOf(root, base);
  const after = treeOf(root, head);
  const mine = [...before.keys()].filter((p) => p.startsWith(`${own}/`));
  const counts = (p) => p.startsWith(`${own}/`) && !p.startsWith(`${own}/test/`) && !/(README\.md|allowed\.json|known-holes[^/]*\.json)$/.test(p);
  if (!before.has(`${own}/scan.mjs`) || ![...new Set([...mine, ...after.keys()])].some((p) => counts(p) && before.get(p) !== after.get(p))) return null;
  return withTemp((dir) => {
    writeFiles(root, before, mine, dir);
    const allowed = `${own}/allowed.json`;
    if (after.has(allowed)) writeFiles(root, after, [allowed], dir);
    console.log("This branch changes the scan itself: main's copy of it judges.");
    return run(process.execPath, [join(dir, own, 'scan.mjs'), '--own', '--root', root, '--base', main, '--head', head], { cwd: root, stdio: 'inherit' }).code;
  });
}

// `home` holds the settings and the rules, and is this program's own folder but in a test.
export async function scan({ root, home = HOME, base, head, ...out }) {
  const at = range(root, { base, head });
  const settings = settingsOf(home);
  const [gitleaks, zizmor] = await Promise.all([tool(HOME, 'gitleaks'), tool(HOME, 'zizmor')]);
  const keys = scanKeys({ ...at, home: HOME, program: gitleaks });
  const found = [...keys.found, ...scanWorkflows({ ...at, ...settings, program: zizmor }), ...scanHidden({ ...at, ...settings }), ...scanChanged({ ...at, ...settings })];
  const packages = await scanPackages({ ...at, osv: () => tool(HOME, 'osv-scanner'), vulncheck: () => govulncheck(HOME) });
  // a file whose own name holds a key is not named
  const sayable = (f) => (keys.named.has(f.file) ? { ...f, file: f.file.replace(/[^/]{12,}/g, '[a name that holds a key]') } : f);
  const judged = judge([...found, ...packages.found], settings).map(sayable);
  return say({ judged, news: packages.news.map(sayable), left: packages.left, unread: packages.unread, passed: `${gitText(root, ['rev-list', '--count', at.head, `^${at.main}`])} commits` }, out) > 0 ? 1 : 0;
}

// The known holes of a commit of main. One is new when known-holes.json does not have it.
export async function scanMain({ root, home = HOME, list = join(home, 'known-holes.json'), repository, record = false, log = console.log, now = new Date(), read, reviews, env = process.env }) {
  const commit = commitOf(root, 'HEAD');
  const holes = read ? await read(commit) : await holesOf(root, commit);
  const known = existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')).holes : [];
  // a hole on the list that our code did not call then, and calls now, is new again
  const news = holes.filter((h) => !known.some((k) => sameHole(k, h) && (k.called || !h.called)));
  const gone = known.filter((k) => !holes.some((h) => sameHole(k, h)));
  if (record) {
    const all = new Map();
    for (const h of holes) {
      const id = h.ids.find((x) => x.startsWith('GO-')) ?? h.ids.find((x) => x.startsWith('GHSA-')) ?? h.ids[0];
      const old = known.find((k) => sameHole(k, h));
      all.set(`${h.name} ${id}`, { name: h.name, ids: [id], since: old?.since ?? now.toISOString().slice(0, 10), ...(h.called ? { called: true } : {}), ...(old?.why ? { why: old.why } : {}) });
    }
    const lines = [...all.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => v);
    writeFileSync(list, `{\n  "holes": [\n${lines.map((h) => `    ${JSON.stringify(h)}`).join(',\n')}\n  ]\n}\n`);
    log(`${basename(list)} has ${lines.length} holes now`);
    return 0;
  }
  const of = repository ? ` of ${repository}` : '';
  const lines = [...new Set(news.map((h) => `${known.some((k) => sameHole(k, h)) ? 'NOW CALLED' : 'NEW HOLE'} ${sayHole(h)}${h.called ? '; our Go code calls it' : ''} (${h.file})`))];
  for (const l of lines) log(l);
  for (const k of gone) log(`OVER ${k.name} ${k.ids[0]}: main does not have it any more, so its line in ${basename(list)} can go`);
  log(`pr-scan main${of}: ${lines.length} known holes were published since the list was written, ${known.length - gone.length} on the list are still there, ${gone.length} are over`);
  const due = await marksDue({ root, home, log, reviews, env: repository ? { ...env, GITHUB_REPOSITORY: repository } : env });
  if (env.GITHUB_STEP_SUMMARY) {
    const part = (title, all, end) => (all.length > 0 ? `### ${title}${repository ? `, in ${repository}` : ''}\n\n${all.map((l) => `- ${l.replace(/[\\|`<>[\]*_]/g, (c) => `\\${c}`)}`).join('\n')}\n\n${end}\n\n` : '');
    writeFileSync(env.GITHUB_STEP_SUMMARY, `${part('Known holes published since the list was written', lines, 'Take a version without the hole, or write it down with `scan.mjs main --record` and a reason.')}${part('Rules that the reviewers\' marks say must change', due, 'The change is one line of `settings.json`.')}`, { flag: 'a' });
  }
  return lines.length > 0 || due.length > 0 ? 1 : 0;
}
// When main got the scan: the pull requests that were merged before that day have no marks.
const startOf = (root) => Number(gitText(root, ['log', '--first-parent', '--diff-filter=A', '--format=%ct', 'HEAD', '--', `:(glob)**/${HOME.split('/').pop()}/scan.mjs`]).split('\n').pop() || Infinity) * 1000;
async function marksDue({ root, home, log, reviews, env }) {
  if (!reviews && !(env.GITHUB_TOKEN && env.GITHUB_REPOSITORY)) return [];
  const pulls = await (reviews ?? reviewsOf)(env);
  if (pulls === null) {
    log("NOT CHECKED the reviewers' marks: GitHub did not give the reviews");
    return [];
  }
  const marks = countMarks(pulls);
  const start = startOf(root);
  for (const [rule, n] of marks) log(`MARKS ${rule}: ${n.right} right, ${n.wrong} wrong in the last 100 merges`);
  const due = dueOf(marks, settingsOf(home), pulls.length >= 100 && pulls.every((p) => p.merged > start));
  for (const d of due) log(`RULE ${d}`);
  return due;
}
export async function holesOf(root, commit, { osv = () => tool(HOME, 'osv-scanner'), vulncheck = () => govulncheck(HOME) } = {}) {
  const { holes } = readLocks({ root, commit, program: await osv() });
  if (!treeOf(root, commit).has('go.mod')) return holes;
  const called = calledHoles({ root, commit, program: vulncheck() });
  return [...called.map((h) => ({ ...h, called: true })), ...holes.filter((h) => !called.some((c) => sameHole(c, h)))];
}

function options(args) {
  const o = {};
  for (let i = 0; i < args.length; i++) {
    const name = args[i].replace(/^--/, '');
    if (['record', 'own'].includes(name) && args[i].startsWith('--')) o[name] = true;
    else if (['base', 'head', 'root', 'list', 'repository'].includes(name) && args[i].startsWith('--') && args[i + 1]) o[name] = args[++i];
    else throw new ScanError(`unknown argument ${args[i].slice(0, 40)}`);
  }
  return o;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const [word, ...rest] = process.argv.slice(2);
    const command = word && !word.startsWith('--') ? word : 'pr';
    const o = options(command === 'pr' && word ? [word, ...rest] : rest);
    const root = gitText(o.root ?? process.cwd(), ['rev-parse', '--show-toplevel']);
    if (command === 'pr') process.exitCode = (o.own ? null : judgedByMain(range(root, o))) ?? await scan({ root, base: o.base, head: o.head });
    else if (command === 'needs-go') console.log(`go=${goMatters(range(root, o))}`);
    else if (command === 'main') process.exitCode = await scanMain({ root, record: o.record, list: o.list, repository: o.repository });
    else throw new ScanError(`unknown command ${command.slice(0, 40)}`);
  } catch (e) {
    if (!(e instanceof ScanError)) throw e;
    // what needs-go prints is a step's output, so its reason goes to the log beside it
    const log = process.argv[2] === 'needs-go' ? console.error : console.log;
    log(`pr-scan could not check this: ${e.message}`);
    if (process.env.GITHUB_ACTIONS === 'true') log(`::error title=pr-scan::could not check this pull request: ${e.message.replace(/[\r\n%]/g, ' ')}`);
    process.exitCode = 2;
  }
}
