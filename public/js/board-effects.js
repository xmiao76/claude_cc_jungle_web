// Short-lived paper effects: scraps from a captured piece, a splash, a landing
// puff. An effect is `{ start, ms, draw(ctx, t) }`, with t from 0 to 1.

const TEAM = {
  red: ['#d8372a', '#f0604a', '#a01f1b', '#ffe0c2'],
  blue: ['#2560c4', '#4f8fe6', '#153f8f', '#d3e7f6'],
};

const between = (lo, hi) => lo + Math.random() * (hi - lo);

/** A captured token flies apart into scraps of its own paper. */
export function scraps(x, y, cs, side, start) {
  const pieces = Array.from({ length: 22 }, () => ({
    angle: between(0, Math.PI * 2),
    speed: between(0.5, 1.45) * cs,
    size: between(0.07, 0.17) * cs,
    spin: between(-7, 7),
    colour: TEAM[side][Math.floor(Math.random() * 4)],
    skew: between(0.45, 1),
  }));
  return {
    start,
    ms: 620,
    draw(ctx, t) {
      const out = 1 - (1 - t) ** 3;
      for (const p of pieces) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, (1 - t) * 2.4);
        ctx.translate(x + Math.cos(p.angle) * p.speed * out, y + Math.sin(p.angle) * p.speed * out * 0.8 + t * t * cs * 0.75);
        ctx.rotate(p.spin * t + p.angle);
        ctx.fillStyle = p.colour;
        ctx.beginPath();
        ctx.moveTo(-p.size / 2, -p.size * p.skew / 2);
        ctx.lineTo(p.size / 2, -p.size / 3);
        ctx.lineTo(p.size / 3, p.size * p.skew / 2);
        ctx.lineTo(-p.size / 2.4, p.size / 3);
        ctx.fill();
        ctx.restore();
      }
    },
  };
}

/** Rings on the water where the rat swims. */
export function splash(x, y, cs, start) {
  return {
    start,
    ms: 700,
    draw(ctx, t) {
      ctx.save();
      for (const lag of [0, 0.25]) {
        const k = (t - lag) / (1 - lag);
        if (k <= 0) continue;
        ctx.globalAlpha = (1 - k) * 0.9;
        ctx.lineWidth = cs * 0.045 * (1 - k * 0.6);
        ctx.strokeStyle = '#c9eee9';
        ctx.beginPath();
        ctx.ellipse(x, y, cs * (0.4 + 0.3 * k), cs * (0.36 + 0.24 * k), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    },
  };
}

/** Blades of grass thrown up where a leap lands. */
export function landing(x, y, cs, start) {
  const blades = Array.from({ length: 12 }, (_, i) => ({ angle: (Math.PI * 2 * (i + Math.random())) / 12, reach: between(0.5, 0.72) * cs }));
  return {
    start,
    ms: 380,
    draw(ctx, t) {
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.lineCap = 'round';
      ctx.lineWidth = cs * 0.05;
      ctx.strokeStyle = '#e3f0b0';
      for (const b of blades) {
        const r = b.reach * (0.8 + 0.35 * t);
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(b.angle) * r, y + Math.sin(b.angle) * r);
        ctx.lineTo(x + Math.cos(b.angle) * (r + cs * 0.12 * (1 - t)), y + Math.sin(b.angle) * (r + cs * 0.12 * (1 - t)));
        ctx.stroke();
      }
      ctx.restore();
    },
  };
}
