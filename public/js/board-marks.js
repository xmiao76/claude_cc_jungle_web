// The marks laid over the board: last move, selection, targets, the keyboard
// marker. Each draws one square whose top-left corner is (x, y), `cs` across.

const SUN = '#ffcf6b';
const PAPER = '#fff4dc';
const INK = 'rgba(6, 35, 29, 0.85)';

function roundRect(ctx, x, y, size, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, radius);
}

/** The square a piece left (faint) or reached (full). */
export function lastMoveMark(ctx, x, y, cs, reached) {
  const inset = cs * 0.045;
  roundRect(ctx, x + inset, y + inset, cs - inset * 2, cs * 0.09);
  ctx.fillStyle = `rgba(255, 226, 120, ${reached ? 0.42 : 0.3})`;
  ctx.fill();
  ctx.lineWidth = cs * 0.045;
  ctx.strokeStyle = `rgba(255, 207, 107, ${reached ? 1 : 0.75})`;
  ctx.stroke();
}

/** The gold ring under a selected piece. `pulse` runs 0..1. */
export function selectionMark(ctx, x, y, cs, pulse) {
  const cx = x + cs / 2;
  const cy = y + cs * 0.457;
  ctx.beginPath();
  ctx.arc(cx, cy, cs * (0.475 + 0.012 * pulse), 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 207, 107, 0.45)';
  ctx.fill();
  ctx.lineWidth = cs * 0.05;
  ctx.strokeStyle = SUN;
  ctx.stroke();
}

/** A paw print: this square can be moved to. */
export function moveMark(ctx, x, y, cs, pulse) {
  const s = cs * (0.235 + 0.012 * pulse);
  ctx.save();
  ctx.translate(x + cs / 2, y + cs / 2);
  ctx.beginPath();
  ctx.ellipse(0, s * 0.32, s * 0.62, s * 0.5, 0, 0, Math.PI * 2);
  for (const [dx, dy, turn] of [[-0.74, -0.16, -0.45], [-0.28, -0.6, -0.12], [0.28, -0.6, 0.12], [0.74, -0.16, 0.45]]) {
    ctx.moveTo((dx + 0.2) * s, dy * s);
    ctx.ellipse(dx * s, dy * s, s * 0.2, s * 0.28, turn, 0, Math.PI * 2);
  }
  ctx.lineWidth = s * 0.3;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = PAPER;
  ctx.fill();
  ctx.restore();
}

/** A red burst behind a piece that can be captured. */
export function captureMark(ctx, x, y, cs, pulse) {
  const cx = x + cs / 2;
  const cy = y + cs * 0.47;
  const points = 14;
  const outer = cs * (0.56 + 0.025 * pulse);
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = (Math.PI * i) / points - Math.PI / 2;
    const r = i % 2 ? cs * 0.43 : outer;
    ctx.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = cs * 0.055;
  ctx.strokeStyle = PAPER;
  ctx.stroke();
  ctx.fillStyle = '#e5331f';
  ctx.fill();
}

/** The keyboard's marker: a dashed paper frame. */
export function cursorMark(ctx, x, y, cs) {
  const inset = cs * 0.06;
  ctx.save();
  roundRect(ctx, x + inset, y + inset, cs - inset * 2, cs * 0.1);
  ctx.lineWidth = cs * 0.075;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.lineWidth = cs * 0.045;
  ctx.setLineDash([cs * 0.13, cs * 0.08]);
  ctx.strokeStyle = PAPER;
  ctx.stroke();
  ctx.restore();
}
