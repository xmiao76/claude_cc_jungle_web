// The site's pictures: one field, the squares that belong to a side, sixteen
// tokens and eight heads. All of it is drawn by `npm run build:art`.

import { ANIMALS, SIDES } from './coords.js';
import { assetUrl } from './resources.js';

const entries = (group, dir, names) => names.map((name) => ({ group, name, path: `assets/${dir}/${name}.webp` }));

const IMAGES = [
  ...entries('board', 'board', ['field', ...SIDES.flatMap((s) => [`trap_${s}`, `den_${s}`])]),
  ...entries('pieces', 'pieces', SIDES.flatMap((s) => ANIMALS.map((a) => `${a}_${s}`))),
  ...entries('heads', 'heads', ANIMALS),
];

/** An animal's head, for `<img src>`. */
export const headUrl = (animal) => assetUrl(`assets/heads/${animal}.webp`);

async function loadImage(url) {
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    // Some engines refuse decode() for an image that still draws; only a
    // picture with no pixels is really missing.
    if (!img.complete) await new Promise((done) => { img.onload = done; img.onerror = done; });
    if (!img.naturalWidth) return null;
  }
  return img;
}

/**
 * Load every image. `onProgress(loaded, total)` fires per file, for the loading
 * screen. A missing image is `null`: the board draws a plain shape for it
 * rather than failing to start.
 */
export async function loadAssets(onProgress = () => {}) {
  let loaded = 0;
  const images = await Promise.all(IMAGES.map(async ({ path }) => {
    const img = await loadImage(assetUrl(path));
    loaded += 1;
    onProgress(loaded, IMAGES.length);
    return img;
  }));
  const assets = { board: {}, pieces: {}, heads: {} };
  IMAGES.forEach(({ group, name }, i) => { assets[group][name] = images[i]; });
  return assets;
}
