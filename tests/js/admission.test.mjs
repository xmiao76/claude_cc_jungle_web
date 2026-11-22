// Admission check #6, judged on plain records (no wasm): the metadata rules of
// jungle_prompt.md, `github-url` above all, and the site's guard for the same
// URL before it becomes an href.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { metadataProblem } from '../../public/conformance/lib/admission.mjs';
import { RULES_DIGEST, RULES_ID } from '../../public/conformance/lib/referee.mjs';
import { GITHUB_REPO_URL, safeGithubUrl } from '../../public/js/github-url.js';

const URL = 'https://github.com/xmiao76/claude_cc_jungle_web';

const good = (overrides = {}) => ({
  title: 'Claude Jungle',
  gameVersion: '3.1.0',
  model: 'Claude Opus 5.5',
  codeAgent: 'Claude Code',
  githubUrl: URL,
  engineVersion: 'jungle-search 3.0',
  runtime: 'Rust, WebAssembly Component Model',
  rulesId: RULES_ID,
  rulesDigest: RULES_DIGEST,
  ...overrides,
});

test('a complete record passes', () => {
  assert.equal(metadataProblem(good()), null);
  assert.equal(metadataProblem(good({ githubUrl: `${URL}/` })), null);
  assert.equal(metadataProblem(good({ githubUrl: 'https://github.com/a/b.c_d-e' })), null);
  // engine-version alone may be empty.
  assert.equal(metadataProblem(good({ engineVersion: '' })), null);
});

test('github-url is required', () => {
  const { githubUrl, ...missing } = good();
  assert.match(metadataProblem(missing), /githubUrl is not a string/);
  assert.match(metadataProblem(good({ githubUrl: '' })), /githubUrl is empty/);
  assert.match(metadataProblem(good({ githubUrl: '   ' })), /githubUrl is empty/);
  assert.match(metadataProblem(good({ githubUrl: '\u200b\u200e' })), /githubUrl is empty/);
  assert.match(metadataProblem(good({ githubUrl: 42 })), /githubUrl is not a string/);
});

test('github-url must be a GitHub repository URL', () => {
  for (const bad of [
    'http://github.com/xmiao76/claude_cc_jungle_web',
    'https://gitlab.com/xmiao76/claude_cc_jungle_web',
    'https://github.com/',
    'https://github.com/xmiao76',
    'https://github.com/xmiao76/',
    'https://github.com/xmiao76/claude_cc_jungle_web/tree/main',
    'https://github.com/-xmiao76/repo',
    'https://github.com.evil.example/xmiao76/repo',
    'github.com/xmiao76/claude_cc_jungle_web',
    'javascript:alert(1)',
    'see https://github.com/xmiao76/claude_cc_jungle_web',
  ]) {
    assert.match(metadataProblem(good({ githubUrl: bad })) ?? 'passed', /githubUrl is not a GitHub repository URL/, bad);
  }
});

test('github-url is judged as the Arena displays it: stripped and trimmed', () => {
  assert.equal(metadataProblem(good({ githubUrl: `\u200b${URL}\u2060` })), null);
  assert.equal(metadataProblem(good({ githubUrl: ` ${URL} ` })), null);
});

test('github-url is capped at 160 characters like every field', () => {
  const long = `https://github.com/a/${'b'.repeat(140)}`;
  assert.ok([...long].length > 160);
  assert.match(metadataProblem(good({ githubUrl: long })), /githubUrl is longer than 160/);
});

test('the other rules of check 6 still hold', () => {
  assert.match(metadataProblem(null), /did not return a metadata record/);
  assert.match(metadataProblem(good({ rulesId: `${RULES_ID} ` })), /rules-id/);
  assert.match(metadataProblem(good({ rulesDigest: RULES_DIGEST.toUpperCase() })), /rules-digest/);
  assert.match(metadataProblem(good({ title: '' })), /title is empty/);
  assert.match(metadataProblem(good({ model: '\u202e' })), /model is empty/);
  assert.match(metadataProblem(good({ runtime: 'x'.repeat(161) })), /runtime is longer than 160/);
});

test('the site only links a GitHub repository URL', () => {
  assert.equal(safeGithubUrl(URL), URL);
  assert.equal(safeGithubUrl('javascript:alert(1)'), null);
  assert.equal(safeGithubUrl(undefined), null);
  assert.equal(safeGithubUrl(`${URL}/tree/main`), null);
  // The Arena's own pattern, character for character.
  assert.equal(
    GITHUB_REPO_URL.source,
    String.raw`^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+\/?$`,
  );
});
