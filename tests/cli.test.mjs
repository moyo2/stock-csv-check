import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = path.join(root, 'bin', 'stock-csv-check.mjs');
const run = (args, input) => {
  const response = spawnSync(process.execPath, [cli, ...args], { cwd: root, input, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  assert.ifError(response.error);
  return response;
};
const jsonInput = (input) => {
  const result = run(['--json', '-'], input);
  assert.equal(result.stderr, '');
  return { code: result.status, ...JSON.parse(result.stdout) };
};
const header = 'sku,name,on_hand,unit_cost\n';
const codes = (r) => r.errors.map((e) => e.code);

test('example passes and reports the checked row count', () => {
  const result = run(['examples/valid.csv']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /PASS: 3 stock row/);
  assert.equal(result.stderr, '');
});

test('example reports multiple independent row issues without echoing user data', () => {
  const result = run(['examples/invalid.csv']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SKU repeats a record beginning on line 2/);
  assert.match(result.stderr, /5 issue\(s\)/);
  assert.doesNotMatch(result.stderr, /Replacement adapter|pvc-50/);
  assert.equal(result.stdout, '');
});

test('supports BOM, CRLF, quotes, reordered headers, extra columns and multiline fields', () => {
  const result = jsonInput('\uFEFFName,SKU,unit_cost,ON_HAND,remark\r\n"Size ""A"", large",A/1,7.5,0,"first\r\nsecond"\r\n\nOther,B-2,0,2147483647,ok');
  assert.equal(result.code, 0);
  assert.equal(result.rows, 2);
  assert.deepEqual(result.errors, []);
});

test('physical lines account for multiline records', () => {
  const result = jsonInput('sku,name,on_hand,unit_cost,notes\r\nA,Name,1,1,"first\r\nlast"\r\na,Other,1,1,\r\n');
  assert.equal(result.code, 1);
  assert.deepEqual(codes(result), ['duplicate_sku']);
  assert.equal(result.errors[0].line, 4);
  assert.match(result.errors[0].message, /line 2/);
});

test('reports malformed quoting without accepting truncated or ambiguous input', () => {
  for (const line of ['A,"not closed,1,1', 'A,b"ad,1,1', 'A,"bad"x,1,1']) {
    const result = jsonInput(header + line);
    assert.equal(result.code, 1);
    assert.deepEqual(codes(result), ['csv_syntax']);
    assert.equal(result.errors[0].line, 2);
  }
});

test('rejects wrong row width and does not drop a trailing empty field', () => {
  assert.deepEqual(codes(jsonInput(header + 'A,Valid,1,1,\n')), ['column_count']);
  assert.deepEqual(codes(jsonInput(header + 'A,Valid,1,\n')), ['invalid_cost']);
});

test('rejects duplicate, missing and empty headers', () => {
  const duplicate = jsonInput(' SKU,name,ON_HAND,sku,,\nA,Name,1,A,0,1');
  assert.deepEqual(codes(duplicate), ['empty_header', 'duplicate_header', 'missing_header']);
  assert.equal(duplicate.rows, 0);
});

test('accepts exact numeric boundaries and rejects scientific, fractional and out-of-range values', () => {
  const result = jsonInput(header + 'A,Good,2147483647,999999999999.99\nB,Good,2147483648,1e3\nC,Good,1.0,-3\nD,Good,1,1000000000000\n');
  assert.equal(result.code, 1);
  assert.deepEqual(codes(result), ['invalid_quantity', 'invalid_cost', 'invalid_quantity', 'invalid_cost', 'invalid_cost']);
});

test('rejects unsafe or overly long labels and keeps SKU leading zeroes distinct', () => {
  const result = jsonInput(header + '01,Good,1,0\n1,Good,1,0\n=A,"bad\tname",1,0\n' + 'X'.repeat(81) + ',' + 'é'.repeat(121) + ',2,3');
  assert.equal(result.rows, 4);
  assert.deepEqual(codes(result), ['invalid_sku', 'invalid_name', 'invalid_sku', 'invalid_name']);
});

test('enforces the UTF-8 product name limit at exactly 240 bytes', () => {
  const atLimit = 'é'.repeat(120);
  const overLimit = atLimit + 'A';
  assert.equal(Buffer.byteLength(atLimit, 'utf8'), 240);
  assert.equal(Buffer.byteLength(overLimit, 'utf8'), 241);

  const accepted = jsonInput(header + `A,${atLimit},1,0\n`);
  assert.equal(accepted.code, 0);
  assert.equal(accepted.rows, 1);
  assert.deepEqual(accepted.errors, []);

  const rejected = jsonInput(header + `B,${overLimit},1,0\n`);
  assert.equal(rejected.code, 1);
  assert.deepEqual(codes(rejected), ['invalid_name']);
  assert.equal(rejected.errors[0].line, 2);
  assert.equal(rejected.errors[0].column, 'name');
});

test('handles empty files, headers with no rows, NUL and invalid UTF-8', () => {
  assert.deepEqual(codes(jsonInput('  \n')), ['empty_file']);
  assert.deepEqual(codes(jsonInput(header)), ['no_rows']);
  assert.deepEqual(codes(jsonInput(header + 'A,\0,0,0\n')), ['null_byte']);
  assert.deepEqual(codes(jsonInput(Buffer.concat([Buffer.from(header), Buffer.from([0xff])]))), ['encoding']);
});

test('enforces size, column and diagnostic-count limits', () => {
  assert.deepEqual(codes(jsonInput(Buffer.alloc(8 * 1024 * 1024 + 1, 0x61))), ['too_large']);
  assert.deepEqual(codes(jsonInput('x,'.repeat(256) + 'x')), ['csv_syntax']);
  const result = jsonInput(header + 'invalid,row\n'.repeat(55));
  assert.equal(result.errorCount, 55);
  assert.equal(result.errors.length, 50);
});

test('CLI distinguishes input/usage failures from validation failures', () => {
  assert.equal(run(['--help']).status, 0);
  const missing = run(['--json', 'examples/missing.csv']);
  assert.equal(missing.status, 2);
  assert.deepEqual(codes(JSON.parse(missing.stdout)), ['read_error']);
  assert.equal(run(['.']).status, 2);
  assert.equal(run([]).status, 2);
  assert.deepEqual(codes(JSON.parse(run(['--json']).stdout)), ['usage']);
  assert.ok(readFileSync(path.join(root, 'examples', 'valid.csv')).length > 0);
});
