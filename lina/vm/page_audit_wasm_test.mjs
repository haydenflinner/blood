import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {load} from './runner.mjs';

const vm = load(readFileSync(process.argv[2])).exports;
const output = vm.blood_alloc(65536, 16) >>> 0;
function withBytes(values, fn) {
  const allocated = values.map(value => {
    const bytes = Buffer.from(value);
    const capacity = Math.max(1, bytes.length);
    const ptr = vm.blood_alloc(capacity, 16) >>> 0;
    new Uint8Array(vm.memory.buffer, ptr, bytes.length).set(bytes);
    return {ptr, len: bytes.length, capacity};
  });
  try {
    return fn(...allocated.flatMap(({ptr, len}) => [ptr, len]));
  } finally {
    for (const {ptr, capacity} of allocated) vm.blood_free(ptr, capacity);
  }
}
function audit(name, own, includes = '[]', capacity = 65536) {
  const n = withBytes([name, own, includes], (...args) => vm.lina_audit_page_json(...args, output, capacity));
  const text = Buffer.from(new Uint8Array(vm.memory.buffer, output, Math.abs(n))).toString();
  return n > 0 ? JSON.parse(text) : {n, text};
}

try {
  const clean = audit('clean', 'check 2 + 2 == 4');
  assert.deepEqual(clean.pages, [{name: 'clean', fx: [], unaudited: false}]);
  assert.deepEqual(clean.warnings, []);
  assert.deepEqual(clean.segments, [{page: 'clean', start: 0, end: 16, fx: []}]);

  const own = 'use "Kit";\nuse "base";\ncheck helper() >= 0\n';
  const kit = 'use "BASE";\nfn helper() -> int { roll() }\n';
  const base = 'fn roll() -> int { let _emoji = "😀"; let spare = 1; int::random(4) }\nprint("ready")\n';
  const result = audit('root', own, JSON.stringify([{name: 'kit', src: kit}, {name: 'base', src: base}]));
  assert.deepEqual(result.pages, [
    {name: 'root', fx: ['rng'], unaudited: false},
    {name: 'BASE', fx: ['io'], unaudited: false},
    {name: 'Kit', fx: [], unaudited: false},
  ]);
  const effectful = result.segments.filter(s => s.fx.length);
  const segmentText = s => Buffer.from(s.page === 'BASE' ? base : own).subarray(s.start, s.end).toString();
  assert.deepEqual(effectful.map(s => [s.page, segmentText(s), s.fx]), [
    ['BASE', 'print("ready")', ['io']], ['root', 'check helper() >= 0', ['rng']],
  ]);
  assert.equal(result.warnings.length, 1);
  const [{text, ...position}] = result.warnings;
  assert.deepEqual(position, {file: 'BASE', line: 1, col: base.indexOf('spare') + 1, len: 5, severity: 'warning'});
  assert.match(text, /unused variable `spare`/);
  assert.match(text, /╭─\[BASE:1:43\]/);

  const native = 'fn grade() @host(42, 1) @fx("doc");';
  const registered = withBytes(['/host/audit_fixture.lina', native], (...args) => vm.lina_vm_register_kit(...args));
  assert.equal(registered, 0);
  const host = audit('host', 'use audit_fixture;\naudit_fixture::grade()');
  assert.deepEqual(host.pages, [{name: 'host', fx: ['doc'], unaudited: false}]);
  vm.lina_vm_clear_kits();

  const untrusted = audit('untrusted', native + '\ngrade()');
  assert.deepEqual(untrusted.pages, [{name: 'untrusted', fx: ['doc', 'net', 'rng', 'yield', 'io', 'time', '…'], unaudited: true}]);
  const ungradedMember = audit('member', 'let _x = 1.0.total_cmp(2.0);');
  assert.equal(ungradedMember.pages[0].unaudited, true);
  assert.equal(audit('root', 'let value = missing').n < 0, true);
  assert.match(audit('root', own).text, /unresolved includes: Kit, base/);
  assert.ok(audit('root', '', '{}').n < 0);
  assert.equal(audit(Buffer.of(255), '').n, 0);
  assert.equal(audit('root', own, '[]', 1).n, 0);
  console.log('Wasm page audit ABI passed');
} finally {
  vm.blood_free(output, 65536);
}
