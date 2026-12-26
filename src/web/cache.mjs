import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const cacheDir = (env = process.env) => path.resolve(env.LBU_CACHE_DIR || path.join(os.homedir(), '.cache/lean-browser-use'));
export function directory(dir) {
  const full = path.resolve(dir), root = path.parse(full).root;
  let current = root;
  for (const part of path.relative(root, full).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try { fs.mkdirSync(current, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Cache path must be a directory without symlinks.');
  }
  fs.chmodSync(full, 0o700);
  return full;
}
export function write(file, text, append = false) {
  directory(path.dirname(file));
  try { if (fs.lstatSync(file).isSymbolicLink()) throw new Error('Cache symlink refused.'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW | (append ? fs.constants.O_APPEND : fs.constants.O_EXCL);
  const fd = fs.openSync(file, flags, 0o600);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Cache target must be a regular private file.');
    fs.fchmodSync(fd, 0o600); fs.writeFileSync(fd, text);
  } finally { fs.closeSync(fd); }
}
export function readLines(file) {
  const dir = path.dirname(file);
  directory(dir);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > 10_000_000) return [];
    return fs.readFileSync(fd, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  } finally { fs.closeSync(fd); }
}
