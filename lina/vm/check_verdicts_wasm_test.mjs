// What a page is told when a check stops: node check_verdicts_wasm_test.mjs lina_vm.wasm
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

const evaluate = load(readFileSync(process.argv[2]));
/** `[ok, error]` of each check of `source`, and the whole report. */
function verdicts(source) {
    const report = evaluate.report(source);
    return [report.events.filter((e) => e.kind === "check").map((e) => [e.ok, e.error]), report];
}

// A fault in one check fails that check alone; the checks around it still give their verdicts.
for (const [fault, why] of [
    ["let xs = [1]\nfn at(i: int) -> int { xs[i] }\ncheck 1 == 1\ncheck at(5) == 1\ncheck at(0) == 1", "index"],
    ["fn gone() -> int? { null }\ncheck 1 == 1\ncheck gone()! == 1\ncheck 2 == 2", "unwrapped null"],
    ["fn wide() -> str { let t = \"abcdefgh\"; while true { t = t + t }; t }\ncheck 1 == 1\ncheck wide() == \"\"\ncheck 2 == 2", "memory budget exhausted"],
]) {
    const [seen, report] = verdicts(fault);
    assert.deepEqual(seen.map((v) => v[0]), [true, false, true], JSON.stringify(report));
    assert.ok(seen[1][1].includes(why), seen[1][1]);
    assert.equal(report.diagnostics.length, 1, JSON.stringify(report.diagnostics));
    assert.equal(report.diagnostics[0].code, "check-failed");
}

// The checks run after the top-level lines, so a fault in such a line stops the program first.
const [early, top] = verdicts("check 1 == 1\nlet xs = [1]\nlet y = xs[3]\ncheck y == 1");
assert.deepEqual(early, [], JSON.stringify(top));
assert.equal(top.diagnostics[0].code, "runtime");

// A check that fills the memory or never ends fails alone, and the checks after it still run.
// The instance then runs the next program, and its memory stays well under the 4 GiB of Wasm.
for (const [why, grow] of [
    ["memory budget exhausted: this check made too many values", "let rows = [1]\nwhile true { rows = rows + rows }"],
    ["memory budget exhausted: this check made too many values", "let rows: [[int]] = []\nwhile true { rows.push([1, 2, 3]) }"],
    ["memory budget exhausted: this check made too many values", "let rows: [[int]] = []\nwhile true { rows.push([j for j in 0..1000]) }"],
    ["instruction budget exhausted: this check ran too long", "let rows = [1]\nwhile true { rows[0] += 1 }"],
]) {
    const [seen, report] = verdicts(`check 1 == 1\nfn keep() -> int { ${grow.replaceAll("\n", "; ")}; rows.len() }\ncheck keep() == 1\ncheck 2 == 2`);
    assert.deepEqual(seen, [[true, null], [false, `${why} -- is there a loop that never ends?`], [true, null]], JSON.stringify(report).slice(0, 500));
    assert.equal(evaluate.report("check [1, 2].len() == 2").ok, true);
}
const held = evaluate.exports.memory.buffer.byteLength;
assert.ok(held < 1.5 * 2 ** 30, `the instance holds ${held} bytes`);

// Each law of a pact is one check, and a broken one says for which values.
const [laws] = verdicts(`pact Flip { fn flipped(self) -> Self; check back |x| x.flipped().flipped() == x; check still |x| x.flipped() == x }
struct Card { shown: bool }
impl Flip for Card { fn flipped(self) -> Card { Card { shown: !self.shown } } }`);
assert.deepEqual(laws.map((v) => v[0]), [true, false]);
assert.ok(laws[1][1].includes("fails for x = "), laws[1][1]);
console.log("check verdicts: ok");
