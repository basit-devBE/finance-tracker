// Pebble wallet (concept D), drawn on a 108×108 canvas (Android adaptive icon grid).
export const content = (fill = { wallet: '#202020', slot: '#77D8B0', dot: '#202020', stem: '#6E9B3A', leaf: '#B8D96B' }) => `
  <rect x="22" y="40" width="64" height="44" rx="14" fill="${fill.wallet}"/>
  <rect x="58" y="54" width="28" height="16" rx="8" fill="${fill.slot}"/>
  <circle cx="66" cy="62" r="3.2" fill="${fill.dot}"/>
  <path d="M44 40v-8" stroke="${fill.stem}" stroke-width="3.4" stroke-linecap="round"/>
  <path d="M44 32c0-9 6-15 15-15-1.5 9-6 14-15 15z" fill="${fill.leaf}"/>`;
// Visual centre of the drawing is about (54, 50.5); shift/scale around the canvas centre.
export const placed = (scale, inner) =>
  `<g transform="translate(54 54) scale(${scale}) translate(-54 -50.5)">${inner}</g>`;
export const svg = (body, bg) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108" width="100%" height="100%">${bg ? `<rect width="108" height="108" fill="${bg}"/>` : ''}${body}</svg>`;
