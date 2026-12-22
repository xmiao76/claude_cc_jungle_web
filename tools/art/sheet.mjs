// Turning SVG into pixels: Chromium (already here for the E2E suite) is the
// rasteriser, so filters and curves come out the same way for every asset.

import { chromium } from '@playwright/test';

/** Shared definitions: the shadow a cut sheet casts, and the paper's grain. */
export function defs({ shadow = 3, blur = 2.2, opacity = 0.38, grain = 0.5 } = {}) {
  return `<defs>
    <filter id="cut" x="-20%" y="-20%" width="140%" height="150%">
      <feDropShadow dx="0" dy="${shadow}" stdDeviation="${blur}" flood-color="#06141a" flood-opacity="${opacity}"/>
    </filter>
    <filter id="grain" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="3" seed="7" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  0.9 0 0 0 -0.30" result="g"/>
      <feComposite in="g" in2="SourceAlpha" operator="in" result="c"/>
      <feBlend in="SourceGraphic" in2="c" mode="soft-light" result="b"/>
      <feComponentTransfer in="b"><feFuncA type="linear" slope="1"/></feComponentTransfer>
    </filter>
    <filter id="lift" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="5" stdDeviation="4" flood-color="#04120f" flood-opacity="0.55"/></filter><style>.cut{filter:url(#cut)}.lift{filter:url(#lift)}</style>
  </defs>`.replace(/\s+/g, ' ').replace('GRAIN', String(grain));
}

export function svg(width, height, viewBox, body, options) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}">${defs(options)}${body}</svg>`;
}

/** Open a rasteriser; `render(svgText, w, h, type)` returns PNG or WebP bytes. */
export async function openRasteriser() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent('<!doctype html><title>art</title>');
  return {
    async render(text, width, height, { type = 'image/png', quality } = {}) {
      const b64 = await page.evaluate(async ([markup, w, h, mime, q]) => {
        const img = new Image();
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        return canvas.toDataURL(mime, q).split(',')[1];
      }, [text, width, height, type, quality]);
      return Buffer.from(b64, 'base64');
    },
    close: () => browser.close(),
  };
}
