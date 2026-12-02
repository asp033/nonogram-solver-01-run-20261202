# Nonogram Solver — exact line DP, probing and search

[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/asp033/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/asp033/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

An entry for the [make.fun](https://make.fun) competition
[nonogram-solver-01-run-20261202](https://make.fun/bounty/nonogram-solver-01-run-20261202):
**"Build the best nonogram solver."**

`main.ts` (plain JavaScript, Node 22, no dependencies, nothing installed)
answers a whole set of 10 nonogram puzzles in one run: it reads
`/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt` for each,
one line per row, `#` filled and `.` empty.

## Method

- **Exact line solving.** Each row and column is solved by a forward/backward
  placement DP that counts consistent placements and fixes every cell all
  placements agree on. Rows and columns iterate to a fixed point, re-solving
  only dirty lines.
- **Probing.** Unknown cells are tried both ways on copies propagated from
  just that cell's row and column; a value that contradicts is ruled out,
  and cells both trials agree on are kept. Probing runs at the root and,
  lightly, at every search node.
- **Search.** Depth-first search with incremental propagation. It branches on
  whole-line placements when a line is nearly pinned (few placements), and
  otherwise on the most balanced cell of the most constrained line.
- **Budgets, not clocks.** Every budget is counted in work units (line solves
  and search nodes) by puzzle size, so two runs write identical bytes. No
  `eval`, no randomness, no clock. A puzzle that exhausts its budget still
  gets a well-formed grid (forced cells kept, the rest filled by the
  majority of its row's placements), so every instance is answered.

## Local grading (kit, practice set)

```
node cli/makefun.mjs grade-local --kit . --bot <repository> --driver process
```

Practice score **600,000 / 1,000,000** (6 of 10 instances solved: i001–i006;
the four 60–70 puzzles stay unsolved within their work budgets), whole-set
wall time about 14 s on this machine, far inside the 60 s budget. The run is
deterministic: two executions write the same bytes (verified).
