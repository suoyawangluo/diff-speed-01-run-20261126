// Fast drop-in for makefun-diff 1.0.0 (diff-speed-01-run-20261126).
//
// Same answer as makefun-diff 1.0.0 on every input, faster: the reference
// (jsdiff-style Myers) keeps a full linked-list path history on every
// diagonal, allocating a path object per (d, k) step. This version keeps the
// exact same search — same diagonals, same guards, same deletion-on-tie rule —
// but records only the furthest x per diagonal in Int32Array V-arrays and
// reconstructs the script by backtracking. Lines are hashed to integer ids
// once, so every comparison in the search is an integer compare.
//
// The rule, as the house baseline's index.js states it: lines are cut after
// every "\n" (a "\r" is part of its line); the common prefix is kept, then
// the common suffix of what is left; between them Myers's greedy search from
// the first lines, keeping on each diagonal the path reaching furthest into
// the old text, the deletion's when a deletion and an insertion reach the
// same point, never moving past either text's end, pruning no edge diagonal,
// and following every run of equal lines as far as it goes; the first path
// to reach both ends is the script.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** The op of a kept, a deleted and an inserted line, as the patch writes them. */
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/**
 * The runs of the edit script of A into B: [{ kind, count }], in order.
 * A and B are Int32Array views of line ids. Exact same script as the
 * reference: d ascending, k from -d to d in steps of 2, deletion wins ties.
 * The V-arrays live in one flat pool (Vs[d] starts at offs[d], holds d + 1
 * entries, index j for diagonal k = 2j - d), so no per-d fill or allocation
 * sits in the hot loop.
 */
function editRuns(A, B) {
  const N = A.length;
  const M = B.length;
  if (N === 0 && M === 0) return [];
  // Flat pool of V-arrays, grown by doubling; offs[d] is Vs[d]'s start.
  let pool = new Int32Array(2048);
  let offs = new Int32Array(64);
  let poolCap = 2048;
  let offsCap = 64;
  const ensurePool = (need) => {
    if (need <= poolCap) return;
    let cap = poolCap;
    while (cap < need) cap *= 2;
    const np = new Int32Array(cap);
    np.set(pool);
    pool = np;
    poolCap = cap;
  };
  const ensureOffs = (need) => {
    if (need <= offsCap) return;
    let cap = offsCap;
    while (cap < need) cap *= 2;
    const no = new Int32Array(cap);
    no.set(offs);
    offs = no;
    offsCap = cap;
  };
  // d = 0: the snake from (0, 0).
  offs[0] = 0;
  let x = 0;
  let y = 0;
  while (x < N && A[x] === B[y]) { x++; y++; }
  pool[0] = x;
  if (x === N && y === M) return [{ kind: KEEP, count: N }];
  const maxEdit = N + M;
  let D = -1;
  let K = 0;
  let used = 1;
  let prevOff = 0;
  for (let d = 1; d <= maxEdit; d++) {
    ensurePool(used + d + 1);
    ensureOffs(d + 1);
    const curOff = used;
    offs[d] = curOff;
    used += d + 1;
    let found = false;
    // vKm1 starts as Vs[d-1][0] and is carried through the loop.
    let vKm1 = pool[prevOff];
    // j = 0 (k = -d): only the insertion from Vs[d-1][0] can reach it.
    // vKm1 holds Vs[d-1][0] here; it is carried through the loop below.
    {
      const vKp1 = vKm1;
      let xx = -1;
      if (vKp1 >= 0 && vKp1 + d <= M) xx = vKp1;
      if (xx >= 0) {
        let yy = xx + d;
        while (xx < N && A[xx] === B[yy]) { xx++; yy++; }
        pool[curOff] = xx;
        if (xx === N && yy === M) { D = d; K = -d; found = true; }
      } else pool[curOff] = -1;
    }
    // Interior j = 1..d-1: both candidates; vKm1 is carried from the
    // previous iteration (it was that iteration's vKp1), so each Vs[d-1]
    // entry is read once.
    for (let j = 1; j < d && !found; j++) {
      const k = 2 * j - d;
      const vKp1 = pool[prevOff + j];
      let xDel = -1;
      let xIns = -1;
      if (vKm1 >= 0 && vKm1 < N) xDel = vKm1 + 1;
      if (vKp1 >= 0 && vKp1 - k <= M) xIns = vKp1;
      let xx = -1;
      if (xDel >= 0 && (xIns < 0 || xDel >= xIns)) xx = xDel;
      else if (xIns >= 0) xx = xIns;
      if (xx < 0) { pool[curOff + j] = -1; vKm1 = vKp1; continue; }
      let yy = xx - k;
      while (xx < N && A[xx] === B[yy]) { xx++; yy++; }
      pool[curOff + j] = xx;
      if (xx === N && yy === M) { D = d; K = k; found = true; }
      vKm1 = vKp1;
    }
    // j = d (k = d): only the deletion from Vs[d-1][d-1] can reach it;
    // after the interior loop vKm1 is Vs[d-1][d-1].
    if (!found) {
      let xx = -1;
      if (vKm1 >= 0 && vKm1 < N) xx = vKm1 + 1;
      if (xx >= 0) {
        let yy = xx - d;
        while (xx < N && A[xx] === B[yy]) { xx++; yy++; }
        pool[curOff + d] = xx;
        if (xx === N && yy === M) { D = d; K = d; found = true; }
      } else pool[curOff + d] = -1;
    }
    if (found) break;
    prevOff = curOff;
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack from (N, M) at (D, K), replaying the forward rule exactly.
  const runs = [];
  x = N;
  y = M;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const prev = offs[d - 1];
    // Vs[d-1][j] is at prev + j, j = (k' + d - 1) / 2.
    const jKm1 = (k + d) / 2 - 1;
    const jKp1 = (k + d) / 2;
    const vKm1 = jKm1 >= 0 ? pool[prev + jKm1] : -1;
    const vKp1 = jKp1 < d ? pool[prev + jKp1] : -1;
    const delOk = vKm1 >= 0 && vKm1 < N;
    const insOk = vKp1 >= 0 && vKp1 - k <= M;
    let isDel;
    if (delOk && (!insOk || vKm1 + 1 >= vKp1)) isDel = true;
    else if (insOk) isDel = false;
    else throw new Error('makefun-diff: backtrack found no move');
    // The point right after the edit, before its snake.
    let ex;
    let ey;
    if (isDel) { ex = vKm1 + 1; ey = ex - k; } else { ex = vKp1; ey = ex - k; }
    let keep = 0;
    while (x > ex && y > ey) { x--; y--; keep++; }
    if (keep > 0) runs.push({ kind: KEEP, count: keep });
    if (isDel) { runs.push({ kind: DELETE, count: 1 }); x = ex - 1; y = ey; }
    else { runs.push({ kind: INSERT, count: 1 }); x = ex; y = ey - 1; }
  }
  let keep = 0;
  while (x > 0 && y > 0) { x--; y--; keep++; }
  if (keep > 0) runs.push({ kind: KEEP, count: keep });
  runs.reverse();
  // Merge adjacent runs of one kind, as the reference's path does.
  const merged = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else merged.push({ kind: r.kind, count: r.count });
  }
  return merged;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/**
 * Split text into lines and hash each distinct line to an integer id in one
 * pass. Lines cut after every `\n` only; `\r` stays part of its line; the
 * last line without `\n` is a line; empty text has no lines. ids/next are
 * shared between the two texts so equal lines get equal ids.
 */
function tokenizeHashed(text, ids, next) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(last + (parts[last] !== '' ? 1 : 0));
  const lineIds = new Int32Array(lines.length);
  for (let i = 0; i < last; i++) {
    const s = `${parts[i]}\n`;
    lines[i] = s;
    let id = ids.get(s);
    if (id === undefined) { id = next.value++; ids.set(s, id); }
    lineIds[i] = id;
  }
  if (parts[last] !== '') {
    const s = parts[last];
    lines[last] = s;
    let id = ids.get(s);
    if (id === undefined) { id = next.value++; ids.set(s, id); }
    lineIds[last] = id;
  }
  return { lines, lineIds };
}

/** make.fun's own patch of input.old into input.new (the header). */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  // Hash each distinct line to an integer id once; the search compares ids.
  const ids = new Map();
  const next = { value: 0 };
  const { lines: a, lineIds: ai } = tokenizeHashed(input.old, ids, next);
  const { lines: b, lineIds: bi } = tokenizeHashed(input.new, ids, next);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && ai[prefix] === bi[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && ai[n - 1 - suffix] === bi[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(ai.subarray(prefix, n - suffix), bi.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.at(-1);
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.at(-1);
    const prev = h?.at(-1);
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h.at(-1);
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}
