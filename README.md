# break_transfinity

A number library for incremental games whose range sits **above
[break_eternity.js](https://github.com/Patashu/break_eternity.js) and below
[OmegaNum.js](https://github.com/Naruyoko/OmegaNum.js)** - with a plain-double
fast path that keeps ordinary game math exact.

```js
const T = require("break_transfinity");

const cookies = T.fromNumber(1e15).mul(1e300);   // 1e315, beyond a double
cookies.log10();                                 // 315
T.tetrate10(cookies.slog());                      // back to ~1e315

const absurd = T.tetrate10(T.tetrate10(10));      // 10^^(10^^10) - beyond break_eternity
absurd.toString();                               // "(e^(eee1))1"
```

## Range

| Library | Largest finite value |
| --- | --- |
| break_infinity.js | ~1.8e308 (IEEE-754 double limit) |
| break_eternity.js | ~10^^1.8e308 |
| **break_transfinity** | **~10^^(10^^(10^^(10^^(10^^(10^^1.8e308)))))** at the default `MAX_DEPTH = 6` |
| OmegaNum.js |  $$
10 \uparrow^{1000} (9 \times 10^{15}) \approx f_\omega(1001)
$$
 |

The smallest positive value is the smallest subnormal double (`5e-324`);
anything smaller underflows to zero (the same floor break_infinity has).

The ceiling is a configurable nesting limit, not a fixed format limit: with
`MAX_DEPTH` set higher the library can go further, but by default it stays
comfortably below OmegaNum's hyper-operator arrays.

## Why "transfinity"?

A value is a tower `10^10^...^top`, and the **height of that tower is itself a
number of the same kind**. Each nesting level of the height adds an entire
tetration to the ceiling:

- depth 0 - a plain IEEE-754 double (exact, fast path)
- depth 1 - `10^^(plain height)` - break_eternity territory
- depth 2 - `10^^(10^^(plain))` - far beyond break_eternity
- ...
- depth `MAX_DEPTH` - the ceiling

## Representation

```js
{ sign: 1, mag: 2.477, layer: { sign: 1, mag: 1, layer: 5 } }  // +10^^(2.477 + 10^^5-ish)
```

Canonical form:

- **plain** (`layer === null`): any IEEE double with `|x| < Number.MAX_VALUE`
- **tower**: `mag` (the top exponent) in `[1, 10)`, and `layer` (the height) an
  integer-valued Transfinity of depth at most `MAX_DEPTH - 1`

Because tower heights are integer-valued, comparison is lexicographic: compare
the height first, then the top exponent. No interpolation is needed just to
order two numbers, which keeps ordering exact and total.

## Accuracy

- Everything that fits in a double is computed with native doubles: exact.
- Above the double range, addition and subtraction work in the exponent domain
  using `log1p`/`expm1`, avoiding the cancellation of `log10(1 + eps)`.
- Unlike break_eternity (which returns the larger operand for `add` at
  layer >= 2), break_transfinity recurses into the tower. For example
  `x.add(x.div(2))` really is `1.5x` at layer 2, where break_eternity returns
  `x`.

Limitations (shared with all tower-based libraries): the top exponent has one
double of precision, so factors that only show up in the last digits of a very
tall tower are not representable. When two values are equal at stored
precision, arithmetic treats them as equal.

## Formatting-library interoperability

break_transfinity exposes the same numeric surface that break_eternity-style
formatters use:

```js
x.mantissa  x.exponent  x.m  x.e  x.s
x.toStringWithDecimalPlaces(3)  x.toExponential(3)  x.toFixed(3)  x.toPrecision(3)
x.valueOf()  // same as x.toString()
```

`toString()` follows break_eternity's conventions: `"ee5"` for `10^10^5`, and
`"(e^height)top"` once the height no longer fits the repeated-`e` form. The
parser accepts those forms back (`"(e^(eee1))1"`, `"eee1"`, `"10^^4"`,
`"1e308"`).

ADNotations (`@antimatter-dimensions/notations`) currently converts its input
through break_infinity's `Decimal.fromValue_noAlloc`, which only accepts
break_infinity Decimals, numbers or strings - so no other big-number class can
be passed to it directly, break_eternity included. The bridge is our
break_infinity-compatible `toString()`:

```js
const AD = require("@antimatter-dimensions/notations");
new AD.StandardNotation().format(x.toString()); // works while x is in double range
new AD.StandardNotation().format(x.toNumber()); // same for plain values
```

Any formatter that duck-types on `mantissa`/`exponent`/`log10`/`plus`/`div`/
`toNumber` (the break_eternity convention) works with Transfinity values
directly.

## API

`Transfinity` values are immutable. Anywhere a value is accepted you can pass a
`number`, a `string` (`"1e308"`, `"ee10"`, `"10^^4"`), a `Transfinity`, or a
`{ sign, mag, layer }` object.

```js
// construct
T.fromNumber(n)  T.fromString(s)  T.fromComponents(sign, layer, mag)  new T(value)

// arithmetic
x.add(y)  x.sub(y)  x.mul(y)  x.div(y)  x.pow(y)  x.root(y)
x.neg()   x.abs()   x.recip() x.sqrt()  x.sqr()

// logs / exponentials
x.log10()  x.ln()  x.log(base)  x.exp()  x.pow10()

// hyper-operations
x.slog()             // iterated-log count, inverse of tetrate10
x.tetrate10(height)  // 10^^height, height may be fractional or enormous
x.layeradd10(diff)   // move along the tetration ladder

// comparison
x.cmp(y)  x.eq(y)  x.lt(y)  x.lte(y)  x.gt(y)  x.gte(y)
x.max(y)  x.min(y) x.maxabs(y)  x.clamp(lo, hi)

// conversion
x.toNumber()  x.toString()  x.toJSON()  T.fromJSON(json)
x.floor()  x.ceil()  x.round()  x.trunc()

// constants
T.ZERO  T.ONE  T.TWO  T.TEN  T.NAN  T.INFINITY  T.NEG_INFINITY  T.MAX_DEPTH
```

Static versions of the arithmetic and comparison functions are available too
(`T.add(a, b)`, `T.pow(a, b)`, ...).

## Performance

`npm run bench` compares against the real `break_eternity.js` and
`break_infinity.js` packages. Each scenario runs in its own process and each
measurement is the best of several timed trials. Numbers come from a shared,
noisy VM, so treat them as relative, not absolute:

```
=== game numbers (~1e6) ===
               transfinity break_eternity break_infinity
add                1912274        54664       764225
mul                1992078       280363       549017
div                 583107       228540        32344
pow(1.5)           1148417        25989       355132
log10              3932112       338226      3038871
cmp               16627343      2404405       622968

=== large plain (~1e300) ===
               transfinity break_eternity break_infinity
add                 139155        56549      1277058
mul                  92634       114251       407296
div                2024311        95751       692078
pow(1.5)             49924        15865      1700694
log10              1468388       224979       947940
cmp                4069000      6818379      5825000

=== tower (~1e100000) ===
               transfinity break_eternity
add                 238220        91084
mul                  61722        74753
div                  69256        34721
pow(1.5)            114183        13880
log10               741212        357491
cmp                1537963      7903149

=== tower (~10^^1e10) ===
               transfinity break_eternity
add                 567250       123331
mul                  26216       101838
div                  56827        66571
pow(1.5)            101900        37989
log10               970011        265963
cmp                1112557      4616555

=== beyond break_eternity (10^^(10^^4)) ===
               transfinity
add                 466704
mul                 145055
div                 135671
pow(1.5)            393167
log10              3605947
cmp                3478462
```

Summary: ordinary game numbers are on the exact double fast path; tower
operations are comparable to break_eternity (which is faster in a few
operations precisely because it gives up early at layer >= 2), and
break_transfinity keeps working where break_eternity saturates.

### Garbage collection

Small integers (the most common operands and tower heights) are interned, so a
nested layer usually reuses a shared instance instead of allocating. Identity
operations return an operand unchanged, and a plain factor can't change a deep
tower, so those paths allocate nothing.

`node --expose-gc bench/memory.js` measures heap growth before collection for a
typical idle-game loop:

```
=== game loop (300k ticks, plain range) ===
library                 garbage MB   time ms
break_transfinity              1.8     10525
break_eternity                 0.6     41473
break_infinity                 1.1      2344

=== tower loop (30k steps, tower range) ===
library                 garbage MB   time ms
break_transfinity              0.8       981
break_eternity                 0.9      3078
break_infinity                 0.6       445
```

Garbage volume is on the same order as break_eternity (a few bytes per tick;
the VM collects most of it during the loop), while the loop runs several times
faster.

## Tests

```
npm test
```

26 tests cover exact double arithmetic, round trips at every depth,
ordering consistency, serialization, saturation, signed values,
NaN/Infinity semantics, and formatting-library interoperability.

## License

MIT
