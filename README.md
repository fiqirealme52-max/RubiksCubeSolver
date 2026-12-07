# Rubik's Cube Solver

[![Rubik's Cube Solver](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/fiqirealme52-max/RubiksCubeSolver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/fiqirealme52-max/RubiksCubeSolver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Kociemba two-phase Rubik's Cube solver in a single `main.ts` (Node 22, stdlib only). Reads a 54-letter facelet string (Kociemba order U,R,F,D,L,B) from `<input>/<id>/cube.txt`, writes the solution to `<output>/<id>/solution.txt`.

- Cubie model (cp/co/ep/eo), phase-1 coordinates (twist/flip/slice) and phase-2 coordinates (corner perm / U-D edge perm / slice-edge perm), BFS pruning tables built by applying moves to representative cubes.
- Search tries phase-1 depths from the lower bound up, collects up to 1,000 G1 states per depth, ranks them by d1 + h2, and runs phase-2 IDA* on the top 50 — it keeps searching for shorter solutions instead of stopping at the first one under 22 moves.
- Practice score 611,912 / 1,000,000 (10/10 answered), beating the house two-phase baseline (585,405). Total wall time ~8 s for 10 cubes (60 s budget). Deterministic: fixed 20M-node budget per cube, no clock, no randomness — two runs are byte-identical.

Built for the make.fun Rubik's Cube Solver bounty.
