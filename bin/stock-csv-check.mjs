#!/usr/bin/env node
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_COLUMNS = 256;
const MAX_REPORTED_ERRORS = 50;
const REQUIRED = ['sku', 'name', 'on_hand', 'unit_cost'];

class CsvSyntaxError extends Error {
  constructor(line, message) {
    super(message);
    this.line = line;
  }
}

function readInput(path) {
  const stdin = path === '-';
  const fd = stdin ? 0 : openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    if (!stdin && !fstatSync(fd).isFile()) throw new Error('not a regular file');
    const buffer = Buffer.allocUnsafe(MAX_BYTES + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(fd, buffer, offset, buffer.length - offset, null);
      if (count === 0) break;
      offset += count;
    }
    return offset > MAX_BYTES ? null : buffer.subarray(0, offset);
  } finally {
    if (!stdin) closeSync(fd);
  }
}

// Strict comma-separated records. Line numbers refer to physical source lines.
function* records(text) {
  let cells = [];
  let field = '';
  let state = 'unquoted';
  let line = 1;
  let startLine = line;
  let pending = false;
  const finishField = () => {
    if (cells.length >= MAX_COLUMNS) {
      throw new CsvSyntaxError(startLine, 'A record exceeds the 256-column limit.');
    }
    cells.push(field);
    field = '';
    state = 'unquoted';
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const newline = ch === '\r' || ch === '\n';
    if (state === 'quoted') {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          state = 'closed';
        }
      } else if (newline) {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        field += '\n';
        line++;
      } else {
        field += ch;
      }
      continue;
    }
    if (newline) {
      finishField();
      yield { cells, line: startLine };
      cells = [];
      pending = false;
      if (ch === '\r' && text[i + 1] === '\n') i++;
      line++;
      startLine = line;
      continue;
    }
    pending = true;
    if (ch === ',') {
      finishField();
    } else if (state === 'closed') {
      throw new CsvSyntaxError(line, 'Expected a comma or line ending after a quoted field.');
    } else if (ch === '"') {
      if (field !== '') throw new CsvSyntaxError(line, 'Quote inside an unquoted field.');
      state = 'quoted';
    } else {
      field += ch;
    }
  }
  if (state === 'quoted') throw new CsvSyntaxError(startLine, 'Unclosed quoted field.');
  if (pending) {
    finishField();
    yield { cells, line: startLine };
  }
}

function inspect(buffer) {
  const errors = [];
  let errorCount = 0;
  let rows = 0;
  const add = (code, message, line = null, column = null) => {
    errorCount++;
    if (errors.length < MAX_REPORTED_ERRORS) errors.push({ code, message, line, column });
  };
  const report = () => ({ ok: errorCount === 0, rows, errorCount, errors });
  if (buffer === null) {
    add('too_large', 'CSV exceeds 8 MiB.');
    return report();
  }
  let text;
  try {
    // The decoder also removes a leading UTF-8 BOM.
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    add('encoding', 'Input must use UTF-8.');
    return report();
  }
  if (text.includes('\0')) {
    add('null_byte', 'NUL bytes are not allowed in CSV.');
    return report();
  }

  const seen = new Map();
  let headers;
  let indexes;
  try {
    for (const { cells, line } of records(text)) {
      if (cells.length === 1 && cells[0].trim() === '') continue;
      if (!headers) {
        headers = cells.map((value) => value.trim().toLowerCase());
        if (headers.includes('')) add('empty_header', 'Column titles must not be empty.', line);
        if (new Set(headers).size !== headers.length) {
          add('duplicate_header', 'Column titles must not repeat.', line);
        }
        indexes = Object.fromEntries(REQUIRED.map((key) => [key, headers.indexOf(key)]));
        for (const key of REQUIRED) {
          if (indexes[key] < 0) add('missing_header', 'Missing required column: ' + key + '.', line, key);
        }
        if (errorCount) return report();
        continue;
      }
      rows++;
      if (cells.length !== headers.length) {
        add('column_count', 'Expected ' + headers.length + ' columns; got ' + cells.length + '.', line);
        continue;
      }
      const get = (key) => cells[indexes[key]].trim();
      const sku = get('sku');
      if (sku.length > 80 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(sku)) {
        add('invalid_sku', 'Use 1–80 ASCII SKU characters: letters, digits, dot, underscore, slash or dash; start with a letter or digit.', line, 'sku');
      } else {
        const key = sku.toUpperCase();
        const firstLine = seen.get(key);
        if (firstLine !== undefined) {
          add('duplicate_sku', 'SKU repeats a record beginning on line ' + firstLine + '.', line, 'sku');
        } else {
          seen.set(key, line);
        }
      }
      const name = get('name');
      if (!name || Buffer.byteLength(name, 'utf8') > 240 || /[\x00-\x1f\x7f]/.test(name)) {
        add('invalid_name', 'Name must be nonempty, up to 240 UTF-8 bytes, and contain no ASCII control characters.', line, 'name');
      }
      const stock = get('on_hand');
      if (!/^[0-9]{1,10}$/.test(stock) || Number(stock) > 2_147_483_647) {
        add('invalid_quantity', 'Use a whole number from 0 to 2147483647 without separators or a sign.', line, 'on_hand');
      }
      if (!/^[0-9]{1,12}(?:\.[0-9]{1,2})?$/.test(get('unit_cost'))) {
        add('invalid_cost', 'Use a nonnegative amount with at most 12 whole digits and 2 decimal digits; no currency symbol or grouping separators.', line, 'unit_cost');
      }
    }
  } catch (error) {
    if (!(error instanceof CsvSyntaxError)) throw error;
    add('csv_syntax', error.message, error.line);
    return report();
  }
  if (!headers) add('empty_file', 'CSV has no header.');
  else if (rows === 0) add('no_rows', 'CSV has a header but no stock rows.');
  return report();
}

const usage = 'Usage: node bin/stock-csv-check.mjs [--json] <file.csv|->';
const args = process.argv.slice(2);
if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
  console.log(usage);
} else {
  const json = args[0] === '--json';
  const paths = json ? args.slice(1) : args;
  let input;
  let cliError;
  if (paths.length !== 1 || (paths[0].startsWith('-') && paths[0] !== '-')) {
    cliError = { code: 'usage', message: usage };
  } else {
    try {
      input = readInput(paths[0]);
    } catch {
      cliError = { code: 'read_error', message: 'Could not read the input as a regular file or standard input.' };
    }
  }
  if (cliError) {
    if (json) console.log(JSON.stringify({ ok: false, rows: 0, errorCount: 1, errors: [{ ...cliError, line: null, column: null }] }));
    else console.error(cliError.message);
    process.exitCode = 2;
  } else {
    const result = inspect(input);
    if (json) {
      console.log(JSON.stringify(result));
    } else if (result.ok) {
      console.log('PASS: ' + result.rows + ' stock row(s) checked.');
    } else {
      for (const error of result.errors) {
        const location = error.line === null ? '' : 'Line ' + error.line + (error.column ? ', ' + error.column : '') + ': ';
        console.error(location + error.message);
      }
      if (result.errorCount > result.errors.length) console.error('Only the first 50 issues are shown.');
      console.error('FAIL: ' + result.errorCount + ' issue(s) across ' + result.rows + ' stock row(s) checked.');
    }
    process.exitCode = result.ok ? 0 : 1;
  }
}
