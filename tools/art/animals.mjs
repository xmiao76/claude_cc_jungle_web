// The eight animals, cut from paper.
//
// Every portrait is a front view in a 200 x 200 box, built from flat shapes
// with one fold down the middle: `fold` shades the right half, which is what
// makes a flat shape read as creased paper. Shapes that lie on top of another
// sheet carry class "cut" and cast a small shadow (see sheet.mjs).

import { INK } from './palette.mjs';

const mirror = (s) => `${s}<g transform="translate(200 0) scale(-1 1)">${s}</g>`;
const cut = (d, fill, extra = '') => `<path class="cut" d="${d}" fill="${fill}" ${extra}/>`;
const flat = (d, fill, extra = '') => `<path d="${d}" fill="${fill}" ${extra}/>`;
const dot = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;

let folds = 0;
/** The right half of a head outline, one tone darker. */
function fold(d, strength = 0.13) {
  const id = `fold${folds++}`;
  return `<clipPath id="${id}"><path d="${d}"/></clipPath>`
    + `<rect x="100" y="0" width="100" height="200" fill="#10202a" opacity="${strength}" clip-path="url(#${id})"/>`;
}

/** A pair of round eyes with a paper-white glint. */
const roundEyes = (x, y, r, iris) => mirror(
  (iris ? dot(x, y, r, iris) + dot(x + 0.5, y, r * 0.62, INK) : dot(x, y, r, INK)),
) + dot(x - r * 0.3, y - r * 0.35, r * 0.28, '#fff') + dot(200 - x - r * 0.3, y - r * 0.35, r * 0.28, '#fff');

/** Almond hunting eyes: an iris under a slanted lid. */
const hunterEyes = (x, y, w, h, iris) => mirror(
  flat(`M${x - w} ${y - h * 0.55} Q${x} ${y - h * 1.25} ${x + w} ${y + h * 0.55} Q${x - w * 0.1} ${y + h * 1.25} ${x - w} ${y - h * 0.55}Z`, iris)
  + `<ellipse cx="${x + 1}" cy="${y}" rx="${w * 0.36}" ry="${h * 0.78}" fill="${INK}"/>`,
) + dot(x - 1.5, y - h * 0.35, 1.7, '#fff') + dot(197 - x, y - h * 0.35, 1.7, '#fff');

const whiskers = (y, colour, length = 40) => mirror(
  [-8, 0, 8].map((dy) => `<path d="M72 ${y + dy * 0.45} Q${72 - length * 0.5} ${y + dy * 0.7 - 2} ${72 - length} ${y + dy * 1.5}" stroke="${colour}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`).join(''),
);

function elephant() {
  const ear = 'M66 48 C40 24 8 34 6 74 C4 112 26 140 54 134 C66 131 74 118 74 100 Z';
  const inner = 'M60 58 C42 42 20 50 19 78 C18 104 32 122 51 119 C60 117 64 108 64 96 Z';
  const head = 'M100 26 C132 26 150 46 150 76 C150 100 140 112 132 122 C124 132 122 146 121 162 C120 182 112 194 100 194 C88 194 80 182 79 162 C78 146 76 132 68 122 C60 112 50 100 50 76 C50 46 68 26 100 26Z';
  const tusk = 'M70 120 C62 134 62 150 72 162 C76 150 78 140 80 128Z';
  return mirror(cut(ear, '#7488a0') + flat(inner, '#e0a396'))
    + mirror(cut(tusk, '#fff6e2'))
    + cut(head, '#93a6ba') + fold(head)
    + flat('M100 40 C112 40 120 46 122 54 C112 50 88 50 78 54 C80 46 88 40 100 40Z', '#a9bacb')
    + [134, 148, 162, 175].map((y, i) => `<path d="M${84 + i} ${y} Q100 ${y + 7} ${116 - i} ${y}" stroke="#6c8097" stroke-width="3.6" fill="none" stroke-linecap="round"/>`).join('')
    + mirror(flat('M62 74 Q72 64 84 74 Q74 70 62 74Z', '#6c8097'))
    + roundEyes(73, 84, 7.2);
}

function lion() {
  const spikes = 18;
  const star = (r1, r2, cy, turn) => {
    const pts = [];
    for (let i = 0; i < spikes * 2; i++) {
      const a = (Math.PI * i) / spikes - Math.PI / 2 + turn;
      const r = i % 2 ? r2 : r1;
      pts.push(`${(100 + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`);
    }
    return `M${pts.join('L')}Z`;
  };
  const face = 'M100 48 C128 48 144 66 144 92 C144 112 138 120 132 132 C126 148 114 158 100 158 C86 158 74 148 68 132 C62 120 56 112 56 92 C56 66 72 48 100 48Z';
  const ear = 'M58 66 C44 62 40 44 52 37 C64 31 76 40 78 52Z';
  return cut(star(96, 76, 101, 0), '#8c3f14')
    + cut(star(82, 66, 101, Math.PI / spikes), '#c2641c')
    + mirror(cut(ear, '#e9a534') + flat('M59 60 C51 57 49 47 56 43 C63 40 70 45 72 52Z', '#a24f17'))
    + cut(face, '#f7bd45') + fold(face)
    + flat('M100 48 L112 50 L106 96 L94 96 L88 50Z', '#ffd677')
    + cut('M100 110 C120 106 132 118 128 134 C124 148 112 154 100 154 C88 154 76 148 72 134 C68 118 80 106 100 110Z', '#fff1d2')
    + flat('M86 104 H114 C116 112 106 121 100 122 C94 121 84 112 86 104Z', '#5a2413')
    + `<path d="M100 121 V132 M100 132 Q92 142 82 137 M100 132 Q108 142 118 137" stroke="#5a2413" stroke-width="3.4" fill="none" stroke-linecap="round"/>`
    + mirror(flat('M64 78 L88 84 L86 77 L68 71Z', '#a24f17'))
    + hunterEyes(78, 91, 10.5, 8, '#fff1c9');
}

function tiger() {
  const head = 'M100 34 C136 34 160 58 160 94 C160 112 170 122 166 128 C160 136 150 134 146 140 C136 158 118 168 100 168 C82 168 64 158 54 140 C50 134 40 136 34 128 C30 122 40 112 40 94 C40 58 64 34 100 34Z';
  const ear = 'M46 74 C28 62 28 32 48 26 C66 22 78 34 82 46Z';
  const stripe = '#2a1b17';
  return mirror(cut(ear, '#ee7d1f') + flat('M50 62 C39 54 40 39 51 36 C61 34 68 40 71 47Z', '#fff3dc'))
    + cut(head, '#f58a26') + fold(head)
    + mirror(cut('M40 118 C52 104 74 106 82 122 C90 140 80 158 66 152 C58 148 52 142 48 134 C44 128 38 126 40 118Z', '#fff3dc'))
    + mirror(flat('M66 66 C72 58 84 58 90 68 C82 66 74 68 68 74Z', '#fff3dc'))
    + flat('M96 36 H104 L102 66 H98Z M82 38 L90 37 L94 58 L90 60Z M118 38 L110 37 L106 58 L110 60Z', stripe)
    + mirror(flat('M41 84 L62 90 L42 96Z M42 104 L60 106 L44 113Z M48 66 L66 78 L45 76Z M52 140 L70 134 L58 148Z', stripe))
    + cut('M100 108 C120 104 130 118 126 134 C122 150 112 158 100 158 C88 158 78 150 74 134 C70 118 80 104 100 108Z', '#fff8ea')
    + flat('M87 104 H113 C115 112 106 120 100 121 C94 120 85 112 87 104Z', '#e06a72')
    + `<path d="M100 120 V131 M100 131 Q92 141 82 136 M100 131 Q108 141 118 136" stroke="${stripe}" stroke-width="3.4" fill="none" stroke-linecap="round"/>`
    + hunterEyes(75, 87, 11.5, 8.6, '#ffe45c');
}

function leopard() {
  const head = 'M100 38 C130 38 150 56 152 86 C153 106 146 118 138 132 C130 150 116 164 100 164 C84 164 70 150 62 132 C54 118 47 106 48 86 C50 56 70 38 100 38Z';
  const ear = 'M52 74 C34 66 32 40 48 34 C62 30 74 40 78 50Z';
  const spot = '#4a2a16';
  const rosette = (x, y, r, t = 0) => `<g transform="translate(${x} ${y}) rotate(${t})"><path d="M${-r} 0 A${r} ${r} 0 0 1 ${r * 0.5} ${-r * 0.86} M${r} ${r * 0.1} A${r} ${r} 0 0 1 ${-r * 0.4} ${r * 0.9}" stroke="${spot}" stroke-width="${r * 0.72}" fill="none"/></g>`;
  return mirror(cut(ear, '#dca344') + flat('M54 63 C43 57 43 45 52 42 C60 40 67 45 70 52Z', '#4a2a16'))
    + cut(head, '#f6cf74') + fold(head)
    + mirror(rosette(72, 60, 6.5, 20) + rosette(89, 52, 5.2, -30) + rosette(58, 80, 5.6, 60) + rosette(57, 102, 5.6, 10)
      + rosette(92, 69, 4.2, 80) + rosette(66, 121, 5, -20))
    + mirror(flat('M84 92 C88 104 88 116 84 128 L90 126 C94 114 93 102 90 92Z', spot))
    + cut('M100 112 C117 108 127 120 123 134 C119 148 110 154 100 154 C90 154 81 148 77 134 C73 120 83 108 100 112Z', '#fff6e0')
    + flat('M88 107 H112 C114 114 106 121 100 122 C94 121 86 114 88 107Z', '#7a3a2c')
    + `<path d="M100 121 V131 M100 131 Q93 140 84 136 M100 131 Q107 140 116 136" stroke="${spot}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`
    + hunterEyes(75, 89, 11, 8.2, '#a5d36a');
}

function wolf() {
  const head = 'M100 42 L128 48 L150 74 L158 104 L172 122 L148 128 L136 146 L116 170 L100 178 L84 170 L64 146 L52 128 L28 122 L42 104 L50 74 L72 48Z';
  const ear = 'M46 86 L40 14 L86 52Z';
  return mirror(cut(ear, '#4d5f74') + flat('M54 68 L50 32 L74 54Z', '#d9a79c'))
    + cut(head, '#66788d') + fold(head)
    + mirror(cut('M30 122 L60 106 L84 112 L92 150 L84 169 L64 145 L52 128Z', '#eef1ee'))
    + flat('M100 44 L110 72 L100 100 L90 72Z', '#4d5f74')
    + cut('M100 96 L116 122 L112 160 L100 172 L88 160 L84 122Z', '#fbfaf2')
    + flat('M88 134 H112 L108 146 L100 151 L92 146Z', INK)
    + `<path d="M100 150 V158 M100 158 L90 163 M100 158 L110 163" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/>`
    + mirror(flat('M58 82 L88 94 L88 87 L62 74Z', '#3b4a5c'))
    + hunterEyes(75, 97, 11, 7.4, '#ffd34e');
}

function dog() {
  const head = 'M100 36 C130 36 148 54 148 84 C148 106 142 118 136 132 C128 152 116 166 100 166 C84 166 72 152 64 132 C58 118 52 106 52 84 C52 54 70 36 100 36Z';
  const ear = 'M70 40 C44 34 24 52 22 84 C20 112 30 138 46 138 C60 138 62 112 62 90 C62 72 66 56 78 48Z';
  return cut('M88 150 C88 176 92 184 100 184 C108 184 112 176 112 150Z', '#ea6f78')
    + `<path d="M100 156 V174" stroke="#b9434f" stroke-width="3" stroke-linecap="round"/>`
    + cut(head, '#dd9a50') + fold(head)
    + cut('M100 36 C108 36 113 40 113 48 C112 72 122 96 128 116 C132 138 118 156 100 156 C82 156 68 138 72 116 C78 96 88 72 87 48 C87 40 92 36 100 36Z', '#fff4e0')
    + mirror(cut(ear, '#7d4523') + flat('M66 50 C48 48 34 62 32 86 C34 70 46 58 66 56Z', '#9b5a30'))
    + flat('M84 106 C84 100 116 100 116 106 C116 117 107 124 100 125 C93 124 84 117 84 106Z', INK)
    + dot(93, 107, 2.6, '#fff')
    + `<path d="M100 124 V136 M100 136 Q90 148 78 140 M100 136 Q110 148 122 140" stroke="${INK}" stroke-width="3.6" fill="none" stroke-linecap="round"/>`
    + mirror(flat('M66 68 Q74 62 82 67 Q74 66 66 68Z', '#7d4523'))
    + roundEyes(74, 86, 8);
}

function cat() {
  const head = 'M100 52 C116 52 126 56 136 62 C154 74 162 92 160 112 C157 142 130 162 100 162 C70 162 43 142 40 112 C38 92 46 74 64 62 C74 56 84 52 100 52Z';
  const ear = 'M42 100 L38 26 L92 58Z';
  return mirror(cut(ear, '#38343f') + flat('M50 74 L49 44 L74 58Z', '#ef9d94'))
    + cut(head, '#46414f') + fold(head, 0.2)
    + mirror(flat('M88 54 L94 53 L96 74 L91 72Z M76 57 L82 55 L85 70 L80 70Z', '#2b2731'))
    + cut('M100 114 C114 110 126 118 124 130 C121 144 110 148 100 148 C90 148 79 144 76 130 C74 118 86 110 100 114Z', '#fdf1df')
    + flat('M92 112 H108 C109 118 104 123 100 124 C96 123 91 118 92 112Z', '#f0808a')
    + `<path d="M100 123 V130 M100 130 Q94 138 86 133 M100 130 Q106 138 114 133" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/>`
    + mirror(`<ellipse cx="72" cy="98" rx="13.5" ry="12.5" fill="#d9e65a"/><ellipse cx="73" cy="98" rx="4.4" ry="10.5" fill="${INK}"/>`)
    + dot(69, 93, 2.6, '#fff') + dot(124, 93, 2.6, '#fff')
    + whiskers(128, '#94889f', 46);
}

function rat() {
  const head = 'M100 62 C124 62 142 76 146 98 C149 116 134 128 122 142 C114 154 110 168 100 168 C90 168 86 154 78 142 C66 128 51 116 54 98 C58 76 76 62 100 62Z';
  return mirror(`<circle class="cut" cx="50" cy="66" r="35" fill="#9c8579"/><circle cx="51" cy="68" r="23" fill="#f2aca4"/>`)
    + cut('M91 160 H109 V178 H101.2 V166 H98.8 V178 H91Z', '#fffdf2')
    + cut(head, '#b7a093') + fold(head)
    + flat('M100 62 C110 62 116 66 116 72 C110 84 106 100 100 116 C94 100 90 84 84 72 C84 66 90 62 100 62Z', '#c9b5a8')
    + mirror(flat('M80 140 C88 132 96 132 100 136 V158 C90 158 84 150 80 140Z', '#eadcd0'))
    + `<ellipse class="cut" cx="100" cy="142" rx="11" ry="8.5" fill="#ee7f86"/>`
    + `<ellipse cx="96.500" cy="139.500" rx="3" ry="2" fill="#fff" opacity="0.8"/>`
    + roundEyes(77, 105, 9)
    + whiskers(146, '#6d5a50', 44);
}

export const ANIMALS = { rat, cat, dog, wolf, leopard, tiger, lion, elephant };
export const RANKED = Object.keys(ANIMALS);
