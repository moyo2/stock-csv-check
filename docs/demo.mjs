import { inspect, MAX_BYTES } from './stock-core.mjs';

const SAMPLE = [
  'sku,name,on_hand,unit_cost',
  'PVC-50,"PVC adapter, 50 mm",24,12.50',
  'pvc-50,Duplicate adapter,8,12.5',
  'WIRE_25,Wire reel,-1,49.999',
  'CAP.01,,4,3.00',
].join('\n');

export function mountStockDemo(document) {
  const find = (id) => document.getElementById(id);
  const form = find('validator');
  const input = find('stock-csv');
  const status = find('status');
  const counts = find('counts');
  const rows = find('rows');
  const errors = find('errors');
  const details = find('details');
  const overflow = find('overflow');
  const encoder = new TextEncoder();

  const reset = (message = 'No check run yet.') => {
    status.textContent = message;
    delete status.dataset.state;
    counts.hidden = true;
    details.hidden = true;
    details.replaceChildren();
    overflow.hidden = true;
  };

  const check = () => {
    const bytes = input.value.length > MAX_BYTES ? null : encoder.encode(input.value);
    const result = inspect(bytes && bytes.length > MAX_BYTES ? null : bytes);
    status.dataset.state = result.ok ? 'pass' : 'fail';
    status.textContent = result.ok
      ? 'No problems found against these CSV rules.'
      : 'Validation failed. Review the issues below.';
    rows.textContent = String(result.rows);
    errors.textContent = String(result.errorCount);
    counts.hidden = false;
    details.replaceChildren();
    for (const error of result.errors) {
      const issue = document.createElement('li');
      const location = document.createElement('span');
      location.className = 'issue-location';
      location.textContent = error.line === null ? 'Source file' :
        'Line ' + error.line + (error.column ? ' · ' + error.column : '');
      const message = document.createElement('span');
      message.textContent = error.message;
      issue.append(location, message);
      details.append(issue);
    }
    details.hidden = result.errors.length === 0;
    overflow.hidden = result.errorCount <= result.errors.length;
    overflow.textContent = overflow.hidden ? '' : 'Showing the first ' + result.errors.length + ' issues.';
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    check();
  });
  find('try-sample').addEventListener('click', () => {
    input.value = SAMPLE;
    check();
  });
  find('clear').addEventListener('click', () => {
    input.value = '';
    reset();
    input.focus();
  });
  input.addEventListener('input', () => {
    if (status.dataset.state) reset('CSV changed. Run the check again.');
  });
}

if (typeof document !== 'undefined') mountStockDemo(document);
