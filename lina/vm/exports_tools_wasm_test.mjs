import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {load} from './runner.mjs';
const vm = load(readFileSync(process.argv[2])).exports;
const output = vm.blood_alloc(65536,16) >>> 0;
function call(symbol, args, capacity=65536) {
  const allocated = args.map(input => {
    const bytes = typeof input === 'string' ? Buffer.from(input) : input;
    const p = vm.blood_alloc(Math.max(1,bytes.length),16) >>> 0;
    new Uint8Array(vm.memory.buffer,p,bytes.length).set(bytes);
    return {p,n:bytes.length};
  });
  try {
    const n = vm[symbol](...allocated.flatMap(({p,n})=>[p,n]),output,capacity);
    const text = Buffer.from(new Uint8Array(vm.memory.buffer,output,Math.abs(n))).toString();
    return n > 0 ? JSON.parse(text) : {n,text};
  } finally {
    allocated.forEach(({p,n}) => vm.blood_free(p, Math.max(1,n)));
  }
}
const shelf = src => call('lina_shelf_fields_json',[src]);
const source = '// 😀\nenum Mode { Easy, Hard, Payload(int) }\nstruct Card @tag { mode: Mode, title: str, token: str @secret, mail: str @pii,\n// @secret\n note: str, last: str, // @pii\n}\nstruct Extra { id: int }\nlet c = Card { mode = Mode::Easy, title = "OK", token = "X", mail = "Y", note = "Z", last = "W" }\nlet e = Extra { id = 8 }';
assert.deepEqual(shelf(source),[
  {schema:'Card',id:'mode',kind:'Mode',choices:['Easy','Hard'],raw:'Mode::Easy',start:source.indexOf('Mode::Easy')},
  {schema:'Card',id:'title',kind:'str',choices:null,raw:'"OK"',start:source.indexOf('"OK"')},
]);
assert.deepEqual(shelf('// @tag\npub struct A { x: int }\nstruct B { y: int }\nlet a = A { x = 7 }\nlet b = B { y = 8 }').map(f=>f.id),['x']);
assert.equal(shelf('struct A { x: int }\nlet a = A { x = 07 }')[0].raw,'07');
assert.deepEqual(shelf('struct A {'),[]);
assert.deepEqual(shelf('struct A { x: int @tag @tag }\nlet a = A { x = 7 }'),[]);
assert.equal(call('lina_shelf_fields_json',[Uint8Array.of(255)]).n,0);
assert.equal(call('lina_shelf_fields_json',[source],1).n,0);
const own = '// 😀\nuse "dep"\nfn entry(x: int) -> int { helper(x) + 1 }\nfn caller(x: int) -> int { entry(x) }';
const extracted = call('lina_store_extract_json',[own,JSON.stringify({dep:'fn helper(x: int) -> int { x * 3 }'})]);
const [entry,caller] = extracted.items;
assert.equal(entry.start,Buffer.byteLength(own.slice(0,own.indexOf('fn entry'))));
assert.equal(entry.char_start,[...own.slice(0,own.indexOf('fn entry'))].length);
assert.deepEqual(entry.callers,['caller']);
assert.equal(entry.token.length,64);
assert.equal(Object.keys(extracted.blobs).length,3);
assert.equal(call('lina_store_deps_json',[extracted.blobs[entry.blob_key]]).length,1);
assert.deepEqual(call('lina_store_deps_json',['"@dep:quoted"']),[]);
const linked=call('lina_store_link_json',[caller.scoped,JSON.stringify(extracted.blobs)]);
assert.equal(linked.items.length,3);
assert.equal(linked.items[2].hash,caller.scoped);
assert.match(call('lina_store_link_json',[caller.scoped,'{}']).text,/no blob for/);
assert.match(call('lina_store_extract_json',[own,'[' ]).text,/invalid include map/);
assert.deepEqual(call('lina_store_callers_json',[own,'helper']).names,['entry']);
assert.match(call('lina_store_callers_json',[own,'unknown']).detail,/no callers/);
const edit=call('lina_store_edit_json',[own,'entry','fn entry() -> int { 0 }']);
assert.equal(edit.start,entry.char_start);
assert.equal(edit.delete_count,entry.char_end-entry.char_start);
assert.equal(edit.insert,'fn entry() -> int { 0 }');
const append=call('lina_store_edit_json',[own,'new','fn new() -> int { 0 }']);
assert.equal(append.start,[...own].length);
assert.equal(append.delete_count,0);
assert.match(call('lina_store_rename_json',[own,'entry','chosen']),/fn chosen\(x:/);
const cycle=call('lina_store_extract_json',['fn a() -> int { b() }\nfn b() -> int { a() }','{}']);
assert.equal(Object.keys(cycle.blobs).length,1);
assert.equal(call('lina_store_link_json',[cycle.items[0].scoped,JSON.stringify(cycle.blobs)]).items.length,2);
console.log('Wasm shelf and all six desktop store exports passed');
