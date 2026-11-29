// The menu's "Download Arena .wasm" panel.
//
// Reads arena/manifest.json -- written by the build from the component's own
// info() and the bytes' SHA-256 -- and shows exactly what the file will report
// on the Arena's upload page. The download is verified before it is saved: the
// bytes are fetched, hashed with SubtleCrypto and compared with the manifest,
// so a stale cache or a broken deploy cannot hand out a file whose identity
// differs from the one shown.

// [info() field, label, shown when empty]. The platform is shown only when it
// is set, as on the Arena; everything else always.
const FIELDS = [
  ['title', 'Title', true],
  ['gameVersion', 'Version', true],
  ['model', 'Model', true],
  ['codeAgent', 'Code agent', true],
  ['modelPlatform', 'Model platform', false],
  ['githubUrl', 'Source code', true],
  ['rulesId', 'Rules', true],
  ['rulesDigest', 'Rules digest', true],
];

import { fetchResource } from './resources.js';
import { setGithubLink } from './github-url.js';

export async function sha256Hex(bytes) {
  // SubtleCrypto exists only in secure contexts (https, localhost, file:// in
  // most browsers). Elsewhere -- say the site opened by a LAN address -- the
  // small portable implementation below gives the same answer.
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return sha256Portable(bytes);
}

/** FIPS 180-4 SHA-256, for contexts without SubtleCrypto. */
export function sha256Portable(bytes) {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const len = bytes.length;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(len / 0x20000000));
  view.setUint32(padded.length - 4, (len << 3) >>> 0);
  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return [...H].map((x) => x.toString(16).padStart(8, '0')).join('');
}

export async function setupArenaPanel({ base = 'arena/' } = {}) {
  const $ = (id) => document.getElementById(id);
  let manifest;
  try {
    const res = await fetchResource(`${base}manifest.json`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    manifest = await res.json();
    if (!manifest?.file || !manifest.metadata || !/^[0-9a-f]{64}$/.test(manifest.sha256 ?? '')) {
      throw new Error('the manifest is incomplete');
    }
  } catch (err) {
    $('download-status').textContent = `The Arena file is not available in this build (${err.message}).`;
    return null;
  }

  const dl = $('arena-meta');
  dl.replaceChildren();
  const row = (label, dd) => {
    const wrap = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = label;
    wrap.append(dt, dd);
    dl.append(wrap);
  };
  for (const [key, label, always] of FIELDS) {
    if (!always && !(manifest.metadata[key] ?? '').trim()) continue;
    const wrap = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    if (key === 'githubUrl') {
      const a = document.createElement('a');
      a.className = 'ext-link';
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      setGithubLink(a, manifest.metadata[key]);
      dd.append(a);
    } else {
      dd.textContent = manifest.metadata[key] || '—';
    }
    wrap.append(dt, dd);
    dl.append(wrap);
  }
  const file = document.createElement('dd');
  const code = document.createElement('code');
  code.id = 'arena-file';
  code.textContent = manifest.file;
  file.append(code);
  row('File', file);
  $('arena-sha').textContent = manifest.sha256;
  const button = $('btn-download');
  button.textContent = `⬇ Download ${manifest.file} (${Math.round(manifest.size / 1024)} KB)`;
  button.disabled = false;

  button.addEventListener('click', async () => {
    button.disabled = true;
    $('download-status').textContent = 'Downloading and verifying…';
    try {
      const res = await fetchResource(`${base}${manifest.file}`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const sha = await sha256Hex(bytes);
      if (sha !== manifest.sha256) {
        throw new Error(`SHA-256 mismatch: got ${sha}, expected ${manifest.sha256}`);
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = manifest.file;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      $('download-status').textContent = `Saved ${manifest.file} — ${bytes.length.toLocaleString()} bytes, SHA-256 verified.`;
    } catch (err) {
      $('download-status').textContent = `Download failed: ${err.message}`;
    } finally {
      button.disabled = false;
    }
  });
  return manifest;
}
