// Wspólny awatar i garderoba dla węży i Biurowego Skoku. Rysunki pochodzą z art-costumes.js.
function slPawnHtml(p, opts = {}) {
  const costume = p.costume || {};
  const ghost = !!opts.ghost;
  const cls = ['sl-pawn-wrap'];
  if (p.is_me) cls.push('sl-pawn-me');
  if (p.has_shield) cls.push('sl-pawn-shielded');
  if (opts.pushed) cls.push('sl-pawn-pushed');
  if (ghost) cls.push('sl-pawn-ghost');
  // Nakładka zmienia samo zdjęcie (filtr), więc idzie klasą na opakowanie; duch ma
  // pierwszeństwo — nieaktywny gracz straszy prześcieradłem, a nie kostiumem.
  if (costume.overlay && !ghost && SL_COSTUME_ART.overlay[costume.overlay]) cls.push(`ov-${costume.overlay}`);
  // Nakładka zmienia też KSZTAŁT zdjęcia (czaszka, trumna, dynia…) — samo dorysowanie
  // czegoś na okrągłym zdjęciu nie odróżniało kostiumów od siebie.
  const shapeId = costume.overlay && !ghost && SL_COSTUME_SHAPES[costume.overlay] ? costume.overlay : null;
  if (shapeId) cls.push('has-shape');

  const wingKind = costume.wings && SL_COSTUME_ART.wings[costume.wings] ? costume.wings : (opts.batDefault ? 'bat_wings' : null);
  if (wingKind) cls.push('has-wings', `wings-${wingKind}`);
  if (costume.hat && SL_COSTUME_ART.hat[costume.hat]) cls.push('has-hat'); // czapka chowa uszka nietoperza
  // Każdy macha w innym rytmie (opóźnienie z player_id), żeby stado nie trzepotało jak jeden.
  const delay = `animation-delay:-${(Number(p.player_id) % 7) * 0.37}s`;
  const wingPath = wingKind ? SL_COSTUME_ART.wings[wingKind] : null;
  // Skrzydło to albo sam kontur (Noc Duchów: kolor z CSS), albo malowany rysunek (Klasyka:
  // zaczyna się od „<"). Rysunek odbija się w całości grupą i może wystawać poza pudełko.
  const painted = !!wingPath && wingPath[0] === '<';
  const wingSvg = (side, tf) => `<svg class="sl-pawn-wing is-${side} w-${wingKind}${painted ? ' is-painted' : ''}" viewBox="0 0 40 24" aria-hidden="true" style="${delay}">`
    + (painted ? `<g${tf ? ` transform="${tf}"` : ''}>${wingPath}</g>` : `<path${tf ? ` transform="${tf}"` : ''} d="${wingPath}"/>`) + '</svg>';
  const wings = wingPath ? `
        ${wingSvg('left', '')}
        ${wingSvg('right', 'matrix(-1 0 0 1 40 0)')}` : '';
  const overlayArt = costume.overlay && !ghost ? (SL_COSTUME_ART.overlay[costume.overlay] || '') : '';
  // Obrys kształtu leży w tej samej warstwie co rysunek nakładki. Warstwa ma inset −8%,
  // więc pionek (0..1) zajmuje w jej viewBoxie 2,76..37,24 — stąd translate + scale.
  // Obramowanie zdjęcia (to „is-me" i tarcza) musi przejść na obrys, bo clip-path by je ściął.
  const shapeTf = 'transform="translate(2.759 2.759) scale(34.483)" vector-effect="non-scaling-stroke"';
  const shapeLine = shapeId
    ? `<path class="c-shape-glow" ${shapeTf} d="${SL_COSTUME_SHAPES[shapeId]}"/><path class="c-shape-line" ${shapeTf} d="${SL_COSTUME_SHAPES[shapeId]}"/>` : '';
  const overlay = overlayArt ? `<svg class="sl-costume-overlay" viewBox="0 0 40 40" aria-hidden="true">${shapeLine}${overlayArt}</svg>` : '';
  const clip = shapeId ? ` style="clip-path:url(#sl-shape-${shapeId});-webkit-clip-path:url(#sl-shape-${shapeId})"` : '';
  const hatArt = costume.hat && SL_COSTUME_ART.hat[costume.hat];
  const hat = hatArt ? `<svg class="sl-costume-hat h-${costume.hat}" viewBox="0 0 40 32" aria-hidden="true">${hatArt}</svg>` : '';
  const gadgetArt = costume.gadget && SL_COSTUME_ART.gadget[costume.gadget];
  const gadget = gadgetArt ? `<svg class="sl-costume-gadget g-${costume.gadget}" viewBox="0 0 30 40" aria-hidden="true">${gadgetArt}</svg>` : '';
  const sheet = ghost ? `<svg class="sl-pawn-sheet" viewBox="0 0 40 44" aria-hidden="true"><path d="M20 1 C8 1 3 11 3 21 L3 43 L9 38 L14 43 L20 38 L26 43 L31 38 L37 43 L37 21 C37 11 32 1 20 1 Z"/><ellipse cx="14" cy="18" rx="3" ry="4.5"/><ellipse cx="26" cy="18" rx="3" ry="4.5"/></svg>` : '';
  const shield = p.has_shield ? `<span class="sl-pawn-shield">🛡️</span>` : '';
  const ghostTitle = ghost
    ? ` title="${esc(p.nickname)} — nie rzucał od ${p.missed_workdays >= 99 ? 'zawsze' : `${p.missed_workdays} dni roboczych`}"` : '';
  // Natywny title zniknął (poza duchem): nie da się w nim zrobić wielowierszowej rozpiski
  // punktów. Dane dla dymka jadą w data-* i są czytane dopiero przy najechaniu (slTipShow).
  const tip = opts.noTip ? '' : ` data-tip-player="${p.player_id}"`;
  return `
      <span class="${cls.join(' ')}"${tip}${ghostTitle}>${wings}
        ${p.avatar_url ? `<img class="sl-pawn-avatar" src="${esc(p.avatar_url)}" alt="${esc(p.nickname)}" loading="lazy"${clip} />` : `<span class="sl-pawn-avatar sl-pawn-avatar-empty">${esc((p.nickname || "?").charAt(0).toUpperCase())}</span>`}${overlay}${sheet}${hat}${gadget}
        ${shield}
      </span>`;
}
