/* imports start */
import fs from 'node:fs';
import path from 'node:path';
import { REPO_PATH } from './state.mjs';
import { REVIEW_MAX } from './lens.mjs';
import { REVIEW_ROWS_MAX } from './lens.mjs';
import { asList } from './state.mjs';
import { canonical } from './settings.mjs';
import { commitReachable } from './lens.mjs';
import { currentTicketId } from './log.mjs';
import { cwdGit } from './base.mjs';
import { die } from './base.mjs';
import { flagStr } from './state.mjs';
import { flags } from './state.mjs';
import { git } from './base.mjs';
import { gitBlob } from './lens.mjs';
import { isObj } from './canvas-command.mjs';
import { json } from './base.mjs';
import { logGet } from './log-sync.mjs';
import { mainRef } from './log.mjs';
import { nowIso } from './base.mjs';
import { out } from './base.mjs';
import { ownerWriter } from './log.mjs';
import { positional } from './state.mjs';
import { projectDir } from './state.mjs';
import { projectInRepo } from './state.mjs';
import { questionView } from './log-sync.mjs';
import { readText } from './base.mjs';
import { repoRoot } from './state.mjs';
import { report } from './log-rules.mjs';
import { resolveCommit } from './log-sync.mjs';
import { reviewDraftFile } from './lens.mjs';
import { reviewResultFile } from './lens.mjs';
import { reviewResultRel } from './lens.mjs';
import { schemaErrors } from './log.mjs';
import { sha256 } from './lens.mjs';
import { warn } from './base.mjs';
/* imports end */
// The JSON schema keywords schemaErrors checks; anything else in a result schema would be ignored
// silently, so review check refuses it.
export const SCHEMA_CHECKED = ['type', 'enum', 'const', 'pattern', 'minLength', 'maxLength', 'minimum', 'maximum', 'minItems', 'maxItems', 'uniqueItems', 'items', 'properties', 'required', 'additionalProperties'];
export const SCHEMA_NOTES = ['description', 'title', '$schema', '$id', '$comment', 'examples', 'default'];
export function schemaSubsetErrors(s, where) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return [`${where} is not a schema object`];
  const errs = [];
  for (const k of Object.keys(s)) if (!SCHEMA_CHECKED.includes(k) && !SCHEMA_NOTES.includes(k)) errs.push(`${where}.${k}: not a keyword the kit checks (${SCHEMA_CHECKED.join(', ')})`);
  for (const t of asList(s.type)) if (!['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'].includes(t)) errs.push(`${where}.type: "${t}" is not a JSON type`);
  if (s.pattern !== undefined) {
    if (typeof s.pattern !== 'string') errs.push(`${where}.pattern is a string`);
    else try { new RegExp(s.pattern); } catch (e) { errs.push(`${where}.pattern: ${e.message}`); }
  }
  for (const k of ['minLength', 'maxLength', 'minimum', 'maximum', 'minItems', 'maxItems']) if (s[k] !== undefined && typeof s[k] !== 'number') errs.push(`${where}.${k} is a number`);
  if (s.enum !== undefined && !Array.isArray(s.enum)) errs.push(`${where}.enum is an array`);
  if (s.required !== undefined && !(Array.isArray(s.required) && s.required.every((x) => typeof x === 'string'))) errs.push(`${where}.required is an array of names`);
  if (s.additionalProperties !== undefined && typeof s.additionalProperties !== 'boolean') errs.push(`${where}.additionalProperties is true or false (a schema there is not checked)`);
  if (s.items !== undefined) errs.push(...schemaSubsetErrors(s.items, `${where}.items`));
  if (s.properties !== undefined) {
    if (!s.properties || typeof s.properties !== 'object' || Array.isArray(s.properties)) errs.push(`${where}.properties is an object of schemas`);
    else for (const [k, v] of Object.entries(s.properties)) errs.push(...schemaSubsetErrors(v, `${where}.properties.${k}`));
  }
  return errs;
}

// A review's data: an object; rows (if any) with unique string ids and object proposals; options
// (if any) as lists with unique ids. How rows relate to options is the page's business: a value
// may name any number of options and an option may sit on any number of rows.
export function reviewDataCheck(data) {
  const errs = [];
  let rows = 0, proposals = 0;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { errs: ['is not a JSON object'], rows, proposals };
  if (data.rows !== undefined) {
    if (!Array.isArray(data.rows)) errs.push('rows is not an array');
    else {
      rows = data.rows.length;
      if (rows > REVIEW_ROWS_MAX) errs.push(`has ${rows} rows; at most ${REVIEW_ROWS_MAX}`);
      const seen = new Set();
      data.rows.forEach((r, i) => {
        if (!r || typeof r !== 'object' || Array.isArray(r)) return void errs.push(`rows[${i}] is not an object`);
        if (typeof r.id !== 'string' || !r.id) errs.push(`rows[${i}] has no string id`);
        else if (seen.has(r.id)) errs.push(`rows[${i}]: id "${r.id}" is repeated`);
        else seen.add(r.id);
        if (r.proposal === undefined) return;
        if (!r.proposal || typeof r.proposal !== 'object' || Array.isArray(r.proposal)) errs.push(`rows[${i}].proposal is an object of values, like a result row's values`);
        else proposals++;
      });
    }
  }
  if (data.options !== undefined) {
    if (!data.options || typeof data.options !== 'object' || Array.isArray(data.options)) errs.push('options is an object of option lists');
    else for (const [k, list] of Object.entries(data.options)) {
      if (!Array.isArray(list)) { errs.push(`options.${k} is not an array`); continue; }
      if (list.length > REVIEW_ROWS_MAX) errs.push(`options.${k} has ${list.length} options; at most ${REVIEW_ROWS_MAX}`);
      const seen = new Set();
      list.forEach((o, i) => {
        const oid = o && typeof o === 'object' ? o.id : o;
        if (typeof oid !== 'string' && typeof oid !== 'number') errs.push(`options.${k}[${i}] has no id`);
        else if (seen.has(oid)) errs.push(`options.${k}[${i}]: id "${oid}" is repeated`);
        else seen.add(oid);
      });
    }
  }
  return { errs, rows, proposals };
}

// Where a page may load from or point at: relative paths inside its own folder, data: and blob:
// URLs, and committed files through /api/file. Anything else would be refused by the dashboard's
// CSP anyway; this says so before the owner sees a broken page.
export function reviewTargetOk(raw) {
  const v = raw.replace(/[\u0000- \u007f]/g, '');
  if (v === '' || v.startsWith('#') || /^(data|blob):/i.test(v)) return true;
  if (/^\/api\/file\?/.test(v)) return !v.includes('..');
  if (/^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('/') || v.startsWith('\\')) return false;
  return !v.split(/[?#]/)[0].split(/[\\/]/).includes('..');
}
// The static checks on a review page and its files: { errors, warnings } as "file:line: text",
// plus the data's counts. `files` is { page: { name, buf }, data?, schema? }.
export function reviewChecks(files) {
  const errors = [], warnings = [];
  let rows = 0, proposals = 0, schema = null, data = null;
  const big = (f) => f.buf.length > REVIEW_MAX && errors.push(`${f.name}: ${f.buf.length} bytes; at most ${REVIEW_MAX} (4 MB)`);
  const { page } = files;
  if (!big(page)) {
    const text = page.buf.toString('utf8');
    const nl = [];
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) nl.push(i);
    const lineOf = (at) => { let lo = 0, hi = nl.length; while (lo < hi) { const m = (lo + hi) >> 1; if (nl[m] < at) lo = m + 1; else hi = m; } return lo + 1; };
    const at = (i) => `${page.name}:${lineOf(i)}`;
    const each = (re, fn) => { for (const m of text.matchAll(re)) fn(m); };
    if (!/^﻿?\s*<!doctype\s+html\s*>/i.test(text)) errors.push(`${page.name}:1: not a complete HTML document (start it with <!doctype html>)`);
    const htmls = [...text.matchAll(/<html[\s>]/gi)];
    if (htmls.length !== 1) errors.push(`${htmls.length > 1 ? at(htmls[1].index) : `${page.name}:1`}: a page is one <html> document (found ${htmls.length})`);
    const target = (m, what, value) => { if (!reviewTargetOk(value)) errors.push(`${at(m.index)}: ${what} "${value.slice(0, 80)}" leaves the page; use a path beside the page, a data: or blob: URL, or /api/file?… for a committed file`); };
    each(/\s(src|href|action|formaction|poster|background|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi, (m) => target(m, m[1], m[2] ?? m[3] ?? m[4]));
    each(/\ssrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (m) => { for (const part of (m[1] ?? m[2]).split(',')) target(m, 'srcset', part.trim().split(/\s+/)[0] ?? ''); });
    each(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi, (m) => target(m, 'url(', m[1] ?? m[2] ?? m[3]));
    each(/@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^\s;)]+))/gi, (m) => target(m, '@import', m[1] ?? m[2] ?? m[3]));
    each(/<\s*(form|iframe|frame|frameset|object|embed|base)\b/gi, (m) => errors.push(`${at(m.index)}: <${m[1].toLowerCase()}> is not allowed in a review page${m[1].toLowerCase() === 'form' ? ' (the answer goes through devteam.propose, and the owner submits it outside the page)' : ''}`));
    each(/<meta\b[^>]*http-equiv\s*=\s*["']?\s*(refresh|content-security-policy)/gi, (m) => errors.push(`${at(m.index)}: <meta http-equiv="${m[1]}"> is not allowed (the dashboard's header is the page's policy)`));
    const WARN = [
      [/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b/g, 'the page has no network; pass what it needs in data.json'],
      [/\b(localStorage|sessionStorage|indexedDB)\b/g, 'the page has no storage; devteam.draft saves progress'],
      [/\bdocument\.cookie\b/g, 'the page has no cookies'],
      [/\bwindow\.top\b|\bwindow\.parent\b|\bparent\.postMessage\b/g, 'talk to the dashboard only through devteam.*'],
    ];
    for (const [re, why] of WARN) each(re, (m) => warnings.push(`${at(m.index)}: ${m[0].trim()}: ${why}`));
    const secretish = (s) => /(?<![a-z])(key|secret|token|password|passwd|passphrase)s?(?![a-z])/i.test(s) || /[a-z](Key|Secret|Token|Password)(?![a-z])/.test(s);
    // one warning per line is enough to point at the field
    const secretWhy = 'looks like a field for a secret; ask for secrets with --secrets on an owner-action question, never in a page';
    const secretLines = new Set();
    const secretWarn = (i, what) => { const w = at(i); if (!secretLines.has(w)) { secretLines.add(w); warnings.push(`${w}: ${what} ${secretWhy}`); } };
    each(/\stype\s*=\s*["']?password\b/gi, (m) => secretWarn(m.index, 'a password field'));
    each(/\b(name|id|placeholder|aria-label|label|key|title)\s*[:=]\s*(["'`])([^"'`\n]{1,120})\2/gi, (m) => { if (secretish(m[3])) secretWarn(m.index, `${m[1]} "${m[3]}"`); });
    each(/<label\b[^>]*>([^<]{1,120})</gi, (m) => { if (secretish(m[1])) secretWarn(m.index, `label "${m[1].trim()}"`); });
  }
  const parse = (f) => { try { return JSON.parse(f.buf.toString('utf8')); } catch (e) { errors.push(`${f.name}: not valid JSON: ${e.message}`); return undefined; } };
  if (files.data && !big(files.data)) {
    data = parse(files.data);
    if (data !== undefined) {
      const c = reviewDataCheck(data);
      errors.push(...c.errs.map((e) => `${files.data.name}: ${e}`));
      ({ rows, proposals } = c);
    }
  }
  if (files.schema && !big(files.schema)) {
    schema = parse(files.schema);
    if (schema !== undefined) errors.push(...schemaSubsetErrors(schema, 'schema').map((e) => `${files.schema.name}: ${e}`));
  }
  return { errors, warnings, rows, proposals, data, schema };
}

// ask --kind review: read each file at the commit --ref names, check it, pin its bytes.
export function pinReview() {
  const ref = flagStr('ref') ?? die('a review question pins its files to a commit: --ref <branch|sha>');
  if (!/^[A-Za-z0-9._/-]+$/.test(ref)) die(`--ref ${ref} is not a branch or commit name`);
  const commit = resolveCommit(ref) ?? die(`--ref ${ref} does not resolve to a commit`);
  if (!commitReachable(commit)) die(`${commit.slice(0, 12)} is on no branch or tag; commit the page on the branch whose PR carries it`);
  const read = (flag) => {
    const p = flagStr(flag);
    if (p === undefined) return null;
    if (!REPO_PATH.test(p)) die(`--${flag} ${p}: a path inside the repo, relative, without ".."`);
    if (git(['cat-file', '-t', `${commit}:${p}`]) !== 'blob') die(`--${flag} ${p} is not a file at ${ref} (${commit.slice(0, 12)}); commit it first`);
    const size = Number(git(['cat-file', '-s', `${commit}:${p}`]));
    if (size > REVIEW_MAX) die(`--${flag} ${p} is ${size} bytes; at most ${REVIEW_MAX} (4 MB)`);
    return { name: p, buf: gitBlob(commit, p) ?? die(`cannot read ${p} at ${commit.slice(0, 12)}`) };
  };
  if (flagStr('page') === undefined) die('a review question needs --page <repo path to its page.html>');
  const files = { page: read('page'), data: read('data'), schema: read('result-schema') };
  const c = reviewChecks(files);
  for (const w of c.warnings) warn(w);
  if (c.errors.length) die(`the review page does not pass its checks (devteam.mjs review check):\n  - ${c.errors.join('\n  - ')}`);
  const pin = (f) => (f ? { path: f.name, sha256: sha256(f.buf), bytes: f.buf.length } : undefined);
  const titleOf = typeof c.data?.title === 'string' ? c.data.title : files.page.buf.toString('utf8').match(/<title[^>]*>([^<]*)<\/title>/i)?.[1];
  return {
    title: titleOf?.trim() ? titleOf.trim().slice(0, 200) : undefined, commit, ref,
    page: pin(files.page), data: files.data ? { ...pin(files.data), rows: c.rows, proposals: c.proposals } : undefined,
    result_schema: pin(files.schema), allow_partial: !!flags['allow-partial'],
  };
}

// Whether a review's pinned files still are what the owner was shown: each one's status
// (verified, tampered: the bytes at the commit don't hash to the line, missing: unreadable or on
// no branch or tag), where its verified bytes are read from (`at`), and the worst of them.
// A squash-merged PR leaves the pinned commit on no branch once its branch is deleted, but its
// files are then on main at their paths: bytes there that hash to the line are the very files the
// owner was shown, landed, so the file is verified at main (`landed`).
export const pinMemo = new Map();
export function pinStatus(commit, f) {
  const key = `${commit}:${f.path}:${f.sha256}`;
  if (!pinMemo.has(key)) { const buf = gitBlob(commit, f.path); pinMemo.set(key, buf === null ? 'missing' : sha256(buf) === f.sha256 ? 'verified' : 'tampered'); }
  return pinMemo.get(key);
}
export function reviewPins(rv) {
  // readers skip the schema walk, so a hand-made line without a page or commit pins nothing
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(rv?.commit ?? '') || !rv.page?.path || !rv.page?.sha256) return { status: 'missing', reachable: false, landed: false, files: [] };
  const reachable = commitReachable(rv.commit);
  const main = mainRef() ? resolveCommit(mainRef()) : null;
  const files = [['page', rv.page], ['data', rv.data], ['result_schema', rv.result_schema]].filter(([, f]) => f).map(([role, f]) => {
    const pinned = { role, path: f.path, sha256: f.sha256, bytes: f.bytes };
    const st = reachable ? pinStatus(rv.commit, f) : 'missing';
    if (st !== 'missing') return { ...pinned, status: st, at: rv.commit, landed: false };
    if (main && pinStatus(main, f) === 'verified') return { ...pinned, status: 'verified', at: main, landed: true };
    return { ...pinned, status: 'missing', at: null, landed: false };
  });
  const status = files.some((f) => f.status === 'missing') ? 'missing' : files.some((f) => f.status === 'tampered') ? 'tampered' : 'verified';
  return { status, reachable, landed: files.some((f) => f.landed), files };
}
// A pinned file's verified bytes (null unless it verifies).
export const pinnedBlob = (pins, role) => { const f = pins.files.find((x) => x.role === role); return f?.status === 'verified' ? gitBlob(f.at, f.path) : null; };
// A review's status as the inbox shows it: declined, or the pinned files' status, and once
// answered the result file's too (missing, or tampered when it no longer hashes to the owner's line).
// The owner's result bytes: this machine's run/questions copy, else the permanent copy committed
// in the PR that asked (on main once it landed, or on the asking branch): a clone elsewhere (a moved
// fleet) shows and verifies the same answer.
export const resultBytesMemo = new Map();
export function reviewResultBytes(q) {
  try { return fs.readFileSync(reviewResultFile(q.id)); } catch {}
  if (resultBytesMemo.has(q.id)) return resultBytesMemo.get(q.id);
  let found = null;
  const ticket = q.review?.ref?.startsWith('ticket/') ? q.review.ref.slice('ticket/'.length) : null;
  for (const r of [mainRef(), q.review?.ref && `refs/remotes/origin/${q.review.ref}`].filter((x) => x && resolveCommit(x))) {
    for (const rel of [reviewResultRel(q.id, ticket), reviewResultRel(q.id, null)]) { found = gitBlob(r, rel); if (found) break; }
    if (found) break;
  }
  resultBytesMemo.set(q.id, found);
  return found;
}
export function reviewStatus(q, result, declined) {
  if (declined) return 'declined';
  const pins = reviewPins(q.review);
  if (pins.status !== 'verified' || !result) return pins.status;
  const buf = reviewResultBytes(q);
  if (!buf) return 'missing';
  return sha256(buf) === result.sha256 ? 'verified' : 'tampered';
}

export function readJsonInput(src, what) {
  let buf;
  if (src === '-') {
    try { buf = fs.readFileSync(0); } catch (e) { die(`${what}: cannot read stdin: ${e.message}`); }
  } else {
    const st = fs.statSync(src, { throwIfNoEntry: false });
    if (!st?.isFile()) die(`${what}: no file ${src}`);
    if (st.size > REVIEW_MAX) die(`${what}: ${src} is ${st.size} bytes; at most ${REVIEW_MAX} (4 MB)`);
    buf = fs.readFileSync(src);
  }
  if (buf.length > REVIEW_MAX) die(`${what} is ${buf.length} bytes; at most ${REVIEW_MAX} (4 MB)`);
  try { return { value: JSON.parse(buf.toString('utf8')), buf }; } catch (e) { return die(`${what} is not valid JSON: ${e.message}`); }
}
export const emptyValue = (x) => x === null || x === undefined || x === '' || (Array.isArray(x) ? !x.length : typeof x === 'object' && !Object.keys(x).length);

// The owner's process accepts a review result: the pinned files still hash to the question line,
// the result names them, satisfies the question's schema and, in the standard shape (data rows and
// result rows), answers only known rows, each once, leaving rows undecided only when the question
// allows it. kept and the counts are recomputed here, never taken from the page. Returns the
// fields of the owner's answer line, and keep, which writes run/questions/<qid>/result.json: called once this
// answer is the one to save. src is what readJsonInput read: stdin gives its bytes once, and this may run again.
export function acceptReviewResult(v, src, channel) {
  const { value: result } = src;
  const rv = v.review;
  const pins = reviewPins(rv);
  if (pins.status === 'missing') die(`${v.id}: the page's commit ${rv.commit.slice(0, 12)} (${rv.ref}) is gone or on no branch, and its files are not on main, so nothing can be answered on it; tell the supervisor to ask again`);
  if (pins.status === 'tampered') die(`${v.id}: ${pins.files.filter((f) => f.status === 'tampered').map((f) => f.path).join(', ')} no longer hash to the question; the page the owner saw is not the page on record. Ask again`);
  if (!isObj(result)) die('the review result is a JSON object');
  if (result.v !== 1) die('the review result says "v": 1');
  if (result.question !== v.id) die(`the review result is for ${result.question ?? 'no question'}, not ${v.id}`);
  if (result.review_sha256 !== rv.page.sha256) die(`the review result names page ${String(result.review_sha256 ?? 'none').slice(0, 12)}, not the page asked (${rv.page.sha256.slice(0, 12)})`);
  if (rv.data ? result.data_sha256 !== rv.data.sha256 : result.data_sha256 !== undefined) die(`the review result names data ${String(result.data_sha256 ?? 'none').slice(0, 12)}, not the data asked (${rv.data ? rv.data.sha256.slice(0, 12) : 'none'})`);
  if (rv.result_schema) {
    const schema = JSON.parse(pinnedBlob(pins, 'result_schema').toString('utf8'));
    const errs = schemaErrors(schema, result, 'result');
    if (errs.length) die(`the review result does not satisfy ${rv.result_schema.path}:\n  - ${errs.slice(0, 20).join('\n  - ')}${errs.length > 20 ? `\n  (+${errs.length - 20} more)` : ''}`);
  }
  const data = rv.data ? JSON.parse(pinnedBlob(pins, 'data').toString('utf8')) : null;
  const stored = { ...result };
  for (const k of ['answered_at', 'channel', 'summary']) delete stored[k];
  let summary = null;
  if (Array.isArray(data?.rows) && result.rows !== undefined) {
    if (!Array.isArray(result.rows)) die('result.rows is an array of { "id", "decided", "values" }');
    const byId = new Map(data.rows.map((r) => [r.id, r]));
    const seen = new Set();
    const c = { rows: data.rows.length, decided: 0, proposed: data.rows.filter((r) => isObj(r.proposal)).length, kept: 0, changed: 0, cleared: 0, undecided: 0 };
    const notPartial = `asked without --allow-partial, so every row is decided`;
    stored.rows = result.rows.map((r, i) => {
      if (!isObj(r)) die(`result.rows[${i}] is not an object`);
      if (!byId.has(r.id)) die(`result.rows[${i}]: ${JSON.stringify(String(r.id))} is not a row of ${rv.data.path}`);
      if (seen.has(r.id)) die(`result.rows[${i}]: ${JSON.stringify(String(r.id))} is answered twice`);
      seen.add(r.id);
      if (typeof r.decided !== 'boolean') die(`result.rows[${i}] (${r.id}): decided is true or false`);
      const { kept: _claimed, ...row } = r;
      if (!r.decided) {
        if (!rv.allow_partial) die(`result.rows[${i}] (${r.id}) is undecided; ${v.id} was ${notPartial}`);
        c.undecided++;
        return row;
      }
      if (r.values !== undefined && !isObj(r.values)) die(`result.rows[${i}] (${r.id}): values is an object`);
      const values = r.values ?? {};
      const proposal = byId.get(r.id).proposal;
      const kept = isObj(proposal) && canonical(values) === canonical(proposal);
      c.decided++;
      if (kept) c.kept++;
      else if (Object.values(values).every(emptyValue)) c.cleared++;
      else c.changed++;
      return { ...row, kept };
    });
    const left = data.rows.filter((r) => !seen.has(r.id));
    if (left.length && !rv.allow_partial) die(`${left.length} row(s) of ${rv.data.path} are not in the result (${left.slice(0, 5).map((r) => r.id).join(', ')}${left.length > 5 ? ', …' : ''}); ${v.id} was ${notPartial}`);
    c.undecided += left.length;
    summary = c;
    stored.summary = c;
  }
  stored.answered_at = nowIso();
  stored.channel = channel;
  const text = `${JSON.stringify(stored, null, 2)}\n`;
  // written by the caller, once this answer is the one that stands: another's result may be there already
  const keep = () => {
    const file = reviewResultFile(v.id);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  };
  const hash = sha256(Buffer.from(text));
  const bytes = Buffer.byteLength(text);
  const answer = summary
    ? `Reviewed ${summary.rows} row${summary.rows === 1 ? '' : 's'}: ${summary.kept} kept, ${summary.changed} changed, ${summary.cleared} set to none, ${summary.undecided} undecided`
    : `Answered: ${bytes} bytes, sha256 ${hash.slice(0, 12)}`;
  return { answer, result: { sha256: hash, bytes, ...(summary ?? {}) }, keep };
}

export function reviewQuestion(id) {
  const q = logGet(id ?? '');
  if (q?.type !== 'question' || q.kind !== 'review' || !q.review) die(`${id ?? '(no id)'} is not a review question`);
  return { q, v: questionView(q) };
}
// The owner's stored result, after its hashes verify; dies (exit 1) otherwise.
export function verifiedResult(v) {
  if (v.declined) die(`${v.id} was sent back: ${v.answer}`);
  if (v.status !== 'answered' || !v.result) die(`${v.id} has no result (${v.status})`);
  if (v.result_status !== 'verified') die(`${v.id}: the result is ${v.result_status}${v.result_status === 'tampered' ? ` (${reviewResultFile(v.id)} no longer hashes to the owner's answer, sha256 ${v.result.sha256.slice(0, 12)})` : v.result_status === 'missing' ? ' (the result file or the pinned page is gone)' : ''}`);
  const text = reviewResultBytes(logGet(v.id)).toString('utf8');
  return { text, result: JSON.parse(text) };
}
export const tsvCell = (x) => (x === undefined || x === null ? '' : Array.isArray(x) && x.every((y) => typeof y !== 'object') ? x.join(',') : typeof x === 'object' ? JSON.stringify(x) : String(x)).replace(/[\t\n\r]/g, ' ');

export function cmdReview() {
  const [sub, id, file] = positional;
  if (sub === 'check') {
    if (!id) die('usage: review check <page.html> [--data d.json] [--result-schema s.json] [--json]');
    const local = (p) => {
      if (p === undefined) return null;
      const st = fs.statSync(p, { throwIfNoEntry: false });
      if (!st?.isFile()) die(`no file ${p}`);
      return { name: p, buf: fs.readFileSync(p) };
    };
    const c = reviewChecks({ page: local(id), data: local(flagStr('data')), schema: local(flagStr('result-schema')) });
    if (flags.json) { json({ ok: !c.errors.length, errors: c.errors, warnings: c.warnings, rows: c.rows, proposals: c.proposals }); if (c.errors.length) process.exit(1); return; }
    for (const w of c.warnings) out(`warning: ${w}`);
    for (const e of c.errors) out(`error: ${e}`);
    if (c.errors.length) process.exit(1);
    return out(`ok: ${id}${flagStr('data') ? `, ${flagStr('data')} (${c.rows} rows, ${c.proposals} with a proposal)` : ''}${flagStr('result-schema') ? `, ${flagStr('result-schema')}` : ''}${c.warnings.length ? ` (${c.warnings.length} warning${c.warnings.length > 1 ? 's' : ''})` : ''}`);
  }
  if (sub === 'show') {
    const { q, v } = reviewQuestion(id);
    const pins = reviewPins(q.review);
    const df = reviewDraftFile(v.id);
    const st = fs.statSync(df, { throwIfNoEntry: false });
    const draft = st ? { path: df, bytes: st.size, saved_at: st.mtime.toISOString() } : null;
    const shown = { id: v.id, status: v.status, result_status: v.result_status, review: v.review, files: pins.files, reachable: pins.reachable, landed: pins.landed, result: v.result, declined: v.declined, answer: v.answer, result_file: v.result ? reviewResultFile(v.id) : null, draft };
    // --contents (what the dashboard's review view loads): the question's words, and the files
    // themselves, each only when it verifies: the data at the pinned commit, the owner's draft, and
    // the owner's stored result.
    if (flags.json && flags.contents) {
      const parsed = (buf) => { try { return buf === null ? null : JSON.parse(buf.toString('utf8')); } catch { return null; } };
      const dataPin = pins.files.find((f) => f.role === 'data');
      const draftDoc = draft ? parsed(Buffer.from(readText(df) ?? 'null')) : null;
      return json({
        ...shown, question: v.question, context: v.context, links: v.links, ticket: v.ticket, blocks: v.blocks, class: v.class, why_asked: v.why_asked,
        asked_at: v.asked_at, asked_by: q.created_by, answered_at: v.answered_at, channel: v.channel,
        data: dataPin?.status === 'verified' ? parsed(pinnedBlob(pins, 'data')) : null,
        draft: draft && draftDoc ? { saved_at: typeof draftDoc.saved_at === 'string' ? draftDoc.saved_at : draft.saved_at, bytes: draft.bytes, state: draftDoc.state ?? null } : null,
        result_doc: v.result && v.result_status === 'verified' ? parsed(reviewResultBytes(logGet(v.id))) : null,
      });
    }
    if (flags.json) return json(shown);
    out(`${v.id}  [review, ${v.status}]  ${v.result_status}\n  ${v.question}`);
    out(`  pinned at ${String(q.review.commit).slice(0, 12)} (${q.review.ref})${pins.reachable ? '' : pins.landed ? ', which no branch holds any more (squash-merged): its files are on main' : ', which no branch or tag contains any more'}`);
    for (const f of pins.files) out(`  ${f.role.padEnd(13)} ${f.path}  ${f.sha256.slice(0, 12)}  ${f.bytes} bytes  ${f.status}${f.landed ? ' on main' : ''}${f.role === 'data' ? `  (${q.review.data.rows} rows, ${q.review.data.proposals} with a proposal)` : ''}`);
    out(`  partial answers ${q.review.allow_partial ? 'allowed' : 'not allowed'}`);
    if (v.answer) out(`  answer: ${v.answer}`);
    if (v.result) out(`  result: ${reviewResultFile(v.id)}  sha256 ${v.result.sha256.slice(0, 12)}  ${v.result_status}`);
    if (draft) out(`  draft saved ${draft.saved_at} (${draft.bytes} bytes; a draft is not an answer)`);
    return;
  }
  if (sub === 'result') {
    const { q, v } = reviewQuestion(id);
    const { text, result } = verifiedResult(v);
    if (flags.commit) {
      // The owner's bytes, verified, into the PR that asked; check-pr holds the copy to the hash on
      // the owner's line, so a copy changed by anyone never lands.
      if (!projectInRepo) die(`project/ is not inside this repo (${projectDir}); there is no PR to carry the result`);
      const branch = cwdGit(['rev-parse', '--abbrev-ref', 'HEAD']);
      if (branch && branch !== 'HEAD' && q.review.ref && !/^[0-9a-f]{40}$/.test(q.review.ref) && branch !== q.review.ref) warn(`${v.id} was asked on ${q.review.ref}, and this worktree is on ${branch}; its result belongs in the PR that asked it`);
      const rel = reviewResultRel(v.id, currentTicketId());
      const dest = path.join(repoRoot, ...rel.split('/'));
      const buf = reviewResultBytes(q);
      if (!buf || sha256(buf) !== v.result.sha256) die(`${v.id}: the result is tampered (${reviewResultFile(v.id)} no longer hashes to the owner's answer)`);
      const had = fs.existsSync(dest) ? fs.readFileSync(dest) : null;
      if (had && sha256(had) === v.result.sha256) return out(`${rel} is already the owner's result (sha256 ${v.result.sha256.slice(0, 12)})\n  git add ${rel}`);
      if (had) warn(`${rel} was not the owner's result; replaced it with the owner's`);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      if (sha256(fs.readFileSync(dest)) !== v.result.sha256) die(`${rel} does not hash to the owner's answer after copying; nothing to commit`);
      return out(`copied the owner's result for ${v.id} (sha256 ${v.result.sha256.slice(0, 12)}, ${buf.length} bytes) to ${rel}\n  git add ${rel}`);
    }
    if (flags.json) return process.stdout.write(text);
    if (flags.tsv) {
      if (!Array.isArray(result.rows)) die(`${v.id}'s result is not in the rows shape; read it with --json`);
      const keys = [...new Set(result.rows.flatMap((r) => Object.keys(r.values ?? {})))];
      out(['id', 'decided', 'kept', ...keys, 'note'].join('\t'));
      for (const r of result.rows) out([r.id, r.decided, r.kept ?? '', ...keys.map((k) => r.values?.[k]), r.note].map(tsvCell).join('\t'));
      return;
    }
    out(`${v.id}: ${v.answer}`);
    out(`  ${reviewResultFile(v.id)}  sha256 ${v.result.sha256.slice(0, 12)}  verified`);
    for (const r of result.rows ?? []) out(`  ${r.id}  ${!r.decided ? 'undecided' : r.kept ? 'kept' : Object.values(r.values ?? {}).every(emptyValue) ? 'none' : 'changed'}  ${r.decided ? JSON.stringify(r.values ?? {}) : ''}${r.note ? `  note: ${r.note}` : ''}`);
    return;
  }
  if (sub === 'draft') {
    const { v } = reviewQuestion(id);
    const df = reviewDraftFile(v.id);
    if (file === undefined) {
      const t = readText(df);
      if (t === null) die(`no draft for ${v.id}`);
      warn('a draft is partial progress, never an answer');
      return process.stdout.write(t.endsWith('\n') ? t : `${t}\n`);
    }
    ownerWriter();
    if (v.status !== 'open') die(`${v.id} is ${v.status}; a draft is for an open review`);
    const { buf } = readJsonInput(file, 'the draft');
    fs.mkdirSync(path.dirname(df), { recursive: true });
    const tmp = `${df}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, df);
    return out(`saved a draft for ${v.id} (partial progress, not an answer)`);
  }
  if (sub === 'verify') {
    const { v } = reviewQuestion(id);
    const appliedFile = flagStr('applied') ?? die('usage: review verify <qid> --applied <file>   (rows as [{ "id", "values", "evidence" }, …])');
    const { result } = verifiedResult(v);
    if (!Array.isArray(result.rows)) die(`${v.id}'s result is not in the rows shape; there are no rows to verify`);
    const { value } = readJsonInput(appliedFile, 'the applied file');
    const applied = Array.isArray(value) ? value : value?.rows;
    if (!Array.isArray(applied) || !applied.every(isObj)) die('the applied file is an array of { "id", "values", "evidence" } (or { "rows": […] })');
    const fails = [];
    const byId = new Map();
    for (const a of applied) { if (byId.has(a.id)) fails.push(`${a.id}: applied twice`); byId.set(a.id, a); }
    const decided = result.rows.filter((r) => r.decided);
    for (const r of decided) {
      const a = byId.get(r.id);
      if (!a) fails.push(`${r.id}: decided ${JSON.stringify(r.values ?? {})}, not applied`);
      else if (canonical(a.values ?? {}) !== canonical(r.values ?? {})) fails.push(`${r.id}: decided ${JSON.stringify(r.values ?? {})}, applied ${JSON.stringify(a.values ?? {})}`);
    }
    const ok = new Set(decided.map((r) => r.id));
    for (const a of applied) if (!ok.has(a.id)) fails.push(`${a.id}: applied, but the owner did not decide it`);
    return report(fails, `${decided.length} row(s) applied as the owner decided them (${v.id}, result sha256 ${v.result.sha256.slice(0, 12)})`);
  }
  die('usage: review check <page.html> [--data d] [--result-schema s] | review show <qid> [--json] | review result <qid> [--json|--tsv|--commit] | review verify <qid> --applied <file> | review draft <qid> [<file|->]');
}

