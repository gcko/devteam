/* imports start */
import fs from 'node:fs';
import path from 'node:path';
import { command } from './state.mjs';
import { here } from './state.mjs';
import { spawnSync } from 'node:child_process';
/* imports end */
/* supervisor-cd start */
// Why a command is refused in the supervisor's session, for a cd or pushd that would leave the session
// inside a worktree (under a .worktrees folder), or null. Claude Code keeps that folder for every later
// command and tells the session to stay in it, and the kit then takes the session for that ticket's
// (supervisor.md §1). Only a cd in the shell itself counts, not one in ( ), $(…), a pipeline, sh -c or a
// job ended by &. The first one is refused, even if a later cd goes back: a command that fails between them
// leaves the session there. A subagent's call (agent_id) is left alone: its folder is never the session's.
// So is one Claude Code runs in the background. A folder that can't be made out goes through, unless its
// own text goes below .worktrees/ (/repo/.worktrees/$T). Over 20,000 characters, 200 cds
// or 100 nested groups it looks no further: the hook must stay quick.
// lex: bash-ok's; input: the hook's. bash-ok (the top of this file) calls it before any later line has
// run, so it is a function and uses only the imports.
export function strayCd(lex, input) {
  if (process.env.DEVTEAM_ROLE !== 'supervisor' || ['DEVTEAM_TICKET', 'DEVTEAM_FEATURE', 'DEVTEAM_THREAD'].some((k) => process.env[k]) || input.agent_id) return null;
  const { command, run_in_background: background } = input.tool_input;
  if (background === true || command.length > 20000) return null;
  const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;
  // the commands that run in the shell itself, in order: not those in ( ), in a pipeline or before an &,
  // a whole { }, if or loop in one included. for, select: the variable they set
  const OPENS = { '{': '{', if: 'if', while: 'do', until: 'do', for: 'do', select: 'do', case: 'case' };
  const CLOSES = { '}': '{', fi: 'if', done: 'do', esac: 'case' };
  const inShell = (toks) => {
    const items = [];
    const stack = [];
    const open = (kind) => stack.push({ kind, all: [], list: [], pipe: [], piped: false });
    const top = () => stack[stack.length - 1];
    const gone = (list) => { for (const x of list) x.here = false; };
    const put = (x) => { const f = top(); if (f.piped) x.here = false; f.all.push(x); f.list.push(x); f.pipe.push(x); };
    const close = () => { const f = stack.pop(); if (f.kind === '(') gone(f.all); f.all.forEach(put); };
    const next = (list) => { const f = top(); if (list) f.list = []; f.pipe = []; f.piped = false; };
    open('');
    let goesOn = false; // after | && ||, a newline ends nothing
    for (let n = 0; n < toks.length; n++) {
      const t = toks[n];
      if (stack.length > 100) return []; // nested past any real command
      if (t === '\n' && goesOn) continue;
      goesOn = false;
      if (Array.isArray(t)) {
        let i = 0;
        for (; i < t.length; i++) {
          const w = t[i].text;
          if (['then', 'do', 'else', 'elif', '!'].includes(w)) continue;
          if (w === 'time') { if (t[i + 1]?.text === '-p') i++; continue; }
          if (w === 'function') { i++; continue; } // its name
          if (Object.hasOwn(CLOSES, w)) { if (top().kind === CLOSES[w]) close(); i = t.length; break; }
          if (!Object.hasOwn(OPENS, w)) break;
          open(OPENS[w]);
          if (['for', 'select', 'case'].includes(w)) { if (w !== 'case' && t[i + 1]) items.push({ here: true, sets: t[i + 1].text }); i = t.length; break; }
        }
        if (i < t.length) { const x = { here: true, words: t.slice(i) }; items.push(x); put(x); }
      } else if (t === '(') open('(');
      else if (t === ')') { if (top().kind === '(') close(); else next(true); } // else a case's pattern ends
      else if (t !== ';' && t !== '\n' && toks[n + 1] === t) { n++; goesOn = true; next(false); } // && ||
      else if (t === '|') { if (toks[n + 1] === '&') n++; goesOn = true; gone(top().pipe); top().pipe = []; top().piped = true; }
      else { if (t === '&') gone(top().list); next(true); }
    }
    while (stack.length > 1) close();
    return items.filter((x) => x.here);
  };
  const main = path.resolve(path.dirname(process.argv[1]), '..', '..', '..');
  const q = (p) => (/^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replaceAll("'", "'\\''")}'`);
  const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
  const under = (p, root) => p === root || p.startsWith(`${root}${path.sep}`);
  const roots = [main, real(main)]; // which may be under a .worktrees folder itself
  const store = real(path.join(main, '.worktrees')); // which may be a link
  const below = (p) => {
    const parts = p.slice(roots.find((x) => under(p, x))?.length ?? 0).split(path.sep);
    return (parts.includes('.worktrees') && parts.indexOf('.worktrees') < parts.length - 1) || (p !== store && under(p, store));
  };
  let dir = typeof input.cwd === 'string' && path.isAbsolute(input.cwd) ? input.cwd : null; // null: not known
  let cds = 0;
  const HIDDEN = '\0'; // stands for what can't be made out
  const vars = new Map([['HOME', process.env.HOME ?? HIDDEN]]);
  // a word's text with the variables set earlier in the line put in, and HIDDEN for anything else the shell
  // would expand. Over 4,096 characters, more than a path can have, it is all HIDDEN
  const value = ({ text, expands }) => {
    let v = '';
    for (let i = 0; i < text.length && v.length <= 4096; i++) {
      const c = text[i];
      let end = i;
      let put = c;
      if (expands && '*?[]{}'.includes(c)) put = HIDDEN;
      else if (expands && c === '`') { put = HIDDEN; end = text.indexOf('`', i + 1); }
      else if (expands && c === '$' && text[i + 1] === '(') {
        put = HIDDEN;
        let depth = 0;
        for (end = i + 1; end < text.length; end++) if (text[end] === '(') depth++; else if (text[end] === ')' && --depth === 0) break;
      } else if (expands && c === '$') {
        const brace = text[i + 1] === '{';
        end = brace ? text.indexOf('}', i) : i + (/^\w*/.exec(text.slice(i + 1, i + 257))[0].length);
        const [, name, , other] = /^(\w+)(:?\?.*|:?-(.*))?$/s.exec(end < 0 ? '' : text.slice(i + (brace ? 2 : 1), brace ? end : end + 1)) ?? [];
        put = (name === 'PWD' ? dir : vars.get(name)) ?? (other && !/[$`]/.test(other) ? other : HIDDEN);
      }
      v += put;
      if (end < 0) break;
      i = end;
    }
    if (v.length > 4096) return HIDDEN;
    return /^~(?=\/|$)/.test(v) ? `${vars.get('HOME')}${v.slice(1)}` : v;
  };
  for (const { words, sets } of inShell(lex(command).toks)) {
    if (sets) { vars.set(sets, HIDDEN); continue; }
    const set = /^(?:export|readonly|declare|local|typeset)$/.test(words[0].text) ? words.slice(1) : words;
    if (set !== words || words.every((w) => ASSIGN.test(w.text))) {
      for (const w of set) if (ASSIGN.test(w.text)) { const at = w.text.indexOf('='); vars.set(w.text.slice(0, at), value({ text: w.text.slice(at + 1), expands: w.expands })); }
      continue;
    }
    let i = words.findIndex((w) => !ASSIGN.test(w.text));
    while (['command', 'builtin'].includes(words[i]?.text)) i++;
    const name = words[i]?.text;
    if (name === 'popd') dir = null;
    if (name !== 'cd' && name !== 'pushd') continue;
    if (++cds > 200) return null;
    i++;
    while (/^-(?:[LPe@]+|-)$/.test(words[i]?.text ?? '')) i++;
    const to = words[i] ? value(words[i]) : name === 'cd' ? vars.get('HOME') : '-';
    if (to === '') continue;
    const known = !to.includes(HIDDEN);
    if (to === '-' || (name === 'pushd' && /^[-+]/.test(to))) { dir = null; continue; }
    const at = path.isAbsolute(to) ? path.resolve(to) : known && dir ? path.resolve(dir, to) : path.normalize(to);
    dir = known && path.isAbsolute(at) && at.length <= 4096 ? at : null;
    if (below(at) || (dir && below(real(dir)))) {
      const show = (known ? q(at) : words[i].text).slice(0, 300);
      return `devteam: not run: \`${words.map((w) => w.text).join(' ').slice(0, 160)}\` would leave this session inside a worktree. Claude Code keeps the folder a plain cd ends in for every later command, and the kit then takes the supervisor for that worktree's session. Run it again as \`git -C ${show} …\`, with absolute paths, or in a subshell: \`(cd ${show} && …)\`. If the session is in a worktree already, go back first: \`cd ${q(main)}\`.`;
    }
  }
  return null;
}
// Why a gh pr merge is refused in the supervisor's session (its subagents' and background calls too), or
// null: the PR's branch is one devteam.mjs merge lands (session/, ticket/, plan/, chore-), and a merge by
// hand runs no gate and logs no act (merged-without-merge). session/, plan/ and chore- are home's alone; a
// ticket's PR in home that holds only its own records passes when the ticket's worktree changes no file, or
// is gone: merge has nothing to land there (ticket done-elsewhere --records-pr closes it). The PR is read
// with gh; one that can't be told or read is refused, saying how to name it. A help against a slip, not a
// wall: a script file, gh api and the forge's button are not looked at. lex, bare: bash-ok's.
export function strayMerge(lex, bare, input) {
  if (process.env.DEVTEAM_ROLE !== 'supervisor' || ['DEVTEAM_TICKET', 'DEVTEAM_FEATURE', 'DEVTEAM_THREAD'].some((k) => process.env[k])) return null;
  const { command } = input.tool_input;
  const GH = /(?:\b|\\n)g(?:\\\n|[\\'"$])*h\b/; // gh as the raw text may spell it: g''h, "g"h, g\h. lex takes the quoting off
  if (!GH.test(command) || command.length > 20000) return null;
  const VALUE = /^--(?:author-email|body|body-file|match-head-commit|subject|repo)$/;
  const CD = /^(?:cd|pushd|popd)$/;
  const ghRepo = /\bGH_(?:REPO|HOST)=/.test(command); // a repo set in the line itself: -R has to say it
  // the merges in one reading of the line, each with the folder it runs in (null: not known)
  const merges = (before) => {
    const found = [];
    // the folders the shell may be in, more than one after a cd to a folder the line itself may make. null: not known
    let dirs = [typeof input.cwd === 'string' && path.isAbsolute(input.cwd) ? input.cwd : null];
    let made = false; // a $(…) has run, which may have made a folder that isn't there yet: A=$(mkdir x); cd x
    // the folder is followed only through the cds a line opens with (after set, export or an assignment), each
    // run in the shell itself; after a cd anywhere else it is not known, and the PR's repo has to be said
    const { toks } = lex(command, before);
    let opening = 0;
    for (let n = 0; n < toks.length; n++) {
      const t = toks[n];
      if (!Array.isArray(t)) { if (t === ';' || t === '\n') continue; if (t === toks[n + 1] && (t === '&' || t === '|')) { n++; continue; } break; }
      const w = t[0].text;
      if (t.some((x) => x.expands && /\$\(|`/.test(x.text))) made = true;
      if (w === 'exit' || w === 'set' || w === 'export' || (t.every((x) => /^[A-Za-z_]\w*=/.test(x.text)) && !t.some((x) => GH.test(x.text)))) continue;
      const after = toks[n + 1];
      if (w !== 'cd' || (toks[n - 1] === '|' && toks[n - 2] === '|') || !(after === undefined || after === ';' || after === '\n' || (after !== undefined && after === toks[n + 2]))) break;
      opening++;
      const to = t.slice(1).find((x) => !/^-./.test(x.text));
      const text = to?.text.replace(/^~(?=\/|$)/, process.env.HOME ?? '~');
      dirs = [...new Set(dirs.flatMap((dir) => {
        const next = !to || to.expands || text === '-' ? null : path.isAbsolute(text) ? text : dir && path.resolve(dir, text);
        if (!next || fs.existsSync(next)) return [next];
        return made ? [dir, next] : [dir]; // a cd to no folder fails, and the shell stays: cd sub; cd sub
      }))];
      if (dirs.length > 8) dirs = [null]; // more than any real line has
    }
    let seen = 0;
    const read = (src, depth) => {
      if (depth > 3) return;
      const { cmds, subs } = lex(src, before);
      for (const words of cmds) {
        const i = bare(words);
        const name = words[i]?.text;
        const tail = words.slice(i + 1);
        if (CD.test(name ?? '')) seen++;
        else if (/^(?:\S*\/)?(?:ba|z|da)?sh$/.test(name ?? '')) {
          const k = tail.findIndex((x) => /^-\w*c\w*$/.test(x.text));
          if (k >= 0 && tail[k + 1]) read(tail[k + 1].text, depth + 1);
        } else if (name === 'eval') read(tail.map((x) => x.text).join(' '), depth + 1);
        else if (/^(?:\S*\/)?gh$/.test(name ?? '')) {
          const plain = []; // the words that are no flag or flag's value
          let inRepo = null;
          let off = false;
          for (let k = 0; k < tail.length; k++) {
            const w = tail[k];
            const eq = /^--repo=(.+)$/s.exec(w.text);
            const short = /^-([dhmrs]*)([AbFtR])(=?)(.*)$/s.exec(w.text); // -dR acme/x, -Racme/x, -sb text
            if (eq) inRepo = { text: eq[1], expands: w.expands };
            else if (short) {
              if (short[1].includes('h')) off = true;
              const v = short[4] ? { text: short[4], expands: w.expands } : tail[++k];
              if (short[2] === 'R') inRepo = v ?? null;
            } else if (VALUE.test(w.text)) { k++; if (w.text === '--repo') inRepo = tail[k] ?? null; }
            else if (/^(?:-[dmrs]*h[dmrs]*|--help|--disable-auto)$/.test(w.text)) off = true;
            else if (!/^-/.test(w.text)) plain.push(w);
          }
          if (!off && plain[0]?.text === 'pr' && plain[1]?.text === 'merge') found.push({ words, pr: plain[2] ?? null, inRepo });
        }
      }
      for (const sub of subs) read(sub, depth + 1);
    };
    read(command, 0);
    // a folder not made yet is in the checkout its nearest folder is in
    const near = (p) => { while (!fs.existsSync(p)) p = path.dirname(p); return p; };
    const ats = seen > opening || dirs.includes(null) ? [null] : [...new Set(dirs.map(near))];
    return found.flatMap((f) => ats.map((at) => ({ ...f, at })));
  };
  // both readings (see lex); one they agree on is not asked about twice
  const found = merges(false);
  const key = (f) => JSON.stringify([f.at, f.words]);
  const have = new Set(found.map(key));
  found.push(...merges(true).filter((f) => !have.has(key(f))));
  const main = path.resolve(path.dirname(process.argv[1]), '..', '..', '..');
  const run = (cmd, args, cwd, timeout) => { const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'ignore'] }); return r.status === 0 ? r.stdout : null; };
  const ownerRepo = (url) => /([^/:]+\/[^/:]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1].toLowerCase() ?? null;
  const until = Date.now() + 15000; // with the short git reads after it, inside the 30 s the hook is killed at
  for (const { words, pr, inRepo, at } of found) {
    const said = `devteam: not run: \`${words.map((w) => w.text).join(' ').slice(0, 160)}\``;
    const byUrl = /^https?:\/\//.test(pr?.text ?? '');
    const unclear = pr?.expands || inRepo?.expands || (!inRepo && !byUrl && (ghRepo || !at));
    const left = Math.min(10000, until - Date.now());
    const got = unclear || left <= 0 ? null : run('gh', ['pr', 'view', ...(pr ? [pr.text] : []), ...(inRepo ? ['-R', inRepo.text] : []), '--json', 'headRefName,isCrossRepository,url,files'], at && fs.existsSync(at) ? at : main, left);
    let p = null;
    try { p = JSON.parse(got); } catch {}
    if (typeof p?.headRefName !== 'string' || typeof p.url !== 'string') return `${said}: ${unclear ? "the kit can't tell which PR it merges" : 'the kit could not read that PR'}. A session's, ticket's, plan's or chore's PR lands with devteam.mjs merge, which runs the gates. For any other PR, or the home records PR of a ticket with no code, ${unclear ? 'write its number and \`-R <owner>/<repo>\` out in the command' : 'run it again'}.`;
    if (p.isCrossRepository) continue;
    const [, kind, name] = /^(session\/|ticket\/|plan\/|chore-)(.+)$/s.exec(p.headRefName) ?? [];
    if (!kind) continue;
    const homeUrl = run('git', ['config', '--get', 'remote.origin.url'], main, 3000);
    const its = ownerRepo(p.url.replace(/\/pull\/\d+.*$/s, ''));
    let inHome = homeUrl === null || its === ownerRepo(homeUrl);
    // home renamed on the forge: its origin still holds the old name, so ask what that name is now
    if (!inHome) try { inHome = ownerRepo(JSON.parse(run('gh', ['repo', 'view', ownerRepo(homeUrl), '--json', 'url'], main, Math.max(1, Math.min(10000, until - Date.now())))).url) === its; } catch { inHome = true; }
    if (kind !== 'ticket/' && !inHome) continue;
    if (kind === 'ticket/' && inHome && p.files?.length && p.files.every((f) => String(f.path).startsWith(`docs/devteam/project/tickets/${name}/`))) {
      // a file changed on the ticket's branch: it has code, and merge lands its records with it
      const wt = path.join(main, '.worktrees', name);
      if (!fs.existsSync(wt) || run('git', ['log', '--format=', '--name-only', 'HEAD', '--not', `--exclude=origin/${p.headRefName}`, '--remotes=origin'], wt, 3000)?.trim() === '') continue;
    }
    const how = { 'session/': '--session ', 'ticket/': '', 'plan/': '--plan ', 'chore-': '--chore ' }[kind];
    return `${said}: its branch ${p.headRefName} lands only through the merge command, which runs the gates and logs the act (merged by hand, it raises merged-without-merge). Run \`devteam.mjs merge ${how}${name}\`.${kind === 'ticket/' ? ' Only the home records PR of a ticket with no code may be merged by hand.' : ''}`;
  }
  return null;
}
/* supervisor-cd end */
