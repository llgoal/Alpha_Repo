// Flat drawings of clothes in any colour. garment(cat, hex) gives SVG shapes in the box SIZE[cat].
(function (root) {
'use strict';

const SIZE = { outer: [150, 206], top: [140, 118], bottom: [90, 188], dress: [130, 206], shoes: [112, 54], bag: [80, 92] };
const SHAPE = {
  outer: 'M52 12Q75 22 98 12L128 28Q138 34 140 48L150 128Q150 136 142 137L129 138L122 80L126 199Q126 206 119 206H31Q24 206 24 199L28 80L21 138L8 137Q0 136 0 128L10 48Q12 34 22 28Z',
  top: 'M46 8Q70 20 94 8L118 18Q128 24 130 36L140 99Q140 106 133 107L119 108L112 62V112Q112 118 106 118H34Q28 118 28 112V62L21 108L7 107Q0 106 0 99L10 36Q12 24 22 18Z',
  tee: 'M46 8Q70 20 94 8L120 18Q128 22 131 30L140 56Q141 61 136 63L118 69Q114 70 112 66V112Q112 118 106 118H34Q28 118 28 112V66Q26 70 22 69L4 63Q-1 61 0 56L9 30Q12 22 20 18Z',
  bottom: 'M12 0H78L89 181Q89 188 83 188H60Q54 188 54 182L46 66H44L36 182Q36 188 30 188H7Q1 188 1 181Z',
  dress: 'M38 4L50 4Q65 26 80 4L92 4L98 42Q90 62 93 78L128 192Q65 212 2 192L37 78Q40 62 32 42Z',
  bag: 'M6 32H74L80 84Q80 92 72 92H8Q0 92 0 84Z',
};
const SHOE = 'M3 6Q14 2 24 6Q28 20 44 25Q58 29 58 40V44H2Q-1 22 3 6Z';

function light(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000;
}

// thin: a T-shirt in place of a long-sleeved top.
function garment(cat, hex, thin) {
  const dark = light(hex) < 90;
  const line = dark ? 'rgba(255,255,255,.26)' : 'rgba(30,20,12,.3)';
  const shade = dark ? 'rgba(0,0,0,.3)' : 'rgba(40,25,10,.12)';
  const gleam = dark ? 'rgba(255,255,255,.09)' : 'rgba(255,255,255,.3)';
  const stroke = `fill="none" stroke="${line}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"`;
  const body = d => `<path d="${d}" fill="rgba(25,15,8,.2)" transform="translate(5 7)"/><path d="${d}" fill="${hex}" stroke="${line}" stroke-width="1"/>`;
  if (cat === 'outer') return body(SHAPE.outer) +
    `<path d="M52 12Q75 22 98 12L75 72Z" fill="${shade}"/><path d="M52 12Q75 22 98 12L75 66Z" fill="rgba(0,0,0,.22)"/>` +
    `<path d="M98 12L128 28Q138 34 140 48L150 128Q150 136 142 137L129 138L122 80L126 199Q126 206 119 206H100Q112 100 98 12Z" fill="${shade}"/>` +
    `<path d="M52 12L75 72L57 58L62 50L46 42Z" fill="${gleam}" stroke="${line}"/><path d="M98 12L75 72L93 58L88 50L104 42Z" fill="${gleam}" stroke="${line}"/>` +
    `<path d="M75 72V206M34 142H56M94 142H116M28 80L30 60M122 80L120 60" ${stroke}/>` +
    [92, 118, 144].map(y => `<circle cx="82" cy="${y}" r="2.6" fill="${line}"/>`).join('');
  if (cat === 'top') return body(thin ? SHAPE.tee : SHAPE.top) + (thin
    ? `<path d="M94 8L120 18Q128 22 131 30L140 56Q141 61 136 63L118 69Q114 70 112 66V112Q112 118 106 118H92Q104 60 94 8Z" fill="${shade}"/><path d="M28 66L31 42M112 66L109 42M3 55L23 62M137 55L117 62M28 113H112" ${stroke}/>`
    : `<path d="M94 8L118 18Q128 24 130 36L140 99Q140 106 133 107L119 108L112 62V112Q112 118 106 118H92Q104 60 94 8Z" fill="${shade}"/><path d="M28 109H112M1 98L23 100M139 98L117 100M28 62L30 46M112 62L110 46" ${stroke}/>`) +
    `<path d="M46 8Q70 20 94 8Q88 32 70 32Q52 32 46 8Z" fill="rgba(0,0,0,.22)"/><path d="M43 7Q52 37 70 37Q88 37 97 7" fill="none" stroke="${hex}" stroke-width="5"/>` +
    `<path d="M43 7Q52 37 70 37Q88 37 97 7" ${stroke}/>`;
  if (cat === 'bottom') return body(SHAPE.bottom) +
    `<path d="M45 0H78L89 181Q89 188 83 188H74Q72 80 45 20Z" fill="${shade}"/>` +
    `<path d="M11 10H79M45 10V40Q45 46 39 44M14 14Q24 22 27 11M76 14Q66 22 63 11M24 60L19 186M66 60L71 186" ${stroke}/><circle cx="45" cy="5" r="2" fill="${line}"/>`;
  if (cat === 'dress') return body(SHAPE.dress) +
    `<path d="M80 4L92 4L98 42Q90 62 93 78L128 192Q110 198 92 200Q96 120 76 80Z" fill="${shade}"/>` +
    `<path d="M37 78Q65 86 93 78M52 86L38 196M65 88V203M78 86L94 199" ${stroke}/>`;
  if (cat === 'shoes') return [[0, 8], [52, 0]].map(([x, y]) => `<g transform="translate(${x} ${y})">${body(SHOE)}` +
    `<path d="M2 40H58V45H2Z" fill="${dark ? '#0c0a09' : '#fbf8f2'}" stroke="${line}"/><path d="M26 11L34 8M30 16L39 13M36 20L44 18M5 20Q12 24 20 21" ${stroke}/></g>`).join('');
  return `<path d="M22 34V22a18 18 0 0 1 36 0V34" fill="none" stroke="rgba(25,15,8,.2)" stroke-width="5" transform="translate(5 7)"/>` +
    `<path d="M22 34V22a18 18 0 0 1 36 0V34" fill="none" stroke="${hex}" stroke-width="5"/><path d="M22 34V22a18 18 0 0 1 36 0V34" ${stroke}/>` +
    body(SHAPE.bag) + `<path d="M50 32H74L80 84Q80 92 72 92H56Z" fill="${shade}"/><path d="M4 46H76" ${stroke}/><rect x="34" y="40" width="12" height="13" rx="2" fill="${gleam}" stroke="${line}"/>`;
}

// One garment as a picture of its own.
function garmentIcon(cat, hex, thin) {
  const [w, h] = SIZE[cat], side = Math.max(w, h) + 24;
  return `<svg viewBox="${(w - side) / 2} ${(h - side) / 2} ${side} ${side}" aria-hidden="true">${garment(cat, hex, thin)}</svg>`;
}

// Where each piece lies, as [x, y, scale], in a 400 by 400 picture.
const LAYOUTS = {
  coat: { outer: [14, 14, 1.34], top: [226, 16, 1.14], bottom: [262, 166, 1.16], shoes: [26, 316, 1.3], bag: [184, 300, .94] },
  coatDress: { outer: [14, 14, 1.34], dress: [226, 20, 1.24], shoes: [26, 316, 1.3], bag: [214, 302, .9] },
  light: { top: [18, 24, 1.56], bottom: [252, 30, 1.44], shoes: [26, 290, 1.5], bag: [178, 246, .9] },
  lightDress: { dress: [26, 20, 1.72], shoes: [258, 296, 1.16], bag: [272, 110, 1.3] },
};

/** The whole outfit laid out flat. label(piece) is the text for swapping it. */
function flatLay(pieces, label) {
  const has = cat => pieces.some(p => p.cat === cat);
  const layout = LAYOUTS[(has('outer') ? 'coat' : 'light') + (has('dress') ? 'Dress' : '')];
  return `<svg class="flatlay" viewBox="0 0 400 400">${pieces.map(p => {
    const [x, y, k] = layout[p.cat];
    const act = label ? `role="button" tabindex="0" data-act="swap" data-v="${p.cat}" aria-label="${label(p)}"` : '';
    return `<g ${act} transform="translate(${x} ${y}) scale(${k})">${garment(p.cat, p.hex, p.warmth === 0)}</g>`;
  }).join('')}</svg>`;
}

root.Garments = { garmentIcon, flatLay };
})(window);
