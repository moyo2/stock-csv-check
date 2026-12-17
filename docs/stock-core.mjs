export const MAX_BYTES = 8 * 1024 * 1024;
const MAX_COLUMNS = 256;
const MAX_REPORTED_ERRORS = 50;
const encoder = new TextEncoder();
const REQUIRED = ['sku', 'name', 'on_hand', 'unit_cost'];

class CsvSyntaxError extends Error {
  constructor(line, message) {
    super(message);
    this.line = line;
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

export function inspect(buffer) {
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
      if (!name || encoder.encode(name).length > 240 || /[\x00-\x1f\x7f]/.test(name)) {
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

