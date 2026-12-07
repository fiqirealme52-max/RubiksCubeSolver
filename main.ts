// Rubik's Cube solver — Kociemba two-phase, written from scratch.
// Strategy: the house baseline takes the FIRST solution of at most 22 moves.
// This solver searches much harder (fixed node budget, never the clock) for
// the SHORTEST solution it can find, which is what the score rewards:
// a solved cube earns 200 + 800 * min(1, par/moves)^2 per instance.
// The cubes are 16-18-move scrambles, so short solutions (18-20) are in reach.
//
// Cube model: cubie form (corner permutation + orientation, edge permutation
// + orientation), the standard Kociemba / cubejs representation. Facelet
// strings use Kociemba's order (faces U,R,F,D,L,B, nine facelets each).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const FACES = "URFDLB";

// Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB (0..7); edges
// UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR (0..11).
// The six face turns (quarter turn clockwise, as seen looking at the face),
// as cubie permutations and orientation changes. The composition rule is:
// new cubie at position `to` is the one that was at `cp[to]`, and its
// orientation gains `co[to]` (mod 3 for corners, mod 2 for edges).
const BASIC: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Compose two cubie transforms a then b (apply a, then b): the result's
// cubie at `to` is a's cubie at b.cp[to], orientation a.co[b.cp[to]] + b.co[to].
function compose(a: { cp: number[]; co: number[]; ep: number[]; eo: number[] },
  b: { cp: number[]; co: number[]; ep: number[]; eo: number[] }) {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = a.cp[b.cp[to]];
    co[to] = (a.co[b.cp[to]] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = a.ep[b.ep[to]];
    eo[to] = (a.eo[b.ep[to]] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// The 18 moves: move m = face*3 + power, power 0 = quarter turn, 1 = half,
// 2 = counter-quarter. MOVE[m] is the composed transform.
const MOVE: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [];
for (let f = 0; f < 6; f++) {
  let cur = BASIC[f];
  MOVE.push(cur);
  cur = compose(cur, BASIC[f]);
  MOVE.push(cur);
  cur = compose(cur, BASIC[f]);
  MOVE.push(cur);
}

export function moveName(m: number): string {
  return FACES[(m / 3) | 0] + ["", "2", "'"][m % 3];
}

// A cube in cubie form. Arrays are plain number[] for clarity; the search
// below copies them into fresh arrays as needed.
export interface Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

export function solvedCube(): Cube {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

export function cloneCube(c: Cube): Cube {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// Apply move m to cube c in place.
export function applyMove(c: Cube, m: number): void {
  const mv = MOVE[m];
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = c.cp[mv.cp[to]];
    co[to] = (c.co[mv.cp[to]] + mv.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = c.ep[mv.ep[to]];
    eo[to] = (c.eo[mv.ep[to]] + mv.eo[to]) % 2;
  }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

export function applyMoves(c: Cube, moves: number[]): void {
  for (const m of moves) applyMove(c, m);
}

export function isSolved(c: Cube): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Facelet tables (Kociemba's numbering): CORNER_FACELET[i] is the three
// string positions of corner i's facelets; EDGE_FACELET[i] the two of edge i.
// Face f occupies string positions 9*f .. 9*f+8.
const fidx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [fidx("U", 9), fidx("R", 1), fidx("F", 3)],
  [fidx("U", 7), fidx("F", 1), fidx("L", 3)],
  [fidx("U", 1), fidx("L", 1), fidx("B", 3)],
  [fidx("U", 3), fidx("B", 1), fidx("R", 3)],
  [fidx("D", 3), fidx("F", 9), fidx("R", 7)],
  [fidx("D", 1), fidx("L", 9), fidx("F", 7)],
  [fidx("D", 7), fidx("B", 9), fidx("L", 7)],
  [fidx("D", 9), fidx("R", 9), fidx("B", 7)],
];
const EDGE_FACELET: number[][] = [
  [fidx("U", 6), fidx("R", 2)],
  [fidx("U", 8), fidx("F", 2)],
  [fidx("U", 4), fidx("L", 2)],
  [fidx("U", 2), fidx("B", 2)],
  [fidx("D", 6), fidx("R", 8)],
  [fidx("D", 2), fidx("F", 8)],
  [fidx("D", 4), fidx("L", 8)],
  [fidx("D", 8), fidx("B", 8)],
  [fidx("F", 6), fidx("R", 4)],
  [fidx("F", 4), fidx("L", 6)],
  [fidx("B", 6), fidx("L", 4)],
  [fidx("B", 4), fidx("R", 6)],
];
const CORNER_COLOR = ["URF", "UFL", "ULB", "UBR", "DFR", "DLF", "DBL", "DRB"];
const EDGE_COLOR = ["UR", "UF", "UL", "UB", "DR", "DF", "DL", "DB", "FR", "FL", "BL", "BR"];

/** The cube a 54-letter facelet string names, or null when it names none. */
export function fromFacelets(s: string): Cube | null {
  if (typeof s !== "string" || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== "U" && s[CORNER_FACELET[i][ori]] !== "D") ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

/** The facelet string of a cube. */
export function toFacelets(c: Cube): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join("");
}

// ---------------------------------------------------------------------------
// Coordinates (Kociemba's two-phase coordinates).
//
// Phase 1 (reach G1: every corner and edge oriented, and the four middle-slice
// edges FR,FL,BL,BR in the middle slice):
//   twist  corner orientation, 0..2186 (3^7; corner 7 is determined)
//   flip   edge orientation,   0..2047 (2^11; edge 11 is determined)
//   slice  which 4 of the 12 edge slots hold the middle-slice edges, 0..494
// Phase 2 (inside G1, using only U,D quarter turns and R,L,F,B half turns):
//   cpPerm   corner permutation, 0..40319 (8!)
//   epUDPerm permutation of the 8 U/D-layer edges, 0..40319 (8!)
//   epSlPerm permutation of the 4 middle-slice edges, 0..23 (4!)
// ---------------------------------------------------------------------------

function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

export function twistOf(c: Cube): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}

export function flipOf(c: Cube): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}

// The four positions holding the middle-slice edges (edge cubies 8..11),
// as a combination index. The positions are counted from the end so that
// the solved cube (slice edges at positions 8,9,10,11) has index 0: for
// sorted positions a<b<c<d, let q = [11-d, 11-c, 11-b, 11-a] and the index
// is C(q0,1)+C(q1,2)+C(q2,3)+C(q3,4).
export function sliceOf(c: Cube): number {
  const pos: number[] = [];
  for (let p = 0; p < 12; p++) if (c.ep[p] >= 8) pos.push(p);
  const q = [11 - pos[3], 11 - pos[2], 11 - pos[1], 11 - pos[0]];
  return binom(q[0], 1) + binom(q[1], 2) + binom(q[2], 3) + binom(q[3], 4);
}

/** Lehmer code of a permutation of 0..n-1. */
export function permIndex(p: number[]): number {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx += smaller * FACT[n - 1 - i];
  }
  return idx;
}

/** The permutation of 0..n-1 with a given Lehmer code. */
export function permFromIndex(idx: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out: number[] = [];
  let rest = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rest / f) | 0;
    rest -= q * f;
    out.push(avail.splice(q, 1)[0]);
  }
  return out;
}

export function cpPermOf(c: Cube): number {
  return permIndex(c.cp);
}

export function epUDPermOf(c: Cube): number {
  return permIndex(c.ep.slice(0, 8));
}

export function epSlPermOf(c: Cube): number {
  return permIndex(c.ep.slice(8, 12).map((e) => e - 8));
}

// --- Representative cubes for building move tables: a cube with one
// coordinate set to a value and every other coordinate solved. ---

function setTwist(t: number): Cube {
  const c = solvedCube();
  let rest = t;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = rest % 3;
    rest = (rest / 3) | 0;
  }
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += c.co[i];
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}

function setFlip(f: number): Cube {
  const c = solvedCube();
  let rest = f;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = rest % 2;
    rest = (rest / 2) | 0;
  }
  let sum = 0;
  for (let i = 0; i < 11; i++) sum += c.eo[i];
  c.eo[11] = sum % 2;
  return c;
}

// The four positions for a slice index (unranking the combination):
// unrank s to q0<q1<q2<q3, then the positions are 11-q3, 11-q2, 11-q1, 11-q0.
function slicePositions(s: number): number[] {
  let rest = s;
  const q: number[] = [];
  for (let k = 4; k >= 1; k--) {
    let v = k - 1;
    while (binom(v + 1, k) <= rest) v++;
    q.unshift(v);
    rest -= binom(v, k);
  }
  return [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
}

function setSlice(s: number): Cube {
  const c = solvedCube();
  const pos = slicePositions(s);
  const sliceEdges = [8, 9, 10, 11];
  const otherEdges = [0, 1, 2, 3, 4, 5, 6, 7];
  let si = 0;
  let oi = 0;
  for (let p = 0; p < 12; p++) {
    if (pos.includes(p)) c.ep[p] = sliceEdges[si++];
    else c.ep[p] = otherEdges[oi++];
  }
  return c;
}

function setCpPerm(idx: number): Cube {
  const c = solvedCube();
  c.cp = permFromIndex(idx, 8);
  return c;
}

function setEpUDPerm(idx: number): Cube {
  const c = solvedCube();
  const p = permFromIndex(idx, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}

function setEpSlPerm(idx: number): Cube {
  const c = solvedCube();
  const p = permFromIndex(idx, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  return c;
}

// --- Move tables: how each coordinate transforms under each move. ---
// Built by applying the move to the representative cube and reading the
// coordinate back. Phase 1 uses all 18 moves; phase 2 uses only the 10
// G1 moves (U,U2,U',D,D2,D',R2,L2,F2,B2).

export const G1_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

function buildMoveTable(
  size: number,
  setter: (v: number) => Cube,
  getter: (c: Cube) => number,
  moves: number[],
): Int32Array {
  const table = new Int32Array(size * moves.length);
  for (let v = 0; v < size; v++) {
    for (let mi = 0; mi < moves.length; mi++) {
      const c = setter(v);
      applyMove(c, moves[mi]);
      table[v * moves.length + mi] = getter(c);
    }
  }
  return table;
}

const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

export const TWIST_MOVE = buildMoveTable(2187, setTwist, twistOf, ALL_MOVES);
export const FLIP_MOVE = buildMoveTable(2048, setFlip, flipOf, ALL_MOVES);
export const SLICE_MOVE = buildMoveTable(495, setSlice, sliceOf, ALL_MOVES);
export const CP_MOVE = buildMoveTable(40320, setCpPerm, cpPermOf, G1_MOVES);
export const EPUD_MOVE = buildMoveTable(40320, setEpUDPerm, epUDPermOf, G1_MOVES);
export const EPSL_MOVE = buildMoveTable(24, setEpSlPerm, epSlPermOf, G1_MOVES);

// ---------------------------------------------------------------------------
// Pruning tables: BFS distances in coordinate space, built once at startup.
// A table entry is the minimum moves to bring that coordinate to 0.
// Phase 1 heuristic = max over the tables that cover (slice,twist,flip).
// Phase 2 heuristic = max over the tables that cover (corner, U/D edges,
// slice edges). Each table alone is a valid lower bound, so the max is too.
// ---------------------------------------------------------------------------

function bfsPrun(
  size1: number,
  size2: number,
  t1: Int32Array,
  t2: Int32Array,
  nMoves: number,
): Uint8Array {
  const total = size1 * size2;
  const dist = new Uint8Array(total);
  dist.fill(255);
  const queue = new Int32Array(total);
  dist[0] = 0;
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / size2) | 0;
    const b = s % size2;
    const d = dist[s];
    const nd = d + 1;
    const base1 = a * nMoves;
    const base2 = b * nMoves;
    for (let mi = 0; mi < nMoves; mi++) {
      const ns = t1[base1 + mi] * size2 + t2[base2 + mi];
      if (dist[ns] === 255) {
        dist[ns] = nd;
        queue[tail++] = ns;
      }
    }
  }
  return dist;
}

// A dummy second table (all zeros) for single-coordinate BFS.
const ZERO_MOVES = new Int32Array(18);

export const ST_PRUN = bfsPrun(495, 2187, SLICE_MOVE, TWIST_MOVE, 18);
export const SF_PRUN = bfsPrun(495, 2048, SLICE_MOVE, FLIP_MOVE, 18);
export const TF_PRUN = bfsPrun(2187, 2048, TWIST_MOVE, FLIP_MOVE, 18);
export const CP_PRUN = bfsPrun(40320, 1, CP_MOVE, ZERO_MOVES, 10);
export const EPUD_PRUN = bfsPrun(40320, 1, EPUD_MOVE, ZERO_MOVES, 10);
export const EPSL_PRUN = bfsPrun(24, 1, EPSL_MOVE, ZERO_MOVES, 10);
export const CPSL_PRUN = bfsPrun(40320, 24, CP_MOVE, EPSL_MOVE, 10);
export const EPUDSL_PRUN = bfsPrun(40320, 24, EPUD_MOVE, EPSL_MOVE, 10);

/** Phase-1 distance lower bound for a cube (0 means it is in G1). */
export function h1(c: Cube): number {
  const tw = twistOf(c);
  const fl = flipOf(c);
  const sl = sliceOf(c);
  let h = ST_PRUN[sl * 2187 + tw];
  const s2 = SF_PRUN[sl * 2048 + fl];
  if (s2 > h) h = s2;
  const s3 = TF_PRUN[tw * 2048 + fl];
  if (s3 > h) h = s3;
  return h;
}

/** Phase-2 distance lower bound for a G1 cube (0 means solved). */
export function h2(c: Cube): number {
  const cp = cpPermOf(c);
  const eu = epUDPermOf(c);
  const es = epSlPermOf(c);
  let h = CP_PRUN[cp];
  const a = EPUD_PRUN[eu];
  if (a > h) h = a;
  const b = EPSL_PRUN[es];
  if (b > h) h = b;
  const d = CPSL_PRUN[cp * 24 + es];
  if (d > h) h = d;
  const e = EPUDSL_PRUN[eu * 24 + es];
  if (e > h) h = e;
  return h;
}

// ---------------------------------------------------------------------------
// Search: iterative-deepening two-phase.
// Phase 1 collects short move sequences (all 18 moves) that reach G1, using
// the phase-1 pruning tables and coordinate move tables (no cube needed).
// Phase 2 solves a G1 cube with the 10 G1 moves, again on coordinates.
// Both searches are bounded by a fixed NODE budget (never the clock), so the
// program is deterministic: same input, same node budget, same output.
// Move pruning (loses no optimal solution): never two moves on the same
// face in a row, and never face F, then its opposite, then F again
// (F,opp(F),F = opp(F),F,F = opp(F),F2, which is shorter).
// ---------------------------------------------------------------------------

const OPP = (f: number): number => f ^ 3;
const FACE_OF_G1 = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

function h1FromCoords(tw: number, fl: number, sl: number): number {
  let h = ST_PRUN[sl * 2187 + tw];
  const s2 = SF_PRUN[sl * 2048 + fl];
  if (s2 > h) h = s2;
  const s3 = TF_PRUN[tw * 2048 + fl];
  if (s3 > h) h = s3;
  return h;
}

function h2FromCoords(cp: number, eu: number, es: number): number {
  let h = CP_PRUN[cp];
  const a = EPUD_PRUN[eu];
  if (a > h) h = a;
  const b = EPSL_PRUN[es];
  if (b > h) h = b;
  const d = CPSL_PRUN[cp * 24 + es];
  if (d > h) h = d;
  const e = EPUDSL_PRUN[eu * 24 + es];
  if (e > h) h = e;
  return h;
}

/**
 * Two-phase search for ONE solution of total length <= maxTotal.
 * Iterative deepening on the phase-1 depth: for each phase-1 depth d1
 * (from the lower bound upward), a depth-first search finds G1 states at
 * exactly d1 moves and immediately tries phase 2 (IDA* with the G1 moves)
 * in the remaining depth. Returns the first solution found, or null.
 * Bounded by the shared node budget, so it is deterministic.
 */
function twoPhaseSearch(
  cube: Cube,
  maxTotal: number,
  nodes: { n: number },
  budget: number,
): number[] | null {
  const tw0 = twistOf(cube);
  const fl0 = flipOf(cube);
  const sl0 = sliceOf(cube);
  const h1v = h1FromCoords(tw0, fl0, sl0);
  const maxD1 = Math.min(13, maxTotal);
  for (let d1 = h1v; d1 <= maxD1; d1++) {
    if (nodes.n >= budget) return null;
    const maxD2 = maxTotal - d1;
    const seq: number[] = [];
    let result: number[] | null = null;
    const dfs1 = (tw: number, fl: number, sl: number, depth: number, prevFace: number, prevPrevFace: number): boolean => {
      if (nodes.n >= budget || result !== null) return result !== null;
      nodes.n++;
      if (depth === d1) {
        if (tw === 0 && fl === 0 && sl === 0) {
          const g1 = cloneCube(cube);
          applyMoves(g1, seq);
          const cp = cpPermOf(g1);
          const eu = epUDPermOf(g1);
          const es = epSlPermOf(g1);
          if (h2FromCoords(cp, eu, es) <= maxD2) {
            const p2 = phase2IDA(cp, eu, es, maxD2, nodes, budget);
            if (p2 !== null) {
              result = seq.slice().concat(p2);
              return true;
            }
          }
        }
        return false;
      }
      const rem = d1 - depth;
      if (h1FromCoords(tw, fl, sl) > rem) return false;
      if (h1FromCoords(tw, fl, sl) === 0) return false; // in G1 early: a shorter phase 1, already tried
      const twBase = tw * 18;
      const flBase = fl * 18;
      const slBase = sl * 18;
      for (let m = 0; m < 18; m++) {
        const f = (m / 3) | 0;
        if (f === prevFace) continue;
        if (prevPrevFace === f && prevFace === OPP(f)) continue;
        seq.push(m);
        if (dfs1(TWIST_MOVE[twBase + m], FLIP_MOVE[flBase + m], SLICE_MOVE[slBase + m], depth + 1, f, prevFace)) return true;
        seq.pop();
        if (nodes.n >= budget || result !== null) return result !== null;
      }
      return false;
    };
    if (dfs1(tw0, fl0, sl0, 0, -1, -1)) return result;
  }
  return null;
}

/** Phase-2 IDA*: shortest G1-move sequence (<= maxD2) solving the G1 cube. */
function phase2IDA(
  cp0: number,
  eu0: number,
  es0: number,
  maxD2: number,
  nodes: { n: number },
  budget: number,
): number[] | null {
  const h0 = h2FromCoords(cp0, eu0, es0);
  for (let d = h0; d <= maxD2; d++) {
    const seq: number[] = new Array<number>(d);
    let found: number[] | null = null;
    const dfs = (cp: number, eu: number, es: number, depth: number, prevFace: number, prevPrevFace: number): boolean => {
      if (nodes.n >= budget) return false;
      nodes.n++;
      if (depth === d) {
        if (cp === 0 && eu === 0 && es === 0) {
          found = seq.slice();
          return true;
        }
        return false;
      }
      const rem = d - depth;
      if (h2FromCoords(cp, eu, es) > rem) return false;
      const cpBase = cp * 10;
      const euBase = eu * 10;
      const esBase = es * 10;
      for (let mi = 0; mi < 10; mi++) {
        const f = FACE_OF_G1[mi];
        if (f === prevFace) continue;
        if (prevPrevFace === f && prevFace === OPP(f)) continue;
        seq[depth] = G1_MOVES[mi];
        if (dfs(CP_MOVE[cpBase + mi], EPUD_MOVE[euBase + mi], EPSL_MOVE[esBase + mi], depth + 1, f, prevFace)) return true;
        if (nodes.n >= budget) return false;
      }
      return false;
    };
    if (dfs(cp0, eu0, es0, 0, -1, -1)) return found;
    if (nodes.n >= budget) return null;
  }
  return null;
}

/** Collect up to `cap` phase-1 sequences of exactly `d1` moves that reach G1. */
function collectG1(
  tw0: number,
  fl0: number,
  sl0: number,
  d1: number,
  cap: number,
  nodes: { n: number },
  budget: number,
  out: number[][],
): void {
  const seq: number[] = [];
  const dfs = (tw: number, fl: number, sl: number, depth: number, prevFace: number, prevPrevFace: number): void => {
    if (nodes.n >= budget || out.length >= cap) return;
    nodes.n++;
    if (depth === d1) {
      if (tw === 0 && fl === 0 && sl === 0) out.push(seq.slice());
      return;
    }
    const rem = d1 - depth;
    if (h1FromCoords(tw, fl, sl) > rem) return;
    if (h1FromCoords(tw, fl, sl) === 0) return; // in G1 early: a shorter phase 1
    const twBase = tw * 18;
    const flBase = fl * 18;
    const slBase = sl * 18;
    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0;
      if (f === prevFace) continue;
      if (prevPrevFace === f && prevFace === OPP(f)) continue;
      seq.push(m);
      dfs(TWIST_MOVE[twBase + m], FLIP_MOVE[flBase + m], SLICE_MOVE[slBase + m], depth + 1, f, prevFace);
      seq.pop();
      if (nodes.n >= budget || out.length >= cap) return;
    }
  };
  dfs(tw0, fl0, sl0, 0, -1, -1);
}

/**
 * Solve one cube. The shortest phase-1 sequence does NOT give the shortest
 * total (it can leave a G1 state needing a long phase 2), so this tries
 * phase-1 depths from the lower bound up, collects many G1 states at each
 * depth, ranks them by d1 + h2 (a lower bound on the total), and runs the
 * expensive phase-2 search only on the most promising few, each with a
 * sub-budget so one bad G1 state cannot eat the whole budget. Keeps the
 * shortest total solution found. Returns null if none was found in budget.
 */
export function solveCube(cube: Cube, nodeBudget: number): number[] | null {
  const nodes = { n: 0 };
  const tw0 = twistOf(cube);
  const fl0 = flipOf(cube);
  const sl0 = sliceOf(cube);
  const h1v = h1FromCoords(tw0, fl0, sl0);
  let best: number[] | null = null;
  let bestLen = Infinity;
  const perCallBudget = 200000;
  for (let d1 = h1v; d1 <= 13; d1++) {
    if (nodes.n >= nodeBudget) break;
    if (d1 >= bestLen) break;
    const p1sols: number[][] = [];
    collectG1(tw0, fl0, sl0, d1, 1000, nodes, nodeBudget, p1sols);
    if (p1sols.length === 0) continue;
    // Rank the G1 states by d1 + h2 (lower bound on the total).
    const cands: { p1: number[]; g1: Cube; h2v: number; lb: number }[] = [];
    for (const p1 of p1sols) {
      const g1 = cloneCube(cube);
      applyMoves(g1, p1);
      const h2v = h2(g1);
      const lb = d1 + h2v;
      if (lb < bestLen) cands.push({ p1, g1, h2v, lb });
    }
    cands.sort((a, b) => a.lb - b.lb);
    for (const cand of cands.slice(0, 50)) {
      if (nodes.n >= nodeBudget) break;
      const maxD2 = Math.min(bestLen - 1 - d1, 24 - d1);
      if (maxD2 < cand.h2v) continue;
      const startNodes = nodes.n;
      const p2 = phase2IDA(cpPermOf(cand.g1), epUDPermOf(cand.g1), epSlPermOf(cand.g1), maxD2, nodes, Math.min(nodeBudget, startNodes + perCallBudget));
      if (p2 !== null) {
        const total = cand.p1.concat(p2);
        if (total.length < bestLen) {
          best = total;
          bestLen = total.length;
          if (bestLen <= 18) return best;
        }
      }
    }
    if (bestLen <= 18) break;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Driver: read every instance, solve it, write its solution.
// The node budget is fixed per cube, so the output is deterministic:
// the same input always gives the same solution bytes.
// ---------------------------------------------------------------------------

// Per-cube search budget (nodes). Tuned so the whole set fits well inside
// the 60 s wall while still finding short solutions.
const NODE_BUDGET = 20_000_000;

function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  for (const id of readdirSync(I).sort()) {
    let text: string;
    try {
      text = readFileSync(join(I, id, "cube.txt"), "utf8");
    } catch {
      continue;
    }
    const cube = fromFacelets(text.trim());
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const moves = solveCube(cube, NODE_BUDGET);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, "solution.txt"), (moves ?? []).map(moveName).join(" ") + "\n");
  }
}

// Run the driver only when this file is the entry script (so a test harness
// can import the solver functions without solving).
if (process.argv[1] && process.argv[1].endsWith("main.ts")) {
  main();
}
