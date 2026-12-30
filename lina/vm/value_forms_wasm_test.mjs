// Runs the value-form examples through the Wasm VM: node value_forms_wasm_test.mjs lina_vm.wasm
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

const evaluate = load(readFileSync(process.argv[2]));
for (const [name, count] of [["float_equality", 8], ["pact_values", 7], ["free_subscript", 4], ["pitch_class", 8], ["signed_lists", 5]]) {
    const result = evaluate.report(readFileSync(new URL(`../examples/${name}.lina`, import.meta.url), "utf8"));
    assert.equal(result.ok, true, `${name}: ${JSON.stringify(result)}`);
    assert.equal(result.checks_passed, count, name);
}
const refused = [
    ["let g = [[1], [2]]\nlet d = g[0]\nd[0] = 5\ncheck d[0] == 5\ncheck g[0][0] == 1\n", "is its own copy of"],
    ["fn py(v: float) -> px↕ { v * 1.0px }\ncheck (py(100.0) + 14.0px↑).to(1px) == 86.0\n", "a size with no end"],
];
for (const [source, why] of refused) {
    const result = evaluate.report(source);
    assert.equal(result.ok, false);
    assert.ok(JSON.stringify(result).includes(why), JSON.stringify(result));
}
console.log("value forms: ok");
