// Where the page's files come from.
//
// On the site they are ordinary relative URLs. The single-file build
// (`tools/build-single.mjs`) swaps this module for
// `tools/single/resources-embedded.js`, which serves the same paths from data
// inlined into the HTML, so the game runs from a double-clicked file with no
// server. Every asset, fetch and the engine worker go through here; nothing
// else in public/js names a file path that has to be served.

export const embedded = false;

/** A URL for an image or other asset, by its path under public/. */
export function assetUrl(path) {
  return path;
}

/** `fetch` for a file under public/. */
export function fetchResource(path, init) {
  return fetch(path, init);
}

/** The engine's Web Worker. */
export function createEngineWorker() {
  return new Worker('js/engine-worker.js');
}

/** Where the engine runs: always a Web Worker on the site. */
export function engineMode() {
  return 'worker';
}
