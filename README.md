# Stock CSV Check

Catch duplicate stock-keeping units, invalid quantities and malformed prices before a CSV reaches an inventory system. Stock CSV Check runs locally, needs no npm packages, and does not change or upload the input.

## Browser demo

[Open the browser demo](https://moyo2.github.io/stock-csv-check/) to paste and validate CSV without installing anything. Data stays in the tab, and the demo shares the command-line validator. For a local preview, serve the `docs/` folder with a static web server.

## Quick start

Requires Node.js 20 or newer. Clone or download the repository, then run these commands from its root:

```sh
node bin/stock-csv-check.mjs examples/valid.csv
node bin/stock-csv-check.mjs examples/invalid.csv
node bin/stock-csv-check.mjs --json examples/invalid.csv
node --test
```

For a pipeline, put `-` where the path goes: `node bin/stock-csv-check.mjs --json - < examples/valid.csv`.

Successful text output: `PASS: 3 stock row(s) checked.` On failure, the tool names the source line and field when possible. JSON mode writes one result to standard output with `ok`, `rows`, `errorCount` and `errors`. Each issue includes a stable `code`, a message, and a physical line and column name when relevant. See [a passing example](examples/valid.csv) and [a failing example](examples/invalid.csv).

## Accepted input

- UTF-8, optionally with a byte-order mark (BOM). Use comma separators; the parser supports double quotes, doubled literal quotes, and LF, CRLF or CR line endings.
- Required headers: `sku`, `name`, `on_hand` and `unit_cost`, in any order. Headers ignore surrounding whitespace and case. Extra columns are allowed but not validated. All rows must have the same width as the header.
- `sku`: 1–80 ASCII characters, starting with a letter or digit, followed by letters, digits, dots, underscores, slashes or hyphens. Duplicates are compared case-insensitively; leading zeroes are significant.
- `name`: a nonempty value of at most 240 UTF-8 bytes, with no ASCII control characters. Extra columns can contain quoted multiline text.
- `on_hand`: 1–10 decimal digits and a value from 0 to 2,147,483,647. No signs, fractional values or separators.
- `unit_cost`: a nonnegative decimal amount, up to 12 whole digits and up to 2 decimal digits. Use a period for the decimal separator and omit grouping separators or currency symbols.
- Leading/trailing whitespace in the four required values is ignored. Empty lines are ignored. The input limit is 8 MiB and 256 columns. If more than 50 errors are found, the summary counts all errors but shows only the first 50. Invalid syntax stops parsing at that record.

| Exit status | Meaning |
| --- | --- |
| 0 | Valid stock CSV, or help shown |
| 1 | Validation failure |
| 2 | Incorrect usage or input could not be read |

This is an import preflight, not an importer. It does not check existing stock, tax, currency, supplier rules, or warehouse permissions. Match its rules to your system before using it as an automated import gate.

## License

MIT; see [LICENSE](LICENSE).
