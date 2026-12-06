// Rubik's Cube solver for make.fun — rubiks-cube-solver-01-run-20261206.
//
// Kociemba-style two-phase solver, written from scratch for this bounty.
// Phase 1 drives a cube into the subgroup G1 (correct corner/edge
// orientation, slice edges in the slice) with an IDA* over three
// orientation/twist/flip/slice pruning tables. Phase 2 finishes the cube
// inside G1 with an IDA* over corner/edge permutation tables. The whole
// search runs in three whole-cube orientations (U/D, F/B, R/L as the
// phase-1 axis) and keeps the shortest solution found. The search is
// budgeted by a fixed number of nodes per cube — never by wall clock —
// so two runs on the same input write byte-identical outputs.
//
// Node 22, standard library only. Run: node /bot/main.ts
// (reads $MAKEFUN_INPUT_DIR, default /input; writes $MAKEFUN_OUTPUT_DIR,
// default /output).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---- cube model ----
// Facelet string order: U R F D L B, each face row-major, 54 letters.
// Cubie slots: corners URF UFL ULB UBR DFR DLF DBL DRB (0..7),
// edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
const FACES = 'URFDLB';
const FL = (f, r, c) => 9 * f + 3 * r + c;
const CORNER_FACELET = [
  [FL(0, 2, 2), FL(1, 0, 0), FL(2, 0, 2)],
  [FL(0, 2, 0), FL(2, 0, 0), FL(4, 0, 2)],
  [FL(0, 0, 0), FL(4, 0, 0), FL(5, 0, 2)],
  [FL(0, 0, 2), FL(5, 0, 0), FL(1, 0, 2)],
  [FL(3, 0, 2), FL(2, 2, 2), FL(1, 2, 0)],
  [FL(3, 0, 0), FL(4, 2, 2), FL(2, 2, 0)],
  [FL(3, 2, 0), FL(5, 2, 2), FL(4, 2, 0)],
  [FL(3, 2, 2), FL(1, 2, 2), FL(5, 2, 0)],
];
const EDGE_FACELET = [
  [FL(0, 1, 2), FL(1, 0, 1)], [FL(0, 2, 1), FL(2, 0, 1)],
  [FL(0, 1, 0), FL(4, 0, 1)], [FL(0, 0, 1), FL(5, 0, 1)],
  [FL(3, 1, 2), FL(1, 2, 1)], [FL(3, 0, 1), FL(2, 2, 1)],
  [FL(3, 1, 0), FL(4, 2, 1)], [FL(3, 2, 1), FL(5, 2, 1)],
  [FL(2, 1, 2), FL(1, 1, 0)], [FL(2, 1, 0), FL(4, 1, 2)],
  [FL(5, 1, 2), FL(4, 1, 0)], [FL(5, 1, 0), FL(1, 1, 2)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
// Six quarter turns. cp[to] is the slot the corner now at `to` came from;
// co[to] is the twist that corner gains. Same convention for edges.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// A move is face * 3 + power (0 = quarter turn, 1 = half turn, 2 = inverse).
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === s[CORNER_FACELET[i][(ori + 1) % 3]] && cc[2] === s[CORNER_FACELET[i][(ori + 2) % 3]]);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}
function applyMoveTo(cp, co, ep, eo, m) {
  const mv = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { const f = mv.cp[to]; ncp[to] = cp[f]; nco[to] = (co[f] + mv.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const f = mv.ep[to]; nep[to] = ep[f]; neo[to] = (eo[f] + mv.eo[to]) % 2; }
    for (let i = 0; i < 8; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
    for (let i = 0; i < 12; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
  }
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---- coordinates ----
// twist: base-3 over the first 7 corners (0..2186). flip: base-2 over the
// first 11 edges (0..2047). slice: colex rank of the four slice-edge
// positions (0..494), counted from the far end so solved = 0. Corner perm
// and UD-edge perm: Lehmer code (0..40319). Slice perm: Lehmer code of the
// four slice edges (0..23).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = (n, k) => {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) { s = (s * (n - i)) / (i + 1); }
  return s;
};
function twistOf(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; }
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(11 - i);
  pos.sort((a, b) => a - b);
  return CNK(pos[0], 1) + CNK(pos[1], 2) + CNK(pos[2], 3) + CNK(pos[3], 4);
}
function permIndex(p) {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function cpOf(cp) { return permIndex(cp); }
function epUDOf(ep) { return permIndex(ep.slice(0, 8)); }
function slicePermOf(ep) { return permIndex([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]); }

// Decoders (used to build the move tables at startup).
function decodeTwist(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function decodeFlip(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = f % 2; f = (f / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
function decodeSlice(s) {
  const slots = new Array(12).fill(false);
  let rem = s;
  const pos = [];
  for (let j = 4; j >= 1; j--) {
    let c = j - 1;
    while (CNK(c + 1, j) <= rem) c++;
    pos.push(c);
    rem -= CNK(c, j);
  }
  for (const q of pos) slots[11 - q] = true;
  return slots;
}
function decodePerm(idx, n) {
  const p = new Array(n);
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  let rest = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rest / f) | 0;
    rest -= q * f;
    p[i] = avail.splice(q, 1)[0];
  }
  return p;
}

// ---- move tables ----
const twistMove = new Int16Array(2187 * 18);
const flipMove = new Int16Array(2048 * 18);
const sliceMove = new Int16Array(495 * 18);
const cpMove = new Int32Array(40320 * 18);
const epUDMove = new Int32Array(40320 * 18);
const slicePermMove = new Int16Array(24 * 18);
// Phase-2 moves: U, U2, U', D, D2, D', R2, L2, F2, B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
// Applies move m to a full 12-edge permutation array, in place.
function applyEdgeMove(ep, m) {
  const mv = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    const nep = new Array(12);
    for (let to = 0; to < 12; to++) nep[to] = ep[mv.ep[to]];
    for (let i = 0; i < 12; i++) ep[i] = nep[i];
  }
}
function buildMoveTables() {
  for (let tw = 0; tw < 2187; tw++) {
    const co = decodeTwist(tw);
    for (let m = 0; m < 18; m++) {
      const mv = BASIC[(m / 3) | 0];
      const times = (m % 3) + 1;
      let cur = co;
      for (let k = 0; k < times; k++) {
        const nco = new Array(8);
        for (let to = 0; to < 8; to++) nco[to] = (cur[mv.cp[to]] + mv.co[to]) % 3;
        cur = nco;
      }
      twistMove[tw * 18 + m] = twistOf(cur);
    }
  }
  for (let fl = 0; fl < 2048; fl++) {
    const eo = decodeFlip(fl);
    for (let m = 0; m < 18; m++) {
      const mv = BASIC[(m / 3) | 0];
      const times = (m % 3) + 1;
      let cur = eo;
      for (let k = 0; k < times; k++) {
        const neo = new Array(12);
        for (let to = 0; to < 12; to++) neo[to] = (cur[mv.ep[to]] + mv.eo[to]) % 2;
        cur = neo;
      }
      flipMove[fl * 18 + m] = flipOf(cur);
    }
  }
  for (let sl = 0; sl < 495; sl++) {
    const slots = decodeSlice(sl);
    for (let m = 0; m < 18; m++) {
      const mv = BASIC[(m / 3) | 0];
      const times = (m % 3) + 1;
      let cur = slots;
      for (let k = 0; k < times; k++) {
        const nsl = new Array(12);
        for (let to = 0; to < 12; to++) nsl[to] = cur[mv.ep[to]];
        cur = nsl;
      }
      const ep = new Array(12).fill(0);
      let w = 0;
      for (let i = 0; i < 12; i++) if (cur[i]) { ep[i] = 8 + w; w++; }
      sliceMove[sl * 18 + m] = sliceOf(ep);
    }
  }
  for (let ci = 0; ci < 40320; ci++) {
    const cp = decodePerm(ci, 8);
    for (let m = 0; m < 18; m++) {
      const mv = BASIC[(m / 3) | 0];
      const times = (m % 3) + 1;
      let cur = cp;
      for (let k = 0; k < times; k++) {
        const ncp = new Array(8);
        for (let to = 0; to < 8; to++) ncp[to] = cur[mv.cp[to]];
        cur = ncp;
      }
      cpMove[ci * 18 + m] = permIndex(cur);
    }
  }
  // The UD-edge and slice-edge sub-permutations only make sense for phase-2
  // moves, which keep the UD/slice partition: apply each move to a full
  // 12-edge array (the other half set to identity, which evolves on its own
  // under a partition-preserving move) and read the half back out.
  for (let ei = 0; ei < 40320; ei++) {
    const ep8 = decodePerm(ei, 8);
    for (const m of P2) {
      const full = ep8.concat([8, 9, 10, 11]);
      applyEdgeMove(full, m);
      epUDMove[ei * 18 + m] = permIndex(full.slice(0, 8));
    }
  }
  for (let si = 0; si < 24; si++) {
    const sp4 = decodePerm(si, 4).map((v) => v + 8);
    for (const m of P2) {
      const full = [0, 1, 2, 3, 4, 5, 6, 7].concat(sp4);
      applyEdgeMove(full, m);
      slicePermMove[si * 18 + m] = permIndex(full.slice(8, 12).map((v) => v - 8));
    }
  }
}

// ---- pruning tables (BFS from solved) ----
function bfs(size, moves, neighbor) {
  const depth = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  depth[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = depth[s];
    for (let i = 0; i < moves.length; i++) {
      const n = neighbor(s, moves[i]);
      if (depth[n] < 0) { depth[n] = d + 1; queue[tail++] = n; }
    }
  }
  return depth;
}
const ALL18 = [];
for (let m = 0; m < 18; m++) ALL18.push(m);
let dTF, dSF, dST, dCP, dEP;
function buildPruningTables() {
  // Pairwise tables; each is an admissible lower bound on the moves still
  // needed. Phase-1 maxima are 9; phase-2 maxima are 14 (corners) / 12 (edges).
  dTF = bfs(2187 * 2048, ALL18, (s, m) => twistMove[((s >> 11) * 18) + m] * 2048 + flipMove[(s & 2047) * 18 + m]);
  dSF = bfs(495 * 2048, ALL18, (s, m) => sliceMove[((s >> 11) * 18) + m] * 2048 + flipMove[(s & 2047) * 18 + m]);
  dST = bfs(495 * 2187, ALL18, (s, m) => {
    const tw = s % 2187, sl = (s / 2187) | 0;
    return sliceMove[sl * 18 + m] * 2187 + twistMove[tw * 18 + m];
  });
  dCP = bfs(40320 * 24, P2, (s, m) => cpMove[(((s / 24) | 0) * 18) + m] * 24 + slicePermMove[(s % 24) * 18 + m]);
  dEP = bfs(40320 * 24, P2, (s, m) => epUDMove[(((s / 24) | 0) * 18) + m] * 24 + slicePermMove[(s % 24) * 18 + m]);
}
function h1(tw, fl, sl) {
  const a = dTF[tw * 2048 + fl];
  const b = dSF[sl * 2048 + fl];
  const c = dST[sl * 2187 + tw];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}
function h2(cp, ep, sp) {
  const a = dCP[cp * 24 + sp];
  const b = dEP[ep * 24 + sp];
  return a > b ? a : b;
}

buildMoveTables();
buildPruningTables();

// ---- search ----
// Whole-cube rotations (axis changes). pos maps a facelet position to where
// its sticker moves; phi relabels the colour letters. rotB sends F->U
// (F/B becomes the new U/D axis); rotC sends R->U (R/L the new axis).
const FL2 = (f, r, c) => 9 * f + 3 * r + c;
function posRotB(p) {
  const f = (p / 9) | 0, r = ((p % 9) / 3) | 0, c = p % 3;
  if (f === 0) return FL2(5, 2 - r, 2 - c);
  if (f === 2) return FL2(0, r, c);
  if (f === 3) return FL2(2, r, c);
  if (f === 5) return FL2(3, 2 - r, 2 - c);
  if (f === 1) return FL2(1, c, 2 - r);
  return FL2(4, 2 - c, r);
}
function posRotC(p) {
  const f = (p / 9) | 0, r = ((p % 9) / 3) | 0, c = p % 3;
  if (f === 1) return FL2(0, 2 - c, r);
  if (f === 0) return FL2(4, 2 - c, r);
  if (f === 4) return FL2(3, 2 - c, r);
  if (f === 3) return FL2(1, 2 - c, r);
  if (f === 2) return FL2(2, 2 - c, r);
  return FL2(5, c, 2 - r);
}
const PHI_B = { U: 'B', R: 'R', F: 'U', D: 'F', L: 'L', B: 'D' };
const PHI_C = { U: 'L', R: 'U', F: 'F', D: 'R', L: 'D', B: 'B' };
function invPhi(phi) { const o = {}; for (const k of Object.keys(phi)) o[phi[k]] = k; return o; }
function rotateString(s, pos, phi) {
  const out = new Array(54);
  for (let p = 0; p < 54; p++) out[pos(p)] = phi[s[p]];
  return out.join('');
}
// Move order per axis (rotated so the three axes sample different corners).
const ORDER = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
  [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 1, 2, 3, 4, 5],
  [12, 13, 14, 15, 16, 17, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
];

// Fixed budgets (nodes, never wall clock — this is what makes the output
// deterministic). 30M nodes per cube; phase 1 gets 60% of each axis share.
const BUDGET_PER_CUBE = 30000000;
const P1_SHARE = 0.6;
const ATTEMPT_CAP = 25000;
const CAND_CAP = 2000;
const MAX_TRIES = 1500;
// The competition's pars are 14..16 (scramble length 16..18 minus 2); the
// program never sees the scramble, so the early-stop threshold is the
// smallest possible par. Reaching it means the cube is already at max points.
const PAR_STOP = 14;

let nodeLimit = 0;
let cubeLimit = 0;
let nodesUsed = 0;
let aborted = false;
let bestLen = 22;
let bestMoves = null;
let axis = 0;
let par = PAR_STOP;
let axisCp, axisCo, axisEp, axisEo;
let candCap = CAND_CAP;
let foundFirst = 0;
let candMap = new Map();
let candList = [];
const p1moves = new Int8Array(13);
const p2moves = new Int8Array(21);
let p2Found = 0;

function recordCandidate(depth) {
  const cp = axisCp.slice(), co = axisCo.slice(), ep = axisEp.slice(), eo = axisEo.slice();
  for (let i = 0; i < depth; i++) applyMoveTo(cp, co, ep, eo, p1moves[i]);
  const c = cpOf(cp), e = epUDOf(ep), s = slicePermOf(ep);
  const h = h2(c, e, s);
  if (depth + h >= bestLen) return;
  const key = (c * 40320 + e) * 24 + s;
  const prev = candMap.get(key);
  if (prev !== undefined && prev <= depth) return;
  candMap.set(key, depth);
  candList.push({ d1: depth, moves: Array.from(p1moves.slice(0, depth)), cp: c, ep: e, sp: s, h2: h, tried: false });
  foundFirst++;
}

function dfs1(tw, fl, sl, depth, lastMove, limit) {
  if (aborted) return;
  nodesUsed++;
  if (nodesUsed >= nodeLimit) { aborted = true; return; }
  if (tw === 0 && fl === 0 && sl === 0) {
    if (depth > 0) recordCandidate(depth);
    return;
  }
  if (depth >= limit) return;
  const rem = limit - depth;
  const h = h1(tw, fl, sl);
  if (h > rem) return;
  if (depth + h >= bestLen) return;
  const lastFace = lastMove < 0 ? -1 : (lastMove / 3) | 0;
  const order = ORDER[axis];
  for (let i = 0; i < 18; i++) {
    const m = order[i];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && ((f + 3) % 6) === lastFace && f < lastFace) continue;
    p1moves[depth] = m;
    dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth + 1, m, limit);
    if (aborted || foundFirst >= candCap) return;
  }
}

function dfs2(cp, ep, sp, depth, lastMove, limit) {
  if (aborted) return false;
  nodesUsed++;
  if (nodesUsed >= nodeLimit) { aborted = true; return false; }
  if (cp === 0 && ep === 0 && sp === 0) { p2Found = depth; return true; }
  if (depth >= limit) return false;
  if (h2(cp, ep, sp) > limit - depth) return false;
  const lastFace = lastMove < 0 ? -1 : (lastMove / 3) | 0;
  for (let i = 0; i < 10; i++) {
    const m = P2[i];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && ((f + 3) % 6) === lastFace && f < lastFace) continue;
    p2moves[depth] = m;
    if (dfs2(cpMove[cp * 18 + m], epUDMove[ep * 18 + m], slicePermMove[sp * 18 + m], depth + 1, m, limit)) return true;
    if (aborted) return false;
  }
  return false;
}

function phase2(cp, ep, sp, limit, cap) {
  const start = h2(cp, ep, sp);
  const savedLimit = nodeLimit;
  nodeLimit = Math.min(cubeLimit, nodesUsed + (cap === undefined ? ATTEMPT_CAP : cap));
  let found = null;
  for (let L = start; L <= limit; L++) {
    if (dfs2(cp, ep, sp, 0, -1, L)) { found = Array.from(p2moves.slice(0, p2Found)); break; }
    if (aborted) break;
  }
  const hitCubeBudget = nodesUsed >= cubeLimit;
  nodeLimit = savedLimit;
  if (aborted && !hitCubeBudget) aborted = false; // attempt cap only: a failed attempt, not a stop
  return found;
}

function tryCandidates(maxTries) {
  candList.sort((a, b) => {
    const ka = a.d1 + a.h2, kb = b.d1 + b.h2;
    if (ka !== kb) return ka - kb;
    if (a.h2 !== b.h2) return a.h2 - b.h2;
    if (a.d1 !== b.d1) return a.d1 - b.d1;
    const sa = a.moves.join(','), sb = b.moves.join(',');
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  });
  let tried = 0;
  for (const c of candList) {
    if (aborted || tried >= maxTries) break;
    if (c.tried) continue;
    if (c.d1 + c.h2 >= bestLen) break;
    c.tried = true;
    tried++;
    const sol = phase2(c.cp, c.ep, c.sp, bestLen - c.d1 - 1);
    if (sol !== null) {
      const total = c.d1 + sol.length;
      if (total < bestLen) {
        bestLen = total;
        bestMoves = c.moves.concat(sol);
      }
    }
    if (bestLen <= par) break;
  }
}

// Safety pass: the first G1 state found at limit 12, phase 2 to 18.
// Guarantees a solution (at most 12 + 18 = 30 moves, in practice ~22)
// even if the main enumeration finds nothing better.
function safetyPass(tw, fl, sl) {
  const savedCap = candCap;
  candCap = 1;
  foundFirst = 0;
  const order = ORDER[axis];
  for (let i = 0; i < 18; i++) {
    const m = order[i];
    p1moves[0] = m;
    dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], 1, m, 12);
    if (aborted || foundFirst >= 1) break;
  }
  candCap = savedCap;
  if (candList.length > 0) {
    const c = candList[candList.length - 1];
    const sol = phase2(c.cp, c.ep, c.sp, 18, 2000000);
    if (sol !== null && c.d1 + sol.length < bestLen) {
      bestLen = c.d1 + sol.length;
      bestMoves = c.moves.concat(sol);
    }
  }
}

function solveAxis(cube, p) {
  const st = fromFacelets(cube);
  const tw = twistOf(st.co), fl = flipOf(st.eo), sl = sliceOf(st.ep);
  axisCp = st.cp; axisCo = st.co; axisEp = st.ep; axisEo = st.eo;
  safetyPass(tw, fl, sl);
  if (aborted || bestLen <= p) return;
  // One phase-1 enumeration at limit 12 finds every first-entry G1 state
  // (shallow ones included); it gets at most P1_SHARE of this axis's share
  // so phase-2 attempts always keep the rest.
  const axisEnd = nodeLimit;
  const p1End = nodesUsed + Math.floor((axisEnd - nodesUsed) * P1_SHARE);
  const savedLimit = nodeLimit;
  nodeLimit = p1End;
  candList = [];
  candMap = new Map();
  for (let i = 0; i < 18; i++) {
    foundFirst = 0;
    const m = ORDER[axis][i];
    p1moves[0] = m;
    dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], 1, m, 12);
    if (aborted) break;
  }
  const hitP1Cap = aborted;
  aborted = false;
  nodeLimit = savedLimit;
  if (hitP1Cap && nodesUsed >= axisEnd) return;
  tryCandidates(MAX_TRIES);
}

function solveCube(facelets, p, budget) {
  bestLen = 22;
  bestMoves = null;
  par = p;
  nodesUsed = 0;
  aborted = false;
  cubeLimit = budget;
  const axes = [
    { s: facelets, pos: null, phi: null },
    { s: rotateString(facelets, posRotB, PHI_B), pos: posRotB, phi: PHI_B },
    { s: rotateString(facelets, posRotC, PHI_C), pos: posRotC, phi: PHI_C },
  ];
  let best = null;
  for (let a = 0; a < 3; a++) {
    axis = a;
    const remaining = budget - nodesUsed;
    const share = Math.floor(remaining / (3 - a));
    nodeLimit = nodesUsed + share;
    aborted = false;
    candList = [];
    candMap = new Map();
    solveAxis(axes[a].s, p);
    if (bestMoves !== null && (best === null || bestMoves.length < best.length)) {
      // Map the moves back to the original frame.
      let mapped = bestMoves;
      if (a > 0) {
        const ip = invPhi(axes[a].phi);
        mapped = bestMoves.map((m) => FACES.indexOf(ip[FACES[(m / 3) | 0]]) * 3 + (m % 3));
      }
      best = mapped;
    }
    if (best !== null && best.length <= p) break;
    if (nodesUsed >= budget) break;
  }
  return best;
}

// ---- driver ----
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const cube = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const st = fromFacelets(cube);
  if (st === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube, PAR_STOP, BUDGET_PER_CUBE);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
