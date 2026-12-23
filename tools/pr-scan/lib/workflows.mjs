// Workflow files: zizmor reads them as the pull request leaves them and as main has them, and only what is new counts. Three of its rules are taken: an action that is not pinned to an exact commit, an image that is not
// pinned to an exact build, and text from outside (a title, a branch's name) that is put inside a command.
import { join } from 'node:path';
import { blob, run, ScanError, treeOf, withTemp, writeFiles } from './run.mjs';

// zizmor's own wish for strictness ("persona") for each rule: the strict one names every image without a digest, and for a command it also names values that are fixed.
const RULES = { regular: ['unpinned-uses', 'template-injection'], pedantic: ['unpinned-images'] };
const isFlow = (p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p);
const isAction = (p) => /(^|\/)action\.ya?ml$/.test(p);
// A file that is empty but for comments runs nothing, and a file named action.yml without `runs:` is no action.
const runs = (p, text) => (isFlow(p) ? /^\s*[^#\s]/m : /(^|[{,\s])["']?runs["']?\s*:/m).test(text);

// strict: a file that zizmor can't read is an error. It is not for main's files, whose state is not the pull request's doing: a pull request that repairs one must pass.
function read(program, root, tree, paths, dir, strict) {
  if (paths.length === 0) return [];
  writeFiles(root, tree, paths, dir);
  // no settings file and no "ignore" comment of the pull request counts
  return Object.entries(RULES).flatMap(([persona, rules]) => {
    const r = run(program, [`--persona=${persona}`, '--offline', '--no-config', '--no-ignores', ...(strict ? ['--strict-collection'] : []), '--no-progress', '--format=json', '--no-exit-codes', dir], { cwd: dir });
    if (r.code !== 0 && !strict) return [];
    if (r.code !== 0) throw new ScanError(`zizmor could not read the workflow files (exit ${r.code}): one of them may be no valid workflow`);
    return JSON.parse(r.stdout.toString('utf8')).filter((x) => rules.includes(x.ident)).map((x) => {
      const at = x.locations.find((l) => l.symbolic.kind === 'Primary') ?? x.locations[0];
      const text = at.concrete.feature.trim();
      const local = at.symbolic.key.Local;
      const file = [local.verbatim_path, local.given_path].find((p) => typeof p === 'string' && p.startsWith(`${dir}/`));
      if (!file) throw new ScanError('zizmor named no file for something it found');
      return { rule: ruleOf(x, text), file: file.slice(dir.length + 1), line: at.concrete.location.start_point.row + 1, text };
    });
  });
}
function ruleOf({ ident, determinations }, text) {
  // a step that uses an image is an action like any other
  if (ident === 'unpinned-images') return text.startsWith('docker://') ? 'unpinned-uses' : 'unpinned-image';
  return ident === 'template-injection' && determinations.severity !== 'High' ? 'template-injection-unclear' : ident;
}

export function scanWorkflows({ root, base, head, testFiles, program }) {
  const before = treeOf(root, base, { links: true });
  const after = treeOf(root, head, { links: true });
  const differ = (one, other) => [...one.keys()].filter((p) => (isFlow(p) || (isAction(p) && (p.startsWith('.github/') || !testFiles.test(p)))) && one.get(p) !== other.get(p) && runs(p, blob(root, one.get(p)).toString('utf8')));
  const changed = differ(after, before);
  if (changed.length === 0) return [];
  return withTemp((dir) => {
    // What main has in the files that change or go, counted by its text and not by its file: a workflow that is renamed or split brings nothing new.
    const known = new Map();
    const key = (x) => `${x.rule}\0${x.text}`;
    for (const x of read(program, root, before, differ(before, after), join(dir, 'before'), false)) known.set(key(x), (known.get(key(x)) ?? 0) + 1);
    const found = [];
    for (const x of read(program, root, after, changed, join(dir, 'after'), true)) {
      const left = known.get(key(x)) ?? 0;
      if (left > 0) known.set(key(x), left - 1);
      else if (!found.some((f) => f.rule === x.rule && f.file === x.file && f.line === x.line)) found.push({ check: 'workflows', rule: x.rule, file: x.file, line: x.line });
    }
    return found;
  });
}
