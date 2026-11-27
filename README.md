# diff-speed-01-run-20261126

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/suoyawangluo/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/suoyawangluo/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A fast, dependency-free reimplementation of makefun-diff 1.0.0 for the
[make.fun](https://make.fun/bounty/diff-speed-01-run-20261126) bounty
"Diff two texts faster" ($100).

`solve.js` exports `run({ old, new })`, which returns exactly the patch
`makefun-diff/1` would produce for the two texts — same line splitting
(lines cut after every `\n` only, `\r` stays part of its line), same Myers
greedy search (d ascending, k from -d to d in steps of 2, deletion wins a
tie), same patch format (header, hunks with up to 3 kept lines of context,
`%` after a line with no trailing newline). `main.ts` reads
`/input/cases.json` and writes `/output/answers.json` (or
`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` outside a container).

## How it is faster than the house baseline

The baseline walks a linked list of path objects per diagonal; this entry
does the same search with integer line ids and flat `Int32Array` V-arrays
in a single pool, so the hot loop is a few array reads and one write per
diagonal — no allocation and no fill inside the search. Lines are hashed
to ids once (tokenize + hash in one pass), the common prefix/suffix are
trimmed before the search, and backtracking replays the forward rule
exactly, so the script — and therefore the patch — is byte-identical to
the reference.

Measured on the kit's practice set (4 cases, ~21k–31k lines each, ~1 MB
texts), median of 5 runs per case:

| case | this entry | house baseline |
| --- | --- | --- |
| g-0001 | ~133 ms | ~316 ms |
| g-0002 | ~146 ms | ~345 ms |
| g-0003 | ~133 ms | ~291 ms |
| g-0004 | ~122 ms | ~309 ms |

About 2.3–2.9x faster than the baseline, with output byte-identical to
the reference on all 4 practice cases and on 379 randomized differential
tests (hand-picked edge cases: empty texts, `\n` only, no trailing
newline, `\r\n`, identical texts, repeated lines; plus random small and
medium cases with shared structure).

## Layout

- `solve.js` — the diff itself (dependency-free ES module).
- `main.ts` — the harness driver (node22, `--no-incremental-marking`).
- `package.json` — `{"type": "module"}` so node parses the entry as ESM.
- `.makefun/owner.json` — the owner's wallet.
