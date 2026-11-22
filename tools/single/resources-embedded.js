// The single-file build's replacement for public/js/resources.js.
//
// tools/build-single.mjs inlines every file the page needs into the HTML:
//   <script type="application/json" id="jungle-embed">  {path: {type, b64}}
//   <script type="text/plain" id="jungle-worker-src">   the engine worker,
//                                                        glue and wasm included
// and bundles the page with this module in place of resources.js, so the same
// paths resolve to inlined data instead of network requests. Nothing is
// fetched from disk, which browsers forbid for pages opened from file://.

const embed = JSON.parse(document.getElementById('jungle-embed').textContent);

export const embedded = true;

function bytesOf(path) {
  const f = embed[path];
  if (!f) return null;
  const bin = atob(f.b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, type: f.type };
}

export function assetUrl(path) {
  const f = embed[path];
  return f ? `data:${f.type};base64,${f.b64}` : path;
}

export async function fetchResource(path) {
  const found = bytesOf(path);
  if (!found) return new Response(`${path} is not embedded in this file`, { status: 404 });
  return new Response(found.bytes, {
    status: 200,
    headers: { 'content-type': found.type, 'content-length': String(found.bytes.length) },
  });
}

let workerUrl = null;

export function createEngineWorker() {
  // One blob URL, reused when the worker is restarted (undo during a search).
  workerUrl ??= URL.createObjectURL(new Blob(
    [document.getElementById('jungle-worker-src').textContent],
    { type: 'text/javascript' },
  ));
  return new Worker(workerUrl);
}
