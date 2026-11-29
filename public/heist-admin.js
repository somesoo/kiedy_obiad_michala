'use strict';
const el = id => document.getElementById(id);
const password = () => el('admin-password').value;
const escapeHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const note = message => { el('admin-message').textContent = message; };
let contentEditor;
async function call(method, url, body) {
  const r = await fetch(url + (method === 'GET' ? `${url.includes('?') ? '&' : '?'}password=${encodeURIComponent(password())}` : ''), { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify({ ...body, password: password() }) });
  const data = await r.json(); if (!r.ok) throw new Error(data.error || 'Błąd serwera'); return data;
}
async function load() {
  const [game, office, backups] = await Promise.all([call('GET', '/api/heist/admin'), call('GET', '/api/snakes/admin/office'), call('GET', '/api/snakes/admin/backups')]);
  el('admin-panel').hidden = false;
  el('migration-info').textContent = `Migracja: ${game.migration.at} · ${game.profiles} kont · archiwum węży #${game.migration.closure_id || 'brak wcześniejszych graczy'}. Bieżący tydzień: ${game.week.week}.`;
  el('hours-start').value = game.hours.start; el('hours-end').value = game.hours.end; el('hours-weekends').checked = game.hours.weekends;
  el('vault-goal-input').value = game.vault_goal || game.week.goal;
  el('office-ips').value = office.ips.join('\n'); el('office-hops').value = office.trust_hops;
  el('office-diagnostic').textContent = `Serwer widzi Twój adres: ${office.you.ip || 'brak'} · ${office.you.in_office ? 'sieć biura' : 'poza biurem'}`;
  el('backup-list').innerHTML = backups.backups.map(b => `<div class="wardrobe-row"><span>${escapeHtml(b.name)}${b.migration ? ' · przed migracją' : ''}<small style="display:block;color:var(--text-muted)">${escapeHtml(b.created_at)} · ${Math.round(b.size / 1024)} KB</small></span><button class="h-button secondary" data-restore="${escapeHtml(b.name)}">Przywróć</button></div>`).join('') || '<p>Brak kopii.</p>';
  if (!contentEditor) contentEditor = ContentAdmin.mount(el('heist-content'), { game: 'heist', password, toast: note });
}
el('admin-login').addEventListener('submit', async event => { event.preventDefault(); try { await load(); note('Panel gotowy.'); } catch (e) { note(e.message); } });
for (const [form, url, body] of [
  ['hours-form', '/api/snakes/admin/play-hours', () => ({ start: Number(el('hours-start').value), end: Number(el('hours-end').value), weekends: el('hours-weekends').checked })],
  ['goal-form', '/api/heist/admin/goal', () => ({ goal: Number(el('vault-goal-input').value) })],
  ['office-form', '/api/snakes/admin/office', () => ({ ips: el('office-ips').value, trust_hops: Number(el('office-hops').value) })],
]) el(form).addEventListener('submit', async event => {
  event.preventDefault(); const button = event.target.querySelector('button'); button.disabled = true;
  try { await call('POST', url, body()); note('Zapisano.'); } catch (e) { note(e.message); } finally { button.disabled = false; }
});
el('backup-list').addEventListener('click', async event => {
  const button = event.target.closest('[data-restore]'); if (!button) return;
  if (!confirm(`Przywrócić kopię ${button.dataset.restore}? Cofnie to WSZYSTKIE późniejsze zmiany w obu grach i zrestartuje serwer.`)) return;
  button.disabled = true;
  try { await call('POST', '/api/snakes/admin/backups/restore', { name: button.dataset.restore }); note('Zlecono przywrócenie. Serwer się restartuje.'); }
  catch (e) { note(e.message); button.disabled = false; }
});
