"use strict";

/**
 * break_transfinity
 * =================
 * A recursive tetration-tower number library for incremental games.
 *
 * Range story
 * -----------
 *   break_infinity.js   max ~1.8e308            (IEEE-754 double limit)
 *   break_eternity.js   max ~10^^1.8e308         (tetration height stored in one double)
 *   break_transfinity   max ~10^^(10^^(10^^(10^^(10^^1.8e308)))))  (height is itself a tower)
 *   OmegaNum.js         ~10{1000}9e15 by default (maxArrow = 1000, configurable)
 *
 * A value is represented as either:
 *
 *   - a plain double                      { sign, mag, layer: null }         depth 0
 *   - a tower 10^10^...^top                { sign, mag: top, layer: height }   depth 1+
 *
 * where `layer` (the tower height) is itself a Transfinity. Every nesting level
 * of the height raises the ceiling by a whole tetration, and MAX_DEPTH bounds
 * the nesting, which is exactly what keeps the ceiling below OmegaNum.
 *
 * Canonical form
 * --------------
 *   plain: |value| < Number.MAX_VALUE  (any IEEE double, including subnormals)
 *   tower: top in [1, 10), height >= 2 is an integer-valued Transfinity,
 *          and value >= Number.MAX_VALUE
 *
 * Because heights are integer-valued, comparison is lexicographic:
 * compare height first, then top. No slog interpolation is needed to order.
 *
 * Precision: all operations that stay inside the double range are done with
 * native doubles (exact). Above that, addition/subtraction are done in the
 * exponent domain with log1p/expm1, and - unlike break_eternity - they recurse
 * into the tower instead of returning the larger operand at layer >= 2.
 */

const MAX_DEPTH = 6;

const LN10 = Math.LN10;
const LOG10E = Math.LOG10E;
const MAX_DOUBLE = Number.MAX_VALUE;

// ---------------------------------------------------------------------------
// Shared value constructors
// ---------------------------------------------------------------------------

/** Create a plain (depth 0) value from an IEEE double, uncached. */
function makePlainRaw(value) {
  const d = Object.create(Transfinity.prototype);
  if (value === 0) {
    d.sign = 0;
    d.mag = 0;
  } else if (Number.isNaN(value)) {
    d.sign = NaN;
    d.mag = NaN;
  } else {
    d.sign = Math.sign(value);
    d.mag = Math.abs(value);
  }
  d.layer = null;
  d.depth = 0;
  return d;
}

// Small integers are by far the most common operands and tower heights, so
// they are interned: one shared immutable instance instead of one allocation
// per use. This is what keeps nested layers from adding GC pressure in tight
// loops.
const INT_CACHE_MIN = -16;
const INT_CACHE_MAX = 1024;
let intCache = null;

/** Create a plain (depth 0) value from an IEEE double. */
function makePlain(value) {
  if (Number.isInteger(value) && value >= INT_CACHE_MIN && value <= INT_CACHE_MAX) {
    if (intCache === null) intCache = new Array(INT_CACHE_MAX - INT_CACHE_MIN + 1);
    const idx = value - INT_CACHE_MIN;
    let v = intCache[idx];
    if (v === undefined) {
      v = makePlainRaw(value);
      intCache[idx] = v;
    }
    return v;
  }
  return makePlainRaw(value);
}

/** Create an already-canonical tower. No normalization is performed. */
function makeTowerRaw(sign, top, height) {
  const d = Object.create(Transfinity.prototype);
  d.sign = sign;
  d.mag = top;
  d.layer = height;
  d.depth = (height.layer === null ? 0 : height.depth) + 1;
  return d;
}

/** Shallow copy. */
function copy(x) {
  const d = Object.create(Transfinity.prototype);
  d.sign = x.sign;
  d.mag = x.mag;
  d.layer = x.layer;
  d.depth = x.depth;
  return d;
}

// ---------------------------------------------------------------------------
// Constants (assigned after the class declaration)
// ---------------------------------------------------------------------------

let ZERO;
let ONE;
let TWO;
let TEN;
let NAN_VALUE;
let INFINITY_VALUE;
let NEG_INFINITY_VALUE;

// ---------------------------------------------------------------------------
// Predicates
// ---------------------------------------------------------------------------

function isNan(x) {
  return Number.isNaN(x.sign) || Number.isNaN(x.mag);
}

function isInfinityValue(x) {
  return x.layer === null && !Number.isFinite(x.mag) && !Number.isNaN(x.mag);
}

function isFiniteValue(x) {
  if (isNan(x)) return false;
  if (x.layer === null) return Number.isFinite(x.mag);
  return true;
}

function isZero(x) {
  return x.sign === 0;
}

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------

function cmpAbs(a, b) {
  const ai = isInfinityValue(a);
  const bi = isInfinityValue(b);
  if (ai || bi) return ai && bi ? 0 : ai ? 1 : -1;
  if (a.layer === null && b.layer === null) {
    return a.mag > b.mag ? 1 : a.mag < b.mag ? -1 : 0;
  }
  if (a.layer === null) return -1;
  if (b.layer === null) return 1;
  // Common case: both heights are plain doubles, compare them directly
  // instead of going through a full recursive cmp.
  if (a.layer.layer === null && b.layer.layer === null) {
    const la = a.layer.sign * a.layer.mag;
    const lb = b.layer.sign * b.layer.mag;
    if (la !== lb) return la > lb ? 1 : -1;
  } else {
    const c = cmp(a.layer, b.layer);
    if (c !== 0) return c;
  }
  return a.mag > b.mag ? 1 : a.mag < b.mag ? -1 : 0;
}

function cmp(a, b) {
  if (a.layer === null && b.layer === null) {
    const av = a.sign * a.mag;
    const bv = b.sign * b.mag;
    if (av !== av || bv !== bv) return NaN;
    return av < bv ? -1 : av > bv ? 1 : 0;
  }
  if (isNan(a) || isNan(b)) return NaN;
  if (a.sign !== b.sign) return a.sign < b.sign ? -1 : 1;
  if (a.sign === 0) return 0;
  const c = cmpAbs(a, b);
  return a.sign > 0 || c === 0 ? c : -c;
}

function eq(a, b) {
  if (a.layer === null && b.layer === null) {
    return a.sign * a.mag === b.sign * b.mag; // NaN stays false, -0 == 0
  }
  if (isNan(a) || isNan(b)) return false;
  if (a.sign !== b.sign || a.sign === 0) return a.sign === b.sign;
  if (a.layer === null || b.layer === null) return false; // only one is a tower
  return a.mag === b.mag && eq(a.layer, b.layer);
}

function lt(a, b) {
  return cmp(a, b) < 0;
}
function lte(a, b) {
  const c = cmp(a, b);
  return c <= 0; // NaN -> false
}
function gt(a, b) {
  return cmp(a, b) > 0;
}
function gte(a, b) {
  const c = cmp(a, b);
  return c >= 0;
}
function neq(a, b) {
  return !eq(a, b);
}

// ---------------------------------------------------------------------------
// Canonicalization
// ---------------------------------------------------------------------------

/**
 * Build a canonical value from (sign, top, height) meaning sign * E^height(top),
 * where E(v) = 10^v. `height` must be >= 0.
 */
function makeTower(sign, top, height) {
  if (sign === 0 || top === 0) return ZERO;
  if (Number.isNaN(top) || Number.isNaN(sign) || isNan(height)) return NAN_VALUE;
  if (!Number.isFinite(top)) {
    if (top === Infinity) return sign > 0 ? INFINITY_VALUE : NEG_INFINITY_VALUE;
    return NAN_VALUE;
  }
  if (height.sign < 0) height = ZERO;
  if (isInfinityValue(height)) return sign > 0 ? INFINITY_VALUE : NEG_INFINITY_VALUE;

  // Fold the fractional part of a double height into the top exponent:
  //   E^(k+f)(t) = E^k(t * 10^f)
  if (height.layer === null) {
    const h = height.sign * height.mag;
    const k = Math.floor(h);
    const f = h - k;
    if (f > 0) top *= Math.pow(10, f);
    height = makePlain(k);
  }

  // Try to collapse into the plain double range first. (With a height of at
  // least 3 and top >= 1 the value is >= 10^10^10, far beyond a double.)
  if (height.layer === null && !(top >= 1 && top < 10 && height.sign * height.mag >= 3)) {
    let v = top;
    const rem = Math.round(height.sign * height.mag);
    let i = 0;
    while (i < rem && i < 64) {
      const nv = Math.pow(10, v);
      if (!Number.isFinite(nv) || nv >= MAX_DOUBLE || nv === v) break;
      v = nv;
      i++;
    }
    if (i >= rem) {
      if (v < MAX_DOUBLE) return makePlain(sign * v);
    }
    top = v;
    height = makePlain(rem - i);
  }

  // Push the top exponent into the height until top is in [1, 10).
  let guard = 0;
  while (top >= 10 && guard++ < 4096) {
    top = Math.log10(top);
    height = add(height, ONE);
  }
  while (top < 1 && guard++ < 4096) {
    top = Math.pow(10, top);
    height = sub(height, ONE);
    if (height.sign < 0) {
      // Would be negative height: value is small, clamp.
      height = ZERO;
      break;
    }
  }

  if (!Number.isFinite(top) || top !== top) return sign > 0 ? INFINITY_VALUE : NEG_INFINITY_VALUE;

  // Defensive: a fully collapsed height means a plain value.
  if (height.sign === 0) return makePlain(sign * top);

  const depth = (height.layer === null ? 0 : height.depth) + 1;
  if (depth > MAX_DEPTH) return sign > 0 ? INFINITY_VALUE : NEG_INFINITY_VALUE;

  return makeTowerRaw(sign, top, height);
}

// ---------------------------------------------------------------------------
// Basic arithmetic
// ---------------------------------------------------------------------------

function neg(x) {
  if (x.sign === 0) return x;
  const d = copy(x);
  d.sign = -x.sign;
  return d;
}

function abs(x) {
  return x.sign < 0 ? neg(x) : x;
}

function add(a, b) {
  if (isNan(a) || isNan(b)) return NAN_VALUE;
  if (isInfinityValue(a) || isInfinityValue(b)) {
    if (isInfinityValue(a) && isInfinityValue(b) && a.sign !== b.sign) return NAN_VALUE;
    return isInfinityValue(a) ? a : b;
  }
  if (a.sign === 0) return b;
  if (b.sign === 0) return a;
  // Most common case in games: two plain doubles.
  if (a.layer === null && b.layer === null && Number.isFinite(a.mag) && Number.isFinite(b.mag)) {
    const r = a.sign * a.mag + b.sign * b.mag;
    if (Number.isFinite(r)) return makePlain(r);
  }
  if (a.sign === b.sign) {
    const r = cmpAbs(a, b) >= 0 ? addAbs(abs(a), abs(b)) : addAbs(abs(b), abs(a));
    return a.sign > 0 ? r : neg(r);
  }
  const c = cmpAbs(a, b);
  if (c === 0) return ZERO;
  if (c > 0) {
    const r = subAbs(abs(a), abs(b));
    return a.sign > 0 ? r : neg(r);
  }
  const r = subAbs(abs(b), abs(a));
  return b.sign > 0 ? r : neg(r);
}

/** x + y for x >= y > 0. */
function addAbs(x, y) {
  if (x.layer === null && y.layer === null) {
    const s = x.mag + y.mag;
    if (Number.isFinite(s)) return makePlain(s);
    // Overflow: fall through to the tower algorithm.
  }
  const X = log10(x);
  const Y = log10(y);

  let d;
  if (X.layer === null && Y.layer === null) {
    d = Y.mag - X.mag; // <= 0
  } else if (X.layer !== null && Y.layer !== null) {
    if (cmp(X.layer, Y.layer) !== 0) return x;
    if (X.mag !== Y.mag) return x;
    d = 0;
  } else {
    // One of them is a tower: the difference is negligible.
    return x;
  }

  if (d < -300) return x;
  const logf = Math.log1p(Math.exp(d * LN10)) / LN10; // log10(1 + 10^d)
  return pow10(add(X, makePlain(logf)));
}

/** x - y for x >= y > 0. */
function subAbs(x, y) {
  if (x.layer === null && y.layer === null) {
    const s = x.mag - y.mag;
    if (s > 0) return makePlain(s);
    return ZERO;
  }
  const X = log10(x);
  const Y = log10(y);

  let d;
  if (X.layer === null && Y.layer === null) {
    d = Y.mag - X.mag; // <= 0
  } else if (X.layer !== null && Y.layer !== null) {
    if (cmp(X.layer, Y.layer) !== 0) return x;
    if (X.mag !== Y.mag) return x;
    d = 0;
  } else {
    return x;
  }

  if (d < -300) return x;
  if (d === 0) return ZERO;
  const logf = Math.log10(-Math.expm1(d * LN10)); // log10(1 - 10^d)
  return pow10(add(X, makePlain(logf)));
}

function sub(a, b) {
  return add(a, neg(b));
}

function mul(a, b) {
  if (isNan(a) || isNan(b)) return NAN_VALUE;
  if (isInfinityValue(a) || isInfinityValue(b)) {
    if (a.sign === 0 || b.sign === 0) return NAN_VALUE;
    return a.sign === b.sign ? INFINITY_VALUE : NEG_INFINITY_VALUE;
  }
  if (a.sign === 0 || b.sign === 0) return ZERO;
  if (a.layer === null && a.mag === 1) return a.sign > 0 ? b : neg(b);
  if (b.layer === null && b.mag === 1) return b.sign > 0 ? a : neg(a);
  if (a.layer === null && b.layer === null) {
    const r = a.mag * b.mag;
    if (Number.isFinite(r) && r < MAX_DOUBLE) return makePlain(a.sign * b.sign * r);
  }
  // A plain factor cannot change a deep tower at its stored precision.
  if (a.layer !== null && a.layer.layer !== null && b.layer === null) {
    return a.sign === b.sign ? a : neg(a);
  }
  if (b.layer !== null && b.layer.layer !== null && a.layer === null) {
    return a.sign === b.sign ? b : neg(b);
  }
  const r = pow10(add(log10(abs(a)), log10(abs(b))));
  return a.sign === b.sign ? r : neg(r);
}

function div(a, b) {
  if (isNan(a) || isNan(b)) return NAN_VALUE;
  if (b.sign === 0) {
    if (a.sign === 0) return NAN_VALUE;
    return a.sign > 0 ? INFINITY_VALUE : NEG_INFINITY_VALUE;
  }
  if (isInfinityValue(a) || isInfinityValue(b)) {
    if (isInfinityValue(a) && isInfinityValue(b)) return NAN_VALUE;
    if (isInfinityValue(a)) return a.sign === b.sign ? INFINITY_VALUE : NEG_INFINITY_VALUE;
    return ZERO;
  }
  if (a.sign === 0) return ZERO;
  if (b.layer === null && b.mag === 1) return b.sign > 0 ? a : neg(a);
  if (a.layer === null && b.layer !== null && b.layer.layer !== null) return ZERO; // underflow
  if (a.layer === null && b.layer === null) {
    const r = a.mag / b.mag;
    if (Number.isFinite(r) && r < MAX_DOUBLE) return makePlain((a.sign * b.sign * r) || 0);
    if (r === 0) return ZERO; // underflow below the smallest double
  }
  // A plain divisor cannot change a deep tower at its stored precision.
  if (a.layer !== null && a.layer.layer !== null && b.layer === null) {
    return a.sign === b.sign ? a : neg(a);
  }
  const r = pow10(sub(log10(abs(a)), log10(abs(b))));
  return a.sign === b.sign ? r : neg(r);
}

function recip(x) {
  return div(ONE, x);
}

// ---------------------------------------------------------------------------
// Logarithm / exponentiation
// ---------------------------------------------------------------------------

function log10(x) {
  if (isNan(x)) return NAN_VALUE;
  if (x.sign < 0) return NAN_VALUE;
  if (x.sign === 0) return NEG_INFINITY_VALUE;
  if (x.layer === null) {
    if (!Number.isFinite(x.mag)) return INFINITY_VALUE;
    return makePlain(Math.log10(x.mag));
  }
  const h = x.layer;
  if (h.layer !== null) return makeTowerRaw(1, x.mag, h); // h - 1 == h at precision
  if (h.mag >= 4) return makeTowerRaw(1, x.mag, makePlain(h.mag - 1));
  return makeTower(1, x.mag, makePlain(h.mag - 1));
}

function ln(x) {
  return mul(log10(x), makePlain(LN10));
}

function log(x, base) {
  const b = fromValue(base);
  return div(log10(x), log10(b));
}

function pow10(x) {
  if (isNan(x)) return NAN_VALUE;
  if (x.sign === 0) return ONE;
  if (x.layer === null) {
    const v = x.sign * x.mag;
    if (!Number.isFinite(v)) return v > 0 ? INFINITY_VALUE : ZERO;
    const r = Math.pow(10, v);
    if (Number.isFinite(r) && r < MAX_DOUBLE) return makePlain(r);
    return makeTower(1, v, ONE);
  }
  if (x.sign < 0) return ZERO; // 10^(-astronomical) underflows
  const h = x.layer;
  if (h.layer !== null) return makeTowerRaw(1, x.mag, h); // h + 1 == h at precision
  return makeTower(1, x.mag, makePlain(h.mag + 1));
}

function exp(x) {
  return pow10(mul(x, makePlain(LOG10E)));
}

function isInteger(x) {
  if (x.layer !== null) return true;
  const v = x.sign * x.mag;
  return Number.isInteger(v) || Math.abs(v) >= 9007199254740992;
}

function isEvenInteger(x) {
  if (x.layer !== null) return true;
  const v = x.sign * x.mag;
  if (Math.abs(v) >= 9007199254740992) return true;
  return Number.isInteger(v) && Math.abs(v % 2) === 0;
}

function pow(a, b) {
  if (isNan(a) || isNan(b)) return NAN_VALUE;
  if (b.sign === 0) return ONE;
  if (a.sign === 1 && a.layer === null && a.mag === 1) return ONE;
  if (a.sign === 0) return b.sign > 0 ? ZERO : INFINITY_VALUE;
  if (b.sign === 1 && b.layer === null && b.mag === 1) return a;
  if (a.layer === null && b.layer === null) {
    const base = a.sign * a.mag;
    const e = b.sign * b.mag;
    const r = Math.pow(base, e);
    if (Number.isNaN(r)) return NAN_VALUE;
    if (Number.isFinite(r) && Math.abs(r) < MAX_DOUBLE) return makePlain(r);
    if (!Number.isFinite(r) && (!Number.isFinite(base) || !Number.isFinite(e))) {
      return makePlain(r);
    }
    // Overflow: continue with the tower algorithm.
  }
  const r = pow10(mul(b, log10(abs(a))));
  if (a.sign < 0) {
    if (!isInteger(b)) return NAN_VALUE;
    if (!isEvenInteger(b)) return neg(r);
  }
  return r;
}

function sqrt(x) {
  return pow(x, makePlain(0.5));
}

// ---------------------------------------------------------------------------
// slog / tetration (base 10)
// ---------------------------------------------------------------------------

/** Iterated-logarithm count: inverse of tetrate10. */
function slog(x) {
  if (isNan(x)) return NAN_VALUE;
  if (x.sign < 0) return NAN_VALUE;
  if (x.sign === 0) return NEG_INFINITY_VALUE;
  if (x.layer !== null) {
    return add(x.layer, makePlain(Math.log10(x.mag)));
  }
  let v = x.mag;
  let count = 0;
  while (v >= 10 && count < 100) {
    v = Math.log10(v);
    count++;
  }
  return makePlain(count + Math.log10(v));
}

/** Tetration base 10: 10^^height (height may be fractional or enormous). */
function tetrate10(height) {
  return makeTower(1, 1, fromValue(height));
}

/** Add `diff` to the slog of x (i.e. move along the tetration ladder). */
function layeradd10(x, diff) {
  return tetrate10(add(slog(x), fromValue(diff)));
}

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

function toNumber(x) {
  if (isNan(x)) return NaN;
  if (x.layer === null) return x.sign * x.mag;
  const h = toNumber(x.layer);
  if (!Number.isFinite(h)) return Infinity;
  let v = x.mag;
  const n = Math.floor(h);
  for (let i = 0; i < n && i < 100; i++) {
    v = Math.pow(10, v);
    if (!Number.isFinite(v)) return v;
  }
  return v;
}

function fromValue(value) {
  if (value instanceof Transfinity) return value;
  if (typeof value === "number") return makePlain(value);
  if (typeof value === "bigint") return makePlain(Number(value));
  if (typeof value === "string") return parseString(value);
  if (value && typeof value === "object") {
    if ("sign" in value && "mag" in value) {
      const layer = value.layer == null ? ZERO : fromValue(value.layer);
      return makeTower(value.sign, value.mag, layer);
    }
    if ("mantissa" in value && "exponent" in value) {
      return mul(fromValue(value.mantissa), pow10(fromValue(value.exponent)));
    }
    if ("top" in value && "height" in value) {
      return makeTower(1, value.top, fromValue(value.height));
    }
  }
  return NAN_VALUE;
}

function formatDouble(v) {
  if (v === 0) return "0";
  if (v >= 1e-6 && v < 1e21) return String(v);
  const e = Math.floor(Math.log10(v));
  const m = v / Math.pow(10, e);
  return String(Number(m.toPrecision(17))) + "e" + e;
}

/**
 * Scientific mantissa, break_eternity-style (`m` / `mantissa`).
 * For towers beyond the double range this degrades to +/-1 like break_eternity.
 */
function mantissaOf(x) {
  if (x.layer === null) {
    if (x.mag === 0 || !Number.isFinite(x.mag)) return x.sign * x.mag;
    const e = Math.floor(Math.log10(x.mag));
    return (x.sign * x.mag) / Math.pow(10, e);
  }
  if (x.layer.layer === null && x.layer.sign * x.layer.mag === 2) {
    const l = Math.pow(10, x.mag); // log10(value) <= 1e10
    const e = Math.floor(l);
    return x.sign * Math.pow(10, l - e);
  }
  return x.sign;
}

/** Scientific exponent, break_eternity-style (`e` / `exponent`). */
function exponentOf(x) {
  if (x.layer === null) {
    if (x.mag === 0) return 0;
    if (!Number.isFinite(x.mag)) return x.mag;
    return Math.floor(Math.log10(x.mag));
  }
  if (x.layer.layer === null && x.layer.sign * x.layer.mag === 2) {
    return Math.floor(Math.pow(10, x.mag));
  }
  return Infinity;
}

function toString(x) {
  if (isNan(x)) return "NaN";
  if (x.layer === null) {
    if (x.sign === 0) return "0";
    const v = x.sign * x.mag;
    if (!Number.isFinite(v)) return v > 0 ? "Infinity" : "-Infinity";
    return (x.sign < 0 ? "-" : "") + formatDouble(x.mag);
  }
  const prefix = x.sign < 0 ? "-" : "";
  const mag = formatDouble(x.mag);
  if (x.layer.layer === null) {
    const h = x.layer.sign * x.layer.mag;
    if (h <= 4) return prefix + "e".repeat(h) + mag;
    return prefix + "(e^" + formatDouble(h) + ")" + mag;
  }
  return prefix + "(e^" + toString(x.layer) + ")" + mag;
}

function toStringWithDecimalPlaces(x, places) {
  if (isNan(x)) return "NaN";
  if (x.layer === null) {
    const v = x.sign * x.mag;
    if (!Number.isFinite(v)) return String(v);
    if (x.mag < 1e21 && x.mag > 1e-7) return v.toFixed(places);
    const e = Math.floor(Math.log10(x.mag));
    const m = x.sign * x.mag / Math.pow(10, e);
    return m.toFixed(places) + "e" + formatDouble(e);
  }
  const prefix = x.sign < 0 ? "-" : "";
  const mag = x.mag.toFixed(places);
  if (x.layer.layer === null) {
    const h = x.layer.sign * x.layer.mag;
    if (h <= 4) return prefix + "e".repeat(h) + mag;
    return prefix + "(e^" + formatDouble(h) + ")" + mag;
  }
  return prefix + "(e^" + toString(x.layer) + ")" + mag;
}

function parseString(str) {
  let s = String(str).trim().toLowerCase().replace(/,/g, "").replace(/\s+/g, "");
  if (s === "nan") return NAN_VALUE;
  if (s === "infinity" || s === "inf") return INFINITY_VALUE;
  if (s === "-infinity" || s === "-inf") return NEG_INFINITY_VALUE;
  let sign = 1;
  if (s[0] === "-") {
    sign = -1;
    s = s.slice(1);
  } else if (s[0] === "+") {
    s = s.slice(1);
  }
  // a^^h tetration
  const tetr = s.split("^^");
  if (tetr.length === 2) {
    const base = parseFloat(tetr[0]);
    const height = parseFloat(tetr[1]);
    if (Number.isFinite(base) && Number.isFinite(height)) {
      let r;
      if (base === 10) {
        r = tetrate10(makePlain(height));
      } else {
        // small heights only for other bases
        r = ONE;
        const whole = Math.floor(height);
        const frac = height - whole;
        for (let i = 0; i < whole && i < 1000; i++) r = pow(makePlain(base), r);
        if (frac > 0) r = pow(makePlain(base), r);
        if (whole >= 1000) r = tetrate10(makePlain(height)); // fallback: base-10 approximation
      }
      return sign < 0 ? neg(r) : r;
    }
  }
  // recursive tower form produced by toString: E(top)#height  (lowercased)
  if (s.startsWith("e(")) {
    let nesting = 0;
    let end = -1;
    for (let i = 1; i < s.length; i++) {
      if (s[i] === "(") nesting++;
      else if (s[i] === ")") {
        nesting--;
        if (nesting === 0) {
          end = i;
          break;
        }
      }
    }
    if (end > 0 && s[end + 1] === "#") {
      const top = parseFloat(s.slice(2, end));
      let heightStr = s.slice(end + 2);
      // strip balanced outer parentheses
      while (heightStr[0] === "(" && heightStr[heightStr.length - 1] === ")") {
        heightStr = heightStr.slice(1, -1);
      }
      const height = parseString(heightStr);
      if (Number.isFinite(top) && !height.isNan()) {
        const r = makeTower(1, top, height);
        return sign < 0 ? neg(r) : r;
      }
    }
  }
  // break_eternity-style "(e^layer)mag" tower form
  if (s.startsWith("(e^")) {
    let nesting = 0;
    let end = -1;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "(") nesting++;
      else if (s[i] === ")") {
        nesting--;
        if (nesting === 0) {
          end = i;
          break;
        }
      }
    }
    if (end > 0) {
      const height = parseString(s.slice(3, end));
      const top = parseFloat(s.slice(end + 1));
      if (Number.isFinite(top) && !height.isNan()) {
        const r = makeTower(1, top, height);
        return sign < 0 ? neg(r) : r;
      }
    }
  }
  // hyper-E: leading e's, e.g. "e308" = 1e308, "ee10" = 10^10^10
  let ecount = 0;
  while (s[ecount] === "e") ecount++;
  if (ecount > 0) {
    const v = parseFloat(s.slice(ecount));
    if (!Number.isFinite(v)) return NAN_VALUE;
    let r = makePlain(v);
    for (let i = 0; i < ecount; i++) r = pow10(r);
    return sign < 0 ? neg(r) : r;
  }
  // right-associative ^ chains
  const carets = s.split("^");
  if (carets.length >= 2) {
    let result = makePlain(parseFloat(carets[carets.length - 1]));
    for (let i = carets.length - 2; i >= 0; i--) {
      const base = parseFloat(carets[i]);
      if (!Number.isFinite(base)) return NAN_VALUE;
      result = base === 10 ? pow10(result) : pow(makePlain(base), result);
    }
    return sign < 0 ? neg(result) : result;
  }
  const v = parseFloat(s);
  if (Number.isNaN(v)) return NAN_VALUE;
  return makePlain(sign * v);
}

// ---------------------------------------------------------------------------
// The Transfinity class
// ---------------------------------------------------------------------------

class Transfinity {
  constructor(value = 0) {
    const d = fromValue(value);
    this.sign = d.sign;
    this.mag = d.mag;
    this.layer = d.layer;
    this.depth = d.depth;
  }

  // -- basic predicates ------------------------------------------------------
  isNan() {
    return isNan(this);
  }
  isFinite() {
    return isFiniteValue(this);
  }
  isZero() {
    return this.sign === 0;
  }
  isPositive() {
    return this.sign > 0;
  }
  isNegative() {
    return this.sign < 0;
  }

  // -- unary -----------------------------------------------------------------
  abs() {
    return abs(this);
  }
  neg() {
    return neg(this);
  }
  negate() {
    return neg(this);
  }
  reciprocal() {
    return recip(this);
  }
  recip() {
    return recip(this);
  }

  // -- binary ----------------------------------------------------------------
  add(v) {
    return add(this, fromValue(v));
  }
  plus(v) {
    return this.add(v);
  }
  sub(v) {
    return sub(this, fromValue(v));
  }
  subtract(v) {
    return this.sub(v);
  }
  minus(v) {
    return this.sub(v);
  }
  mul(v) {
    return mul(this, fromValue(v));
  }
  multiply(v) {
    return this.mul(v);
  }
  times(v) {
    return this.mul(v);
  }
  div(v) {
    return div(this, fromValue(v));
  }
  divide(v) {
    return this.div(v);
  }
  pow(v) {
    return pow(this, fromValue(v));
  }
  root(v) {
    return pow(this, recip(fromValue(v)));
  }
  sqrt() {
    return sqrt(this);
  }
  sqr() {
    return pow(this, TWO);
  }
  log10() {
    return log10(this);
  }
  log(base) {
    return log(this, base);
  }
  ln() {
    return ln(this);
  }
  exp() {
    return exp(this);
  }
  pow10() {
    return pow10(this);
  }
  slog() {
    return slog(this);
  }
  tetrate10(height) {
    return tetrate10(height);
  }
  layeradd10(diff) {
    return layeradd10(this, diff);
  }

  // -- comparison ------------------------------------------------------------
  cmp(v) {
    return cmp(this, fromValue(v));
  }
  compare(v) {
    return this.cmp(v);
  }
  cmpAbs(v) {
    return cmpAbs(abs(this), abs(fromValue(v)));
  }
  eq(v) {
    return eq(this, fromValue(v));
  }
  equals(v) {
    return this.eq(v);
  }
  neq(v) {
    return neq(this, fromValue(v));
  }
  lt(v) {
    return lt(this, fromValue(v));
  }
  lte(v) {
    return lte(this, fromValue(v));
  }
  gt(v) {
    return gt(this, fromValue(v));
  }
  gte(v) {
    return gte(this, fromValue(v));
  }
  max(v) {
    const d = fromValue(v);
    return gt(this, d) ? this : d;
  }
  min(v) {
    const d = fromValue(v);
    return lt(this, d) ? this : d;
  }
  maxabs(v) {
    const d = fromValue(v);
    return cmpAbs(this, d) < 0 ? d : this;
  }
  clamp(lo, hi) {
    return this.max(lo).min(hi);
  }

  // -- rounding (tower values are integer-valued at stored precision) --------
  floor() {
    if (this.layer === null) return makePlain(Math.floor(this.sign * this.mag));
    return this;
  }
  ceil() {
    if (this.layer === null) return makePlain(Math.ceil(this.sign * this.mag));
    return this;
  }
  round() {
    if (this.layer === null) return makePlain(Math.round(this.sign * this.mag));
    return this;
  }
  trunc() {
    if (this.layer === null) return makePlain(Math.trunc(this.sign * this.mag));
    return this;
  }

  // -- break_eternity-style numeric interface --------------------------------
  get m() {
    return mantissaOf(this);
  }
  get e() {
    return exponentOf(this);
  }
  get mantissa() {
    return mantissaOf(this);
  }
  get exponent() {
    return exponentOf(this);
  }
  get s() {
    return this.sign;
  }

  // -- conversion ------------------------------------------------------------
  toNumber() {
    return toNumber(this);
  }
  toString() {
    return toString(this);
  }
  toStringWithDecimalPlaces(places) {
    return toStringWithDecimalPlaces(this, places);
  }
  toExponential(places) {
    if (this.layer === null) return (this.sign * this.mag).toExponential(places);
    return toStringWithDecimalPlaces(this, places == null ? 17 : places);
  }
  toFixed(places) {
    if (this.layer === null) return (this.sign * this.mag).toFixed(places);
    return toStringWithDecimalPlaces(this, places == null ? 0 : places);
  }
  toPrecision(places) {
    if (places == null) return this.toString();
    if (this.e <= -7) return this.toExponential(places - 1);
    if (places > this.e) return this.toFixed(places - this.exponent - 1);
    return this.toExponential(places - 1);
  }
  valueOf() {
    return toString(this);
  }
  toJSON() {
    return {
      sign: this.sign,
      mag: this.mag,
      layer: this.layer === null ? null : this.layer.toJSON(),
    };
  }

  clone() {
    return copy(this);
  }

  // -- statics ---------------------------------------------------------------
  static fromNumber(n) {
    return makePlain(n);
  }
  static fromString(s) {
    return parseString(s);
  }
  static fromComponents(sign, layer, mag) {
    return makeTower(sign, mag, fromValue(layer));
  }
  static fromComponents_noNormalize(sign, layer, mag) {
    return makeTower(sign, mag, fromValue(layer));
  }
  static fromMantissaExponent(mantissa, exponent) {
    return mul(fromValue(mantissa), pow10(fromValue(exponent)));
  }
  static fromMantissaExponent_noNormalize(mantissa, exponent) {
    return Transfinity.fromMantissaExponent(mantissa, exponent);
  }
  static fromJSON(json) {
    return fromValue(json);
  }
  static add(a, b) {
    return add(fromValue(a), fromValue(b));
  }
  static sub(a, b) {
    return sub(fromValue(a), fromValue(b));
  }
  static mul(a, b) {
    return mul(fromValue(a), fromValue(b));
  }
  static div(a, b) {
    return div(fromValue(a), fromValue(b));
  }
  static pow(a, b) {
    return pow(fromValue(a), fromValue(b));
  }
  static log10(a) {
    return log10(fromValue(a));
  }
  static log(a, b) {
    return log(fromValue(a), b);
  }
  static ln(a) {
    return ln(fromValue(a));
  }
  static exp(a) {
    return exp(fromValue(a));
  }
  static pow10(a) {
    return pow10(fromValue(a));
  }
  static slog(a) {
    return slog(fromValue(a));
  }
  static tetrate10(h) {
    return tetrate10(h);
  }
  static layeradd10(x, diff) {
    return layeradd10(fromValue(x), diff);
  }
  static cmp(a, b) {
    return cmp(fromValue(a), fromValue(b));
  }
  static eq(a, b) {
    return eq(fromValue(a), fromValue(b));
  }
  static lt(a, b) {
    return lt(fromValue(a), fromValue(b));
  }
  static lte(a, b) {
    return lte(fromValue(a), fromValue(b));
  }
  static gt(a, b) {
    return gt(fromValue(a), fromValue(b));
  }
  static gte(a, b) {
    return gte(fromValue(a), fromValue(b));
  }
  static max(a, b) {
    return fromValue(a).max(b);
  }
  static min(a, b) {
    return fromValue(a).min(b);
  }
  static clamp(x, lo, hi) {
    return fromValue(x).clamp(lo, hi);
  }
  static sqrt(a) {
    return sqrt(fromValue(a));
  }
}

ZERO = makePlain(0);
ONE = makePlain(1);
TWO = makePlain(2);
TEN = makePlain(10);
NAN_VALUE = makePlain(NaN);
INFINITY_VALUE = makePlain(Infinity);
NEG_INFINITY_VALUE = makePlain(-Infinity);

Transfinity.ZERO = ZERO;
Transfinity.ONE = ONE;
Transfinity.TWO = TWO;
Transfinity.TEN = TEN;
Transfinity.NAN = NAN_VALUE;
Transfinity.INFINITY = INFINITY_VALUE;
Transfinity.NEG_INFINITY = NEG_INFINITY_VALUE;
Transfinity.MAX_DEPTH = MAX_DEPTH;

// break_eternity-compatible aliases
Transfinity.dZero = ZERO;
Transfinity.dOne = ONE;
Transfinity.dTwo = TWO;
Transfinity.dTen = TEN;
Transfinity.dNaN = NAN_VALUE;
Transfinity.dInf = INFINITY_VALUE;
Transfinity.dNegInf = NEG_INFINITY_VALUE;
Transfinity.fromValue = fromValue;
Transfinity.fromValue_noAlloc = fromValue;

module.exports = Transfinity;
module.exports.Transfinity = Transfinity;
module.exports.default = Transfinity;
