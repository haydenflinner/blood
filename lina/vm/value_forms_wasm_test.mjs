// Runs the value-form examples through the Wasm VM: node value_forms_wasm_test.mjs lina_vm.wasm
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./runner.mjs";

const evaluate = load(readFileSync(process.argv[2]));
for (const [name, count] of [["float_equality", 8], ["pact_values", 7], ["free_subscript", 4], ["pitch_class", 8], ["signed_lists", 5],
    ["custom_order", 6], ["arbitrary", 6], ["member_subscript", 6], ["closure_later_change", 7], ["pow_pact", 3], ["pact_self_type", 3],
    ["zset_laws", 11], ["query_delta", 3], ["zset_view_copy", 1], ["value_copies", 7], ["stateful_closure_nested", 11], ["diff_laws", 38],
    ["csv_laws", 40], ["html_laws", 54], ["url_laws", 91], ["xml_laws", 73],
    ["cron_laws", 49], ["sse_laws", 34], ["fuzzy_laws", 35], ["inflate_laws", 22], ["image_laws", 24], ["decimal_div_laws", 11], ["explore_channels", 22], ["generic_set_laws", 9],
    ["nested_match_names", 19], ["late_constants", 7], ["dict_bare_keys", 7], ["arrow_index", 14], ["named_subscripts", 23],
    ["late_values", 7], ["gather_index", 10], ["lent_record_alias", 17], ["pixel_spaces", 24],
    ["place_names", 6], ["subscript_beside_field", 6], ["for_fields_key_text", 1], ["call_site", 6], ["list_shuffle", 4], ["opp_ends", 7],
    ["pact_method_changes", 1], ["pact_law_names", 10], ["decimal_quantities", 11]]) {
    const result = evaluate.report(readFileSync(new URL(`../examples/${name}.lina`, import.meta.url), "utf8"));
    assert.equal(result.ok, true, `${name}: ${JSON.stringify(result)}`);
    assert.equal(result.checks_passed, count, name);
}
const refused = [
    ["let g = [[1], [2]]\nlet d = g[0]\nd[0] = 5\ncheck d[0] == 5\ncheck g[0][0] == 1\n", "is its own copy of"],
    ["fn py(v: float) -> px↕ { v * 1.0px }\ncheck (py(100.0) + 14.0px↑).to(1px) == 86.0\n", "a size with no end"],
    ["struct H { f: () -> int }\nfn a() -> int { let n = 1; let h = H { f = || n }; n = 2; h.f() + n }\ncheck a() == 4\n", "has its own copy of"],
];
for (const [source, why] of refused) {
    const result = evaluate.report(source);
    assert.equal(result.ok, false);
    assert.ok(JSON.stringify(result).includes(why), JSON.stringify(result));
}
console.log("value forms: ok");
