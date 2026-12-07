# Rubik's Cube Solver — make.fun bounty

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/YA0King/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/YA0King/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

An original Kociemba two-phase Rubik's Cube solver in pure Node.js (standard
library only, no dependencies, no network), written for the make.fun bounty
**Build the best Rubik's Cube solver, 6 December 2026**
($150 over 50 places, deadline 2026-12-08 00:00 UTC).

## How it works

`main.ts` reads each `<input>/<id>/cube.txt` (a 54-letter facelet string,
Kociemba order U,R,F,D,L,B) and writes `<output>/<id>/solution.txt`
(space-separated moves in the half-turn metric).

- Cubie representation (corner permutation/orientation, edge
  permutation/orientation); move tables generated from the cube geometry.
- Phase 1 coordinates: corner twist (3^7), edge flip (2^11), slice-edge
  choice (C(12,4)); phase 2 coordinates: corner permutation (8!), UD-edge
  permutation (8!), slice permutation (4!). All pruning tables are built at
  runtime by BFS.
- Search: phase-1 depth ascends from its lower bound to 12; every phase-1
  solution of that depth gets a shortest phase-2 completion (iterative
  deepening), and the shortest total wins. Each cube is also solved via its
  inverse (invert the cube, solve, invert the solution back) and the shorter
  of the two solutions is kept. A fallback guarantees a solution.
- Deterministic: every search limit is a fixed node count, never the wall
  clock; two runs produce byte-identical outputs.

## Results (practice set, kit scorer)

- Score **702,992** (mean 703.0 points per cube), 10/10 solved, 10/10 passed.
- Move counts: 19, 20, 20, 20, 19, 20, 20, 18, 19, 16 (average 19.0).
- House baseline (two-phase 1.0.0, first solution ≤ 22 moves): 585,405.
- Runtime: ~18 s for the whole set of 10 cubes on this machine (limit 60 s).

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Repository

GitHub: https://github.com/YA0King/rubiks-cube-solver-20261206

Competition: https://make.fun/bounty/rubiks-cube-solver-01-run-20261206
