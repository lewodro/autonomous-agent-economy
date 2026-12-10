import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const css=await readFile(new URL('../world/styles.css',import.meta.url),'utf8');

test('the Arena field stays inside its mobile grid column',()=>{
  // aspect-ratio plus a min-height once forced the canvas to 420px inside a
  // 322px column, clipping the right side of the Survival field on a phone.
  assert.match(css,/\.survival-field-wrap\{[^}]*width:100%/);
  assert.match(css,/\.survival-field-wrap\{[^}]*min-width:0/);
});

test('closed disclosure panels cannot leak their grid contents into the page',()=>{
  // An explicit display on a details child overrides the closed disclosure.
  assert.match(css,/\.world-legend:not\(\[open\]\)>\.world-legend__grid/);
  assert.match(css,/\.world-menu:not\(\[open\]\)>\.world-menu__panel/);
});
