'use strict';

// Rysunek biura jako plansza Skoku: przekrój budynku od ulicy na trzech poziomach.
// Cały rysunek liczy przeglądarka (serwer jest słaby i nic o nim nie wie). Statyczna część
// powstaje raz przy montowaniu; przy odświeżaniu stanu zmieniają się tylko sloty, trasy,
// podpisy obłożenia i pionki (HTML nad SVG, bo pionek z kostiumem to `slPawnHtml`).
//
// Poziomy szczegółów zależą od przybliżenia (0: obrys, jedna-dwie rzeczy i sloty;
// 1: meble; 2: ozdoby, tylny rząd i niespodzianki), a sufit od mocy urządzenia: heurystyka
// na starcie i pomiar klatek przy przesuwaniu. Niespodzianki widać tylko z bliska i nic ich
// nie zdradza — szuka się samemu (decyzja właściciela, bez gwiazdek i podpowiedzi).
const HEIST_OFFICE = (() => {
  const W = 15, D = 8.6, HW = 2.4, CUT = .55, GAP = 2.75, FH = HW + GAP, S = 48;
  const K = .55, C = K * Math.cos(Math.PI * 35 / 180), SN = K * Math.sin(Math.PI * 35 / 180);
  const P = (x, y, z) => [x * S + y * C * S, -y * SN * S - z * S];
  const pts = a => a.map(p => P(...p).map(v => v.toFixed(1)).join(',')).join(' ');
  const shade = (hex, k) => {
    const n = parseInt(hex.slice(1), 16), f = v => Math.max(0, Math.min(255, Math.round(v * k)));
    return '#' + [n >> 16, (n >> 8) & 255, n & 255].map(v => f(v).toString(16).padStart(2, '0')).join('');
  };
  const tr = (pl, en) => (typeof pick === 'function' ? pick(pl, en) : pl);
  const escText = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // Pudełko: widać przód (y0), prawy bok (x1) i górę. Meble są rysowane dla pokoju
  // głębokości 6, a TY ściska je do głębokości rzędu pokoi.
  let TY = { o: 0, s: 1 };
  const ty = (y, dy = 0) => [TY.o + y * TY.s, dy * TY.s];
  const box = (x, y, z, dx, dy, dz, col, front) => {
    [y, dy] = ty(y, dy);
    const f = front || shade(col, .78);
    return `<polygon points="${pts([[x,y,z],[x+dx,y,z],[x+dx,y,z+dz],[x,y,z+dz]])}" fill="${f}"/>`
      + `<polygon points="${pts([[x+dx,y,z],[x+dx,y+dy,z],[x+dx,y+dy,z+dz],[x+dx,y,z+dz]])}" fill="${shade(col, .6)}"/>`
      + `<polygon points="${pts([[x,y,z+dz],[x+dx,y,z+dz],[x+dx,y+dy,z+dz],[x,y+dy,z+dz]])}" fill="${col}"/>`;
  };
  const flat = (x, y, z, dx, dy, fill, extra = '') => { [y, dy] = ty(y, dy); return `<polygon points="${pts([[x,y,z],[x+dx,y,z],[x+dx,y+dy,z],[x,y+dy,z]])}" fill="${fill}" ${extra}/>`; };
  const dot = (x, y, z, r, fill) => { [y] = ty(y); const [a, b] = P(x, y, z); return `<circle cx="${a.toFixed(1)}" cy="${b.toFixed(1)}" r="${r}" fill="${fill}"/>`; };
  const item = (x, y, svg) => ({ k: x * .25 - y, svg });
  // KEY: rzecz widoczna zawsze (jedna, dwie na pokój); reszta mebli dopiero od LOD 1.
  const KEY = it => (it.key = true, it);
  const lod = items => items.map(i => i.key ? i.svg : `<g class="d1">${i.svg}</g>`).join('');

  const chair = (x, y, z, col = '#2c3a42', back = 'front') => [
    item(x + .2, y + .2, box(x, y, z, .42, .42, .4, col)),
    item(x + .2, back === 'front' ? y - .05 : y + .5, back === 'front' ? box(x, y - .04, z + .4, .42, .08, .42, col) : box(x, y + .38, z + .4, .42, .08, .42, col)),
  ];
  const desk = (x, y, z) => [
    item(x + .6, y + .32, box(x, y, z, 1.2, .62, .72, '#c69a64')),
    item(x + .6, y + .5, box(x + .36, y + .44, z + .72, .48, .06, .36, '#1b2328', '#8fd6ff')),
    ...chair(x + .38, y - .62, z),
  ];
  const plant = (x, y, z, s = 1) => [item(x + .2, y + .2, box(x, y, z, .38 * s, .38 * s, .38 * s, '#c0643c')
    + dot(x + .19 * s, y + .19 * s, z + .38 * s + .32 * s, 12 * s, '#3f8f58') + dot(x + .05 * s, y + .3 * s, z + .38 * s + .22 * s, 8 * s, '#59a96c'))];
  const FURN = {
    office: (x0, x1, z) => {
      const w = x1 - x0, n = Math.max(1, Math.floor((w - .3) / 1.45)), step = (w - .2) / n, out = [];
      for (let i = 0; i < n; i++) out.push(...desk(x0 + .1 + i * step + (step - 1.2) / 2, 3.7, z));
      out.push(item(x0 + w / 2, 5.75, box(x0 + w / 2 - .7, 5.72, z + .95, 1.4, .05, .85, '#f4f7f8')));
      out.push(...plant(x1 - .6, .35, z));
      return out;
    },
    conference: (x0, x1, z) => {
      const out = [], tx = x0 + 1.4, tw = x1 - x0 - 2.8;
      for (let cx = tx + .3; cx < tx + tw - .4; cx += 1.15) out.push(...chair(cx, 4.05, z, '#24343c', 'back'));
      out.push(KEY(item(tx + tw / 2, 3, box(tx, 2.25, z, tw, 1.55, .74, '#6b4a33'))));
      for (let cx = tx + .3; cx < tx + tw - .4; cx += 1.15) out.push(...chair(cx, 1.65, z, '#24343c'));
      out.push(item(x0 + (x1 - x0) / 2, 5.75, box(x0 + (x1 - x0) / 2 - 1.5, 5.7, z + .85, 3, .06, 1.15, '#12181b', '#3d7fa8')));
      out.push(...plant(x0 + .4, .4, z, 1.1), ...plant(x1 - .7, .4, z, 1.1));
      return out;
    },
    kitchen: (x0, x1, z) => [
      item(x0 + 1.5, 5.4, box(x0 + .25, 5.0, z, x1 - x0 - 1.4, .75, .9, '#e9ecee', '#c9d0d4')),
      item(x0 + 1, 5.3, box(x0 + .9, 5.15, z + .9, .38, .32, .42, '#3a3f44', '#5c646b')),
      item(x1 - .6, 5.3, box(x1 - 1.05, 4.9, z, .8, .85, 2.05, '#c9d2d8', '#aeb9c0')),
      KEY(item(x0 + 2.3, 2.8, box(x0 + 1.1, 2.3, z, 2.4, 1.05, .9, '#7c5a3d', '#e9ecee'))),
      ...[0, 1, 2].flatMap(i => [item(x0 + 1.4 + i * .8, 1.6, box(x0 + 1.25 + i * .8, 1.45, z, .34, .34, .62, '#2f3b42'))]),
      ...plant(x0 + .35, .4, z),
    ],
    soc: (x0, x1, z) => {
      const out = [], w = x1 - x0;
      out.push(item(x0 + w / 2, 5.75, box(x0 + .3, 5.7, z + .8, w - .6, .06, 1.25, '#12181b', '#1f4a63')
        + [0, 1, 2].map(i => dot(x0 + .7 + i * (w - 1.4) / 2, 5.7, z + 1.45, 4, i === 1 ? '#ff5a4f' : '#7cff8a')).join('')));
      for (const dx of [.15, w / 2 + .05]) {
        const x = x0 + dx;
        out.push(item(x + .6, 3.9, box(x, 3.55, z, 1.15, .62, .72, '#5d6a72')));
        out.push(item(x + .3, 4.1, box(x + .08, 3.99, z + .72, .45, .06, .34, '#1b2328', '#8fd6ff')));
        out.push(item(x + .8, 4.1, box(x + .6, 3.99, z + .72, .45, .06, .34, '#1b2328', '#8fd6ff')));
        out.push(...chair(x + .36, 2.95, z));
      }
      return out;
    },
    single: (x0, x1, z) => [
      item(x0 + .9, 5.5, box(x0 + .25, 5.3, z, 1.3, .4, 1.05, '#7a5638')),
      ...chair(x0 + 1.15, 4.4, z, '#2a2f35', 'back'),
      item(x0 + 1.3, 3.9, box(x0 + .65, 3.6, z, 1.5, .7, .74, '#a8794c')),
      item(x0 + 1.4, 4.1, box(x0 + 1.15, 3.95, z + .74, .5, .06, .36, '#1b2328', '#8fd6ff')),
      ...plant(x1 - .6, 4.9, z, 1.1),
    ],
    entrance: (x0, x1, z) => [
      item(x0, 3, flat(x0 + .25, .15, z + .015, x1 - x0 - .5, 1.3, '#4a3a33')),
      item(x0 + .4, 5.4, box(x0 + .3, 5.3, z, .12, .12, 1.75, '#3a3f44') + dot(x0 + .36, 5.36, z + 1.6, 7, '#7f3b3b') + dot(x0 + .36, 5.36, z + 1.4, 6, '#3b5f7f')),
      item(x0 + .9, 4.6, box(x0 + .55, 4.35, z, 1.0, .45, .42, '#7c5a3d')),
      KEY(item(x1 - .5, 5, box(x1 - .62, 4.85, z, .24, .24, .2, '#7c4a2a') + dot(x1 - .5, 4.97, z + .7, 13, '#2f7a46') + dot(x1 - .5, 4.97, z + 1.05, 9, '#3f9157') + dot(x1 - .5, 4.97, z + 1.3, 3.5, '#ffd34d'))),
    ],
    server: (x0, x1, z) => {
      const out = [], n = Math.max(2, Math.floor((x1 - x0 - .3) / .78));
      for (const ry of [3.9, 1.6]) for (let i = 0; i < n; i++) {
        const x = x0 + .25 + i * .78;
        let leds = '';
        for (let r = 0; r < 6; r++) leds += dot(x + .12 + (r % 2) * .3, ry, z + .35 + r * .27, 1.6, r % 3 === 0 ? '#ffb347' : '#7cff8a');
        const it = item(x + .3, ry + .6, box(x, ry, z, .62, 1.1, 2.05, '#20282e', '#151b1f') + leds);
        out.push(ry < 2 ? KEY(it) : it);
      }
      return out;
    },
    ceo: (x0, x1, z) => {
      const cx = (x0 + x1) / 2;
      return [
        item(x0, 5, flat(x0 + .7, .9, z + .015, x1 - x0 - 1.4, 3.9, '#8e2333', 'opacity=".9"')),
        item(x0 + 1.1, 5.55, box(x0 + .3, 5.35, z, 1.7, .4, 1.95, '#5a3b26')),
        ...chair(cx - .25, 4.65, z, '#1d1d1f', 'back'),
        KEY(item(cx, 4.1, box(cx - 1.15, 3.55, z, 2.3, .95, .78, '#4a2d1c'))),
        item(cx, 4.2, box(cx - .3, 3.95, z + .78, .6, .06, .4, '#1b2328', '#8fd6ff')),
        ...chair(cx - .9, 2.4, z, '#5c2a2a'), ...chair(cx + .45, 2.4, z, '#5c2a2a'),
        ...plant(x1 - .75, 5.1, z, 1.3), ...plant(x0 + .5, .5, z, 1.2),
      ];
    },
    storage: (x0, x1, z) => {
      const out = [];
      for (let x = x0 + .25; x < x1 - 1; x += 1.4) {
        out.push(item(x + .5, 5.3, box(x, 4.9, z, 1.1, .8, 1.9, '#6d7a80', '#59656a')
          + box(x + .1, 4.85, z + .15, .45, .5, .4, '#b98a55') + box(x + .55, 4.85, z + .95, .4, .5, .35, '#c99a63')));
      }
      out.push(item(x0 + 1, 2, box(x0 + .6, 1.6, z, .7, .7, .55, '#b98a55')));
      return out;
    },
    secretary: (x0, x1, z) => [
      item(x0 + 1.3, 5.5, box(x0 + .25, 5.3, z, x1 - x0 - .6, .45, 1.45, '#9aa6ad', '#b7c1c7')),
      ...chair(x0 + 1.1, 3.4, z, '#2c3a42', 'back'),
      KEY(item(x0 + 1.4, 2.6, box(x0 + .5, 2.3, z, 1.9, .6, 1.02, '#d8c39a', '#c3ad83'))),
      item(x0 + 1.3, 2.7, box(x0 + 1.0, 2.6, z + 1.02, .45, .06, .34, '#1b2328', '#8fd6ff')),
      ...plant(x1 - .6, .45, z, 1.1),
    ],
  };

  // ── Niespodzianki (id muszą się zgadzać z EGGS w lib/heist-engine.js) ──
  const poster = (x, y, z) => {
    const [cx, cy] = P(x, y, z), w = 92, h = 64, k = .42;
    return `<g transform="translate(${(cx - w * k / 2).toFixed(1)},${(cy - h * k / 2).toFixed(1)}) scale(${k})">
      <rect x="-4" y="-4" width="${w + 8}" height="${h + 8}" rx="2" fill="#3b2a1e"/>
      <rect width="${w}" height="${h}" fill="#ffd36b"/>
      <path d="M0 ${h}V30c5 8 8-10 13-4s3 14 9 6 2-16 8-20 4 10 9 3 3-12 8-10-1 12 6 9 4-9 8-6 5 12 9 6 3-12 7-10 0 14 5 12V${h}Z" fill="#ff8a2a"/>
      <path d="M0 ${h}V44c4 4 6-6 10-2s3 8 8 3 2-8 7-6 1 8 7 5 4-9 9-4 3 7 8 3 3-7 8-4 2 8 7 4 4-6 8-3 2 7 6 4 4-4 4-4V${h}Z" fill="#e8401f"/>
      <rect x="10" y="46" width="44" height="5" fill="#8a5a33"/><rect x="14" y="51" width="3" height="${h - 51}" fill="#6b4426"/><rect x="47" y="51" width="3" height="${h - 51}" fill="#6b4426"/>
      <ellipse cx="25" cy="40" rx="8" ry="8" fill="#e5a95a"/>
      <circle cx="25" cy="27" r="8" fill="#e5a95a"/>
      <ellipse cx="18.5" cy="28" rx="3" ry="6" fill="#9c6232" transform="rotate(18 18.5 28)"/>
      <ellipse cx="31" cy="29" rx="4.2" ry="3" fill="#f3c98a"/><circle cx="34.5" cy="28" r="1.3" fill="#222"/>
      <circle cx="27" cy="25" r="1.6" fill="#fff"/><circle cx="27.4" cy="25.2" r=".9" fill="#222"/>
      <rect x="18" y="18" width="14" height="2.2" rx="1" fill="#1d1d1f"/><path d="M20 18.5c0-6 10-6 10 0Z" fill="#1d1d1f"/>
      <rect x="35" y="39" width="6" height="7" rx="1" fill="#fff"/><path d="M41 41h2v3h-2" fill="none" stroke="#fff" stroke-width="1.2"/>
      <path d="M45 13h42v13H56l-6 5 1-5h-6Z" fill="#fff"/>
      <text x="66" y="22.5" text-anchor="middle" font-size="8" font-weight="800" fill="#1d1d1f" data-i18n-skip>This is fine.</text>
    </g>`;
  };
  const rat = (x, y, z) => {
    const [cx, cy] = P(x, y, z);
    return `<g transform="translate(${cx.toFixed(1)},${cy.toFixed(1)})"><path d="M10 -4c9 1 14-3 17-9" fill="none" stroke="#e9a3a8" stroke-width="2" stroke-linecap="round"/>
      <ellipse cx="0" cy="-6" rx="11" ry="6.5" fill="#8d8f93"/><path d="M-9 -9c-5 0-10 2-12 5 3 1 8 1 12-1z" fill="#9a9ca0"/>
      <circle cx="-7" cy="-12" r="3.6" fill="#9a9ca0"/><circle cx="-7" cy="-12" r="2" fill="#e9a3a8"/>
      <circle cx="-14" cy="-7" r="1.3" fill="#111"/><circle cx="-21.5" cy="-4" r="1.3" fill="#e9a3a8"/>
      <path d="M-20 -4l-6 -2M-20 -3.5l-6 1" stroke="#555" stroke-width=".7"/>
      <path d="M-4 0v2M4 0v2" stroke="#e9a3a8" stroke-width="2" stroke-linecap="round"/></g>`;
  };
  const snail = (x, y, z) => {
    const [cx, cy] = P(x, y, z);
    return `<g transform="translate(${cx.toFixed(1)},${cy.toFixed(1)})"><ellipse cx="0" cy="-2" rx="17" ry="5.5" fill="#f4f6f7" stroke="#c9d2d6"/><ellipse cx="0" cy="-2.5" rx="11" ry="3.2" fill="#e3e8ea"/>
      <path d="M-12 -4c0-3 4-4 7-4h12c3 0 5 2 5 4z" fill="#c9b07a"/><path d="M-10 -7l-3 -7M-7 -7l-1 -7" stroke="#c9b07a" stroke-width="1.4" stroke-linecap="round"/>
      <circle cx="-13" cy="-14" r="1.4" fill="#5a4a2a"/><circle cx="-8" cy="-14" r="1.4" fill="#5a4a2a"/>
      <circle cx="4" cy="-12" r="8" fill="#9a5b2e"/><path d="M4 -12m-5 0a5 5 0 1 0 5 -5a3 3 0 1 0 3 3" fill="none" stroke="#e0a56a" stroke-width="1.6"/></g>`;
  };
  const EGG_NAMES = {
    poster: () => tr('plakat „This is fine.” u Łukasza', 'the “This is fine.” poster in Łukasz’s office'),
    rat: () => tr('szczur na szafie w serwerowni', 'the rat on a server rack'),
    snail: () => tr('ślimak na talerzu w kuchni', 'the snail on a plate in the kitchen'),
  };

  // `game`: id pokoju w grze (TACTICAL_ROOMS). Reszta pokoi to tło, wyszarzone.
  const FLOORS = [
    { name: ['Poziom −1', 'Level −1'], sub: ['piwnica', 'basement'], rooms: [
      { x0: 0, x1: 5, game: 1, kind: 'kitchen', floor: '#d6d0c2' },
      { x0: 5, x1: 15, game: 2, kind: 'conference', floor: '#4d6b78' } ],
      back: [{ x0: 0, x1: 3.4, kind: 'storage' }, { x0: 3.4, x1: 6.7, kind: 'storage' }, { x0: 8.3, x1: 13.4, kind: 'storage' }] },
    { name: ['Poziom 0', 'Level 0'], sub: ['parter', 'ground floor'], rooms: [
      { x0: 0, x1: 3, name: ['Handlowcy', 'Sales'], kind: 'office', floor: '#b88d5f' },
      { x0: 3, x1: 6, name: ['Pre-Sales', 'Pre-Sales'], kind: 'office', floor: '#b88d5f' },
      { x0: 6, x1: 9, game: 4, kind: 'server', floor: '#36444d' },
      { x0: 9, x1: 12, name: ['SOC', 'SOC'], kind: 'soc', floor: '#3e4b55' },
      { x0: 12, x1: 15, name: ['Wdrożeniowcy', 'Implementation'], kind: 'office', floor: '#b88d5f' } ],
      // Lobby to przybudówka wejścia wystająca w prawo; łączy się z końcem korytarza.
      annex: { x0: 15, x1: 17.8, y0: .4, y1: 5.6, game: 0, kind: 'entrance', floor: '#8d969b' },
      back: [{ x0: 0, x1: 3.4, kind: 'office' }, { x0: 3.4, x1: 6.7, kind: 'office' }, { x0: 8.3, x1: 10.9, kind: 'office' }, { x0: 10.9, x1: 13.4, kind: 'office' }] },
    { name: ['Poziom 1', 'Level 1'], sub: ['piętro', 'first floor'], rooms: [
      { x0: 0, x1: 3, game: 3, kind: 'secretary', floor: '#c9b48c' },
      { x0: 3, x1: 5.6, name: ['Volt', 'Volt'], kind: 'office', floor: '#b88d5f' },
      { x0: 5.6, x1: 8.2, name: ['Marketing', 'Marketing'], kind: 'office', floor: '#b88d5f' },
      { x0: 8.2, x1: 10.8, name: ['Łukasz', 'Łukasz'], kind: 'single', floor: '#a98458' },
      { x0: 10.8, x1: 15, game: 5, kind: 'ceo', floor: '#a7774c' } ],
      back: [{ x0: 0, x1: 3.4, kind: 'office' }, { x0: 3.4, x1: 6.7, kind: 'office' }, { x0: 8.3, x1: 10.9, kind: 'office' }, { x0: 10.9, x1: 13.4, kind: 'office' }] },
  ];
  const FR = 4.2, BK = 5.4, YM = (FR + BK) / 2, STAIRS = [[6.7, 8.3], [13.4, 15]];
  const SPIRAL = { cx: 14.2, cy: 6.85, rx: .72, ry: 1.25, n: 14, from: -90, sweep: -270 };
  const spiralAng = i => (SPIRAL.from + SPIRAL.sweep * i / SPIRAL.n) * Math.PI / 180;

  // Geometria pokoi z gry: id → prostokąt, poziom, miejsce stania.
  const ROOM = {};
  FLOORS.forEach((fl, li) => [...fl.rooms, ...(fl.annex ? [fl.annex] : [])].forEach(r => {
    if (r.game != null) ROOM[r.game] = { y0: 0, y1: FR, ...r, li, cx: (r.x0 + r.x1) / 2, z: li * FH, spot: r.y0 != null ? 2.6 : 1.9 };
  }));

  // Którędy idzie się między dwoma pokojami: korytarzem (null), środkowymi schodami
  // ('mid') albo kręconymi ('right'). Krawędzie pochodzą z `links` w TACTICAL_ROOMS.
  // Brak pary = ten sam poziom, idzie się korytarzem. Pary z różnych poziomów muszą tu być,
  // inaczej trasa domyślnie pójdzie kręconymi schodami.
  const VIA = { '0-1': 'mid', '0-2': 'right', '0-3': 'mid', '1-3': 'mid', '1-4': 'mid', '2-3': 'mid', '2-4': 'mid', '3-4': 'mid',
    '1-5': 'mid', '4-5': 'mid', '0-5': 'right', '2-5': 'right' };
  const viaOf = (a, b) => VIA[`${Math.min(a, b)}-${Math.max(a, b)}`] || null;
  const climb = (via, z) => {
    if (via === 'mid') return [[7.5, BK + .25, z], [7.5, D - .55, z + FH]];
    const out = [[SPIRAL.cx, BK + .2, z]];
    for (let i = 0; i <= SPIRAL.n; i++) { const a = spiralAng(i); out.push([SPIRAL.cx + SPIRAL.rx * .6 * Math.cos(a), SPIRAL.cy + SPIRAL.ry * .6 * Math.sin(a), z + i * (FH - .32) / SPIRAL.n + (i === SPIRAL.n ? .32 : 0)]); }
    return out;
  };
  function route(a, b) {
    const A = ROOM[a], B = ROOM[b], via = viaOf(a, b), sx = via === 'mid' ? 7.5 : SPIRAL.cx;
    const out = [[A.cx, A.spot, A.z], [A.cx, YM, A.z]];
    for (let l = A.li; l !== B.li; l += Math.sign(B.li - A.li)) {
      const up = B.li > l, seg = climb(via, (up ? l : l - 1) * FH);
      out.push([sx, YM, l * FH], ...(up ? seg : seg.reverse()), [sx, YM, (up ? l + 1 : l - 1) * FH]);
    }
    out.push([B.cx, YM, B.z], [B.cx, B.spot, B.z]);
    return out;
  }
  const poly = list => list.map(p => P(p[0], p[1], p[2] + .03).map(v => v.toFixed(1)).join(',')).join(' ');

  // Miejsca w pokoju: rząd (albo dwa) przy froncie; w Lobby siatka bez limitu.
  const LOBBY_SHOWN = 12;
  function slotXY(id, i, cap) {
    const r = ROOM[id];
    if (id === 0) return [r.x0 + .55 + (i % 3) * .8, r.y0 + 2.6 + Math.floor(i / 3) * .8, r.z];
    const width = r.x1 - r.x0, perRow = Math.max(1, Math.floor((width - .3) / .62));
    const row = Math.floor(i / perRow), inRow = Math.min(perRow, cap - row * perRow), col = i % perRow;
    const spacing = Math.min(.78, (width - .3) / Math.min(cap, perRow));
    return [r.cx + (col - (inRow - 1) / 2) * spacing, 2.2 - row * .85, r.z];
  }

  const pill = (x, y, z, text, bg, fg, fs = 18, cls = '') => {
    const [lx, ly] = P(x, y, z), tw = text.length * fs * .55 + fs * 1.5;
    return `<g class="fix ${cls}" style="transform:translate(${lx.toFixed(1)}px,${ly.toFixed(1)}px) scale(var(--inv,1))"><rect x="${(-tw / 2).toFixed(1)}" y="${(-fs * .9).toFixed(1)}" width="${tw.toFixed(1)}" height="${(fs * 1.8).toFixed(1)}" rx="${fs * .9}" fill="${bg}" opacity=".95"/>`
      + `<text x="0" y="${(fs * .34).toFixed(1)}" text-anchor="middle" font-size="${fs}" font-weight="600" fill="${fg}">${escText(text)}</text></g>`;
  };

  // ── Statyczna część rysunku ──
  function build(roomName) {
    const WALL = '#dfe7ea', OUT = '#a9bcc3';
    let art = '', labels = '';
    const eggs = [];
    const GZ = FH - .32, PAD = 2.4, PADR = 4.4;
    const face = (x0, x1, z0, z1, fill) => `<polygon points="${pts([[x0,0,z0],[x1,0,z0],[x1,0,z1],[x0,0,z1]])}" fill="${fill}"/>`;
    art += flat(-PAD, 0, GZ, PAD, D, '#e8f1f5') + flat(W, 0, GZ, PADR, D, '#e8f1f5');
    art += face(-PAD, W + PADR, -.7, GZ, '#3b2c22');
    for (let i = 0, sd = 3; i < 70; i++) {
      sd = sd * 16807 % 2147483647; const x = -PAD + (sd % 1000) / 1000 * (W + PAD + PADR);
      sd = sd * 16807 % 2147483647; const z = -.6 + (sd % 1000) / 1000 * (GZ - .5);
      art += `<g class="d2">${dot(x, 0, z, 1.5 + i % 3, '#4e3b2e')}</g>`;
    }
    art += face(-PAD, W + PADR, GZ - .12, GZ, '#f6fbff');
    const FRONT_TY = { o: 0, s: .7 }, BACK_TY = { o: BK, s: .5 }, FLAT_TY = { o: 0, s: 1 };
    const corridorWall = (y, rooms, z, tall = []) => rooms.map(r => {
      const mid = (r.x0 + r.x1) / 2, isTall = tall.includes(r), t = isTall ? HW : CUT;
      const dx0 = mid - .4, dx1 = mid + .4, fc = isTall ? '#8fa1a8' : '#c3cfd4';
      return box(r.x0, y, z, dx0 - r.x0, .14, t, WALL, fc) + box(dx1, y, z, r.x1 - dx1, .14, t, WALL, fc)
        + (isTall ? box(dx0, y, z + 2.05, .8, .14, HW - 2.05, WALL, fc) : '');
    }).join('');
    const stairs = (x0, x1, z, up, round) => {
      if (!up) {
        return flat(x0 + .1, BK + .1, z + .01, x1 - x0 - .2, D - BK - .4, '#1a2a31')
          + box(x0 + .1, BK + .1, z, x1 - x0 - .2, .06, .9, '#8a979c', '#7c8a90') + box(x0 + .1, BK + .1, z + .84, .06, D - BK - .4, .06, '#8a979c');
      }
      const top = FH - .32;
      if (!round) {
        const n = 12, dd = (D - BK - .3) / n, rise = top / n;
        let out = '';
        for (let i = n - 1; i >= 0; i--) out += box(x0 + .15, BK + .05 + i * dd, z, x1 - x0 - .3, dd, (i + 1) * rise, '#b5c2c7', '#d7e0e3');
        return out + box(x0 + .1, BK + .05, z, .06, D - BK - .3, 1, '#7d8b91');
      }
      const { cx, cy, rx, ry, n } = SPIRAL, rise = top / n, parts = [];
      for (let i = 0; i < n; i++) {
        const h = z + (i + 1) * rise, a0 = spiralAng(i), a1 = spiralAng(i + 1), arc = [];
        for (let k = 0; k <= 4; k++) { const a = a0 + (a1 - a0) * k / 4; arc.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
        const tread = `<polygon points="${pts([[cx, cy, h], ...arc.map(([x, y]) => [x, y, h])])}" fill="#eef3f5" stroke="#7d8b91" stroke-width=".8"/>`;
        const edge = `<polygon points="${pts([...arc.map(([x, y]) => [x, y, h]), ...arc.reverse().map(([x, y]) => [x, y, h - .3])])}" fill="#6f8087" stroke="#5d6d74" stroke-width=".6"/>`;
        parts.push({ y: cy + ry * .6 * Math.sin((a0 + a1) / 2), svg: edge + tread });
      }
      parts.push({ y: cy, svg: box(cx - .08, cy - .08, z, .16, .16, top, '#7d8b91') });
      const rail = [];
      for (let i = 0; i <= n; i++) { const a = spiralAng(i); rail.push(P(cx + rx * Math.cos(a), cy + ry * Math.sin(a), z + i * rise + .9)); }
      return flat(x0 + .1, BK + .1, z + .005, x1 - x0 - .2, D - BK - .4, '#8b999f')
        + parts.sort((a, b) => b.y - a.y).map(p => p.svg).join('')
        + `<polyline points="${rail.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="#5d6d74" stroke-width="2.5"/>`;
    };
    const nameOf = r => r.game != null ? roomName(r.game) : tr(...r.name);
    FLOORS.forEach((fl, li) => {
      const z = li * FH, top = li === FLOORS.length - 1;
      art += box(0, 0, z - .32, W, D, .32, '#5f7882', '#6f8a94');
      const grey = (r, svg) => r.game != null ? svg : `<g class="off">${svg}</g>`;
      const dim = svg => `<g class="off back">${svg}</g>`;
      fl.rooms.forEach(r => { art += grey(r, flat(r.x0, 0, z, r.x1 - r.x0, FR, r.floor)); });
      art += flat(0, FR, z, W, BK - FR, '#7f9098') + flat(0, FR + .45, z + .005, W, .3, '#93a4ab');
      fl.back.forEach(r => { art += dim(flat(r.x0, BK, z, r.x1 - r.x0, D - .2 - BK, r.kind === 'storage' ? '#8b8f88' : '#b88d5f')); });
      STAIRS.forEach(([a, b]) => { art += flat(a, BK, z, b - a, D - .2 - BK, '#9aa8ae'); });
      art += box(0, D - .2, z, W, .2, HW, WALL, '#cfd9dd');
      art += box(0, 0, z, .2, D - .2, HW, WALL);
      TY = BACK_TY;
      fl.back.forEach(r => { art += dim('<g class="d2">' + FURN[r.kind](r.x0 + .15, r.x1 - .1, z).sort((a, b) => a.k - b.k).map(i => i.svg).join('') + '</g>'); });
      TY = FLAT_TY;
      const cuts = new Set([...fl.back.map(r => r.x1), ...STAIRS.map(s => s[0])].filter(x => x < W - .1));
      cuts.forEach(x => { art += box(x - .07, BK, z, .14, D - .2 - BK, CUT, WALL, '#c3cfd4'); });
      STAIRS.forEach(([a, b], si) => { art += stairs(a, b, z, !top, si === 1); });
      art += corridorWall(BK - .14, fl.back, z, fl.back);
      art += corridorWall(FR, fl.rooms, z);
      if (!top) STAIRS.forEach(([a, b], si) => { if (!(fl.annex && si === 1)) labels += pill((a + b) / 2, BK + .3, z + .2, tr('schody', 'stairs'), '#e9f0f2', '#10232a', 13, 'd1'); });
      else labels += pill(SPIRAL.cx, BK + .3, z + .2, tr('na kartę z zewnątrz', 'key card from outside'), '#ff8a7a', '#10232a', 13);
      fl.rooms.forEach((r, ri) => {
        TY = FRONT_TY;
        const items = FURN[r.kind](r.x0 + (ri ? .1 : .2), r.x1 - .1, z).sort((a, b) => a.k - b.k);
        art += grey(r, r.game != null ? lod(items) : `<g class="d1">${items.map(i => i.svg).join('')}</g>`);
        TY = FLAT_TY;
        if (r.kind === 'single') eggs.push({ id: 'poster', svg: poster(r.x0 + .9, 3.62, z + 1.37) });
        if (ri < fl.rooms.length - 1) art += box(r.x1 - .07, 0, z, .14, FR, CUT, WALL, '#c3cfd4');
        const play = r.game != null;
        labels += pill((r.x0 + r.x1) / 2, 0, z + .32, nameOf(r), !play ? '#5d6d74' : r.kind === 'server' || r.kind === 'ceo' ? '#b4f08a' : '#f3f7f8', play ? '#10232a' : '#d3dcdf', 18, play ? 'o-name' : 'o-name off-name');
      });
      if (fl.annex) art += box(W - .2, 0, z, .2, FR, CUT, WALL, OUT) + box(W - .2, BK, z, .2, D - .2 - BK, CUT, WALL, OUT);
      else art += box(W - .2, 0, z, .2, D - .2, CUT, WALL, OUT);
      art += `<polygon points="${pts([[0,0,z],[W,0,z],[W,0,z+HW],[0,0,z+HW]])}" fill="#a6dcff" opacity=".07"/>`;
      for (const x of [0, W - .08]) art += box(x, -.02, z, .08, .08, HW, '#d0dade', '#b9c6cb');
      art += box(0, -.02, z + HW - .12, W, .1, .12, '#d0dade', '#b9c6cb') + box(0, -.02, z, W, .1, .22, '#d0dade', '#9fb0b6');
      const ax = fl.annex;
      if (ax) {
        const aw = ax.x1 - ax.x0, ad = ax.y1 - ax.y0, dx = (ax.x0 + ax.x1) / 2, y0 = ax.y0;
        art += box(ax.x0, y0, z - .32, aw, ad, .32, '#5f7882', '#6f8a94') + flat(ax.x0, y0, z, aw, ad, ax.floor);
        art += box(ax.x0, ax.y1 - .2, z, aw, .2, HW, WALL, '#cfd9dd');
        TY = { o: y0 + .1, s: .72 };
        art += lod(FURN.entrance(ax.x0 + .1, ax.x1 - .25, z).sort((a, b) => a.k - b.k));
        TY = FLAT_TY;
        art += box(ax.x1 - .2, y0, z, .2, ad - .2, CUT, WALL, OUT);
        art += `<polygon points="${pts([[ax.x0,y0,z],[ax.x1,y0,z],[ax.x1,y0,z+HW],[ax.x0,y0,z+HW]])}" fill="#a6dcff" opacity=".07"/>`;
        for (const x of [ax.x0, ax.x1 - .08]) art += box(x, y0 - .02, z, .08, .08, HW, '#d0dade', '#b9c6cb');
        art += box(ax.x0, y0 - .02, z + HW - .12, aw, .1, .12, '#d0dade', '#b9c6cb') + box(ax.x0, y0 - .02, z, aw, .1, .22, '#d0dade', '#9fb0b6');
        art += box(dx - .75, y0 - .06, z, .08, .1, 2.05, '#2b3338') + box(dx + .67, y0 - .06, z, .08, .1, 2.05, '#2b3338')
          + box(dx - .75, y0 - .06, z + 1.97, 1.5, .1, .08, '#2b3338') + box(dx - .04, y0 - .06, z, .08, .1, 1.97, '#2b3338')
          + `<polygon points="${pts([[dx - .67,y0 - .06,z],[dx + .67,y0 - .06,z],[dx + .67,y0 - .06,z + 1.97],[dx - .67,y0 - .06,z + 1.97]])}" fill="#ffd98a" opacity=".22"/>`
          + box(dx - 1.05, y0 - .75, z + 2.2, 2.1, .75, .1, '#3a4248', '#b4f08a')
          + box(dx - .9, y0 - .7, z - .2, 1.8, .7, .2, '#c9d2d6');
        for (let x = ax.x0 + .2; x < ax.x1; x += .45) art += '<g class="d2">' + dot(x, ax.y1 - .1, z + HW + .04, 5 + (x * 7 % 3), '#f6fbff') + '</g>';
        labels += pill(dx, y0, z + .32, nameOf(ax), '#f3f7f8', '#10232a', 18, 'o-name');
      }
      const [fx, fy] = P(-PAD, 0, z + HW * .5);
      labels += `<g class="o-floor"><text x="${(fx - 16).toFixed(1)}" y="${fy.toFixed(1)}" text-anchor="end" font-size="24" font-weight="800" fill="#e9f0f2">${escText(tr(...fl.name))}</text>`
        + `<text x="${(fx - 16).toFixed(1)}" y="${(fy + 25).toFixed(1)}" text-anchor="end" font-size="18" fill="#9fb4bc">${escText(tr(...fl.sub))}</text></g>`;
    });
    const roof = 2 * FH + HW;
    art += '<g class="d2">';
    for (let x = .3; x < W; x += .5) art += dot(x, D - .1, roof + .05, 7 + (x * 7 % 3), '#f6fbff');
    for (let x = .2; x < W; x += .42) art += dot(x, 0, roof + .02, 5 + (x * 5 % 3), '#f6fbff');
    art += '</g>';
    const [gx, gy] = P(-PAD, 0, GZ - .5);
    labels += `<text class="d1" x="${(gx + 10).toFixed(1)}" y="${gy.toFixed(1)}" font-size="16" fill="#e6d6c4">${escText(tr('↑ poziom ulicy', '↑ street level'))}</text>`;
    const minX = (-PAD) * S - 170, maxX = (W + PADR) * S + D * C * S + 20, minY = -D * SN * S - (roof + .9) * S, maxY = .7 * S + 20;
    let flakes = '';
    for (let i = 0, s = 7; i < 46; i++) {
      s = s * 16807 % 2147483647; const x = minX + (s % 1000) / 1000 * (maxX - minX);
      s = s * 16807 % 2147483647; const y = minY + (s % 1000) / 1000 * (maxY - minY);
      flakes += `<circle class="o-flake" cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${1 + i % 3}" fill="#fff" opacity="${.25 + (i % 4) * .12}" style="animation-duration:${14 + i % 9}s;animation-delay:${-(i * 1.7)}s"/>`;
    }
    eggs.push({ id: 'rat', svg: rat(6.75, 1.35, FH + 2.05) });
    eggs.push({ id: 'snail', svg: snail(2.6, 1.9, .9) });
    // Strefy kliknięcia pokoi: bryła frontowego rzędu (od podłogi po sufit).
    const hits = Object.entries(ROOM).map(([id, r]) => `<polygon class="o-hit" data-office-node="${id}" data-destination="${id}" points="${pts([[r.x0, r.y0, r.z], [r.x1, r.y0, r.z], [r.x1, r.y1, r.z], [r.x1, r.y1, r.z + HW], [r.x0, r.y1, r.z + HW], [r.x0, r.y0, r.z + HW]])}"><title>${escText(roomName(+id))}</title></polygon>`).join('');
    const eggsSvg = eggs.map(e => `<g class="egg" data-egg="${e.id}" tabindex="-1" role="button" aria-label="${escText(tr('Niespodzianka', 'Surprise'))}">${e.svg}</g>`).join('');
    return {
      base: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
      svg: `<g class="d2 o-flakes">${flakes}</g>${art}<g class="o-hits">${hits}</g><g class="o-slots"></g><g class="o-routes"></g><g class="o-labels">${labels}</g><g class="o-tags"></g><g class="o-eggs">${eggsSvg}</g>`,
    };
  }

  // ── Montowanie i przybliżanie ──
  let root = null, svg = null, stage = null, pawnsEl = null, base = null, fit = null, view = null, current = null, opts = {};
  let autoMax = 2, why = '';
  const LS_DETAIL = 'heist_map_detail', LS_HINT = 'heist_map_zoom_hint';
  const LOD_PX = [.9, 1.35], MAX_PX = 2.4;
  const pxPerUnit = () => (stage.clientWidth || 1) / view.w;

  function mount(container, options) {
    opts = options || {};
    root = container;
    const built = build(opts.roomName || (id => String(id)));
    base = built.base;
    const weak = (navigator.hardwareConcurrency || 4) < 4 || (navigator.deviceMemory || 8) < 4;
    autoMax = weak ? 1 : 2; why = weak ? tr('słabsze urządzenie', 'slower device') : '';
    const detail = localStorage.getItem(LS_DETAIL) || 'auto';
    root.innerHTML = `<div class="o-map">
      <div class="o-bar">
        <span class="o-chip o-eggchip" id="o-eggchip"></span>
        <span class="o-chip o-lodchip" id="o-lodchip"></span>
        <select id="o-quality" aria-label="${escText(tr('Szczegóły mapy', 'Map detail'))}"><option value="auto">${escText(tr('Szczegóły: auto', 'Detail: auto'))}</option><option value="1">${escText(tr('Szczegóły: oszczędne', 'Detail: light'))}</option><option value="2">${escText(tr('Szczegóły: pełne', 'Detail: full'))}</option></select>
        <button type="button" class="o-btn" id="o-me" aria-label="${escText(tr('Pokaż mój pionek', 'Show my pawn'))}" title="${escText(tr('Pokaż mój pionek', 'Show my pawn'))}">📍</button>
        <button type="button" class="o-btn" id="o-in" aria-label="${escText(tr('Przybliż', 'Zoom in'))}">+</button>
        <button type="button" class="o-btn" id="o-out" aria-label="${escText(tr('Oddal', 'Zoom out'))}">−</button>
        <button type="button" class="o-btn" id="o-fit" aria-label="${escText(tr('Cała mapa', 'Whole map'))}">⤢</button>
      </div>
      <div class="o-callout" id="o-callout" hidden>🔍 <b>${escText(tr('Przybliż mapę.', 'Zoom in on the map.'))}</b> ${escText(tr('W biurze schowały się 3 niespodzianki. Widać je dopiero z bliska, więc szukaj. Każda daje punkty raz w tygodniu.', 'Three surprises are hidden in the office. You only see them up close, so go looking. Each gives points once a week.'))}<br><button type="button" id="o-callout-ok">${escText(tr('Dobra, szukam', 'OK, I’m looking'))}</button></div>
      <div class="o-stage" id="o-stage">
        <svg class="o-svg" id="o-svg" role="img" aria-label="${escText(tr('Mapa biura: piwnica z kuchnią i salą konferencyjną, parter z serwerownią i Lobby, piętro z sekretariatem i biurem prezesa', 'Office map: basement with kitchen and conference room, ground floor with server room and Lobby, first floor with front desk and CEO office'))}">${built.svg}</svg>
        <div class="o-pawns" id="o-pawns"></div>
        <div class="office-fx" aria-hidden="true"></div>
      </div>
      <p class="o-hint" id="o-hint">${escText(tr('Kółko myszy albo dwa palce: przybliżanie. Przeciąganie: przesuwanie. Kliknij pokój, żeby zobaczyć szczegóły.', 'Mouse wheel or two fingers: zoom. Drag: pan. Click a room to see details.'))}</p>
    </div>`;
    svg = root.querySelector('#o-svg'); stage = root.querySelector('#o-stage'); pawnsEl = root.querySelector('#o-pawns');
    const sel = root.querySelector('#o-quality');
    sel.value = detail;
    sel.onchange = () => { localStorage.setItem(LS_DETAIL, sel.value); updateLod(); };
    stage.style.setProperty('--o-aspect', `${base.w} / ${base.h}`);
    resetView(true);
    bindGestures();
    const callout = root.querySelector('#o-callout');
    if (!localStorage.getItem(LS_HINT)) { callout.hidden = false; root.querySelector('#o-in').classList.add('nudge'); }
    root.querySelector('#o-callout-ok').onclick = () => { callout.hidden = true; localStorage.setItem(LS_HINT, '1'); };
    root.querySelector('#o-in').onclick = () => zoomAt(.6);
    root.querySelector('#o-out').onclick = () => zoomAt(1 / .6);
    root.querySelector('#o-fit').onclick = () => setView({ ...fit });
    root.querySelector('#o-me').onclick = () => focusMe();
  }

  // Widok ma proporcje sceny. „Cała mapa" to najmniejszy taki widok z całym rysunkiem.
  function computeFit() {
    const aspect = (stage.clientHeight || 1) / (stage.clientWidth || 1);
    const w = Math.max(base.w, base.h / aspect), h = w * aspect;
    return { x: base.x + (base.w - w) / 2, y: base.y + (base.h - h) / 2, w, h };
  }
  function resetView(first) {
    fit = computeFit();
    // Na wąskim ekranie cała mapa to drobnica, więc startujemy przybliżeni do własnego pokoju.
    if (first && stage.clientWidth < 640) { view = { ...fit }; focusMe(true); }
    else setView(view && !first ? { ...view, h: view.w * (stage.clientHeight / stage.clientWidth) } : { ...fit });
  }
  function setView(v) {
    const minW = (stage.clientWidth || 1) / MAX_PX;
    v.w = Math.min(fit.w, Math.max(Math.min(minW, fit.w), v.w));
    v.h = v.w * (stage.clientHeight || 1) / (stage.clientWidth || 1);
    // Widok nie wyjeżdża poza rysunek; oś, na której rysunek jest mniejszy od widoku, jest wyśrodkowana.
    const clamp = (pos, size, b0, bs) => size >= bs ? b0 + (bs - size) / 2 : Math.min(b0 + bs - size, Math.max(b0, pos));
    v.x = clamp(v.x, v.w, base.x, base.w); v.y = clamp(v.y, v.h, base.y, base.h);
    view = v;
    svg.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
    // Podpisy rosną z przybliżeniem tylko trochę, żeby nie zasłaniały pokoi.
    // Liczone od wielkości na ekranie, nie od przybliżenia: na telefonie „cała mapa" jest drobna.
    svg.style.setProperty('--inv', Math.pow(.66 / pxPerUnit(), .8).toFixed(3));
    root.querySelector('#o-hint').classList.toggle('is-hidden', v.w < fit.w * .98);
    stage.classList.toggle('is-zoomed', v.w < fit.w * .98);
    updateLod();
    layoutPawns();
  }
  function focusMe(quiet) {
    const me = current && current.players.find(p => p.is_me);
    const r = ROOM[me ? me.position : 0];
    const [x, y] = P(r.cx, r.y1 / 2, r.z + HW / 2), w = Math.min(fit.w, (stage.clientWidth || 1) / .8);
    setView({ x: x - w / 2, y: y - w * (stage.clientHeight / stage.clientWidth) / 2, w });
    if (!quiet) noteZoom();
  }
  function noteZoom() {
    if (view.w < fit.w * .95) { root.querySelector('#o-in').classList.remove('nudge'); }
  }
  const maxLod = () => { const v = root.querySelector('#o-quality').value; return v === 'auto' ? autoMax : +v; };
  function updateLod() {
    const px = pxPerUnit(), want = px >= LOD_PX[1] ? 2 : px >= LOD_PX[0] ? 1 : 0, l = Math.min(want, maxLod());
    svg.dataset.lod = l; svg.dataset.zl = want;
    const names = [tr('obrys', 'outline'), tr('meble', 'furniture'), tr('wszystko', 'everything')];
    root.querySelector('#o-lodchip').innerHTML = `${escText(tr('Widok', 'View'))}: <b>${escText(names[l])}</b>${want > l ? ` <span title="${escText(why)}">(${escText(tr('limit', 'limit'))}${why ? `: ${escText(why)}` : ''})</span>` : ''}`;
  }
  const toSvg = (cx, cy) => { const r = stage.getBoundingClientRect(); return [view.x + (cx - r.left) / r.width * view.w, view.y + (cy - r.top) / r.height * view.h]; };
  function zoomAt(f, cx, cy) {
    const [px, py] = cx == null ? [view.x + view.w / 2, view.y + view.h / 2] : toSvg(cx, cy);
    setView({ x: px - (px - view.x) * f, y: py - (py - view.y) * f, w: view.w * f });
    noteZoom();
  }
  function bindGestures() {
    // Pomiar klatek przy przesuwaniu w pełnych szczegółach: mediana > 28 ms (poniżej
    // ~35 kl./s) i automat zostaje przy meblach bez ozdób.
    let frames = [], last = 0;
    const sample = () => {
      if (root.querySelector('#o-quality').value !== 'auto' || svg.dataset.lod !== '2') return;
      const t = performance.now(); if (last && t - last < 200) frames.push(t - last); last = t;
      if (frames.length >= 24) {
        const m = frames.sort((a, b) => a - b)[12]; frames = [];
        if (m > 28) { autoMax = 1; why = tr('przesuwanie się przycinało', 'panning was choppy'); updateLod(); }
      }
    };
    stage.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(e.deltaY * .0016), e.clientX, e.clientY); requestAnimationFrame(sample); }, { passive: false });
    const ptrs = new Map(); let moved = 0, pinch = 0;
    stage.addEventListener('pointerdown', e => { ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; last = 0; if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
    stage.addEventListener('pointermove', e => {
      if (!ptrs.has(e.pointerId)) return;
      const prev = ptrs.get(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const r = stage.getBoundingClientRect(), mx = (e.clientX - prev[0]) / 2, my = (e.clientY - prev[1]) / 2;
        if (pinch) zoomAt(pinch / d, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        setView({ ...view, x: view.x - mx / r.width * view.w, y: view.y - my / r.height * view.h });
        pinch = d; moved += 10; requestAnimationFrame(sample); return;
      }
      const dx = e.clientX - prev[0], dy = e.clientY - prev[1]; moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 5 && view.w < fit.w * .999) {
        if (!stage.classList.contains('dragging')) { stage.classList.add('dragging'); try { stage.setPointerCapture(e.pointerId); } catch {} }
        const r = stage.getBoundingClientRect(); setView({ ...view, x: view.x - dx / r.width * view.w, y: view.y - dy / r.height * view.h }); requestAnimationFrame(sample);
      }
    });
    const up = e => { ptrs.delete(e.pointerId); pinch = 0; stage.classList.remove('dragging'); };
    stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
    // Przeciągnięcie nie jest kliknięciem w pokój ani w pionek.
    stage.addEventListener('click', e => { if (moved > 5) { e.stopPropagation(); e.preventDefault(); } }, true);
    stage.addEventListener('dblclick', e => { if (!e.target.closest('[data-map-player],[data-egg]')) zoomAt(.5, e.clientX, e.clientY); });
  }

  // ── Stan gry na rysunku ──
  const ring = (x, y, z, r) => { const out = []; for (let k = 0; k < 18; k++) { const a = k / 18 * Math.PI * 2; out.push([x + r * Math.cos(a), y + r * Math.sin(a), z + .02]); } return pts(out); };
  const lastRoom = new Map();
  // Najkrótsza droga po skierowanych połączeniach (zbicie i wpadka idą do Lobby realną trasą).
  function pathRooms(nodes, from, to) {
    const prev = { [from]: null }, q = [from];
    while (q.length) { const c = q.shift(); if (c === to) break; for (const o of nodes[c].links) if (!(o in prev)) { prev[o] = c; q.push(o); } }
    if (!(to in prev)) return [from, to];
    const chain = []; for (let c = to; c != null; c = prev[c]) chain.unshift(c);
    return chain;
  }
  function walkPoints(nodes, from, to) {
    const chain = pathRooms(nodes, from, to), out = [];
    for (let i = 0; i < chain.length - 1; i++) out.push(...route(chain[i], chain[i + 1]).slice(i ? 1 : 0, -1));
    return out;
  }

  // s: { nodes, players, me, selected, armed, target, routes, gift, eggsFound, eggTotal }
  let focused = false;
  function update(s) {
    if (!svg) return;
    current = s;
    if (!focused) { focused = true; if (stage.clientWidth < 640) focusMe(true); }
    const me = s.players.find(p => p.is_me), here = me ? me.position : 0, hereNode = s.nodes[here];
    // Sloty i podpisy obłożenia.
    let slots = '', tags = '';
    for (const n of s.nodes) {
      const r = ROOM[n.id]; if (!r) continue;
      const people = s.players.filter(p => p.position === n.id), cap = n.safe ? 0 : n.capacity;
      if (cap) for (let i = 0; i < cap; i++) {
        const [x, y, z] = slotXY(n.id, i, cap), taken = i < people.length;
        slots += `<polygon points="${ring(x, y, z, .3)}" fill="${taken ? '#b4f08a33' : '#0d1f2655'}" stroke="${taken ? '#b4f08a' : '#e9f0f2'}" stroke-width="2" stroke-dasharray="${taken ? '0' : '5 4'}"/>`;
      }
      const full = cap && people.length >= cap;
      const [lx, ly] = P(r.x1 - .55, 0, r.z + HW - .3);
      const gift = s.gift && s.gift.status === 'dropped' && s.gift.room === n.id;
      const label = cap ? `${people.length}/${cap}` : String(people.length);
      tags += `<g class="fix o-tag" style="transform:translate(${lx.toFixed(1)}px,${ly.toFixed(1)}px) scale(var(--inv,1))"><rect x="-27" y="-13" width="54" height="25" rx="12" fill="${full ? '#ff8a7a' : '#0f252d'}" stroke="#2b4954"/>`
        + `<text y="4.5" text-anchor="middle" font-size="13" font-weight="700" fill="${full ? '#10232a' : '#e9f0f2'}">${escText(label)}</text>`
        + (gift ? `<text class="o-gift" x="-42" y="7" font-size="24">🎁</text>` : '') + '</g>';
    }
    svg.querySelector('.o-slots').innerHTML = slots;
    svg.querySelector('.o-tags').innerHTML = tags;
    // Trasy do sąsiednich pokoi (Biuro prezesa przed 3. wejściem: czerwona kropkowana).
    svg.querySelector('.o-routes').innerHTML = !s.routes || s.armed ? '' : hereNode.links.map(id => {
      const line = poly(route(here, id)), n = s.nodes[id];
      if (n.locked) return `<polyline points="${line}" fill="none" stroke="#ff8a7a" stroke-width="2.5" stroke-dasharray="3 7" opacity=".85"/>`;
      return `<polyline points="${line}" fill="none" stroke="#10232a" stroke-width="7" stroke-linejoin="round" opacity=".5"/>`
        + `<polyline class="${s.selected === id ? 'is-selected' : ''}" points="${line}" fill="none" stroke="${s.selected === id ? '#f2c06d' : '#b4f08a'}" stroke-width="3.5" stroke-dasharray="9 7" stroke-linejoin="round"/>`;
    }).join('');
    for (const hit of svg.querySelectorAll('.o-hit')) {
      const id = +hit.dataset.officeNode, n = s.nodes[id], reach = hereNode.links.includes(id);
      // Atak sięga tylko sąsiednich pokoi (`near`), choć wejść można wszędzie.
      const near = (hereNode.near || hereNode.links).includes(id);
      hit.classList.toggle('can', reach && !n.locked && !s.armed && !!s.routes);
      hit.classList.toggle('locked', reach && !!n.locked && !s.armed);
      hit.classList.toggle('attack', !!s.armed && near);
      hit.classList.toggle('mine', id === here);
      hit.classList.toggle('selected', id === s.selected);
    }
    // Niespodzianki znalezione w tym tygodniu (stan z serwera, więc ten sam na każdym urządzeniu).
    for (const egg of svg.querySelectorAll('[data-egg]')) egg.classList.toggle('found', s.eggsFound.includes(egg.dataset.egg));
    root.querySelector('#o-eggchip').innerHTML = `✨ ${escText(tr('Niespodzianki', 'Surprises'))}: <b>${s.eggsFound.length}/${s.eggTotal}</b>`;
    renderPawns(s);
  }

  function renderPawns(s) {
    const keep = new Set(), byRoom = new Map();
    for (const p of s.players) { if (!byRoom.has(p.position)) byRoom.set(p.position, []); byRoom.get(p.position).push(p); }
    let html = '';
    const placed = [];
    for (const [room, list] of byRoom) {
      const n = s.nodes[room]; if (!n || !ROOM[room]) continue;
      const ordered = [...list].sort((a, b) => Number(b.is_me) - Number(a.is_me) || Number(b.player_id === s.target) - Number(a.player_id === s.target) || b.loot - a.loot);
      const cap = n.safe ? LOBBY_SHOWN : n.capacity, shown = ordered.slice(0, cap);
      shown.forEach((p, i) => placed.push({ p, room, xyz: slotXY(room, i, n.safe ? 0 : cap) }));
      if (ordered.length > shown.length) {
        const r = ROOM[room], xyz = room === 0 ? [r.x1 - .5, r.y1 - .4, r.z] : [r.x0 + .45, 1.2, r.z];
        placed.push({ more: ordered.length - shown.length, room, xyz });
      }
    }
    const existing = new Map([...pawnsEl.children].map(el => [el.dataset.key, el]));
    const frag = [];
    for (const it of placed) {
      const key = it.p ? `p${it.p.player_id}` : `more${it.room}`;
      keep.add(key);
      const [sx, sy] = P(...it.xyz);
      let el = existing.get(key);
      const markup = it.p ? pawnMarkup(it.p, s) : `+${it.more}`;
      if (!el) {
        el = document.createElement('button');
        el.type = 'button'; el.dataset.key = key;
        pawnsEl.appendChild(el);
      }
      if (it.p) {
        el.className = `map-player o-pawn${it.room === 0 ? ' in-lobby' : ''}${it.p.is_me ? ' is-me' : ''}${s.target === it.p.player_id ? ' is-target' : ''}${s.victim === it.p.player_id && !s.armed ? ' is-victim' : ''}${s.armed && it.p.can_attack ? ' attack-target' : ''}${s.armed && !it.p.can_attack ? ' out-of-range' : ''}`;
        el.dataset.mapPlayer = it.p.player_id;
        el.disabled = it.p.is_me || (s.armed && !it.p.can_attack);
        el.title = `${it.p.nickname} · ${it.p.loot} ${tr('łupu w torbie', 'loot in bag')}`;
        el.setAttribute('aria-label', `${s.armed ? tr('Rzuć na', 'Cast on') : tr('Wybierz gracza', 'Select player')} ${it.p.nickname}`);
      } else {
        el.className = 'crew-overflow o-more';
        el.dataset.roomPlayers = it.room;
        el.setAttribute('aria-label', tr('Wszyscy gracze w pokoju', 'All players in room'));
      }
      if (el.dataset.markup !== markup) { el.innerHTML = markup; el.dataset.markup = markup; }
      const before = el.dataset.sx != null ? [+el.dataset.sx, +el.dataset.sy] : null;
      el.dataset.sx = sx; el.dataset.sy = sy;
      if (it.p) {
        const prevRoom = lastRoom.get(it.p.player_id);
        if (prevRoom != null && prevRoom !== it.room && before) frag.push({ el, from: prevRoom, to: it.room, start: before });
        else if (before && (before[0] !== sx || before[1] !== sy)) frag.push({ el, slide: before });
        lastRoom.set(it.p.player_id, it.room);
      }
    }
    for (const [key, el] of existing) if (!keep.has(key)) el.remove();
    layoutPawns();
    animateMoves(frag, s);
  }
  function pawnMarkup(p, s) {
    return `${slPawnHtml(p, { noTip: true })}<span class="map-player-name">${escText(p.nickname)}</span>${p.loot ? `<span class="map-bag">${p.loot}</span>` : ''}${p.is_me ? `<span class="pawn-you">${escText(tr('TY', 'YOU'))}</span>` : ''}`;
  }
  const screen = (sx, sy) => { const k = pxPerUnit(); return [(sx - view.x) * k, (sy - view.y) * k]; };
  function layoutPawns() {
    if (!pawnsEl) return;
    const k = pxPerUnit();
    // Pionek rośnie z przybliżeniem wolniej niż mapa, żeby z daleka był czytelny,
    // a z bliska nie zasłaniał mebli.
    const size = Math.max(22, Math.min(54, 34 * Math.pow(k / .75, .45)));
    pawnsEl.style.setProperty('--o-pawn', `${size.toFixed(1)}px`);
    pawnsEl.classList.toggle('is-small', size < 30);
    // Lobby jest ciasne (siatka bez limitu), więc nicki pokazują się tam dopiero z bliska.
    pawnsEl.classList.toggle('is-roomy', k >= 1.1);
    for (const el of pawnsEl.children) {
      const [x, y] = screen(+el.dataset.sx, +el.dataset.sy);
      el.style.left = `${x.toFixed(1)}px`; el.style.top = `${y.toFixed(1)}px`;
    }
  }
  function animateMoves(list, s) {
    if (!list.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const m of list) {
      const end = screen(+m.el.dataset.sx, +m.el.dataset.sy);
      if (m.slide) {
        const st = screen(...m.slide);
        m.el.animate([{ translate: `${st[0] - end[0]}px ${st[1] - end[1]}px` }, { translate: '0 0' }], { duration: 300, easing: 'ease-out' });
        continue;
      }
      const path = [m.start, ...walkPoints(s.nodes, m.from, m.to).slice(1).map(p => P(...p))].map(p => screen(...p));
      path.push(end);
      let total = 0; const lens = [0];
      for (let i = 1; i < path.length; i++) { total += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]); lens.push(total); }
      if (!total) continue;
      const frames = path.map((p, i) => ({ translate: `${(p[0] - end[0]).toFixed(1)}px ${(p[1] - end[1]).toFixed(1)}px`, offset: lens[i] / total, zIndex: 9 }));
      m.el.animate(frames, { duration: Math.min(1600, Math.max(500, total * 2.2)), easing: 'linear' });
    }
  }
  // Środek pokoju w procentach sceny (do efektów zbić, mrozów i klątw).
  function center(id) {
    const r = ROOM[id] || ROOM[0];
    const [sx, sy] = P(r.cx, r.y1 / 2, r.z + HW / 2), [x, y] = screen(sx, sy);
    return { x: x / (stage.clientWidth || 1) * 100, y: y / (stage.clientHeight || 1) * 100 };
  }
  function resize() { if (stage) { const keep = view; fit = computeFit(); setView(keep.w >= fit.w * .999 ? { ...fit } : { ...keep }); } }
  const mounted = el => !!el && !!el.querySelector('#o-svg') && root === el;
  return { mount, mounted, update, center, resize, eggName: id => (EGG_NAMES[id] || (() => id))(), stageEl: () => stage };
})();
