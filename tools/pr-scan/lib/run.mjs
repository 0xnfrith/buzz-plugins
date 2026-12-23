// How the scan starts another program, and git in particular.
import { isUtf8 } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';

export class ScanError extends Error {}

export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { maxBuffer: 1 << 30, ...opts, env: { ...process.env, ...opts.env } });
  if (r.error) throw new ScanError(`${cmd} did not start (${r.error.code ?? 'unknown'})`);
  return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
}

// The tree with nothing in it. git reads the attributes from it, so no .gitattributes of a pull request can call a file binary and hide its lines.
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
// git with none of the settings of the person who runs it: the same diff on every machine.
export const GIT_ENV = Object.freeze({ GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_SOURCE: EMPTY_TREE, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' });

export function git(root, args, { allowFail = false } = {}) {
  const r = run('git', ['-C', root, ...args], { env: GIT_ENV });
  if (r.code !== 0 && !allowFail) throw new ScanError(`git ${args[0]} failed (exit ${r.code}): ${r.stderr.toString('utf8').split('\n')[0].slice(0, 200)}`);
  return r;
}
export const gitText = (root, args) => git(root, args).stdout.toString('utf8').trim();

// The files of a commit, as path and blob. With `links`, a link to another file of the commit is there too, with that file's blob.
export function treeOf(root, commit, { links = false } = {}) {
  const files = new Map();
  const to = [];
  for (const row of git(root, ['ls-tree', '-r', '-z', '--full-tree', commit]).stdout.toString('utf8').split('\0')) {
    const m = /^(\d+) blob ([0-9a-f]+)\t([\s\S]+)$/.exec(row);
    // a link's blob is the name it points to, not a file's text
    if (m && m[1] !== '120000') files.set(m[3], m[2]);
    else if (m && links) to.push([m[3], m[2]]);
  }
  // a link may point to another link
  for (let round = 0; round < 5; round++) {
    for (const [p, id] of to) {
      const file = files.get(posix.join(posix.dirname(p), blob(root, id).toString('utf8')));
      if (file) files.set(p, file);
    }
  }
  return files;
}
export const blob = (root, id) => git(root, ['cat-file', 'blob', id]).stdout;

// Many blobs in one call.
export function blobsOf(root, ids) {
  const out = new Map();
  const all = [...new Set(ids)];
  if (all.length === 0) return out;
  const b = run('git', ['-C', root, 'cat-file', '--batch'], { env: GIT_ENV, input: `${all.join('\n')}\n` });
  let at = 0;
  for (const id of all) {
    const end = b.stdout.indexOf(10, at);
    const m = b.code === 0 && end > at ? / blob (\d+)$/.exec(b.stdout.toString('latin1', at, end)) : null;
    if (!m) throw new ScanError('git could not give a file of the pull request');
    at = end + 1 + Number(m[1]) + 1;
    out.set(id, b.stdout.subarray(end + 1, at - 1));
  }
  return out;
}

// A file's text, in UTF-8 or UTF-16. `binary`: it is neither, and the text is what its bytes happen to say.
export function textOf(b) {
  const wide = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : wideOf(b.subarray(0, 4096));
  if (wide) return { text: new TextDecoder(wide).decode(b), binary: false };
  return { text: b.toString('utf8'), binary: b.includes(0) && !isUtf8(b) };
}
// UTF-16 that does not say so: every second byte of a Latin text is 0.
function wideOf(b) {
  const zeros = [0, 0];
  b.forEach((x, i) => { if (x === 0) zeros[i % 2]++; });
  const [even, odd] = zeros.map((n) => n / (b.length / 2));
  return b.length < 4 ? null : odd > 0.4 && even < 0.05 ? 'utf-16le' : even > 0.4 && odd < 0.05 ? 'utf-16be' : null;
}
// Pictures, fonts, sound, film and packed files.
export const isMedia = (p) => /\.(png|jpe?g|gif|webp|avif|bmp|ico|tiff?|woff2?|ttf|otf|eot|pdf|mp[34]|m4a|ogg|wav|mov|webm|zip|jar|t?gz|bz2|xz|zst|7z|docx|xlsx|pptx)$/i.test(p);

export function withTemp(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pr-scan-'));
  const done = () => rmSync(dir, { recursive: true, force: true });
  let out;
  try {
    out = fn(dir);
  } catch (e) {
    done();
    throw e;
  }
  if (out instanceof Promise) return out.finally(done);
  done();
  return out;
}

// Some files of a commit, written out under a folder.
export function writeFiles(root, tree, paths, dir) {
  mkdirSync(dir, { recursive: true });
  for (const p of paths) {
    const to = join(dir, p);
    if (!to.startsWith(`${dir}/`)) throw new ScanError('a path leaves its folder');
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, blob(root, tree.get(p)));
  }
}
