[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/shangenb666/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/shangenb666/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

# Rubik's Cube solver — rubiks-cube-solver-01-run-20261206

A from-scratch Kociemba two-phase solver for the make.fun competition
"Build the best Rubik's Cube solver" ($150, entries close
2026-12-08T00:00:00Z). One file, `main.ts`, Node 22, standard library
only, no network, no wall clock, no randomness.

## Practice score

**697,332** on the kit practice set (house two-phase 1.0.0 baseline:
585,405 on the same set). All 10 cubes solved, average length 19.1
moves (par 14–16).

Per-cube solution lengths on the practice set (par = scramble length − 2):

| cube | par | moves | points |
|------|-----|-------|--------|
| i001 | 16  | 19    | 767,313 |
| i002 | 14  | 20    | 592,000 |
| i003 | 15  | 19    | 698,615 |
| i004 | 14  | 20    | 592,000 |
| i005 | 16  | 19    | 767,313 |
| i006 | 14  | 19    | 634,349 |
| i007 | 16  | 20    | 712,000 |
| i008 | 15  | 18    | 755,556 |
| i009 | 15  | 19    | 698,615 |
| i010 | 15  | 18    | 755,556 |

## How to run

```sh
node main.ts
```

The program reads `$MAKEFUN_INPUT_DIR` (default `/input`) — one
`<id>/cube.txt` per cube, a 54-letter facelet string in U R F D L B
order — and writes `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` for each
cube: the moves, whitespace-separated, half-turn metric, one line.
It runs in about 16 s for a set of 10 on a single CPU, well inside the
60 s limit.

To reproduce the practice-set score locally:

```sh
KIT=rubiks-cube-solver-01-run-20261206-kit
MAKEFUN_INPUT_DIR=$KIT/practice/input MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
MAKEFUN_OUTPUT_DIR=/tmp/out MAKEFUN_REFERENCE_DIR=$KIT/practice/reference \
  MAKEFUN_SCORES_DIR=/tmp/scores node $KIT/program/scorer/score.ts
```

## Design

**Model.** A cubie model (corner/edge permutation + orientation) parsed
from the 54-letter facelet string, verified move-by-move against the
kit's own cube model. Moves are face × power (quarter, half, inverse);
18 moves in phase 1, 10 in phase 2.

**Coordinates and tables.** Twist (2,187), flip (2,048), slice (495),
corner permutation (40,320), UD-edge permutation (40,320) and slice
permutation (24). Move tables are built at startup by decoding each
coordinate, applying the move, and re-encoding. Pruning tables are BFS
distances from solved: three pairwise phase-1 tables (twist×flip,
slice×flip, slice×twist; max 9) and two phase-2 tables (corner×slice,
edge×slice; max 14 / 12). The phase-1 heuristic is the max of the three
tables; phase 2 uses the max of its two.

**Search.** For each cube, phase 1 is a single IDA* enumeration at limit
12 that records every first-entry G1 state (up to 2,000 per opening
move), deduplicated by its G1 coordinates. Candidates are sorted by
(d1 + h2) and phase 2 is run on the most promising, each attempt capped
at 25,000 nodes. A safety pass first takes the first G1 state found and
solves it (phase 2 to 18), so a solution is always produced. The whole
search runs in three whole-cube orientations (U/D, F/B, R/L as the
phase-1 axis), the budget split between them with the remainder rolling
forward, and the shortest solution across the three axes wins.

**Budget and determinism.** The search is budgeted by a fixed number of
nodes — 30,000,000 per cube, phase 1 taking at most 60% of each axis
share — and never by wall clock. It reads no clock, no environment
beyond the two input/output directory variables, and no file outside the
input and output directories. Two runs on the same input therefore write
byte-identical outputs (verified: `diff -r` clean).

## Solutions on the practice set

```
i001: D' B' R D L' D2 R2 L F D U B R F2 R F2 L2 D2 B2
i002: U' D2 B R B' R2 B D B2 U F L2 B2 U' F2 D R2 U2 D' R2
i003: R' L2 F U' B D2 U B D' L' U' R' U2 F U2 F R2 F' B2
i004: L B' R F' B R' D' U R2 B U2 L' R2 U2 R2 B2 U2 B' R2 B
i005: U2 F' L F D U L' U' F B2 R F U2 R2 U2 F2 D2 B2 R
i006: D2 R' U R2 B2 R2 U R B' R U' B' R2 B' D2 B2 U2 F2 U2
i007: D2 F L D' B2 R D2 F2 L2 F' R D U2 F D2 L2 F' B' D2 F2
i008: U2 F L2 U F2 R' U2 R2 F' D2 F' B' D2 L2 D2 L2 F2 U
i009: D' F2 U F B2 R' B' L F R2 B2 L U' B2 U2 B2 L2 U' D'
i010: R' L U2 L2 D B2 U2 L F' B' R' U R' D2 U2 L U2 R2
```

## License

MIT. See `LICENSE`.
