// Repo-relative test locations. Replays are not committed: put .vrb/.vri files in
// <repo>/Replays (or set VFM_REPLAYS), then run `python tools/export.py`.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');
export const REPLAYS = resolve(process.env.VFM_REPLAYS || join(UI, '..', 'Replays'));
export const CACHE = join(resolve(process.env.VFM_CACHE || join(UI, 'cache')), 'replays');
export const HAS_CORPUS = existsSync(join(REPLAYS, 'replay194.vrb'))
  && existsSync(join(CACHE, 'replay194.json'));
export const corpusTest = HAS_CORPUS ? test
  : (name, fn) => test(name, { skip: 'needs Replays/ and an exported cache' }, fn);
export const loadCache = (n) => HAS_CORPUS
  ? JSON.parse(readFileSync(join(CACHE, `${n}.json`), 'utf8')) : null;
