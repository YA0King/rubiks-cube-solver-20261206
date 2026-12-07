// Rubik's Cube solver: original Kociemba two-phase search (half-turn metric).
// Node 22, standard library only, no network, no wall clock, no randomness.
// Deterministic: every search limit is a fixed node count, never a time check.
//
// Coordinates
//   Phase 1: corner twist (3^7), edge flip (2^11), slice-edge choice (C(12,4)).
//   Phase 2: corner permutation (8!), UD-edge permutation (8!), slice permutation (4!).
// Pruning tables are built at runtime by BFS over the coordinate move tables:
//   phase 1: twist x flip, slice x twist, slice x flip (heuristic = max of the three)
//   phase 2: corner x slice-perm, UD-edge x slice-perm (heuristic = max of the two)
// Search: phase-1 depth d1 ascends from its lower bound to 12. For each d1, a
// depth-first search enumerates phase-1 solutions of exactly length d1; each one
// gets a shortest-phase-2 search (iterative deepening from its phase-2 lower
// bound), and the best total over all d1 wins. Searching short d1 first is what
// leaves room for a short phase 2; a dive straight to depth 12 would only ever
// find 21-move totals. A fallback (first phase-1 solution to depth 12, phase 2
// to depth 18) guarantees a solution.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const FACES = 'URFDLB';
const MOVE_NAMES = ['U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];

// The six quarter-turn face moves as cubie permutations + orientation changes.
// cp[i] = cubie now at corner position i, co[i] its twist there;
// ep[i] = edge now at edge position i, eo[i] its flip there.
// (Kociemba's move definitions: U R F D L B, clockwise as seen looking at the face.)
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Compose two move cubes: apply A, then B. (State S times move M obeys
// (S*M).cp[to] = S.cp[M.cp[to]], same shape for co/ep/eo.)
function multMove(A, B) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = B.cp[to]; cp[to] = A.cp[f]; co[to] = (A.co[f] + B.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = B.ep[to]; ep[to] = A.ep[f]; eo[to] = (A.eo[f] + B.eo[to]) % 2; }
  return { cp, co, ep, eo };
}

// All 18 moves: move m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
const MOVE = [];
for (let f = 0; f < 6; f++) {
  MOVE[f * 3] = BASIC[f];
  MOVE[f * 3 + 1] = multMove(MOVE[f * 3], BASIC[f]);
  MOVE[f * 3 + 2] = multMove(MOVE[f * 3 + 1], BASIC[f]);
}

// Phase-2 moves only: quarter turns of U/D and half turns of R/L/F/B.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// Facelet layout (Kociemba order U,R,F,D,L,B, 9 facelets each, row by row).
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function binom(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  if (k === 0) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// ---- facelet string -> cubie cube ----
export function parseFacelets(s) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---- coordinate encode / decode ----
function twistOf(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; }

// Slice coordinate: rank of the 4 slice-edge positions (values 8..11) among 12,
// combinatorial number system, solved state = 0.
function sliceOf(ep) {
  let p0 = -1; let p1 = -1; let p2 = -1; let p3 = -1;
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) {
      if (p0 < 0) p0 = i; else if (p1 < 0) p1 = i; else if (p2 < 0) p2 = i; else p3 = i;
    }
  }
  return binom(11 - p3, 1) + binom(11 - p2, 2) + binom(11 - p1, 3) + binom(11 - p0, 4);
}
function sliceDecode(idx, out) {
  let q3 = 3; while (binom(q3 + 1, 4) <= idx) q3++;
  idx -= binom(q3, 4);
  let q2 = 2; while (binom(q2 + 1, 3) <= idx) q2++;
  idx -= binom(q2, 3);
  let q1 = 1; while (binom(q1 + 1, 2) <= idx) q1++;
  idx -= binom(q1, 2);
  const q0 = idx;
  for (let i = 0; i < 12; i++) out[i] = false;
  out[11 - q0] = true; out[11 - q1] = true; out[11 - q2] = true; out[11 - q3] = true;
}

function permOf(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    idx += cnt * FACT[n - 1 - i];
  }
  return idx;
}
function permDecode(idx, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (idx / f) | 0;
    idx -= c * f;
    out[i] = avail.splice(c, 1)[0];
  }
}

// ---- move tables (built once, at runtime) ----
let TWIST_MOVE; let FLIP_MOVE; let SLICE_MOVE;
let CORNER_MOVE; let UD_MOVE; let SLICE_PERM_MOVE;
let TF_PRUN; let ST_PRUN; let SF_PRUN; let CS_PRUN; let ES_PRUN;
let tablesBuilt = false;

function buildMoveTables() {
  TWIST_MOVE = new Uint16Array(2187 * 18);
  {
    const co = new Array(8);
    for (let t = 0; t < 2187; t++) {
      let x = t; let sum = 0;
      for (let i = 0; i < 7; i++) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
      co[7] = (3 - (sum % 3)) % 3;
      for (let m = 0; m < 18; m++) {
        const M = MOVE[m];
        let nt = 0;
        for (let i = 6; i >= 0; i--) nt = nt * 3 + ((co[M.cp[i]] + M.co[i]) % 3);
        TWIST_MOVE[t * 18 + m] = nt;
      }
    }
  }
  FLIP_MOVE = new Uint16Array(2048 * 18);
  {
    const eo = new Array(12);
    for (let f = 0; f < 2048; f++) {
      let x = f; let sum = 0;
      for (let i = 0; i < 11; i++) { eo[i] = x % 2; sum += eo[i]; x = (x / 2) | 0; }
      eo[11] = sum % 2;
      for (let m = 0; m < 18; m++) {
        const M = MOVE[m];
        let nf = 0;
        for (let i = 10; i >= 0; i--) nf = nf * 2 + ((eo[M.ep[i]] + M.eo[i]) % 2);
        FLIP_MOVE[f * 18 + m] = nf;
      }
    }
  }
  SLICE_MOVE = new Uint16Array(495 * 18);
  {
    const isS = new Array(12);
    for (let s = 0; s < 495; s++) {
      sliceDecode(s, isS);
      for (let m = 0; m < 18; m++) {
        const M = MOVE[m];
        let p0 = -1; let p1 = -1; let p2 = -1; let p3 = -1;
        for (let to = 0; to < 12; to++) {
          if (isS[M.ep[to]]) {
            if (p0 < 0) p0 = to; else if (p1 < 0) p1 = to; else if (p2 < 0) p2 = to; else p3 = to;
          }
        }
        SLICE_MOVE[s * 18 + m] = binom(11 - p3, 1) + binom(11 - p2, 2) + binom(11 - p1, 3) + binom(11 - p0, 4);
      }
    }
  }
  CORNER_MOVE = new Uint16Array(40320 * 10);
  UD_MOVE = new Uint16Array(40320 * 10);
  {
    const cp = new Array(8); const np = new Array(8);
    for (let c = 0; c < 40320; c++) {
      permDecode(c, 8, cp);
      for (let mi = 0; mi < 10; mi++) {
        const M = MOVE[P2[mi]];
        for (let to = 0; to < 8; to++) np[to] = cp[M.cp[to]];
        CORNER_MOVE[c * 10 + mi] = permOf(np, 8);
        for (let to = 0; to < 8; to++) np[to] = cp[M.ep[to]];
        UD_MOVE[c * 10 + mi] = permOf(np, 8);
      }
    }
  }
  SLICE_PERM_MOVE = new Uint16Array(24 * 10);
  {
    const b = new Array(4); const np = new Array(4);
    for (let s = 0; s < 24; s++) {
      permDecode(s, 4, b);
      for (let mi = 0; mi < 10; mi++) {
        const M = MOVE[P2[mi]];
        for (let to = 0; to < 4; to++) np[to] = b[M.ep[8 + to] - 8];
        SLICE_PERM_MOVE[s * 10 + mi] = permOf(np, 4);
      }
    }
  }
}

// ---- pruning tables (BFS from solved, one per coordinate pair) ----
function bfsTF() {
  const N = 2187 * 2048;
  const tab = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  tab[0] = 0; q[0] = 0;
  let head = 0; let tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = tab[s] + 1;
    const tw = s >> 11; const fl = s & 2047;
    const tb = tw * 18; const fb = fl * 18;
    for (let m = 0; m < 18; m++) {
      const ns = TWIST_MOVE[tb + m] * 2048 + FLIP_MOVE[fb + m];
      if (tab[ns] < 0) { tab[ns] = d; q[tail++] = ns; }
    }
  }
  return tab;
}
function bfsST() {
  const N = 495 * 2187;
  const tab = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  tab[0] = 0; q[0] = 0;
  let head = 0; let tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = tab[s] + 1;
    const sl = (s / 2187) | 0; const tw = s % 2187;
    const sb = sl * 18; const tb = tw * 18;
    for (let m = 0; m < 18; m++) {
      const ns = SLICE_MOVE[sb + m] * 2187 + TWIST_MOVE[tb + m];
      if (tab[ns] < 0) { tab[ns] = d; q[tail++] = ns; }
    }
  }
  return tab;
}
function bfsSF() {
  const N = 495 * 2048;
  const tab = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  tab[0] = 0; q[0] = 0;
  let head = 0; let tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = tab[s] + 1;
    const sl = (s / 2048) | 0; const fl = s % 2048;
    const sb = sl * 18; const fb = fl * 18;
    for (let m = 0; m < 18; m++) {
      const ns = SLICE_MOVE[sb + m] * 2048 + FLIP_MOVE[fb + m];
      if (tab[ns] < 0) { tab[ns] = d; q[tail++] = ns; }
    }
  }
  return tab;
}
function bfsCS() {
  const N = 40320 * 24;
  const tab = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  tab[0] = 0; q[0] = 0;
  let head = 0; let tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = tab[s] + 1;
    const cp = (s / 24) | 0; const sp = s % 24;
    const cb = cp * 10; const sb = sp * 10;
    for (let mi = 0; mi < 10; mi++) {
      const ns = CORNER_MOVE[cb + mi] * 24 + SLICE_PERM_MOVE[sb + mi];
      if (tab[ns] < 0) { tab[ns] = d; q[tail++] = ns; }
    }
  }
  return tab;
}
function bfsES() {
  const N = 40320 * 24;
  const tab = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  tab[0] = 0; q[0] = 0;
  let head = 0; let tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = tab[s] + 1;
    const ep = (s / 24) | 0; const sp = s % 24;
    const eb = ep * 10; const sb = sp * 10;
    for (let mi = 0; mi < 10; mi++) {
      const ns = UD_MOVE[eb + mi] * 24 + SLICE_PERM_MOVE[sb + mi];
      if (tab[ns] < 0) { tab[ns] = d; q[tail++] = ns; }
    }
  }
  return tab;
}

export function buildTables() {
  if (tablesBuilt) return;
  buildMoveTables();
  TF_PRUN = bfsTF();
  ST_PRUN = bfsST();
  SF_PRUN = bfsSF();
  CS_PRUN = bfsCS();
  ES_PRUN = bfsES();
  tablesBuilt = true;
}

// Self-check for tests: pruning tables fully reached, and U^4 = identity per coordinate.
export function selfCheck() {
  buildTables();
  for (const t of [TF_PRUN, ST_PRUN, SF_PRUN, CS_PRUN, ES_PRUN]) {
    for (let i = 0; i < t.length; i++) if (t[i] < 0) return 'unreached state in pruning table';
  }
  for (let t = 0; t < 2187; t++) {
    let x = t;
    for (let k = 0; k < 4; k++) x = TWIST_MOVE[x * 18 + 0];
    if (x !== t) return 'twist U^4 != identity';
  }
  for (let f = 0; f < 2048; f++) {
    let x = f;
    for (let k = 0; k < 4; k++) x = FLIP_MOVE[x * 18 + 0];
    if (x !== f) return 'flip U^4 != identity';
  }
  for (let s = 0; s < 495; s++) {
    let x = s;
    for (let k = 0; k < 4; k++) x = SLICE_MOVE[x * 18 + 0];
    if (x !== s) return 'slice U^4 != identity';
  }
  return 'ok';
}

// ---- heuristics ----
function h1(tw, fl, sl) {
  const a = TF_PRUN[tw * 2048 + fl];
  const b = ST_PRUN[sl * 2187 + tw];
  const c = SF_PRUN[sl * 2048 + fl];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}
function h2(c, e, s) {
  const a = CS_PRUN[c * 24 + s];
  const b = ES_PRUN[e * 24 + s];
  return a > b ? a : b;
}

// ---- search state (per solve call) ----
let nodes1 = 0; let nodes2 = 0;
let cap1 = 0; let cap2global = 20000000; let cap2sol = 120000; let cap2lim = 15000;
let abort1 = false; let p2GlobalAbort = false; let p2SolAbort = false;
let p2Start = 0; let p2LimStart = 0;
let bestTotal = Infinity; let bestSol = null;
let fallbackMode = false;
export const STATS = { perD1: [], p2tried: 0, p2globalAbort: false, fallbackUsed: false };
let initCube = null;
const path1 = new Array(12);
const path2 = new Array(21);

function applyMoveTo(cp, co, ep, eo, M) {
  const ncp = new Array(8); const nco = new Array(8);
  const nep = new Array(12); const neo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = M.cp[to]; ncp[to] = cp[f]; nco[to] = (co[f] + M.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = M.ep[to]; nep[to] = ep[f]; neo[to] = (eo[f] + M.eo[to]) % 2; }
  for (let i = 0; i < 8; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
  for (let i = 0; i < 12; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
}

function dfs2(depth, maxD, c, e, s, prevFace, d1) {
  if (p2SolAbort || p2GlobalAbort) return false;
  if (++nodes2 > cap2global) { p2GlobalAbort = true; return false; }
  if (nodes2 - p2LimStart > cap2lim || nodes2 - p2Start > cap2sol) { p2SolAbort = true; return false; }
  const h = h2(c, e, s);
  if (depth + h > maxD) return false;
  if (h === 0) {
    const total = d1 + depth;
    if (total < bestTotal) { bestTotal = total; bestSol = path1.slice(0, d1).concat(path2.slice(0, depth)); }
    return true;
  }
  if (depth === maxD) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2[mi];
    const f = (m / 3) | 0;
    // Same face twice, or the forbidden direction of a commuting opposite
    // pair (U/D, R/L, F/B commute, so e.g. D-after-U is never needed: the
    // same state is reached by U-after-D, explored in another branch).
    // (prevFace >= 0 guard: at depth 0 prevFace is -1, and -1 + 3 = 2 would
    // wrongly forbid every F move as a first move.)
    if (f === prevFace || (prevFace >= 0 && f === prevFace + 3)) continue;
    path2[depth] = m;
    if (dfs2(depth + 1, maxD, CORNER_MOVE[c * 10 + mi], UD_MOVE[e * 10 + mi], SLICE_PERM_MOVE[s * 10 + mi], f, d1)) return true;
    if (p2SolAbort || p2GlobalAbort) return false;
  }
  return false;
}

// Try to complete a phase-1 solution of length d1 with the shortest phase 2.
// Returns true when the global phase-2 budget is gone (stop the whole solve).
function tryPhase2(d1) {
  const cp = initCube.cp.slice(); const co = initCube.co.slice();
  const ep = initCube.ep.slice(); const eo = initCube.eo.slice();
  for (let i = 0; i < d1; i++) applyMoveTo(cp, co, ep, eo, MOVE[path1[i]]);
  const c = permOf(cp, 8);
  const e = permOf(ep.slice(0, 8), 8);
  const sp = permOf(ep.slice(8, 12).map((v) => v - 8), 4);
  const h = h2(c, e, sp);
  const maxTotal = bestTotal === Infinity ? 22 : bestTotal - 1;
  const limit = Math.min(18, maxTotal - d1);
  if (h > limit) return false;
  STATS.p2tried++;
  p2Start = nodes2; p2SolAbort = false;
  // Iterative deepening from the phase-2 lower bound: the first completion
  // found is the shortest for this phase-1 solution. Each limit gets only a
  // small node budget, so a solution whose short completion is hard to reach
  // is abandoned instead of burning the budget on failure proofs.
  for (let lim = h; lim <= limit; lim++) {
    p2LimStart = nodes2; p2SolAbort = false;
    if (dfs2(0, lim, c, e, sp, -1, d1)) return false;
    if (p2GlobalAbort) return true;
    if (p2SolAbort) return false;
  }
  return false;
}

// Enumerate phase-1 solutions of exactly length maxD (or, in fallback mode, of
// any length up to maxD, stopping at the first complete solution).
function dfs1(depth, maxD, tw, fl, sl, prevFace) {
  if (abort1) return false;
  if (++nodes1 > cap1) { abort1 = true; return false; }
  const h = h1(tw, fl, sl);
  if (depth + h > maxD) return false;
  if (h === 0 && (fallbackMode || depth === maxD)) {
    if (tryPhase2(depth)) { abort1 = true; return false; }
    if (fallbackMode && bestSol) { abort1 = true; return false; }
    // No solution at this depth or any deeper one can beat the best: every
    // total from here on is >= maxD, so stop once the best reaches maxD.
    if (bestTotal <= maxD) { abort1 = true; return false; }
  }
  if (depth === maxD) return false;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    // Same face twice, or the forbidden direction of a commuting opposite
    // pair (see dfs2): every state keeps a same-length canonical sequence.
    // (prevFace >= 0 guard: at depth 0 prevFace is -1, and -1 + 3 = 2 would
    // wrongly forbid every F move as a first move.)
    if (f === prevFace || (prevFace >= 0 && f === prevFace + 3)) continue;
    path1[depth] = m;
    if (dfs1(depth + 1, maxD, TWIST_MOVE[tw * 18 + m], FLIP_MOVE[fl * 18 + m], SLICE_MOVE[sl * 18 + m], f)) return true;
    if (abort1) return false;
  }
  return false;
}

// Phase-1 node budget per phase-1 depth d1 (index = d1).
const CAPS1 = [200000, 200000, 200000, 200000, 200000, 200000, 200000, 200000, 200000, 200000, 500000, 2000000, 30000000];

export function solveOne(facelets) {
  buildTables();
  initCube = parseFacelets(facelets);
  const tw0 = twistOf(initCube.co);
  const fl0 = flipOf(initCube.eo);
  const sl0 = sliceOf(initCube.ep);
  const h1v = h1(tw0, fl0, sl0);
  bestTotal = Infinity; bestSol = null;
  fallbackMode = false;
  nodes2 = 0; p2GlobalAbort = false;
  STATS.perD1 = []; STATS.p2tried = 0; STATS.p2globalAbort = false; STATS.fallbackUsed = false;
  for (let d1 = h1v; d1 <= 12; d1++) {
    if (bestTotal <= d1) break; // deeper phase 1 cannot beat the best total
    nodes1 = 0; cap1 = CAPS1[d1];
    abort1 = false;
    const n2before = nodes2; const triedBefore = STATS.p2tried;
    dfs1(0, d1, tw0, fl0, sl0, -1);
    STATS.perD1.push({ d1, nodes1, nodes2: nodes2 - n2before, tried: STATS.p2tried - triedBefore, best: bestTotal, capped: abort1 });
    if (p2GlobalAbort) break;
  }
  STATS.p2globalAbort = p2GlobalAbort;
  if (bestSol) return bestSol;
  // Fallback: first phase-1 solution to depth 12, phase 2 to depth 18.
  STATS.fallbackUsed = true;
  fallbackMode = true;
  nodes1 = 0; nodes2 = 0;
  cap1 = 20000000; cap2global = 20000000;
  abort1 = false; p2GlobalAbort = false;
  dfs1(0, 12, tw0, fl0, sl0, -1);
  if (bestSol) return bestSol;
  return [];
}

// Debug probe (also used by tests): phase-1 coordinates and heuristic of a cube.
export function probe(facelets) {
  buildTables();
  const c = parseFacelets(facelets);
  const tw = twistOf(c.co); const fl = flipOf(c.eo); const sl = sliceOf(c.ep);
  return { tw, fl, sl, h1: h1(tw, fl, sl), tf: TF_PRUN[tw * 2048 + fl], st: ST_PRUN[sl * 2187 + tw], sf: SF_PRUN[sl * 2048 + fl] };
}

export function solveString(facelets) {
  return solveOne(facelets).map((m) => MOVE_NAMES[m]).join(' ');
}

// ---- inverse-cube view (second search view; take the shorter of the two) ----
// Cubie cube -> facelet string. Centers are fixed: U,R,F,D,L,B.
function cubieToFacelets(cp, co, ep, eo) {
  const f = new Array(54);
  f[4] = 'U'; f[13] = 'R'; f[22] = 'F'; f[31] = 'D'; f[40] = 'L'; f[49] = 'B';
  for (let i = 0; i < 8; i++) {
    const j = cp[i], o = co[i];
    f[CORNER_FACELET[i][o]] = CORNER_COLOR[j][0];
    f[CORNER_FACELET[i][(o + 1) % 3]] = CORNER_COLOR[j][1];
    f[CORNER_FACELET[i][(o + 2) % 3]] = CORNER_COLOR[j][2];
  }
  for (let i = 0; i < 12; i++) {
    const j = ep[i], o = eo[i];
    f[EDGE_FACELET[i][o]] = EDGE_COLOR[j][0];
    f[EDGE_FACELET[i][1 - o]] = EDGE_COLOR[j][1];
  }
  return f.join('');
}

// Inverse cube: cpInv[cp[i]]=i, coInv[cp[i]]=(3-co[i])%3, epInv[ep[i]]=i, eoInv[ep[i]]=eo[i].
function inverseCube(facelets) {
  const c = parseFacelets(facelets);
  const cpI = new Array(8), coI = new Array(8), epI = new Array(12), eoI = new Array(12);
  for (let i = 0; i < 8; i++) { cpI[c.cp[i]] = i; coI[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { epI[c.ep[i]] = i; eoI[c.ep[i]] = c.eo[i]; }
  return cubieToFacelets(cpI, coI, epI, eoI);
}

// Invert a solution: reverse order, invert each move (quarter <-> counter-quarter, half stays).
function invertSol(sol) {
  return sol.slice().reverse().map((m) => {
    const f = (m / 3) | 0, p = m % 3;
    return f * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
  });
}

// Exact replay check: apply move numbers to a cubie cube, return true iff solved.
// Uses the same MOVE tables as the search, so a passing check is an exact goal check.
function replaysSolved(facelets, sol) {
  const c = parseFacelets(facelets);
  const cp = c.cp.slice(), co = c.co.slice(), ep = c.ep.slice(), eo = c.eo.slice();
  for (const m of sol) {
    const M = MOVE[m];
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { const f = M.cp[to]; ncp[to] = cp[f]; nco[to] = (co[f] + M.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const f = M.ep[to]; nep[to] = ep[f]; neo[to] = (eo[f] + M.eo[to]) % 2; }
    for (let i = 0; i < 8; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
    for (let i = 0; i < 12; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
  }
  for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) return false;
  return true;
}

// Solve forward and via the inverse cube; keep the shorter solution that
// replays to solved on the original cube. Deterministic (fixed node budgets).
export function solveBoth(facelets) {
  const fwd = solveOne(facelets);
  let best = fwd;
  let bestOk = fwd.length > 0 && replaysSolved(facelets, fwd);
  if (fwd.length === 0) bestOk = replaysSolved(facelets, fwd);
  const invS = inverseCube(facelets);
  const invSol = solveOne(invS);
  const invMapped = invertSol(invSol);
  if (invMapped.length > 0 && replaysSolved(facelets, invMapped)) {
    if (!bestOk || invMapped.length < best.length) { best = invMapped; bestOk = true; }
  }
  if (bestOk) return best;
  return fwd;
}

// ---- entry point: $MAKEFUN_INPUT_DIR/<id>/cube.txt -> $MAKEFUN_OUTPUT_DIR/<id>/solution.txt ----
function runCli() {
  buildTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const sol = solveBoth(s);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), sol.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) runCli();
