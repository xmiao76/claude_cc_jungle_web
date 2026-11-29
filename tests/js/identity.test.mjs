// The brief's title and release-filename rules (tools/lib/identity.mjs), on
// the brief's own examples.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  composeTitle, releaseFileName, releaseStem, slugSegment, titledPlatform,
} from '../../tools/lib/identity.mjs';

const ME = { model: 'Claude-Opus-5.5', codeAgent: 'ClaudeCode', gameVersion: '1.1.0' };

test('the brief\'s title examples', () => {
  assert.equal(composeTitle({ ...ME, modelPlatform: 'official' }), 'Claude-Opus-5.5 · ClaudeCode');
  assert.equal(
    composeTitle({ ...ME, modelPlatform: 'SomeProvider' }),
    'Claude-Opus-5.5 · ClaudeCode · SomeProvider',
  );
  // Empty names exactly like official: the one shared case.
  assert.equal(composeTitle({ ...ME, modelPlatform: '' }), composeTitle({ ...ME, modelPlatform: 'official' }));
  assert.equal(composeTitle(ME), 'Claude-Opus-5.5 · ClaudeCode', 'a 9-field record has no platform');
  // Verbatim but trimmed; never slugified; never the version.
  assert.equal(
    composeTitle({ model: ' Claude-Opus-5.5 ', codeAgent: 'ClaudeCode ', modelPlatform: ' Some Provider ' }),
    'Claude-Opus-5.5 · ClaudeCode · Some Provider',
  );
});

test('the brief\'s filename examples', () => {
  assert.equal(releaseFileName({ ...ME, modelPlatform: 'official' }), 'claude-opus-5-5-claudecode-1.1.0.wasm');
  assert.equal(
    releaseFileName({ ...ME, modelPlatform: 'SomeProvider' }),
    'claude-opus-5-5-claudecode-someprovider-1.1.0.wasm',
  );
  assert.equal(releaseFileName({ ...ME, modelPlatform: '' }), 'claude-opus-5-5-claudecode-1.1.0.wasm');
  assert.equal(releaseFileName({ ...ME, gameVersion: '4.0.0' }), 'claude-opus-5-5-claudecode-4.0.0.wasm');
});

test('slug segments', () => {
  assert.equal(slugSegment('Claude-Opus-5.5'), 'claude-opus-5-5');
  assert.equal(slugSegment('  Some   Provider!! '), 'some-provider');
  assert.equal(slugSegment('--A__b--'), 'a-b');
  assert.equal(slugSegment('Été'), 't', 'letters outside a-z are separators too');
  assert.equal(releaseStem({ model: 'X', codeAgent: 'Y', modelPlatform: 'official' }), 'x-y');
  assert.throws(() => releaseStem({ model: '***', codeAgent: 'Y' }), /nothing to slug/);
  assert.throws(() => releaseFileName({ ...ME, gameVersion: '1.0 beta' }), /bad game-version/);
});

test('which platforms the names show', () => {
  assert.equal(titledPlatform('official'), null);
  assert.equal(titledPlatform(''), null);
  assert.equal(titledPlatform(undefined), null);
  assert.equal(titledPlatform(' Relay '), 'Relay');
  assert.equal(titledPlatform('Official'), 'Official', 'only the literal official is left out');
});
