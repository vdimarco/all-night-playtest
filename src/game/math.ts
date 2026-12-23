/**
 * Math functions that give the same bits in every JavaScript engine.
 *
 * Node 26 (V8 14.6) and Chromium 159 return different last bits for Math.sin,
 * cos, tan, atan2, exp and acos, so a game replayed in Node and in the browser
 * drifts apart. These versions use only + - * /, sqrt and typed-array bit access,
 * which every engine computes the same (IEEE 754, round to nearest).
 *
 * Translated from fdlibm 5.3 (k_sin.c, k_cos.c, k_tan.c, e_rem_pio2.c, s_sin.c,
 * s_cos.c, s_tan.c, s_atan.c, e_atan2.c, e_asin.c, e_acos.c, e_exp.c, e_log.c):
 *
 *   Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
 *   Developed at SunPro, a Sun Microsystems, Inc. business.
 *   Permission to use, copy, modify, and distribute this
 *   software is freely granted, provided that this notice
 *   is preserved.
 *
 * Differences from fdlibm: angles beyond 2^19·π/2 (about 823,550) are reduced
 * with the medium-size method only (no __kernel_rem_pio2), so they lose accuracy
 * but stay the same everywhere; the game never uses such angles. hypot is a fixed
 * sequence of multiplies, additions and one sqrt.
 *
 * This file must not name the global Math: it is bundled into the game, where
 * `Math` is the object this file makes.
 */

/** Goes into every recording and the bundle cache key; change it when any result here changes. */
export const MATHS_VERSION = "fdlibm-1";

const sqrt = globalThis.Math.sqrt;
const trunc = globalThis.Math.trunc;

// --- Bit access -------------------------------------------------------------

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);
/** The same words read as signed 32-bit integers. */
const i32 = new Int32Array(f64.buffer);
f64[0] = 1;
const HI = u32[1] === 0x3ff00000 ? 1 : 0;
const LO = 1 - HI;

/** The high 32 bits, signed, as fdlibm's __HI. */
function hi(x: number): number {
  f64[0] = x;
  return i32[HI]!;
}

/** The low 32 bits, unsigned, as fdlibm's __LO. */
function lo(x: number): number {
  f64[0] = x;
  return u32[LO]!;
}

function fromWords(h: number, l: number): number {
  u32[HI] = h >>> 0;
  u32[LO] = l >>> 0;
  return f64[0]!;
}

const withLo = (x: number, l: number): number => fromWords(hi(x), l);
const withHi = (x: number, h: number): number => fromWords(h, lo(x));
const fabs = (x: number): number => (x < 0 || (x === 0 && 1 / x < 0) ? -x : x);

// --- Kernels on [-π/4, π/4] -------------------------------------------------

const S1 = -1.66666666666666324348e-1, S2 = 8.33333333332248946124e-3, S3 = -1.98412698298579493134e-4;
const S4 = 2.75573137070700676789e-6, S5 = -2.50507602534068634195e-8, S6 = 1.58969099521155010221e-10;

/** sin(x + y), |x| <= π/4, y the tail of x; iy = 0 when y is 0. */
function kSin(x: number, y: number, iy: number): number {
  const ix = hi(x) & 0x7fffffff;
  if (ix < 0x3e400000 && trunc(x) === 0) return x;
  const z = x * x;
  const v = z * x;
  const r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
  if (iy === 0) return x + v * (S1 + z * r);
  return x - ((z * (0.5 * y - v * r) - y) - v * S1);
}

const C1 = 4.16666666666666019037e-2, C2 = -1.38888888888741095749e-3, C3 = 2.48015872894767294178e-5;
const C4 = -2.75573143513906633035e-7, C5 = 2.08757232129817482790e-9, C6 = -1.13596475577881948265e-11;

/** cos(x + y), |x| <= π/4. */
function kCos(x: number, y: number): number {
  const ix = hi(x) & 0x7fffffff;
  if (ix < 0x3e400000 && trunc(x) === 0) return 1;
  const z = x * x;
  const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
  if (ix < 0x3fd33333) return 1 - (0.5 * z - (z * r - x * y));
  const qx = ix > 0x3fe90000 ? 0.28125 : fromWords(ix - 0x00200000, 0);
  const hz = 0.5 * z - qx;
  return 1 - qx - (hz - (z * r - x * y));
}

const T = [
  3.33333333333334091986e-1, 1.33333333333201242699e-1, 5.39682539762260521377e-2, 2.18694882948595424599e-2,
  8.86323982359930005737e-3, 3.59207910759131235356e-3, 1.45620945432529025516e-3, 5.88041240820264096874e-4,
  2.46463134818469906812e-4, 7.81794442939557092300e-5, 7.14072491382608190305e-5, -1.85586374855275456654e-5,
  2.59073051863633712884e-5,
] as const;
const PIO4 = 7.85398163397448278999e-1, PIO4LO = 3.06161699786838301793e-17;

/** -1/(x+r), computed carefully. */
function negInverse(x: number, r: number): number {
  const w = x + r;
  const z = withLo(w, 0);
  const v = r - (z - x);
  const a = -1 / w;
  const t = withLo(a, 0);
  const s = 1 + t * z;
  return t + a * (s + t * v);
}

/** tan(x + y) when iy = 1, -1/tan(x + y) when iy = -1; |x| <= π/4. */
function kTan(x: number, y: number, iy: number): number {
  const hx = hi(x);
  const ix = hx & 0x7fffffff;
  if (ix < 0x3e300000 && trunc(x) === 0) {
    if (((ix | lo(x)) | (iy + 1)) === 0) return 1 / fabs(x);
    return iy === 1 ? x : negInverse(x, y);
  }
  const big = ix >= 0x3fe59428;
  if (big) {
    if (hx < 0) {
      x = -x;
      y = -y;
    }
    x = PIO4 - x + (PIO4LO - y);
    y = 0;
  }
  const z = x * x;
  const w = z * z;
  let r = T[1] + w * (T[3] + w * (T[5] + w * (T[7] + w * (T[9] + w * T[11]))));
  const v = z * (T[2] + w * (T[4] + w * (T[6] + w * (T[8] + w * (T[10] + w * T[12])))));
  const s = z * x;
  r = y + z * (s * (r + v) + y);
  r += T[0] * s;
  const sum = x + r;
  if (big) return (1 - ((hx >> 30) & 2)) * (iy - 2 * (x - ((sum * sum) / (sum + iy) - r)));
  return iy === 1 ? sum : negInverse(x, r);
}

// --- Argument reduction -----------------------------------------------------

const INVPIO2 = 6.36619772367581382433e-1;
const PIO2_1 = 1.57079632673412561417, PIO2_1T = 6.07710050650619224932e-11;
const PIO2_2 = 6.07710050630396597660e-11, PIO2_2T = 2.02226624879595063154e-21;
const PIO2_3 = 2.02226624871116645580e-21, PIO2_3T = 8.47842766036889956997e-32;

/** x - n·π/2 as y0 + y1 (in REM), and n. */
const REM = [0, 0];

function remSmall(x: number, hx: number, ix: number): number {
  const sign = hx > 0 ? 1 : -1;
  let z = x - sign * PIO2_1;
  if (ix !== 0x3ff921fb) {
    REM[0] = z - sign * PIO2_1T;
    REM[1] = z - REM[0] - sign * PIO2_1T;
  } else {
    z -= sign * PIO2_2;
    REM[0] = z - sign * PIO2_2T;
    REM[1] = z - REM[0] - sign * PIO2_2T;
  }
  return sign;
}

const expOf = (x: number): number => (hi(x) >> 20) & 0x7ff;

/** One more Cody-Waite step when the first one cancelled too many bits. */
function refine(r: number, fn: number, j: number, w: number): [number, number] {
  let y0 = r - w;
  if (j - expOf(y0) <= 16) return [r, w];
  let t = r;
  w = fn * PIO2_2;
  r = t - w;
  w = fn * PIO2_2T - (t - r - w);
  y0 = r - w;
  if (j - expOf(y0) <= 49) return [r, w];
  t = r;
  w = fn * PIO2_3;
  r = t - w;
  w = fn * PIO2_3T - (t - r - w);
  return [r, w];
}

function remMedium(x: number, hx: number, ix: number): number {
  const t = fabs(x);
  const n = trunc(t * INVPIO2 + 0.5);
  const fn = n;
  const [r, w] = refine(t - fn * PIO2_1, fn, ix >> 20, fn * PIO2_1T);
  REM[0] = r - w;
  REM[1] = r - REM[0] - w;
  if (hx >= 0) return n;
  REM[0] = -REM[0];
  REM[1] = -REM[1];
  return -n;
}

/** Fixed-point bits of π/2 for large angles: enough for any double (exponent up to 1023). */
const FIX = 1280n;
let pio2Fix: bigint | null = null;

/** atan(1/n) · one, by its series, in exact integer arithmetic. */
function atanInverse(n: bigint, one: bigint): bigint {
  let sum = 0n;
  let term = one / n;
  for (let k = 1n, sign = 1n; term !== 0n; k += 2n, sign = -sign, term /= n * n) sum += (sign * term) / k;
  return sum;
}

/** π/2 · 2^FIX, by Machin's formula π = 16 atan(1/5) - 4 atan(1/239), made once. */
function pio2Fixed(): bigint {
  const one = 1n << (FIX + 32n);
  pio2Fix ??= (16n * atanInverse(5n, one) - 4n * atanInverse(239n, one)) >> 33n;
  return pio2Fix;
}

const TWO200 = 1.6069380442589903e60; // 2^200

/**
 * Angles beyond 2^19·π/2: in place of fdlibm's __kernel_rem_pio2, the exact
 * remainder in BigInt fixed point (integer arithmetic is the same everywhere).
 */
function remLarge(x: number): number {
  const t = fabs(x);
  const mant = (BigInt((hi(t) & 0xfffff) | 0x100000) << 32n) | BigInt(lo(t));
  const big = mant << (BigInt(expOf(t) - 1075) + FIX); // t · 2^FIX, exactly
  const f = pio2Fixed();
  let n = big / f;
  let r = big - n * f;
  if (2n * r > f) {
    r -= f;
    n += 1n;
  }
  const top = r >> (FIX - 200n);
  const head = Number(top);
  REM[0] = head / TWO200;
  REM[1] = Number(top - BigInt(head)) / TWO200;
  const q = Number(n & 3n);
  if (x >= 0) return q;
  REM[0] = -REM[0];
  REM[1] = -REM[1];
  return -q;
}

function remPio2(x: number): number {
  const hx = hi(x);
  const ix = hx & 0x7fffffff;
  if (ix <= 0x3fe921fb) {
    REM[0] = x;
    REM[1] = 0;
    return 0;
  }
  if (ix < 0x4002d97c) return remSmall(x, hx, ix);
  if (ix <= 0x413921fb) return remMedium(x, hx, ix);
  return remLarge(x);
}

// --- sin, cos, tan ----------------------------------------------------------

export function sin(x: number): number {
  const ix = hi(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) return kSin(x, 0, 0);
  if (ix >= 0x7ff00000) return Number.NaN;
  const n = remPio2(x) & 3;
  const [a, b] = REM as [number, number];
  if (n === 0) return kSin(a, b, 1);
  if (n === 1) return kCos(a, b);
  if (n === 2) return -kSin(a, b, 1);
  return -kCos(a, b);
}

export function cos(x: number): number {
  const ix = hi(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) return kCos(x, 0);
  if (ix >= 0x7ff00000) return Number.NaN;
  const n = remPio2(x) & 3;
  const [a, b] = REM as [number, number];
  if (n === 0) return kCos(a, b);
  if (n === 1) return -kSin(a, b, 1);
  if (n === 2) return -kCos(a, b);
  return kSin(a, b, 1);
}

export function tan(x: number): number {
  const ix = hi(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) return kTan(x, 0, 1);
  if (ix >= 0x7ff00000) return Number.NaN;
  const n = remPio2(x);
  return kTan(REM[0]!, REM[1]!, 1 - ((n & 1) << 1));
}

// --- atan, atan2 ------------------------------------------------------------

const ATANHI = [4.63647609000806093515e-1, 7.85398163397448278999e-1, 9.82793723247329054082e-1, 1.57079632679489655800] as const;
const ATANLO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17] as const;
const AT = [
  3.33333333333329318027e-1, -1.99999999998764832476e-1, 1.42857142725034663711e-1, -1.11111104054623557880e-1,
  9.09088713343650656196e-2, -7.69187620504482999495e-2, 6.66107313738753120669e-2, -5.83357013379057348645e-2,
  4.97687799461593236017e-2, -3.65315727442169155270e-2, 1.62858201153657823623e-2,
] as const;

/** Which table entry atan reduces |x| to, and the reduced argument. */
function atanReduce(ax: number, ix: number): [number, number] {
  if (ix < 0x3ff30000) return ix < 0x3fe60000 ? [0, (2 * ax - 1) / (2 + ax)] : [1, (ax - 1) / (ax + 1)];
  return ix < 0x40038000 ? [2, (ax - 1.5) / (1 + 1.5 * ax)] : [3, -1 / ax];
}

export function atan(x: number): number {
  const hx = hi(x);
  const ix = hx & 0x7fffffff;
  if (ix >= 0x44100000) {
    if (Number.isNaN(x)) return x + x;
    return hx > 0 ? ATANHI[3] + ATANLO[3] : -ATANHI[3] - ATANLO[3];
  }
  let id = -1;
  if (ix < 0x3fdc0000) {
    if (ix < 0x3e200000) return x;
  } else {
    [id, x] = atanReduce(fabs(x), ix);
  }
  const z = x * x;
  const w = z * z;
  const s1 = z * (AT[0] + w * (AT[2] + w * (AT[4] + w * (AT[6] + w * (AT[8] + w * AT[10])))));
  const s2 = w * (AT[1] + w * (AT[3] + w * (AT[5] + w * (AT[7] + w * AT[9]))));
  if (id < 0) return x - x * (s1 + s2);
  const r = ATANHI[id as 0]! - (x * (s1 + s2) - ATANLO[id as 0]! - x);
  return hx < 0 ? -r : r;
}

const PI = 3.1415926535897931160, PI_O_2 = 1.5707963267948965580, PI_O_4 = 7.8539816339744827900e-1;
const PI_LO = 1.2246467991473532e-16;

/** atan2 when x or y is zero or infinite; m is the quadrant code. */
function atan2Edge(y: number, x: number, m: number): number | null {
  const ix = hi(x) & 0x7fffffff, iy = hi(y) & 0x7fffffff;
  if (y === 0) return [y, y, PI, -PI][m]!;
  if (x === 0) return y < 0 ? -PI_O_2 : PI_O_2;
  if (ix === 0x7ff00000) {
    if (iy === 0x7ff00000) return [PI_O_4, -PI_O_4, 3 * PI_O_4, -3 * PI_O_4][m]!;
    return [0, -0, PI, -PI][m]!;
  }
  if (iy === 0x7ff00000) return y < 0 ? -PI_O_2 : PI_O_2;
  return null;
}

export function atan2(y: number, x: number): number {
  if (Number.isNaN(x) || Number.isNaN(y)) return x + y;
  if (x === 1) return atan(y);
  const hx = hi(x), hy = hi(y);
  const m = ((hy >> 31) & 1) | ((hx >> 30) & 2);
  const edge = atan2Edge(y, x, m);
  if (edge !== null) return edge;
  const k = ((hy & 0x7fffffff) - (hx & 0x7fffffff)) >> 20;
  let z: number;
  if (k > 60) z = PI_O_2 + 0.5 * PI_LO;
  else if (hx < 0 && k < -60) z = 0;
  else z = atan(fabs(y / x));
  if (m === 0) return z;
  if (m === 1) return -z;
  if (m === 2) return PI - (z - PI_LO);
  return z - PI_LO - PI;
}

// --- asin, acos -------------------------------------------------------------

const PIO2_HI = 1.57079632679489655800, PIO2_LO = 6.12323399573676603587e-17, PIO4_HI = 7.85398163397448278999e-1;
const PS0 = 1.66666666666666657415e-1, PS1 = -3.25565818622400915405e-1, PS2 = 2.01212532134862925881e-1;
const PS3 = -4.00555345006794114027e-2, PS4 = 7.91534994289814532176e-4, PS5 = 3.47933107596021167570e-5;
const QS1 = -2.40339491173441421878, QS2 = 2.02094576023350569471, QS3 = -6.88283971605453293030e-1, QS4 = 7.70381505559019352791e-2;

/** The rational approximation both asin and acos use: p(t)/q(t). */
function pq(t: number): number {
  const p = t * (PS0 + t * (PS1 + t * (PS2 + t * (PS3 + t * (PS4 + t * PS5)))));
  const q = 1 + t * (QS1 + t * (QS2 + t * (QS3 + t * QS4)));
  return p / q;
}

export function asin(x: number): number {
  const hx = hi(x);
  const ix = hx & 0x7fffffff;
  if (ix >= 0x3ff00000) {
    if (((ix - 0x3ff00000) | lo(x)) === 0) return x * PIO2_HI + x * PIO2_LO;
    return Number.NaN; // |x| > 1, or NaN
  }
  if (ix < 0x3fe00000) return ix < 0x3e400000 ? x : x + x * pq(x * x);
  const t = (1 - fabs(x)) * 0.5;
  const s = sqrt(t);
  let r: number;
  if (ix >= 0x3fef3333) {
    r = PIO2_HI - (2 * (s + s * pq(t)) - PIO2_LO);
  } else {
    const w = withLo(s, 0);
    const c = (t - w * w) / (s + w);
    const p = 2 * s * pq(t) - (PIO2_LO - 2 * c);
    r = PIO4_HI - (p - (PIO4_HI - 2 * w));
  }
  return hx > 0 ? r : -r;
}

export function acos(x: number): number {
  const hx = hi(x);
  const ix = hx & 0x7fffffff;
  if (ix >= 0x3ff00000) {
    if (((ix - 0x3ff00000) | lo(x)) === 0) return hx > 0 ? 0 : PI + 2 * PIO2_LO;
    return Number.NaN; // |x| > 1, or NaN
  }
  if (ix < 0x3fe00000) {
    if (ix <= 0x3c600000) return PIO2_HI + PIO2_LO;
    return PIO2_HI - (x - (PIO2_LO - x * pq(x * x)));
  }
  if (hx < 0) {
    const z = (1 + x) * 0.5;
    const s = sqrt(z);
    return PI - 2 * (s + (pq(z) * s - PIO2_LO));
  }
  const z = (1 - x) * 0.5;
  const s = sqrt(z);
  const df = withLo(s, 0);
  const c = (z - df * df) / (s + df);
  return 2 * (df + (pq(z) * s + c));
}

// --- exp, log ---------------------------------------------------------------

const O_THRESHOLD = 7.09782712893383973096e2, U_THRESHOLD = -7.45133219101941108420e2;
const LN2_HI = 6.93147180369123816490e-1, LN2_LO = 1.90821492927058770002e-10, INVLN2 = 1.44269504088896338700;
const P1 = 1.66666666666666019037e-1, P2 = -2.77777777770155933842e-3, P3 = 6.61375632143793436117e-5;
const P4 = -1.65339022054652515390e-6, P5 = 4.13813679705723846039e-8;
const TWOM1000 = 9.33263618503218878990e-302;

/** exp of a finite x within range: x = k·ln2 + r, then 2^k · exp(r). */
function expFinite(x: number, hx: number, neg: boolean): number {
  let k = 0, h = x, l = 0;
  if (hx > 0x3fd62e42) {
    if (hx < 0x3ff0a2b2) {
      k = neg ? -1 : 1;
      h = x - k * LN2_HI;
      l = k * LN2_LO;
    } else {
      k = trunc(INVLN2 * x + (neg ? -0.5 : 0.5));
      h = x - k * LN2_HI;
      l = k * LN2_LO;
    }
    x = h - l;
  } else if (hx < 0x3e300000) {
    return 1 + x;
  }
  const t = x * x;
  const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return 1 - ((x * c) / (c - 2) - x);
  const y = 1 - (l - (x * c) / (2 - c) - h);
  if (k >= -1021) return withHi(y, hi(y) + (k << 20));
  return withHi(y, hi(y) + ((k + 1000) << 20)) * TWOM1000;
}

export function exp(x: number): number {
  const hx = hi(x) & 0x7fffffff;
  const neg = hi(x) < 0;
  if (hx >= 0x40862e42) {
    if (Number.isNaN(x)) return x + x;
    if (hx >= 0x7ff00000) return neg ? 0 : x;
    if (x > O_THRESHOLD) return Infinity;
    if (x < U_THRESHOLD) return 0;
  }
  return expFinite(x, hx, neg);
}

const TWO54 = 1.80143985094819840000e16;
const LG1 = 6.666666666666735130e-1, LG2 = 3.999999999940941908e-1, LG3 = 2.857142874366239149e-1;
const LG4 = 2.222219843214978396e-1, LG5 = 1.818357216161805012e-1, LG6 = 1.531383769920937332e-1, LG7 = 1.479819860511658591e-1;

/** log(1 + f) for f near 0 (|f| < 2^-20), plus k·ln2. */
function logTiny(f: number, k: number): number {
  if (f === 0) return k === 0 ? 0 : k * LN2_HI + k * LN2_LO;
  const r = f * f * (0.5 - 0.3333333333333333 * f);
  return k === 0 ? f - r : k * LN2_HI - (r - k * LN2_LO - f);
}

/** log(1 + f) + k·ln2, f in [sqrt(2)/2 - 1, sqrt(2) - 1]; hx the high fraction bits. */
function logMain(f: number, k: number, hx: number): number {
  const s = f / (2 + f);
  const z = s * s;
  const w = z * z;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  const r = t2 + t1;
  if (((hx - 0x6147a) | (0x6b851 - hx)) > 0) {
    const hfsq = 0.5 * f * f;
    if (k === 0) return f - (hfsq - s * (hfsq + r));
    return k * LN2_HI - (hfsq - (s * (hfsq + r) + k * LN2_LO) - f);
  }
  if (k === 0) return f - s * (f - r);
  return k * LN2_HI - (s * (f - r) - k * LN2_LO - f);
}

export function log(x: number): number {
  let hx = hi(x);
  let k = 0;
  if (hx < 0x00100000) {
    if (((hx & 0x7fffffff) | lo(x)) === 0) return -Infinity;
    // A negative x (NaN with the sign bit included); a NaN with the sign bit clear has hx >= 0x7ff00000.
    if (hx < 0) return Number.NaN;
    k -= 54;
    x *= TWO54;
    hx = hi(x);
  }
  if (hx >= 0x7ff00000) return x + x;
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  const i = (hx + 0x95f64) & 0x100000;
  x = withHi(x, hx | (i ^ 0x3ff00000));
  k += i >> 20;
  const f = x - 1;
  if ((0x000fffff & (2 + hx)) < 3) return logTiny(f, k);
  return logMain(f, k, hx);
}

// --- hypot ------------------------------------------------------------------

/** Scales so the squares neither overflow nor underflow: 2^600 and 2^-600. */
const BIG = 4.149515568880993e180, SMALL = 2.409919865102884e-181;

/** sqrt of the sum of squares, adding in argument order; scaled only for very large or small values. */
export function hypot(...values: number[]): number {
  let max = 0;
  let nan = false;
  for (const v of values) {
    const a = fabs(+v);
    if (a === Infinity) return Infinity;
    if (Number.isNaN(a)) nan = true;
    else if (a > max) max = a;
  }
  if (nan) return Number.NaN;
  if (max === 0) return 0;
  const scale = max > 1e150 ? SMALL : max < 1e-150 ? BIG : 1;
  let sum = 0;
  for (const v of values) {
    const a = +v * scale;
    sum += a * a;
  }
  return sqrt(sum) / scale;
}

/** Every function above, by its Math name. */
export const NIGHT_MATHS = { sin, cos, tan, atan, atan2, asin, acos, exp, log, hypot } as const;

/** A Math object with these functions that inherits everything else from `base`. */
export function withNightMaths(base: Math): Math {
  const m = Object.create(base) as Math;
  for (const [name, fn] of Object.entries(NIGHT_MATHS)) Object.defineProperty(m, name, { value: fn, writable: true, configurable: true });
  return m;
}
