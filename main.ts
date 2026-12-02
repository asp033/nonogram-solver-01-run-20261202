// Nonogram solver — an entry for make.fun nonogram-solver-01-run-20261202.
//
// Written from scratch for this competition. One run answers a whole set of
// 10 puzzles (i001..i010 under /input) and writes /output/<id>/solution.txt
// for each: one line per row, '#' filled, '.' empty.
//
// Method: exact line solving by forward/backward placement DP, iterated to a
// fixed point over rows and columns; when that stalls, probing (try each
// unknown cell both ways on the most constrained lines) and depth-first
// search branching on the most balanced cell of the line with the fewest
// placements. All budgets are counted in work units (line solves / search
// nodes), never wall-clock time, and every tie is broken by position, so two
// runs write identical bytes. No eval, no randomness, no clock.
//
//   MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override /input and /output
//   (the kit's starter uses the same two variables for local runs).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Work budgets. A "unit" is one exact line solve. The whole set must finish
// inside the 60 s wall budget on 1 CPU; these caps keep the slowest run far
// below it while still giving the medium puzzles room to search. Budgets are
// counted in work units, never wall-clock time, so two runs write the same
// bytes. NODE_PROBE_CELLS caps the cells probed at each search node.
const NODE_PROBE_CELLS = 32;
const MAX_PLACEMENTS = 1e9; // cap when counting placements, to stay exact

/** Parse puzzle.txt: "W H", then H row clues, then W column clues. */
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

/**
 * Analyse one line exactly against its clue.
 * cells: Int8Array of UNKNOWN/FILLED/EMPTY, length L.
 * Returns null on contradiction, else { forced, fillWays, totalWays }:
 *   forced[c] is FILLED when every consistent placement fills c, EMPTY when
 *   every consistent placement leaves c empty, UNKNOWN when both occur.
 *   fillWays[c] / totalWays is the share of consistent placements filling c.
 *
 * Two dynamic programs run over the line. fwd[j][i] counts the ways to place
 * the first j blocks inside the prefix [0, i); bwd[j][i] counts the ways to
 * place blocks j..k-1 inside the suffix [i, L). A cell can be empty when some
 * split point j leaves it between the two halves; it can be filled when some
 * block j placed over it fits on both sides. Prefix sums of known FILLED /
 * EMPTY cells make the "no filled here" / "no empty here" tests O(1).
 * When needWays is false only the forced cells are computed (the fill-share
 * loop exits at the first fitting placement), which is what propagation
 * needs; branching asks for the shares with needWays true.
 */
function analyzeLine(cells, clue, needWays) {
  const L = cells.length;
  const k = clue.length;
  const filledBefore = new Int32Array(L + 1);
  const emptyBefore = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) {
    filledBefore[i + 1] = filledBefore[i] + (cells[i] === FILLED ? 1 : 0);
    emptyBefore[i + 1] = emptyBefore[i] + (cells[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;

  // fwd[j][i]: ways to place blocks 0..j-1 in [0, i).
  const W1 = L + 1;
  const fwd = new Float64Array((k + 1) * W1);
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ways = 0;
      if (cells[i - 1] !== FILLED) ways += fwd[base + i - 1];
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) {
          if (fwd[s] > 0) ways += fwd[s];
        } else if (s >= 1 && cells[s - 1] !== FILLED && fwd[prev + s - 1] > 0) {
          ways += fwd[prev + s - 1];
        }
      }
      fwd[base + i] = ways > MAX_PLACEMENTS ? MAX_PLACEMENTS : ways;
    }
  }
  const totalWays = fwd[k * W1 + L];
  if (totalWays === 0) return null;

  // bwd[j][i]: ways to place blocks j..k-1 in [i, L).
  const bwd = new Float64Array((k + 1) * W1);
  for (let i = 0; i <= L; i++) bwd[k * W1 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W1;
    const next = (j + 1) * W1;
    for (let i = L - 1; i >= 0; i--) {
      let ways = 0;
      if (cells[i] !== FILLED) ways += bwd[base + i + 1];
      const e = i + len;
      if (e <= L && noEmpty(i, e)) {
        if (j === k - 1) {
          if (bwd[k * W1 + e] > 0) ways += bwd[k * W1 + e];
        } else if (e < L && cells[e] !== FILLED && bwd[next + e + 1] > 0) {
          ways += bwd[next + e + 1];
        }
      }
      bwd[base + i] = ways > MAX_PLACEMENTS ? MAX_PLACEMENTS : ways;
    }
  }

  const forced = new Int8Array(L);
  const fillWays = new Float64Array(L);
  for (let c = 0; c < L; c++) {
    if (cells[c] === FILLED) {
      forced[c] = FILLED;
      continue;
    }
    if (cells[c] === EMPTY) {
      forced[c] = EMPTY;
      continue;
    }
    // Can c stay empty? Some split j with the first j blocks before c and
    // the rest after c.
    let canEmpty = false;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] > 0 && bwd[j * W1 + c + 1] > 0) {
        canEmpty = true;
        break;
      }
    }
    // Can c be filled? Some block j placed over c fits on both sides.
    let ways = 0;
    let canFill = false;
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      for (let s = c - len + 1; s <= c; s++) {
        if (s < 0 || s + len > L) continue;
        if (!noEmpty(s, s + len)) continue;
        let left;
        if (j === 0) left = fwd[s] > 0 ? 1 : 0;
        else if (s >= 1 && cells[s - 1] !== FILLED) left = fwd[j * W1 + s - 1];
        else continue;
        if (left === 0) continue;
        const e = s + len;
        let right;
        if (j === k - 1) right = bwd[k * W1 + e] > 0 ? 1 : 0;
        else if (e < L && cells[e] !== FILLED) right = bwd[(j + 1) * W1 + e + 1];
        else continue;
        if (right === 0) continue;
        canFill = true;
        if (!needWays) break;
        ways += left * right;
        if (ways > MAX_PLACEMENTS) ways = MAX_PLACEMENTS;
      }
      if (canFill && !needWays) break;
    }
    fillWays[c] = ways;
    if (!canFill && !canEmpty) return null;
    forced[c] = canFill && !canEmpty ? FILLED : !canFill && canEmpty ? EMPTY : UNKNOWN;
  }
  return { forced, fillWays, totalWays };
}

/**
 * Line solving to a fixed point. grid is changed in place; work counts the
 * line solves spent and stops the pass at the budget with 'stuck'. Only
 * dirty lines are re-solved, so a single changed cell re-solves just its row
 * and column at first, then whatever those change. Returns 'solved' when no
 * cell is unknown and every line still fits, 'stuck' when a full pass moves
 * nothing, 'contradiction' when some line has no consistent placement.
 */
function propagate(puzzle, grid, budget, state) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = state.rowDirty;
  const colDirty = state.colDirty;
  const rowBuf = state.rowBuf;
  const rowOut = new Int8Array(W);
  const colBuf = state.colBuf;
  const colOut = new Int8Array(H);
  for (;;) {
    let moved = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++state.work > budget) return 'stuck';
      const a = analyzeLine(rowBuf, rows[y], false);
      if (a === null) return 'contradiction';
      for (let x = 0; x < W; x++) {
        rowOut[x] = a.forced[x] === UNKNOWN ? rowBuf[x] : a.forced[x];
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          moved = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++state.work > budget) return 'stuck';
      const a = analyzeLine(colBuf, cols[x], false);
      if (a === null) return 'contradiction';
      for (let y = 0; y < H; y++) {
        colOut[y] = a.forced[y] === UNKNOWN ? colBuf[y] : a.forced[y];
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(puzzle, grid) ? 'solved' : 'contradiction';
}

/** Fresh propagation state: every line dirty, zero work spent. */
function freshState(puzzle) {
  return {
    work: 0,
    rowDirty: new Uint8Array(puzzle.height).fill(1),
    colDirty: new Uint8Array(puzzle.width).fill(1),
    rowBuf: new Int8Array(puzzle.width),
    colBuf: new Int8Array(puzzle.height),
  };
}

/** Dirty flags for a single changed cell (its row and column only). */
function singleCellState(puzzle, cell) {
  const s = freshState(puzzle);
  s.rowDirty.fill(0);
  s.colDirty.fill(0);
  s.rowDirty[(cell / puzzle.width) | 0] = 1;
  s.colDirty[cell % puzzle.width] = 1;
  return s;
}

/** Dirty flags for one changed line: the line itself and every crossing line. */
function lineState(puzzle, isRow, index) {
  const s = freshState(puzzle);
  s.rowDirty.fill(0);
  s.colDirty.fill(0);
  if (isRow) {
    s.rowDirty[index] = 1;
    s.colDirty.fill(1);
  } else {
    s.colDirty[index] = 1;
    s.rowDirty.fill(1);
  }
  return s;
}

/** Whether a fully assigned grid satisfies every clue. */
function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const clueOf = (cells) => {
    const out = [];
    let run = 0;
    for (const c of cells) {
      if (c === FILLED) run++;
      else if (run > 0) {
        out.push(run);
        run = 0;
      }
    }
    if (run > 0) out.push(run);
    return out;
  };
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) {
    if (!same(clueOf(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    const col = new Int8Array(H);
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
    if (!same(clueOf(col), cols[x])) return false;
  }
  return true;
}

/**
 * Probing: with the grid propagated to a fixed point, try unknown cells both
 * ways (on copies, propagated from just that cell's row and column). A value
 * that contradicts is ruled out, so the cell takes the other value; cells
 * both trials agree on are set too. Passes repeat while they move something.
 * ctx.workLeft bounds all the line solves spent, here and in the search, so
 * the whole puzzle stays inside one work budget; maxCells caps the cells
 * tried in one pass (all of them when it is large). Cells are tried in
 * row-major order, so the result is deterministic. skipInitial skips the
 * opening propagation when the caller already propagated this grid.
 */
function probe(puzzle, grid, ctx, maxCells, skipInitial) {
  if (!skipInitial) {
    const shared = freshState(puzzle);
    const status = propagate(puzzle, grid, ctx.workLeft, shared);
    ctx.workLeft = Math.max(0, ctx.workLeft - shared.work);
    if (status !== 'stuck' || ctx.workLeft <= 0) return status;
  }
  for (let pass = 0; pass < 20 && ctx.workLeft > 0; pass++) {
    let moved = false;
    let tried = 0;
    for (let cell = 0; cell < grid.length && ctx.workLeft > 0 && tried < maxCells; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      tried++;
      const trials = [];
      let solvedGrid = null;
      let contradictionCount = 0;
      for (const v of [FILLED, EMPTY]) {
        const g = grid.slice();
        g[cell] = v;
        const st = singleCellState(puzzle, cell);
        const s = propagate(puzzle, g, ctx.workLeft, st);
        ctx.workLeft = Math.max(0, ctx.workLeft - st.work);
        trials.push({ grid: g, status: s });
        if (s === 'contradiction') contradictionCount++;
        else if (s === 'solved') solvedGrid = g;
      }
      if (solvedGrid !== null) {
        // One trial reached a full solution: any grid satisfying every
        // clue counts, so take it whatever the other trial did.
        grid.set(solvedGrid);
        return 'solved';
      }
      if (contradictionCount === 2) return 'contradiction';
      if (trials[0].status === 'contradiction') {
        grid.set(trials[1].grid);
        moved = true;
      } else if (trials[1].status === 'contradiction') {
        grid.set(trials[0].grid);
        moved = true;
      } else {
        // Both trials stay possible: keep what they agree on.
        let changed = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && trials[0].grid[i] !== UNKNOWN && trials[0].grid[i] === trials[1].grid[i]) {
            grid[i] = trials[0].grid[i];
            changed = true;
          }
        }
        if (changed) {
          const st = freshState(puzzle);
          const s = propagate(puzzle, grid, ctx.workLeft, st);
          ctx.workLeft = Math.max(0, ctx.workLeft - st.work);
          if (s !== 'stuck') return s;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  return 'stuck';
}

/**
 * Pick the branch cell: the unknown cell of the line (row or column) with
 * the fewest unknown cells; inside that line, the cell whose fill share is
 * closest to a half, so the branch splits the placement count most evenly.
 * Only the tied-most-constrained lines are analysed exactly; the scan for
 * them just counts unknown cells. Returns { cell, fillFirst }.
 */
function pickBranch(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  // Cheap scan: the smallest unknown count of any line, and which lines tie.
  let minUnknown = Infinity;
  const unknownOfRow = new Int32Array(H);
  const unknownOfCol = new Int32Array(W);
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) n++;
    unknownOfRow[y] = n;
    if (n > 0 && n < minUnknown) minUnknown = n;
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) n++;
    unknownOfCol[x] = n;
    if (n > 0 && n < minUnknown) minUnknown = n;
  }
  if (minUnknown === Infinity) return null;
  let best = null;
  const consider = (cells, clue, indexOf) => {
    const a = analyzeLine(cells, clue, true);
    if (a === null) return;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] !== UNKNOWN) continue;
      const share = a.totalWays > 0 ? a.fillWays[i] / a.totalWays : 0.5;
      const score = Math.abs(share - 0.5);
      if (best === null || score < best.score) {
        best = { cell: indexOf(i), fillFirst: share >= 0.5, score };
      }
    }
  };
  const rowBuf = new Int8Array(W);
  for (let y = 0; y < H; y++) {
    if (unknownOfRow[y] !== minUnknown) continue;
    for (let x = 0; x < W; x++) rowBuf[x] = grid[y * W + x];
    consider(rowBuf, rows[y], (i) => y * W + i);
  }
  const colBuf = new Int8Array(H);
  for (let x = 0; x < W; x++) {
    if (unknownOfCol[x] !== minUnknown) continue;
    for (let y = 0; y < H; y++) colBuf[y] = grid[y * W + x];
    consider(colBuf, cols[x], (i) => i * W + x);
  }
  return best;
}

/**
 * Enumerate the consistent placements of one line (blocks left to right),
 * stopping after `cap` placements. Each placement is a full assignment of
 * the line (FILLED inside blocks, EMPTY elsewhere). Returns { placements,
 * complete }: complete is false when the cap cut the enumeration short.
 */
function enumeratePlacements(cells, clue, cap) {
  const L = cells.length;
  const k = clue.length;
  const out = [];
  const line = new Int8Array(L).fill(EMPTY);
  const rec = (j, pos) => {
    if (out.length >= cap) return;
    if (j === k) {
      for (let i = pos; i < L; i++) if (cells[i] === FILLED) return;
      out.push(line.slice());
      return;
    }
    const len = clue[j];
    let rest = 0;
    for (let t = j + 1; t < k; t++) rest += clue[t] + 1;
    for (let s = pos; s + len + rest <= L; s++) {
      let ok = true;
      for (let i = pos; i < s; i++) {
        if (cells[i] === FILLED) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
      for (let i = s; i < s + len; i++) {
        if (cells[i] === EMPTY) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (j < k - 1 && cells[s + len] === FILLED) continue;
      for (let i = s; i < s + len; i++) line[i] = FILLED;
      rec(j + 1, s + len + 1);
      for (let i = s; i < s + len; i++) line[i] = EMPTY;
      if (out.length >= cap) return;
    }
  };
  rec(0, 0);
  return { placements: out, complete: out.length < cap };
}

const PLACEMENT_CAP = 96;

/**
 * Pick a placement branch: the line (row or column) with the fewest
 * consistent placements, when that count is small. Only lines whose
 * unknown count is near the minimum are analysed. Returns null when no
 * line has a small enumerable placement set (the caller falls back to a
 * single-cell branch).
 */
function pickPlacementBranch(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  let minUnknown = Infinity;
  const unknownOfRow = new Int32Array(H);
  const unknownOfCol = new Int32Array(W);
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) n++;
    unknownOfRow[y] = n;
    if (n > 0 && n < minUnknown) minUnknown = n;
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) n++;
    unknownOfCol[x] = n;
    if (n > 0 && n < minUnknown) minUnknown = n;
  }
  if (minUnknown === Infinity) return null;
  let best = null;
  let analysed = 0;
  const consider = (cells, clue, isRow, index) => {
    if (analysed >= 6) return;
    const a = analyzeLine(cells, clue, true);
    analysed++;
    if (a === null || a.totalWays <= 1 || a.totalWays > PLACEMENT_CAP) return;
    if (best !== null && a.totalWays >= best.totalWays) return;
    const { placements, complete } = enumeratePlacements(cells, clue, PLACEMENT_CAP + 1);
    if (!complete || placements.length <= 1) return;
    best = { isRow, index, placements, totalWays: placements.length };
  };
  const rowBuf = new Int8Array(W);
  for (let y = 0; y < H; y++) {
    if (unknownOfRow[y] !== minUnknown) continue;
    for (let x = 0; x < W; x++) rowBuf[x] = grid[y * W + x];
    consider(rowBuf, rows[y], true, y);
  }
  const colBuf = new Int8Array(H);
  for (let x = 0; x < W; x++) {
    if (unknownOfCol[x] !== minUnknown) continue;
    for (let y = 0; y < H; y++) colBuf[y] = grid[y * W + x];
    consider(colBuf, cols[x], false, x);
  }
  // A placement branch is only worth it when the line is nearly pinned:
  // branching over dozens of placements is no better than a single cell.
  if (best !== null && best.totalWays > 8) return null;
  return best;
}

/**
 * Depth-first search with propagation and probing at every node. ctx
 * carries the shared work budget (line solves left) and the node budget;
 * both bound the whole puzzle, so the run's cost never depends on the
 * clock. Propagation is incremental: the first call solves every line,
 * deeper calls only re-solve the lines the branch touched, because the
 * parent's grid was already propagated to a fixed point. Branching tries
 * whole-line placements first (one placement fixes an entire line); when
 * no line has a small placement set it branches on a single cell. Returns
 * 'solved' with grid holding a solution, 'contradiction' when the whole
 * tree is exhausted, or 'budget' when a budget ran out.
 */
function search(puzzle, grid, ctx, changed) {
  const st = changed === null
    ? freshState(puzzle)
    : changed.isRow !== undefined
      ? lineState(puzzle, changed.isRow, changed.index)
      : singleCellState(puzzle, changed.cell);
  const status = propagate(puzzle, grid, ctx.workLeft, st);
  ctx.workLeft = Math.max(0, ctx.workLeft - st.work);
  ctx.nodes++;
  if (status === 'solved') return 'solved';
  if (status === 'contradiction') return 'contradiction';
  if (ctx.nodes >= ctx.nodeBudget || ctx.workLeft <= 0) return 'budget';
  // Light probing at this node: a few cells of the most constrained lines.
  const probed = probe(puzzle, grid, ctx, NODE_PROBE_CELLS, true);
  if (probed === 'solved') return 'solved';
  if (probed === 'contradiction') return 'contradiction';
  if (ctx.nodes >= ctx.nodeBudget || ctx.workLeft <= 0) return 'budget';
  const placement = pickPlacementBranch(puzzle, grid);
  if (placement !== null) {
    const { width: W } = puzzle;
    for (const p of placement.placements) {
      const g = grid.slice();
      if (placement.isRow) {
        for (let x = 0; x < W; x++) g[placement.index * W + x] = p[x];
      } else {
        for (let y = 0; y < puzzle.height; y++) g[y * W + placement.index] = p[y];
      }
      const r = search(puzzle, g, ctx, { isRow: placement.isRow, index: placement.index });
      if (r === 'solved') {
        grid.set(g);
        return 'solved';
      }
      if (r === 'budget') return 'budget';
    }
    return 'contradiction';
  }
  const branch = pickBranch(puzzle, grid);
  if (branch === null) return verify(puzzle, grid) ? 'solved' : 'contradiction';
  const order = branch.fillFirst ? [FILLED, EMPTY] : [EMPTY, FILLED];
  for (const v of order) {
    const g = grid.slice();
    g[branch.cell] = v;
    const r = search(puzzle, g, ctx, { cell: branch.cell });
    if (r === 'solved') {
      grid.set(g);
      return 'solved';
    }
    if (r === 'budget') return 'budget';
  }
  return 'contradiction';
}

/**
 * Fallback grid when the search budget runs out: keep every forced cell and
 * fill each remaining unknown cell by the majority of its row's placements
 * (ties go empty). Always in the stated format, even when it misses clues.
 */
function fallbackGrid(puzzle, grid) {
  const { width: W, height: H, rows } = puzzle;
  const out = grid.slice();
  const rowBuf = new Int8Array(W);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) rowBuf[x] = grid[y * W + x];
    const a = analyzeLine(rowBuf, rows[y], true);
    for (let x = 0; x < W; x++) {
      if (out[y * W + x] !== UNKNOWN) continue;
      if (a !== null && a.totalWays > 0 && a.fillWays[x] * 2 > a.totalWays) out[y * W + x] = FILLED;
      else out[y * W + x] = EMPTY;
    }
  }
  return out;
}

/** Solve one puzzle; always returns a full grid in the stated format. */
function solvePuzzle(puzzle) {
  const grid = new Int8Array(puzzle.width * puzzle.height);
  const side = Math.max(puzzle.width, puzzle.height);
  // Total work budget (line solves) and node budget by size. Half the work
  // goes to probing at the root, the rest to the search with probing at
  // every node; small puzzles get room to finish, big ones a bounded share
  // so the whole set of 10 stays far inside the 60 s wall.
  const total = side <= 30 ? 150000 : side <= 50 ? 160000 : 60000;
  const nodeBudget = side <= 30 ? 6000 : side <= 50 ? 4000 : 1500;
  const rootShare = Math.floor(total * 0.7);
  const probeCtx = { workLeft: rootShare };
  const probed = probe(puzzle, grid, probeCtx, Infinity, false);
  if (probed === 'solved') return grid;
  if (probed === 'contradiction') return fallbackGrid(puzzle, grid);
  const ctx = { workLeft: total - (rootShare - probeCtx.workLeft), nodeBudget, nodes: 0 };
  const r = search(puzzle, grid, ctx, null);
  if (r === 'solved') return grid;
  return fallbackGrid(puzzle, grid);
}

function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir).sort();
  for (const id of ids) {
    const puzzle = parsePuzzle(readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8'));
    const grid = solvePuzzle(puzzle);
    const lines = [];
    for (let y = 0; y < puzzle.height; y++) {
      let row = '';
      for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
      lines.push(row);
    }
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), lines.join('\n') + '\n');
  }
}

main();
