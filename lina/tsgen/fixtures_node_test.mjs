// Runs the emitted code of the fixtures in Node: the checks of each, and for the bit operators
// of `int` also that the code has no BigInt and is fast.
//
//   node lina/tsgen/fixtures_node_test.mjs TSGEN
//
// TSGEN is the emitter (`blood build lina.tsgen.main -o TSGEN`). The script emits each
// fixture and then checks ten things.
//
// 1. Every check of every fixture holds in Node. `fixtures/int_bits.lina`,
//    `fixtures/lists.lina`, `fixtures/value_copies.lina`, `fixtures/dict_fallback.lina` and
//    `fixtures/sorted_by.lina` hold the same checks under `lina test`. `fixtures/js_forms.lina` and `fixtures/int_bits_web.lina`
//    use names only the emitter knows, and run here only.
//    `fixtures/exits.lina` holds every way to leave a value with `return`, `break` and `continue`.
// 2. The emitted code of the two `int_bits` fixtures has no BigInt: not the name, and no
//    `123n` literal.
// 3. Each helper gives the answer of 64-bit two's complement, also for values of 33 to 64
//    bits. The reference here is written with BigInt on purpose.
// 4. Appends, `-`, `unique` and the order of texts give the answers of the plain forms, and
//    their time grows with the length of the list, not with its square.
// 5. The SHA-256 of the web fixture is not slow. The measure is a ratio in one process, so a
//    loaded machine does not fail it: the emitted code against the same loop written with
//    plain JS operators, and against the same loop with the BigInt forms it once had.
// 6. `std::diff` passes `lina/examples/diff_laws.lina`, names no BigInt, and its time does not
//    grow with the square of the length.
// 7. `absolve` lets a bug in the program through and absorbs a failure of the outside world.
// 8. The kits in Lina, the division of `std::Decimal` and generic sets pass their laws in `lina/examples`. The
//    kits name no BigInt, their time does not grow with the square of the length, `std::html` knows
//    every entity of `pkg/html`, and the JavaScript helpers for inflate and PNG agree with zlib.
// 9. Loading a module puts its `@ts(browser)` functions in `globalThis.__memexBrowserRpc`, beside
//    those of other modules.
// 10. Typed JavaScript (`@ts(extern)`) works on real objects of Node and on a page, and a module
//    that breaks a declared type is not emitted. `S::zero()` on a type parameter holds the checks
//    of `lina/examples/type_param_calls.lina`.
import { execFileSync, spawnSync } from 'node:child_process';
import { crc32, deflateRawSync, deflateSync } from 'node:zlib';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tsgen = process.argv[2];
if (!tsgen) { console.error('usage: node fixtures_node_test.mjs TSGEN'); process.exit(2); }
const here = dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(join(tmpdir(), 'lina-int-bits-'));
let failed = 0;
const expect = (ok, what) => { if (!ok) { failed++; console.error('FAIL ' + what); } };

try {
    // 1. Emit, and run the suites.
    const emitted = {};
    for (const name of ['int_bits', 'int_bits_web', 'js_forms', 'lists', 'value_copies', 'dict_fallback', 'absolve_bugs', 'typed_raise', 'browser_rpc', 'sorted_by', 'extern', 'panics', 'exits']) {
        const source = join(here, 'fixtures', name + '.lina');
        execFileSync(tsgen, [source, join(out, name + '.mjs')], { stdio: 'inherit' });
        execFileSync(tsgen, ['--tests-only', source, join(out, name + '.test.mjs')], { stdio: 'inherit' });
        const run = spawnSync(process.execPath, ['--test', join(out, name + '.test.mjs')], { encoding: 'utf8' });
        expect(run.status === 0, name + ': the emitted suite fails in Node\n' + run.stdout + run.stderr);
        emitted[name] = readFileSync(join(out, name + '.mjs'), 'utf8');
        if (!name.startsWith('int_bits')) continue;
        // 2. No BigInt in the module or its suite.
        for (const file of [name + '.mjs', name + '.test.mjs']) {
            const text = readFileSync(join(out, file), 'utf8');
            expect(!text.includes('BigInt'), file + ' names BigInt');
            expect(!/\b[0-9]+n\b/.test(text), file + ' has a BigInt literal');
        }
    }
    // The web fixture proves every size, so its hash loop calls no helper that looks at values.
    for (const helper of ['__linaAnd(', '__linaOr(', '__linaXor(', '__linaShl(', '__linaShr(', '__linaWide(']) {
        expect(!emitted.int_bits_web.includes(helper), 'int_bits_web.mjs calls ' + helper + '..)');
    }

    // 3. The helpers against 64-bit two's complement.
    const lib = await import(pathToFileURL(join(out, 'int_bits.mjs')).href);
    const wrap = (v) => Number(BigInt.asIntN(64, v));
    const big = (v) => BigInt(Math.trunc(v));
    const reference = {
        band: (a, b) => wrap(big(a) & big(b)),
        bor: (a, b) => wrap(big(a) | big(b)),
        bxor: (a, b) => wrap(big(a) ^ big(b)),
        shl: (a, n) => wrap(big(a) << big(n)),
        shr: (a, n) => wrap(big(a) >> big(n)),
    };
    const edges = [0, 1, 2, 255, 256, 65535, 2 ** 31 - 1, 2 ** 31, 2 ** 31 + 1, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 1,
        2 ** 33 + 5, 2 ** 40, 2 ** 40 + 12345, 2 ** 52 + 1, 2 ** 53 - 1, 2 ** 53, 2 ** 62, 0x5a5a5a5a, 0xdeadbeef];
    const values = [...edges, ...edges.map((v) => -v), -(2 ** 31) - 1, -(2 ** 32) + 1, -(2 ** 63)];
    let seed = 12345;
    const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0);
    for (let i = 0; i < 200; i++) {
        values.push(next(), next() | 0, next() * 2 ** 20 + next(), -(next() * 2 ** 20 + next()), (next() - 2 ** 31) * 2 ** 32 + next());
    }
    let compared = 0;
    for (const a of values) {
        for (const b of values) {
            for (const op of ['band', 'bor', 'bxor']) {
                compared++;
                if (lib[op](a, b) !== reference[op](a, b)) expect(false, `${op}(${a}, ${b}) is ${lib[op](a, b)}, not ${reference[op](a, b)}`);
                if (failed > 20) throw new Error('too many failures');
            }
        }
        for (let n = 0; n < 64; n++) {
            for (const op of ['shl', 'shr']) {
                compared++;
                if (lib[op](a, n) !== reference[op](a, n)) expect(false, `${op}(${a}, ${n}) is ${lib[op](a, n)}, not ${reference[op](a, n)}`);
                if (failed > 20) throw new Error('too many failures');
            }
        }
        compared++;
        if (lib.bnot(a) !== wrap(~big(a))) expect(false, `bnot(${a}) is ${lib.bnot(a)}`);
    }
    for (const n of [-1, 64, 65, NaN]) {
        for (const op of ['shl', 'shr']) {
            let fault = false;
            try { lib[op](1, n); } catch (e) { fault = e[Symbol.for('lina.fault')] === true; }
            expect(fault, `${op}(1, ${n}) is no fault`);
        }
    }

    // 7. What `absolve` lets through.
    const { absorbed } = await import(pathToFileURL(join(out, 'absolve_bugs.mjs')).href);
    const passes = (work) => { try { absorbed(work); return false; } catch { return true; } };
    const deep = () => deep() + '';
    for (const work of [() => undefined.x, () => null.f(), () => (1)(), () => missingName, () => { const c = 1; c = 2; }, () => new (class { constructor() { this.x.y; } })(), () => new TextDecoder().decode(5), () => { throw new ReferenceError('decode'); }, deep]) {
        expect(passes(work), 'absolve absorbs the bug in ' + work);
    }
    for (const work of [() => { throw new Error('disk'); }, () => JSON.parse('{'), () => new RegExp('('), () => (1).toFixed(900), () => decodeURIComponent('%'), () => new URL('no url'), () => { throw 'text'; }]) {
        expect(!passes(work), 'absolve lets the failure through in ' + work);
    }
    // `panic` and its like throw the message native gives, and `absolve` lets them through.
    const panics = await import(pathToFileURL(join(out, 'panics.mjs')).href);
    for (const [work, said] of [[() => panics.half(3), 'panic: odd: 3'], [() => panics.sign(0), 'panic: zero'], [panics.bare, 'explicit panic'], [panics.later, 'todo'], [() => panics.never(1), 'unimplemented: 1.0']]) {
        try { work(); expect(false, said + ' did not stop'); } catch (err) { expect(err.message === said, said + ' gave ' + err.message); }
        expect(passes(work), 'absolve absorbs ' + said);
    }
    // Bytes that are not text are bad data: `fatal` refuses them with a TypeError.
    const fatal = (label, bytes) => () => new TextDecoder(label, { fatal: true }).decode(new Uint8Array(bytes));
    const cut = () => { const d = new TextDecoder('utf-8', { fatal: true }); d.decode(new Uint8Array([0xe2]), { stream: true }); d.decode(); };
    for (const work of [fatal('utf-8', [0xff, 0xfe]), fatal('utf-16le', [0x00, 0xd8]), cut]) {
        expect(!passes(work), 'absolve lets the bad text through in ' + work);
    }
    // What the browsers throw, copied from Chrome, Firefox and Safari (WebKit), with the stack's first line.
    const thrown = (message, stack) => () => { const e = new TypeError(message); e.stack = stack; throw e; };
    for (const work of [
        thrown("Failed to execute 'decode' on 'TextDecoder': The encoded data was not valid.", 'TypeError'),
        thrown('TextDecoder.decode: Decoding failed.', '@http://localhost/:11:43'),
        thrown('Type error', 'decode@[native code]\nglobal code@http://localhost/:11:49'),
        thrown("Failed to construct 'URL': Invalid URL", 'TypeError'),
        thrown('URL constructor: x is not a valid URL.', '@http://localhost/:11:43'),
        thrown('"x" cannot be parsed as a URL.', 'URL@[native code]'),
    ]) {
        expect(!passes(work), 'absolve lets the browser failure through in ' + work);
    }
    for (const work of [
        thrown("Failed to execute 'decode' on 'TextDecoder': parameter 1 is not of type 'ArrayBuffer'.", 'TypeError'),
        thrown('TextDecoder.decode: Argument 1 could not be converted to any of: ArrayBufferView, ArrayBuffer.', '@http://localhost/:11:43'),
        thrown("null is not an object (evaluating 'null.x')", 'decode@http://localhost/:3:1'),
        thrown('Type error', 'draw@http://localhost/:3:1'),
        thrown('can\'t access property "x" of null', '@http://localhost/:11:43'),
    ]) {
        expect(passes(work), 'absolve absorbs the browser bug in ' + work);
    }
    for (const text of ['fetch failed', 'Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.']) {
        expect(!passes(() => { throw new TypeError(text); }), 'absolve lets the failed fetch through: ' + text);
    }
    await fetch('http://127.0.0.1:9/').then(() => expect(false, 'port 9 answered'), (e) => expect(!passes(() => { throw e; }), 'absolve lets a real failed fetch through'));

    // 4. Lists and texts against the plain forms of the same operations.
    const lists = await import(pathToFileURL(join(out, 'lists.mjs')).href);
    const points = (s) => Array.from(s, (c) => c.codePointAt(0));
    const before = (a, b) => {
        const x = points(a), y = points(b);
        for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] < y[i];
        return x.length < y.length;
    };
    // Whole and half pairs, and units on both sides of them.
    const units = ['', 'a', 'b', '\u00e9', '\ud7ff', '\ud800', '\ud801', '\udc00', '\udfff', '\ue000', '\uffff', '\u{10000}', '\u{1f600}'];
    const texts = units.flatMap((a) => units.flatMap((b) => units.map((c) => a + b + c)));
    for (let i = 0; i < 300000; i++) {
        const a = texts[next() % texts.length], b = texts[next() % texts.length];
        compared++;
        if (lists.less(a, b) !== before(a, b)) { expect(false, `less(${JSON.stringify(a)}, ${JSON.stringify(b)})`); break; }
    }
    for (let i = 0; i < 2000; i++) {
        // Plain values, objects and NaN in one list: NaN equals nothing.
        const pick = () => [1, 2, 0, -0, NaN, null, 'a', 'b', true, [1], [1, 2], { a: 1 }, { a: 2 }][next() % 13];
        const a = Array.from({ length: next() % 12 }, pick), b = Array.from({ length: next() % 6 }, pick);
        const same = (x, y) => x === y || (x !== null && y !== null && typeof x === 'object' && typeof y === 'object' && JSON.stringify(x) === JSON.stringify(y));
        const left = a.slice();
        for (const y of b) { const at = left.findIndex((x) => same(x, y)); if (at >= 0) left.splice(at, 1); }
        const firsts = [];
        for (const x of a) if (!firsts.some((y) => same(x, y))) firsts.push(x);
        const equal = (x, y) => x.length === y.length && x.every((v, k) => Object.is(v, y[k]));
        compared++;
        if (!equal(lists.minus(a, b), left) || !equal(lists.unique(a), firsts)) { expect(false, 'minus or unique of ' + JSON.stringify([a, b])); break; }
    }
    // Ten times the items takes about ten times as long. A copy or a scan for each item takes a
    // hundred times, so the line is at 40.
    const time = (run) => { let best = Infinity; for (let i = 0; i < 5; i++) { const t0 = performance.now(); run(); best = Math.min(best, performance.now() - t0); } return best; };
    const many = Array.from({ length: 40000 }, (_, i) => 'k' + i), few = many.slice(0, 4000);
    for (const [name, run] of [['grown', (xs) => lists.grown(xs.length)], ['unique', (xs) => lists.unique(xs)], ['minus', (xs) => lists.minus(xs, xs)]]) {
        run(few);
        const small = time(() => run(few)), large = time(() => run(many));
        console.log(`${name}: ${few.length} items ${small.toFixed(2)} ms, ${many.length} items ${large.toFixed(2)} ms`);
        expect(large <= Math.max(small, 0.05) * 40, `${name} is not linear: ${small} ms, then ${large} ms for ten times the items`);
    }

    // The length of a typed array takes the same time for any length.
    const forms = await import(pathToFileURL(join(out, 'js_forms.mjs')).href);
    const floats = new Float32Array(1 << 20);
    expect(time(() => forms.sizeOf(floats)) < 5, 'the length of a Float32Array is counted item by item');

    // 5. Speed of the web SHA-256, as ratios.
    const web = await import(pathToFileURL(join(out, 'int_bits_web.mjs')).href);
    const ROUND = [1116352408, 1899447441, 3049323471, 3921009573, 961987163, 1508970993, 2453635748, 2870763221, 3624381080, 310598401, 607225278, 1426881987, 1925078388, 2162078206, 2614888103, 3248222580, 3835390401, 4022224774, 264347078, 604807628, 770255983, 1249150122, 1555081692, 1996064986, 2554220882, 2821834349, 2952996808, 3210313671, 3336571891, 3584528711, 113926993, 338241895, 666307205, 773529912, 1294757372, 1396182291, 1695183700, 1986661051, 2177026350, 2456956037, 2730485921, 2820302411, 3259730800, 3345764771, 3516065817, 3600352804, 4094571909, 275423344, 430227734, 506948616, 659060556, 883997877, 958139571, 1322822218, 1537002063, 1747873779, 1955562222, 2024104815, 2227730452, 2361852424, 2428436474, 2756734187, 3204031479, 3329325298];
    // The same loop over `and`, `or` and `xor` given as functions: plain JS operators, or the
    // BigInt forms. Each use is compiled apart with `new Function`, under its own first line:
    // the same text twice would share one compiled function, and each would slow the other.
    const loop = `return (data) => {
        const size = data.byteLength, tail = (size + 9) % 64, padded = size + 9 + (tail === 0 ? 0 : 64 - tail);
        const block = new Uint8Array(padded);
        block.set(data);
        block[size] = 128;
        new DataView(block.buffer).setUint32(padded - 8, Math.floor(size / 536870912));
        new DataView(block.buffer).setUint32(padded - 4, (size * 8) >>> 0);
        const state = Uint32Array.from([1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225]);
        const w = new Uint32Array(64);
        const rotr = (x, n) => or(x >>> n, x << (32 - n));
        for (let at = 0; at < padded; at += 64) {
            for (let i = 0; i < 16; i++) {
                const o = at + 4 * i;
                w[i] = or(or(or(block[o] << 24, block[o + 1] << 16), block[o + 2] << 8), block[o + 3]);
            }
            for (let i = 16; i < 64; i++) {
                const p = w[i - 15], q = w[i - 2];
                w[i] = w[i - 16] + xor(xor(rotr(p, 7), rotr(p, 18)), p >>> 3) + w[i - 7] + xor(xor(rotr(q, 17), rotr(q, 19)), q >>> 10);
            }
            let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4], f = state[5], g = state[6], k = state[7];
            for (let i = 0; i < 64; i++) {
                const t1 = (k + xor(xor(rotr(e, 6), rotr(e, 11)), rotr(e, 25)) + xor(and(e, f), and(xor(e, 4294967295), g)) + ROUND[i] + w[i]) >>> 0;
                const t2 = (xor(xor(rotr(a, 2), rotr(a, 13)), rotr(a, 22)) + xor(xor(and(a, b), and(a, c)), and(b, c))) >>> 0;
                k = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
            }
            state[0] += a; state[1] += b; state[2] += c; state[3] += d; state[4] += e; state[5] += f; state[6] += g; state[7] += k;
        }
        return state;
    };`;
    const sha = (label, and, or, xor) => new Function('and', 'or', 'xor', 'ROUND', '// ' + label + '\n' + loop)(and, or, xor, ROUND);
    const plain = sha('plain', (a, b) => a & b, (a, b) => a | b, (a, b) => a ^ b);
    const withBigInt = sha('BigInt', reference.band, reference.bor, reference.bxor);
    const input = new Uint8Array(1 << 20);
    for (let i = 0; i < input.length; i++) input[i] = (i * 31 + (i >>> 8)) & 255;
    const words = (state) => Array.from(state).join(',');
    const want = words(plain(input));
    expect(words(web.webSha256(input)) === want, 'the emitted SHA-256 of 1 MiB differs from the plain JS one');
    expect(words(withBigInt(input.subarray(0, 4096))) === words(plain(input.subarray(0, 4096))), 'the BigInt reference is wrong');
    // The best of a few runs, in MiB/s.
    const rate = (hash, data) => {
        let best = Infinity;
        for (let i = 0; i < 5; i++) {
            const t0 = performance.now();
            hash(data);
            best = Math.min(best, performance.now() - t0);
        }
        return data.length / 1048576 / (best / 1000);
    };
    web.webSha256(input); plain(input); withBigInt(input.subarray(0, 65536));
    const emittedRate = rate(web.webSha256, input);
    const plainRate = rate(plain, input);
    const bigRate = rate(withBigInt, input.subarray(0, 262144));
    console.log(`SHA-256 in Node: emitted ${emittedRate.toFixed(1)} MiB/s, plain JS operators ${plainRate.toFixed(1)} MiB/s, BigInt forms ${bigRate.toFixed(2)} MiB/s`);
    // Today the emitted code runs at about a quarter of plain JS and about 30 times the BigInt
    // forms. A return to BigInt, or to a helper call for each operator, falls under both lines.
    expect(emittedRate * 16 >= plainRate, 'the emitted SHA-256 is under 1/16 of plain JS operators');
    expect(emittedRate >= bigRate * 5, 'the emitted SHA-256 is under 5 times the BigInt forms');

    // 6. The diff kit, through the example that `lina test` and the VM run too.
    const laws = join(here, '..', 'examples', 'diff_laws.lina');
    execFileSync(tsgen, [laws, join(out, 'diff_laws.mjs')], { stdio: 'inherit' });
    execFileSync(tsgen, ['--tests-only', laws, join(out, 'diff_laws.test.mjs')], { stdio: 'inherit' });
    const held = spawnSync(process.execPath, ['--test', join(out, 'diff_laws.test.mjs')], { encoding: 'utf8' });
    expect(held.status === 0, 'diff_laws: the emitted suite fails in Node\n' + held.stdout + held.stderr);
    const kit = join(out, '.lina-std', 'diff.gen.mjs');
    expect(!/BigInt|\b[0-9]+n\b/.test(readFileSync(kit, 'utf8')), 'the diff kit uses BigInt');
    const diff = await import(pathToFileURL(kit).href);
    const made = (n, kinds) => Array.from({ length: n }, () => `line ${(next() >>> 8) % kinds}\n`);
    const changed = (xs) => xs.map((x) => ((next() >>> 8) % 60 ? x : `new ${next() % 50}\n`));
    // Four times the lines: the square would take 16 times as long.
    const cases = [
        ['1 line in 60 changed', (n) => { const a = made(n, n); return [a, changed(a)]; }],
        ['no line in common', (n) => { const a = made(n, n); return [a, a.map((x) => 'x' + x)]; }],
        ['all lines reversed', (n) => { const a = made(n, n); return [a, a.slice().reverse()]; }],
        ['two kinds of line', (n) => [made(n, 2), made(n, 2)]],
    ];
    for (const [name, make] of cases) {
        const [a, b] = make(5000), [c, d] = make(20000);
        const small = time(() => diff.diffItems(a, b)), large = time(() => diff.diffItems(c, d));
        console.log(`diff, ${name}: 5000 lines ${small.toFixed(2)} ms, 20000 lines ${large.toFixed(2)} ms`);
        expect(large <= Math.max(small, 1) * 10, `the diff of ${name} is not linear: ${small} ms, then ${large} ms`);
    }
    const old = made(5000, 5000), ours = changed(old).join(''), theirs = changed(old).join('');
    const merge = time(() => diff.merge3(old.join(''), ours, theirs));
    console.log(`merge3 of 5000 lines: ${merge.toFixed(2)} ms`);
    expect(merge < 500, `a merge of 5000 lines takes ${merge} ms`);

    // 8. The text kits and the division of decimals.
    const kits = { csv: 'csv', html: 'html', url: 'url', xml: 'xml', cron: 'cron', sse: 'sse', fuzzy: 'fuzzy', tensor_geometry: 'tensor_geometry', inflate: 'archive', image: 'image', decimal_div: '', generic_set: '' };
    for (const [name, kit] of Object.entries(kits)) {
        const source = join(here, '..', 'examples', name + '_laws.lina');
        execFileSync(tsgen, [source, join(out, name + '_laws.mjs')], { stdio: 'inherit' });
        execFileSync(tsgen, ['--tests-only', source, join(out, name + '_laws.test.mjs')], { stdio: 'inherit' });
        const run = spawnSync(process.execPath, ['--test', join(out, name + '_laws.test.mjs')], { encoding: 'utf8' });
        expect(run.status === 0, name + '_laws: the emitted suite fails in Node\n' + run.stdout + run.stderr);
        if (!kit) continue;
        const text = readFileSync(join(out, '.lina-std', kit + '.gen.mjs'), 'utf8');
        expect(!/BigInt|\b[0-9]+n\b/.test(text), 'the ' + kit + ' kit uses BigInt');
    }
    const [csv, html, url, xml, sse, fuzzy, archive, image] = await Promise.all(['csv', 'html', 'url', 'xml', 'sse', 'fuzzy', 'archive', 'image'].map((name) =>
        import(pathToFileURL(join(out, '.lina-std', name + '.gen.mjs')).href)));
    const long = [
        ['csv', (n) => 'a,"b, ""c""",é\r\n'.repeat(n), (t) => csv.parseRows(t)],
        ['html', (n) => '<p class=a>é &amp; <a href=/x>y</a>'.repeat(n), (t) => html.parseFragment(t)],
        ['url', (n) => 'é a%'.repeat(n), (t) => url.decodeComponent(url.encodeComponent(t))],
        ['xml', (n) => '<r>' + '<a b="1">é &amp;</a>'.repeat(n) + '</r>', (t) => xml.parse(t)],
        ['sse', (n) => 'id: 1\r\ndata: é a\r\ndata: b\r\n\r\n'.repeat(n), (t) => { const p = sse.parser(), bytes = new TextEncoder().encode(t); for (let i = 0; i < bytes.length; i += 7) sse.feed(p, bytes.slice(i, i + 7)); }],
        ['fuzzy', (n) => 'src/deep/fooBar_baz.ts\n'.repeat(n / 2), (t) => fuzzy.rank('sfbz', t.split('\n'), 20)],
    ];
    for (const [name, make, read] of long) {
        const few = make(5000), many = make(20000);
        const small = time(() => read(few)), large = time(() => read(many));
        console.log(`${name}: ${few.length} characters ${small.toFixed(2)} ms, ${many.length} characters ${large.toFixed(2)} ms`);
        expect(large <= Math.max(small, 1) * 10, `${name} is not linear: ${small} ms, then ${large} ms`);
    }
    // Packed data from zlib, and a PNG file with every row filter.
    const sample = (n) => Uint8Array.from({ length: n }, (_, i) => (i * i >> 5) & 63);
    const part = (name, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length); b.write(name, 4, 'latin1'); b.set(data, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
    const file = (size) => {
        const rows = new Uint8Array((size * 4 + 1) * size).map((_, i) => i % (size * 4 + 1) ? i & 255 : i / (size * 4 + 1) % 5), head = Buffer.alloc(13);
        head.writeUInt32BE(size); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 6;
        return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(rows)), part('IEND', [])]));
    };
    for (const level of [0, 1, 6, 9]) {
        const src = sample(100000);
        expect(Buffer.compare(archive.inflate(new Uint8Array(deflateRawSync(src, { level }))), src) === 0, `inflate of zlib level ${level}`);
    }
    for (const [name, make, read] of [
        ['inflate', (n) => new Uint8Array(deflateRawSync(sample(n * 250000))), (z) => archive.inflate(z)],
        ['image', (n) => file(n * 200), (f) => image.decodePng(f)],
    ]) {
        const few = make(1), many = make(name === 'image' ? 2 : 4);
        const small = time(() => read(few)), large = time(() => read(many));
        console.log(`${name}: ${few.length} bytes ${small.toFixed(2)} ms, ${many.length} bytes ${large.toFixed(2)} ms`);
        expect(large <= Math.max(small, 1) * 10, `${name} is not linear: ${small} ms, then ${large} ms`);
    }
    // The kit has its own copy of the table of `pkg/html`, since a kit in Lina cannot read it.
    const table = readFileSync(join(here, '..', '..', 'pkg', 'html', 'entity', 'table.blood'), 'utf8');
    const listed = (name) => [...table.match(new RegExp('const ' + name + '[^=]*= \\[([\\s\\S]*?)\\n\\]'))[1].matchAll(/"([^"]*)"/g)]
        .map((m) => m[1].replace(/\\u\{(\w+)\}/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16))));
    const names = listed('ENT_NAMES'), decodes = listed('ENT_VALUES'), bare = listed('NO_SEMI_NAMES');
    expect(names.length === 2125 && decodes.length === 2125 && bare.length === 106, 'the entity table of pkg/html has another form');
    names.forEach((name, i) => {
        expect(html.unescape('&' + name + ';') === decodes[i], `std::html reads &${name}; as ${html.unescape('&' + name + ';')}`);
        const open = html.unescape('&' + name + ' ') !== '&' + name + ' ';
        expect(open === bare.some((o) => name.startsWith(o)), `std::html: &${name} with no semicolon`);
    });
    // 9. The registry of browser functions.
    globalThis.__memexBrowserRpc = { other: { hash: 'x', fn: () => 1 } };
    await import(pathToFileURL(join(out, 'browser_rpc.mjs')).href);
    const rpc = globalThis.__memexBrowserRpc;
    expect(Object.keys(rpc).join() === 'other,sum_scores,wait_for', 'the registry has ' + Object.keys(rpc));
    expect(rpc.sum_scores?.fn([1, 2], 5) === 8 && rpc.sum_scores?.fn([1]) === 4, 'sum_scores through the registry');
    expect(await rpc.wait_for?.fn(1) === 2, 'wait_for through the registry');
    expect(/^[0-9a-f]{16}$/.test(rpc.sum_scores?.hash) && rpc.sum_scores.hash !== rpc.wait_for.hash, 'the hashes of the registry');
    // 10. Typed JavaScript, and methods on a type parameter.
    const element = () => ({ textContent: null, style: { width: '' }, children: [], append(x) { this.children.push(x); }, querySelector() { return this.title ?? null; } });
    const body = element();
    globalThis.document = { body, createElement: element };
    const typed = await import(pathToFileURL(join(out, 'extern.mjs')).href);
    expect(typed.addBar('a', 3) === 1 && body.children[0].textContent === 'a' && body.children[0].style.width === '3px', 'extern: the page after one bar');
    body.title = element();
    expect(typed.addBar('b', 4) === 2 && body.title.children[0] === body.children[1], 'extern: the page after two bars');
    expect(await typed.slowLength('a,b,c') === 3, 'extern: a function that waits');
    const declared = readFileSync(join(here, 'fixtures', 'extern.lina'), 'utf8');
    for (const [use, reason] of [
        ['bar.text = 3', 'expected `str?`, found `int`'],
        ['page().body.append("x")', 'expected `Element`, found `str`'],
        ['page().body.find("x")?.append(1)', 'expected `Element`, found `int`'],
        ['maths().hypot(1.0, "2")', 'expected `float`, found `str`'],
        ['bar.colour', 'has no field `colour`'],
    ]) {
        const bad = join(out, 'bad.lina');
        writeFileSync(bad, declared.replace('    bar.text = text\n', `    bar.text = text\n    ${use}\n`));
        const run = spawnSync(tsgen, [bad, join(out, 'bad.mjs')], { encoding: 'utf8' });
        expect(run.status !== 0 && !existsSync(join(out, 'bad.mjs')) && run.stderr.includes('use of typed JavaScript') && run.stderr.includes(reason), `extern: \`${use}\` gives ${run.stderr}`);
    }
    const calls = join(here, '..', 'examples', 'type_param_calls.lina');
    execFileSync(tsgen, ['--tests-only', calls, join(out, 'type_param_calls.test.mjs')], { stdio: 'inherit' });
    const called = spawnSync(process.execPath, ['--test', join(out, 'type_param_calls.test.mjs')], { encoding: 'utf8' });
    expect(called.status === 0, 'type_param_calls: the emitted suite fails in Node\n' + called.stdout + called.stderr);
    console.log(`${compared} helper answers compared`);
} finally {
    rmSync(out, { recursive: true, force: true });
}
if (failed) { console.error(`${failed} failure(s)`); process.exit(1); }
console.log('ok: fixtures in Node');
