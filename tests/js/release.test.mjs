// tools/release.mjs's README rewrite: only between its one pair of markers,
// in the file's own line endings, and never past a stray marker.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BLOCK_BEGIN, BLOCK_END, replaceBlock } from '../../tools/release.mjs';

test('the block between the markers is replaced, everything else kept', () => {
  const text = `# Title\n\nintro\n\n${BLOCK_BEGIN}\nold\n${BLOCK_END}\n\nafter\n`;
  const out = replaceBlock(text, [BLOCK_BEGIN, 'new', 'lines']);
  assert.equal(out, `# Title\n\nintro\n\n${BLOCK_BEGIN}\nnew\nlines\n${BLOCK_END}\n\nafter\n`);
  // Idempotent: running it again changes nothing.
  assert.equal(replaceBlock(out, [BLOCK_BEGIN, 'new', 'lines']), out);
});

test('a CRLF README keeps CRLF', () => {
  const text = `a\r\n${BLOCK_BEGIN}\r\nold\r\n${BLOCK_END}\r\nb\r\n`;
  assert.equal(replaceBlock(text, [BLOCK_BEGIN, 'x']), `a\r\n${BLOCK_BEGIN}\r\nx\r\n${BLOCK_END}\r\nb\r\n`);
});

test('missing, doubled or reversed markers are refused', () => {
  assert.throws(() => replaceBlock('no markers', [BLOCK_BEGIN]), /exactly one/);
  assert.throws(() => replaceBlock(`${BLOCK_BEGIN}${BLOCK_BEGIN}${BLOCK_END}`, [BLOCK_BEGIN]), /exactly one/);
  assert.throws(() => replaceBlock(`${BLOCK_END}\n${BLOCK_BEGIN}`, [BLOCK_BEGIN]), /comes before/);
});
