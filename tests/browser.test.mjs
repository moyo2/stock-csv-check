import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { mountStockDemo } from '../docs/demo.mjs';

function fixture() {
  const element = () => ({
    textContent: '', value: '', dataset: {}, hidden: false, children: [],
    handlers: new Map(),
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    addEventListener(name, handler) { this.handlers.set(name, handler); },
    focus() { this.focused = true; },
    fire(name) {
      const event = { prevented: false, preventDefault() { this.prevented = true; } };
      this.handlers.get(name)(event);
      return event;
    },
  });
  const html = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
  const nodes = new Map([...html.matchAll(/ id="([^"]+)"/g)].map(([,id]) => [id, element()]));
  const get = (id) => nodes.get(id);
  mountStockDemo({ getElementById: get, createElement: element });
  return get;
}

test('sample button populates and validates synthetic rows with physical locations', () => {
  const get = fixture();
  get('try-sample').fire('click');
  assert.match(get('stock-csv').value, /PVC-50/);
  assert.equal(get('status').dataset.state, 'fail');
  assert.equal(get('rows').textContent, '4');
  assert.equal(get('errors').textContent, '4');
  assert.equal(get('details').hidden, false);
  assert.equal(get('details').children[0].children[0].textContent, 'Line 3 · sku');
});

test('real passing fixture, changed input, and Clear use their visible controls', () => {
  const get = fixture();
  get('stock-csv').value = readFileSync(new URL('../examples/valid.csv', import.meta.url), 'utf8');
  assert.equal(get('validator').fire('submit').prevented, true);
  assert.equal(get('status').dataset.state, 'pass');
  assert.equal(get('rows').textContent, '3');
  assert.equal(get('errors').textContent, '0');
  assert.equal(get('details').hidden, true);
  get('stock-csv').value += 'extra';
  get('stock-csv').fire('input');
  assert.match(get('status').textContent, /changed/i);
  assert.equal(get('counts').hidden, true);
  get('clear').fire('click');
  assert.equal(get('stock-csv').value, '');
  assert.equal(get('stock-csv').focused, true);
  assert.match(get('status').textContent, /No check/);
});

test('empty data shows a coordinated failure without user-provided HTML', () => {
  const get = fixture();
  get('validator').fire('submit');
  assert.equal(get('status').dataset.state, 'fail');
  assert.equal(get('details').children[0].children[1].textContent, 'CSV has no header.');
});
