#!/usr/bin/env node
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';

import { inspect, MAX_BYTES } from '../docs/stock-core.mjs';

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
