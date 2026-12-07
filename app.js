import { ACTIVITY, GOALS, PACES, DEFAULT_SPLIT, computeTargets, mealTargets } from './calc.js';
import { lookupBarcode, searchFoods, extractProductCode } from './food-api.js';

/* ---------- Speicher ---------- */
const KEY = 'kt.data.v1';
const MEALS = [
  { id: 'breakfast', label: 'Frühstück' },
  { id: 'lunch', label: 'Mittagessen' },
  { id: 'dinner', label: 'Abendessen' },
  { id: 'snack', label: 'Snacks' },
];
const AI_MEAL_MAP = { fruehstueck: 'breakfast', mittag: 'lunch', abend: 'dinner', snack: 'snack' };

const defaultData = () => ({
  profile: null,
  entries: [],     // {id,date,meal,name,brand,amount_g,kcal,protein_g,carbs_g,fat_g,source,barcode,foodId,createdAt}
  water: {},       // date -> ml
  foods: {},       // id -> food (zuletzt genutzt + eigene)
  recent: [],      // food ids
  settings: { theme: 'system', glass: 250 },
});

let data = load();
function load() {
  try { return { ...defaultData(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return defaultData(); }
}
function save() { localStorage.setItem(KEY, JSON.stringify(data)); }

/* ---------- Helfer ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Math.round(Number(n) || 0).toLocaleString('de-DE');
const fmt1 = n => (Math.round((Number(n) || 0) * 10) / 10).toLocaleString('de-DE');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const dateKey = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
const todayKey = () => dateKey(new Date());
const parseNum = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : 0; };

let state = { tab: 'today', day: todayKey() };

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2600);
}
function haptic() { if (navigator.vibrate) navigator.vibrate(10); }

function applyTheme() {
  const t = data.settings.theme;
  if (t === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}

function targets() { return data.profile ? computeTargets(data.profile) : null; }
function dayEntries(day) { return data.entries.filter(e => e.date === day); }
function sum(list) {
  return list.reduce((a, e) => ({ kcal: a.kcal + e.kcal, p: a.p + e.protein_g, c: a.c + e.carbs_g, f: a.f + e.fat_g }), { kcal: 0, p: 0, c: 0, f: 0 });
}

function dayLabel(day) {
  const t = todayKey();
  const d = new Date(day + 'T12:00:00');
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (day === t) return 'Heute';
  if (day === dateKey(y)) return 'Gestern';
  return d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
}
function mealByTime(d = new Date()) {
  const h = d.getHours() + d.getMinutes() / 60;
  if (h >= 4 && h < 10.5) return 'breakfast';
  if (h >= 11 && h < 14.5) return 'lunch';
  if (h >= 17 && h < 21.5) return 'dinner';
  return 'snack';
}
function shiftDay(day, n) { const d = new Date(day + 'T12:00:00'); d.setDate(d.getDate() + n); return dateKey(d); }

/* ---------- Ansichten ---------- */
function render() {
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  if (!data.profile) return renderOnboarding();
  if (state.tab === 'today') renderToday();
  else if (state.tab === 'history') renderHistory();
  else renderProfile();
}

function renderToday() {
  const T = targets();
  const list = dayEntries(state.day);
  const s = sum(list);
  const left = T.kcal - s.kcal;
  const pct = Math.min(1, s.kcal / T.kcal);
  const C = 2 * Math.PI * 54;
  const mt = mealTargets(T.kcal, data.profile.split);
  const water = data.water[state.day] || 0;
  const glass = data.settings.glass;
  const glasses = Math.max(Math.ceil(T.water / glass), Math.ceil(water / glass));

  const macro = (label, val, goal, color) => `
    <div class="macro">
      <div class="label"><span>${label}</span></div>
      <div class="bar"><i style="width:${Math.min(100, (val / goal) * 100)}%;background:${color}"></i></div>
      <div class="amt">${fmt(val)}<span> / ${fmt(goal)} g</span></div>
    </div>`;

  $('#view').innerHTML = `
    <div class="daynav">
      <button data-act="prev" aria-label="Vorheriger Tag">‹</button>
      <span class="day-label">${dayLabel(state.day)}</span>
      <button data-act="next" aria-label="Nächster Tag" ${state.day >= todayKey() ? 'style="visibility:hidden"' : ''}>›</button>
    </div>
    <div class="card">
      <div class="summary">
        <div class="ring ${left < 0 ? 'over' : ''}">
          <svg viewBox="0 0 132 132"><circle class="track" cx="66" cy="66" r="54"/>
          <circle class="bar" cx="66" cy="66" r="54" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}"/></svg>
          <div class="center"><div class="big">${fmt(Math.abs(left))}</div><div class="small">${left < 0 ? 'kcal zu viel' : 'kcal übrig'}</div></div>
        </div>
        <div class="stats">
          <div class="stat"><div class="label">Ziel</div><div class="num">${fmt(T.kcal)}</div></div>
          <div class="stat"><div class="label">Gegessen</div><div class="num">${fmt(s.kcal)}</div></div>
        </div>
      </div>
      <div class="macros">
        ${macro('Protein', s.p, T.protein, 'var(--protein)')}
        ${macro('Kohlenhydrate', s.c, T.carbs, 'var(--carbs)')}
        ${macro('Fett', s.f, T.fat, 'var(--fat)')}
      </div>
    </div>
    <div class="actions">
      <button class="action" data-quick="scan">${ICON.scan}Scannen</button>
      <button class="action" data-quick="photo">${ICON.photo}Foto</button>
      <button class="action" data-quick="text">${ICON.text}KI Text</button>
      <button class="action" data-quick="search">${ICON.search}Suchen</button>
    </div>
    ${MEALS.map(m => {
      const items = list.filter(e => e.meal === m.id);
      const k = sum(items).kcal;
      const goal = mt[m.id];
      return `<div class="list">
        <div class="meal-head"><h3>${m.label}</h3><span class="kcal">${fmt(k)} / ${fmt(goal)} kcal</span></div>
        <div class="meal-progress ${k > goal * 1.1 ? 'over' : ''}"><i style="width:${Math.min(100, (k / goal) * 100)}%"></i></div>
        ${items.map(e => `
          <button class="row" data-entry="${e.id}">
            <div class="grow"><div class="title">${esc(e.name)}</div>
            <div class="meta">${e.brand ? esc(e.brand) + ' · ' : ''}${fmt(e.amount_g)} g · P ${fmt(e.protein_g)} K ${fmt(e.carbs_g)} F ${fmt(e.fat_g)}</div></div>
            <span class="value">${fmt(e.kcal)}</span>
          </button>`).join('')}
        <button class="add-btn" data-add="${m.id}"><span class="plus">+</span> Hinzufügen</button>
      </div>`;
    }).join('')}
    <div class="section-title">Wasser</div>
    <div class="card">
      <div class="water">
        <button class="round-btn" data-water="-1" aria-label="Glas entfernen">−</button>
        <div class="glasses">${Array.from({ length: glasses }, (_, i) => `<span class="glass ${i < Math.round(water / glass) ? 'full' : ''}"></span>`).join('')}</div>
        <button class="round-btn" data-water="1" aria-label="Glas hinzufügen">+</button>
      </div>
      <div class="meta" style="margin-top:10px;color:var(--text-2);font-size:15px">${fmt1(water / 1000)} von ${fmt1(T.water / 1000)} Liter · Glas ${glass} ml</div>
    </div>`;
}

function renderHistory() {
  const T = targets();
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(todayKey(), i - 6));
  const vals = days.map(d => sum(dayEntries(d)).kcal);
  const max = Math.max(T.kcal * 1.25, ...vals);
  const logged = vals.filter(v => v > 0);
  const avg = logged.length ? logged.reduce((a, b) => a + b, 0) / logged.length : 0;
  const weights = (data.profile.weightLog || []).slice(-10).reverse();

  $('#view').innerHTML = `
    <h1 class="large-title">Verlauf</h1>
    <p class="subtitle">Letzte 7 Tage</p>
    <div class="card">
      <div class="chart">
        <div class="goal-line" style="bottom:${(T.kcal / max) * 100 * 0.84 + 16}%"></div>
        ${days.map((d, i) => `<div class="col"><div class="b ${vals[i] > T.kcal * 1.05 ? 'over' : ''}" style="height:${(vals[i] / max) * 84}%"></div>
          <div class="d">${new Date(d + 'T12:00:00').toLocaleDateString('de-DE', { weekday: 'short' }).slice(0, 2)}</div></div>`).join('')}
      </div>
    </div>
    <div class="list">
      <div class="row"><div class="grow">Durchschnitt (erfasste Tage)</div><span class="value">${fmt(avg)} kcal</span></div>
      <div class="row"><div class="grow">Tagesziel</div><span class="value">${fmt(T.kcal)} kcal</span></div>
      <div class="row"><div class="grow">Erfasste Tage</div><span class="value">${logged.length} von 7</span></div>
    </div>
    <div class="section-title">Gewicht</div>
    <div class="list">
      ${weights.map(w => `<div class="row"><div class="grow">${new Date(w.date + 'T12:00:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' })}</div><span class="value">${fmt1(w.kg)} kg</span></div>`).join('') || '<div class="empty">Noch keine Einträge</div>'}
      <button class="add-btn" data-act="weigh"><span class="plus">+</span> Gewicht eintragen</button>
    </div>
    <p class="note">Neues Gewicht aktualisiert automatisch dein Kalorienziel.</p>`;
}

function renderProfile() {
  const p = data.profile, T = targets();
  const act = ACTIVITY.find(a => a.id === p.activity);
  const goal = GOALS.find(g => g.id === p.goal);
  const pace = (PACES[p.goal] || []).find(x => x.id === p.pace);
  const split = { ...DEFAULT_SPLIT, ...(p.split || {}) };

  $('#view').innerHTML = `
    <h1 class="large-title">Profil</h1>
    <p class="subtitle">${goal.label}${pace ? ' · ' + pace.label : ''}</p>
    <div class="card">
      <div class="nutri-grid">
        <div><div class="n">${fmt(T.kcal)}</div><div class="l">kcal</div></div>
        <div><div class="n" style="color:var(--protein)">${T.protein}</div><div class="l">Protein g</div></div>
        <div><div class="n" style="color:var(--carbs)">${T.carbs}</div><div class="l">Kohlenh. g</div></div>
        <div><div class="n" style="color:var(--fat)">${T.fat}</div><div class="l">Fett g</div></div>
      </div>
    </div>
    <div class="section-title">So wird dein Ziel berechnet</div>
    <div class="list">
      <div class="row"><div class="grow">Grundumsatz<div class="meta">${T.method}</div></div><span class="value">${fmt(T.bmr)} kcal</span></div>
      <div class="row"><div class="grow">Aktivität<div class="meta">${act.label} · Faktor ${String(T.pal).replace('.', ',')}</div></div><span class="value">× ${String(T.pal).replace('.', ',')}</span></div>
      <div class="row"><div class="grow">Gesamtumsatz</div><span class="value">${fmt(T.tdee)} kcal</span></div>
      <div class="row"><div class="grow">${p.goal === 'lose' ? 'Defizit' : p.goal === 'gain' ? 'Überschuss' : 'Anpassung'}</div><span class="value">${T.adjust > 0 ? '+' : ''}${fmt(T.adjust)} kcal</span></div>
      <div class="row"><div class="grow"><b>Tagesziel</b></div><span class="value"><b>${fmt(T.kcal)} kcal</b></span></div>
    </div>
    ${T.floored ? '<p class="note">Dein Ziel wurde auf eine sichere Untergrenze angehoben (nicht unter Grundumsatz).</p>' : ''}
    <p class="note">Tipp: Trage einen Körperfettanteil ein, dann rechnet die App mit Katch-McArdle über deine fettfreie Masse. Nach 2 bis 3 Wochen zeigt dein Gewichtsverlauf, ob das Ziel nachjustiert werden sollte.</p>

    <div class="section-title">Körperdaten</div>
    <div class="list">
      <button class="row" data-act="edit-profile"><div class="grow">Daten und Ziel bearbeiten<div class="meta">${p.sex === 'female' ? 'Weiblich' : 'Männlich'} · ${p.height} cm · ${fmt1(p.weight)} kg · Jahrgang ${p.birthYear}${p.bodyFat ? ' · ' + p.bodyFat + ' % KFA' : ''}</div></div><span class="chev">›</span></button>
    </div>

    <div class="section-title">Aufteilung auf Mahlzeiten</div>
    <div class="list">
      ${MEALS.map(m => `<label class="row"><div class="grow">${m.label}</div>
        <input type="number" inputmode="numeric" data-split="${m.id}" value="${split[m.id]}" style="max-width:60px"> <span class="value">%</span></label>`).join('')}
    </div>
    <p class="note">Standard: 25 / 35 / 30 / 10 %. Die Summe wird automatisch auf 100 % umgerechnet.</p>

    <div class="section-title">Darstellung</div>
    <div class="card" style="padding:10px">
      <div class="segmented" style="margin:0" id="theme-seg">
        ${[['system', 'System'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([k, l]) => `<button data-theme="${k}" class="${data.settings.theme === k ? 'active' : ''}">${l}</button>`).join('')}
      </div>
    </div>
    <div class="list">
      <label class="row"><div class="grow">Glasgröße Wasser</div><select data-act="glass">
        ${[200, 250, 300, 330, 500].map(v => `<option value="${v}" ${data.settings.glass === v ? 'selected' : ''}>${v} ml</option>`).join('')}
      </select></label>
    </div>

    <div class="section-title">KI Erfassung</div>
    <div class="list">
      <label class="row"><div class="grow">Anthropic API Schlüssel</div>
        <input type="password" data-act="apikey" placeholder="sk-ant-…" value="${esc(localStorage.getItem('kt.anthropicKey') || '')}" autocomplete="off"></label>
      <a class="row" href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener" style="color:var(--blue);text-decoration:none"><div class="grow">Schlüssel bei Anthropic erstellen</div><span class="chev">↗</span></a>
    </div>
    <p class="note">Wird nur lokal auf diesem iPhone gespeichert und für Foto und Text Erkennung genutzt.</p>

    <div class="section-title">Daten</div>
    <div class="list">
      <button class="row" data-act="export"><div class="grow" style="color:var(--blue)">Backup exportieren</div></button>
      <label class="row"><div class="grow" style="color:var(--blue)">Backup importieren</div><input type="file" accept="application/json" data-act="import" style="display:none"></label>
      <button class="row" data-act="reset"><div class="grow" style="color:var(--red)">Alle Daten löschen</div></button>
    </div>
    <p class="note">Alle Daten bleiben auf deinem Gerät. Produktdaten: Open Food Facts (ODbL).</p>`;
}

/* ---------- Onboarding / Profil bearbeiten ---------- */
function profileForm(p) {
  const opt = (list, cur) => list.map(x => `<option value="${x.id}" ${x.id === cur ? 'selected' : ''}>${x.label}</option>`).join('');
  return `
    <div class="list">
      <label class="row"><div class="grow">Geschlecht</div><select name="sex">
        <option value="male" ${p.sex !== 'female' ? 'selected' : ''}>Männlich</option>
        <option value="female" ${p.sex === 'female' ? 'selected' : ''}>Weiblich</option></select></label>
      <label class="row"><div class="grow">Geburtsjahr</div><input name="birthYear" type="number" inputmode="numeric" value="${p.birthYear || ''}" placeholder="1994"></label>
      <label class="row"><div class="grow">Größe (cm)</div><input name="height" type="number" inputmode="decimal" value="${p.height || ''}" placeholder="180"></label>
      <label class="row"><div class="grow">Gewicht (kg)</div><input name="weight" type="text" inputmode="decimal" value="${p.weight ? String(p.weight).replace('.', ',') : ''}" placeholder="80"></label>
      <label class="row"><div class="grow">Körperfett (%)<div class="meta">optional, genauer</div></div><input name="bodyFat" type="text" inputmode="decimal" value="${p.bodyFat ? String(p.bodyFat).replace('.', ',') : ''}" placeholder="—"></label>
    </div>
    <div class="section-title">Aktivität im Alltag</div>
    <div class="list">${ACTIVITY.map(a => `
      <label class="row"><div class="grow">${a.label}<div class="meta">${a.hint}</div></div>
      <input type="radio" name="activity" value="${a.id}" ${a.id === (p.activity || 'light') ? 'checked' : ''} style="max-width:none;width:20px;height:20px;-webkit-appearance:auto;appearance:auto;accent-color:var(--blue)"></label>`).join('')}
    </div>
    <div class="section-title">Ziel</div>
    <div class="segmented" id="goal-seg">${GOALS.map(g => `<button type="button" data-goal="${g.id}" class="${g.id === (p.goal || 'lose') ? 'active' : ''}">${g.label}</button>`).join('')}</div>
    <div id="pace-box"></div>`;
}

function paceBox(goal, cur) {
  const list = PACES[goal];
  if (!list) return '<p class="note">Kalorienziel = Gesamtumsatz.</p>';
  return `<div class="list">${list.map(x => `
    <label class="row"><div class="grow">${x.label}<div class="meta">${x.hint}</div></div>
    <input type="radio" name="pace" value="${x.id}" ${x.id === (cur || 'slow') ? 'checked' : ''} style="max-width:none;width:20px;height:20px;-webkit-appearance:auto;appearance:auto;accent-color:var(--blue)"></label>`).join('')}</div>`;
}

function readProfileForm(root, base) {
  const f = n => root.querySelector(`[name="${n}"]`);
  const p = {
    ...base,
    sex: f('sex').value,
    birthYear: parseInt(f('birthYear').value, 10),
    height: parseNum(f('height').value),
    weight: parseNum(f('weight').value),
    bodyFat: parseNum(f('bodyFat').value) || null,
    activity: (root.querySelector('[name="activity"]:checked') || {}).value || 'light',
    goal: root.querySelector('#goal-seg .active').dataset.goal,
    pace: (root.querySelector('[name="pace"]:checked') || {}).value || 'slow',
  };
  const y = new Date().getFullYear();
  if (!(p.birthYear > y - 100 && p.birthYear < y - 12)) return toast('Bitte gültiges Geburtsjahr eingeben'), null;
  if (!(p.height > 120 && p.height < 230)) return toast('Bitte Größe in cm eingeben'), null;
  if (!(p.weight > 30 && p.weight < 300)) return toast('Bitte Gewicht in kg eingeben'), null;
  return p;
}

function wireProfileForm(root, p) {
  const box = root.querySelector('#pace-box');
  box.innerHTML = paceBox(p.goal || 'lose', p.pace);
  root.querySelector('#goal-seg').addEventListener('click', e => {
    const b = e.target.closest('[data-goal]'); if (!b) return;
    root.querySelectorAll('#goal-seg button').forEach(x => x.classList.toggle('active', x === b));
    box.innerHTML = paceBox(b.dataset.goal);
  });
}

function logWeight(p, kg) {
  const log = (p.weightLog || []).filter(w => w.date !== todayKey());
  log.push({ date: todayKey(), kg });
  return log.sort((a, b) => a.date.localeCompare(b.date));
}

function renderOnboarding() {
  document.getElementById('tabbar').style.display = 'none';
  $('#view').innerHTML = `
    <h1 class="large-title">Willkommen</h1>
    <p class="subtitle">Ein paar Angaben für dein persönliches Kalorienziel.</p>
    <form id="ob">${profileForm({})}
      <button class="btn" type="submit">Ziel berechnen</button>
    </form>`;
  const form = $('#ob');
  wireProfileForm(form, {});
  form.addEventListener('submit', e => {
    e.preventDefault();
    const p = readProfileForm(form, { split: { ...DEFAULT_SPLIT } });
    if (!p) return;
    p.weightLog = logWeight(p, p.weight);
    data.profile = p; save();
    document.getElementById('tabbar').style.display = '';
    state.tab = 'profile'; render();
    toast(`Dein Tagesziel: ${fmt(targets().kcal)} kcal`);
  });
}

/* ---------- Sheets ---------- */
let closeHandlers = [];
function openSheet({ title, left = 'Abbrechen', right = '', onRight, body }) {
  closeSheet();
  const root = $('#sheet-root');
  root.innerHTML = `<div class="backdrop"></div>
    <div class="sheet" role="dialog" aria-label="${esc(title)}">
      <div class="sheet-head"><button data-sheet="left">${left}</button><h2>${esc(title)}</h2><button data-sheet="right">${right}</button></div>
      <div class="sheet-body">${body}</div>
    </div>`;
  root.querySelector('.backdrop').onclick = closeSheet;
  root.querySelector('[data-sheet="left"]').onclick = closeSheet;
  if (onRight) root.querySelector('[data-sheet="right"]').onclick = onRight;
  return root.querySelector('.sheet-body');
}
function closeSheet() {
  closeHandlers.forEach(fn => { try { fn(); } catch {} });
  closeHandlers = [];
  $('#sheet-root').innerHTML = '';
}

const ICON = {
  scan: '<svg viewBox="0 0 24 24"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 8v8M10 8v8M13 8v8M17 8v8"/></svg>',
  photo: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  text: '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>',
  manual: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
};

function foodRow(f) {
  return `<button class="row" data-food="${esc(f.id)}">
    <div class="grow"><div class="title">${esc(f.name)}</div>
    <div class="meta">${f.brand ? esc(f.brand) + ' · ' : ''}${fmt(f.per100.kcal)} kcal / 100 g</div></div>
    <span class="chev">›</span></button>`;
}

function openAddSheet(meal) {
  const meals = MEALS.map(m => `<button data-meal="${m.id}" class="${m.id === meal ? 'active' : ''}">${m.label.replace('essen', '')}</button>`).join('');
  const body = openSheet({
    title: 'Hinzufügen',
    body: `
      <div class="segmented" id="meal-seg">${meals}</div>
      <form class="search" id="search-form">${ICON.search}<input type="search" id="q" placeholder="Lebensmittel suchen" enterkeyhint="search" autocomplete="off"></form>
      <div class="actions">
        <button class="action" data-mode="scan">${ICON.scan}Scannen</button>
        <button class="action" data-mode="photo">${ICON.photo}Foto</button>
        <button class="action" data-mode="text">${ICON.text}KI Text</button>
        <button class="action" data-mode="manual">${ICON.manual}Manuell</button>
      </div>
      <div id="results"></div>`,
  });
  let currentMeal = meal;
  const getMeal = () => currentMeal;
  body.querySelector('#meal-seg').addEventListener('click', e => {
    const b = e.target.closest('[data-meal]'); if (!b) return;
    currentMeal = b.dataset.meal;
    body.querySelectorAll('#meal-seg button').forEach(x => x.classList.toggle('active', x === b));
  });
  const results = body.querySelector('#results');
  const showRecent = () => {
    const rec = data.recent.map(id => data.foods[id]).filter(Boolean);
    results.innerHTML = rec.length
      ? `<div class="section-title" style="margin-left:4px">Zuletzt verwendet</div><div class="list">${rec.map(foodRow).join('')}</div>`
      : '<div class="empty">Suche nach einem Lebensmittel oder scanne einen Barcode.</div>';
  };
  showRecent();

  body.querySelector('#search-form').addEventListener('submit', async e => {
    e.preventDefault();
    const q = body.querySelector('#q').value.trim();
    body.querySelector('#q').blur();
    if (!q) return showRecent();
    // Erst lokale Treffer, dann Online
    const local = Object.values(data.foods).filter(f => (f.name + ' ' + f.brand).toLowerCase().includes(q.toLowerCase()));
    results.innerHTML = (local.length ? `<div class="section-title" style="margin-left:4px">Meine Lebensmittel</div><div class="list">${local.slice(0, 5).map(foodRow).join('')}</div>` : '') + '<div class="spinner"></div>';
    try {
      const list = await searchFoods(q);
      list.forEach(f => (tmpFoods[f.id] = f));
      results.querySelector('.spinner')?.remove();
      results.insertAdjacentHTML('beforeend', list.length
        ? `<div class="section-title" style="margin-left:4px">Open Food Facts</div><div class="list">${list.map(foodRow).join('')}</div>`
        : '<div class="empty">Nichts gefunden. Versuche einen anderen Begriff oder trage es manuell ein.</div>');
    } catch (err) {
      results.querySelector('.spinner')?.remove();
      results.insertAdjacentHTML('beforeend', `<div class="empty">${esc(err.message || 'Keine Verbindung')}</div>`);
    }
  });

  results.addEventListener('click', e => {
    const b = e.target.closest('[data-food]'); if (!b) return;
    const f = data.foods[b.dataset.food] || tmpFoods[b.dataset.food];
    if (f) openFoodSheet(f, getMeal());
  });

  body.querySelector('.actions').addEventListener('click', e => {
    const b = e.target.closest('[data-mode]'); if (!b) return;
    const m = b.dataset.mode;
    if (m === 'scan') openScanSheet(getMeal());
    else if (m === 'manual') openManualSheet(getMeal());
    else openAiSheet(m, getMeal());
  });
}
const tmpFoods = {};

/* Produkt-Detail: Menge wählen */
function openFoodSheet(food, meal, entry) {
  let amount = entry ? entry.amount_g : (food.serving?.g || 100);
  let currentMeal = entry ? entry.meal : meal;
  const body = openSheet({
    title: entry ? 'Eintrag bearbeiten' : food.brand || 'Lebensmittel',
    right: entry ? 'Sichern' : 'Hinzufügen',
    onRight: () => {
      if (!(amount > 0)) return toast('Bitte Menge eingeben');
      const vals = scale(food.per100, amount);
      if (entry) {
        Object.assign(entry, { amount_g: amount, meal: currentMeal, ...vals });
      } else {
        data.entries.push({ id: uid(), date: state.day, meal: currentMeal, name: food.name, brand: food.brand || '', amount_g: amount, ...vals, source: food.barcode ? 'barcode' : (food.custom ? 'manual' : 'search'), barcode: food.barcode || null, foodId: food.id, createdAt: Date.now() });
        rememberFood(food);
      }
      save(); haptic(); closeSheet(); render();
      toast(entry ? 'Gespeichert' : `${food.name} hinzugefügt`);
    },
    body: `
      <div class="product-hero">
        ${food.image ? `<img src="${esc(food.image)}" alt="">` : ''}
        <h3>${esc(food.name)}</h3><p>${esc(food.brand || food.source || '')}</p>
      </div>
      <div class="card"><div class="nutri-grid" id="ng"></div></div>
      <div class="list">
        <label class="row"><div class="grow">Menge</div><input id="amt" type="text" inputmode="decimal" value="${String(amount).replace('.', ',')}" style="max-width:90px"><span class="value">g</span></label>
      </div>
      <div class="chips" id="chips">
        ${food.serving ? `<button class="chip" data-g="${food.serving.g}">1 Portion (${fmt(food.serving.g)} g)</button>` : ''}
        ${[50, 100, 150, 200, 250].map(g => `<button class="chip" data-g="${g}">${g} g</button>`).join('')}
      </div>
      <div class="section-title">Mahlzeit</div>
      <div class="segmented" id="meal-seg2">${MEALS.map(m => `<button data-meal="${m.id}" class="${m.id === currentMeal ? 'active' : ''}">${m.label.replace('essen', '')}</button>`).join('')}</div>
      <div class="section-title">Pro 100 g</div>
      <div class="list">
        <div class="row"><div class="grow">Energie</div><span class="value">${fmt(food.per100.kcal)} kcal</span></div>
        <div class="row"><div class="grow">Protein</div><span class="value">${fmt1(food.per100.protein)} g</span></div>
        <div class="row"><div class="grow">Kohlenhydrate</div><span class="value">${fmt1(food.per100.carbs)} g</span></div>
        ${food.per100.sugar ? `<div class="row"><div class="grow">davon Zucker</div><span class="value">${fmt1(food.per100.sugar)} g</span></div>` : ''}
        <div class="row"><div class="grow">Fett</div><span class="value">${fmt1(food.per100.fat)} g</span></div>
        ${food.per100.fiber ? `<div class="row"><div class="grow">Ballaststoffe</div><span class="value">${fmt1(food.per100.fiber)} g</span></div>` : ''}
      </div>
      ${food.barcode ? `<p class="note">Barcode ${esc(food.barcode)} · Quelle: ${esc(food.source || 'Open Food Facts')}</p>` : ''}
      ${entry ? '<button class="btn danger" id="del">Eintrag löschen</button>' : ''}`,
  });
  const ng = body.querySelector('#ng');
  const update = () => {
    const v = scale(food.per100, amount);
    ng.innerHTML = `
      <div><div class="n">${fmt(v.kcal)}</div><div class="l">kcal</div></div>
      <div><div class="n" style="color:var(--protein)">${fmt1(v.protein_g)}</div><div class="l">Protein</div></div>
      <div><div class="n" style="color:var(--carbs)">${fmt1(v.carbs_g)}</div><div class="l">Kohlenh.</div></div>
      <div><div class="n" style="color:var(--fat)">${fmt1(v.fat_g)}</div><div class="l">Fett</div></div>`;
  };
  update();
  const amt = body.querySelector('#amt');
  amt.addEventListener('input', () => { amount = parseNum(amt.value); update(); });
  body.querySelector('#chips').addEventListener('click', e => {
    const c = e.target.closest('[data-g]'); if (!c) return;
    amount = Number(c.dataset.g); amt.value = String(amount).replace('.', ','); update();
  });
  body.querySelector('#meal-seg2').addEventListener('click', e => {
    const b = e.target.closest('[data-meal]'); if (!b) return;
    currentMeal = b.dataset.meal;
    body.querySelectorAll('#meal-seg2 button').forEach(x => x.classList.toggle('active', x === b));
  });
  body.querySelector('#del')?.addEventListener('click', () => {
    data.entries = data.entries.filter(e => e.id !== entry.id);
    save(); closeSheet(); render(); toast('Gelöscht');
  });
}

function scale(per100, g) {
  const f = g / 100;
  return {
    kcal: Math.round(per100.kcal * f),
    protein_g: Math.round(per100.protein * f * 10) / 10,
    carbs_g: Math.round(per100.carbs * f * 10) / 10,
    fat_g: Math.round(per100.fat * f * 10) / 10,
  };
}

function rememberFood(food) {
  data.foods[food.id] = food;
  data.recent = [food.id, ...data.recent.filter(id => id !== food.id)].slice(0, 25);
}

/* Barcode / QR Scan */
function cameraHelp(err) {
  const name = err && (err.name || String(err));
  if (!window.isSecureContext) return 'Die Kamera geht nur über https.';
  if (!navigator.mediaDevices?.getUserMedia) return 'Dieser Browser erlaubt keinen Kamerazugriff. Öffne die App in Safari.';
  if (/NotAllowed|Permission/i.test(name)) return 'Kamerazugriff wurde abgelehnt. iPhone: Einstellungen > Apps > Safari > Kamera > "Fragen" oder "Erlauben". Dann die App neu öffnen.';
  if (/NotFound|Overconstrained/i.test(name)) return 'Keine passende Kamera gefunden.';
  if (/NotReadable|Abort/i.test(name)) return 'Die Kamera wird gerade von einer anderen App benutzt.';
  return 'Kamera konnte nicht starten (' + esc(name || 'unbekannt') + ').';
}

function openScanSheet(meal) {
  const body = openSheet({
    title: 'Barcode scannen',
    body: `
      <div id="scanner"></div>
      <p class="note" id="scan-status">Kamera wird gestartet …</p>
      <button class="btn" id="cam-start" hidden>Kamera starten</button>
      <label class="btn secondary" style="cursor:pointer">Foto vom Barcode aufnehmen<input id="scan-file" type="file" accept="image/*" capture="environment" style="display:none"></label>
      <div style="height:12px"></div>
      <form class="search" id="code-form">${ICON.scan}<input id="code" type="text" inputmode="numeric" placeholder="Barcode manuell eingeben" enterkeyhint="go"></form>`,
  });
  const status = body.querySelector('#scan-status');
  const startBtn = body.querySelector('#cam-start');
  let scanner = null, busy = false, running = false, closed = false;

  const handle = async text => {
    if (busy) return;
    const code = extractProductCode(text);
    if (!code) { status.textContent = 'QR Code enthält keinen Produktcode: ' + String(text).slice(0, 60); return; }
    busy = true; haptic();
    status.textContent = `Suche ${code} …`;
    try { if (running) scanner.pause(true); } catch {}
    try {
      const cached = Object.values(data.foods).find(f => f.barcode === code);
      const food = cached || await lookupBarcode(code);
      if (food) { openFoodSheet(food, meal); return; }
      openManualSheet(meal, { barcode: code });
    } catch (err) {
      status.textContent = err.message || 'Fehler bei der Suche';
      busy = false;
      try { if (running) scanner.resume(); } catch {}
    }
  };

  body.querySelector('#code-form').addEventListener('submit', e => {
    e.preventDefault(); handle(body.querySelector('#code').value.trim());
  });

  const getScanner = () => {
    if (scanner) return scanner;
    const F = window.Html5QrcodeSupportedFormats;
    scanner = new window.Html5Qrcode('scanner', {
      formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.QR_CODE, F.DATA_MATRIX],
      experimentalFeatures: { useBarCodeDetectorIfSupported: true },
      verbose: false,
    });
    return scanner;
  };

  // Fallback: Foto aufnehmen und daraus den Code lesen (funktioniert auf jedem iPhone)
  body.querySelector('#scan-file').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    status.textContent = 'Lese Barcode aus dem Foto …';
    try {
      if (running) { await scanner.stop(); running = false; }
      const text = await getScanner().scanFile(f, false);
      handle(text);
    } catch {
      status.textContent = 'Kein Barcode im Foto erkannt. Nimm ihn möglichst nah und scharf auf.';
    }
  });

  const start = async () => {
    if (closed) return;
    if (!window.Html5Qrcode) { return setTimeout(start, 300); }
    startBtn.hidden = true;
    status.textContent = 'Kamera wird gestartet …';
    try {
      // Erst explizit um Erlaubnis fragen, damit iOS den Dialog zeigt
      const probe = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      probe.getTracks().forEach(t => t.stop());
      if (closed) return;
      await getScanner().start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: (w, h) => ({ width: Math.floor(Math.min(w * 0.85, 320)), height: Math.floor(Math.min(h * 0.45, 180)) }) },
        text => handle(text), () => {});
      running = true;
      const v = body.querySelector('#scanner video');
      if (v) { v.setAttribute('playsinline', ''); v.muted = true; }
      status.textContent = 'Halte den Barcode oder QR Code ins Bild.';
    } catch (err) {
      console.warn(err);
      status.innerHTML = cameraHelp(err);
      startBtn.hidden = false;
    }
  };
  startBtn.onclick = start;
  start();
  closeHandlers.push(() => {
    closed = true;
    if (scanner && running) scanner.stop().catch(() => {}).finally(() => { try { scanner.clear(); } catch {} });
  });
}

/* Manuelle Eingabe */
function openManualSheet(meal, preset = {}) {
  const body = openSheet({
    title: 'Manuell',
    right: 'Hinzufügen',
    onRight: () => {
      const v = n => parseNum(body.querySelector(`[name="${n}"]`).value);
      const name = body.querySelector('[name="name"]').value.trim();
      const g = v('amount') || 100, kcal = v('kcal');
      if (!name || !(kcal >= 0) || !body.querySelector('[name="kcal"]').value) return toast('Name und Kalorien angeben');
      const f = 100 / g;
      const food = {
        id: preset.barcode ? 'own:' + preset.barcode : 'own:' + uid(), custom: true, barcode: preset.barcode || null,
        name, brand: body.querySelector('[name="brand"]').value.trim(), source: 'Eigenes Lebensmittel',
        per100: { kcal: Math.round(kcal * f), protein: v('protein') * f, carbs: v('carbs') * f, fat: v('fat') * f },
        serving: { g, label: '' },
      };
      data.entries.push({ id: uid(), date: state.day, meal, name, brand: food.brand, amount_g: g, kcal: Math.round(kcal), protein_g: v('protein'), carbs_g: v('carbs'), fat_g: v('fat'), source: 'manual', barcode: food.barcode, foodId: food.id, createdAt: Date.now() });
      rememberFood(food); save(); haptic(); closeSheet(); render(); toast(`${name} hinzugefügt`);
    },
    body: `
      ${preset.barcode ? `<p class="note">Barcode ${esc(preset.barcode)} ist noch nicht in der Datenbank. Trage die Werte von der Packung ein, dann erkennt die App das Produkt beim nächsten Scan.</p>` : ''}
      <div class="list">
        <label class="row"><div class="grow">Name</div><input name="name" type="text" placeholder="z. B. Müsli" style="max-width:60%"></label>
        <label class="row"><div class="grow">Marke</div><input name="brand" type="text" placeholder="optional" style="max-width:60%"></label>
        <label class="row"><div class="grow">Menge (g)</div><input name="amount" type="text" inputmode="decimal" value="100"></label>
      </div>
      <div class="section-title">Nährwerte für diese Menge</div>
      <div class="list">
        <label class="row"><div class="grow">Kalorien (kcal)</div><input name="kcal" type="text" inputmode="decimal" placeholder="0"></label>
        <label class="row"><div class="grow">Protein (g)</div><input name="protein" type="text" inputmode="decimal" placeholder="0"></label>
        <label class="row"><div class="grow">Kohlenhydrate (g)</div><input name="carbs" type="text" inputmode="decimal" placeholder="0"></label>
        <label class="row"><div class="grow">Fett (g)</div><input name="fat" type="text" inputmode="decimal" placeholder="0"></label>
      </div>`,
  });
}

/* KI Foto / Text (Modul aus separatem Ordner, falls vorhanden) */
async function loadAi() {
  for (const p of ['./ai/ai-capture.js', '../ai-capture/ai-capture.js']) {
    try {
      const mod = await import(p);
      // eigenes UI, ai-capture.css wird bewusst nicht geladen (setzt globale Stile)
      return mod;
    } catch {}
  }
  return null;
}

async function openAiSheet(mode, meal) {
  const mod = await loadAi();
  if (!mod) return toast('KI Erfassung ist noch nicht installiert');
  if (!localStorage.getItem('kt.anthropicKey')) return openKeySheet(() => openAiSheet(mode, meal));

  const body = openSheet({
    title: mode === 'photo' ? 'Foto erkennen' : 'KI Texteingabe',
    body: mode === 'photo'
      ? `<label class="btn" style="cursor:pointer">Foto aufnehmen<input id="file" type="file" accept="image/*" capture="environment" style="display:none"></label>
         <label class="btn secondary" style="cursor:pointer">Aus Mediathek wählen<input id="file2" type="file" accept="image/*" style="display:none"></label>
         <div id="ai-out"></div>`
      : `<div class="card" style="padding:12px"><textarea id="txt" rows="4" placeholder="z. B. 2 Scheiben Vollkornbrot mit Butter und 1 Apfel" style="width:100%;border:0;background:transparent;outline:none;font:inherit;color:var(--text);resize:none"></textarea></div>
         <button class="btn" id="go">Analysieren</button><div id="ai-out"></div>`,
  });
  const out = body.querySelector('#ai-out');
  const run = async promise => {
    out.innerHTML = '<div class="spinner"></div>';
    try { showAiResult(out, await promise, meal); }
    catch (err) { out.innerHTML = `<div class="empty">${esc(err.message || 'Analyse fehlgeschlagen')}</div>`; }
  };
  if (mode === 'photo') {
    ['#file', '#file2'].forEach(s => body.querySelector(s).addEventListener('change', e => {
      const f = e.target.files[0]; if (f) run(mod.analyzePhoto(f, { mealHint: meal }));
    }));
  } else {
    body.querySelector('#go').onclick = () => {
      const t = body.querySelector('#txt').value.trim(); if (t) run(mod.analyzeText(t, { mealHint: meal }));
    };
  }
}

function openKeySheet(onDone) {
  const body = openSheet({
    title: 'KI einrichten', right: 'Sichern',
    onRight: () => {
      const k = body.querySelector('#key').value.trim();
      if (!/^sk-ant-/.test(k)) return toast('Der Schlüssel beginnt mit sk-ant-');
      localStorage.setItem('kt.anthropicKey', k); closeSheet(); toast('Schlüssel gespeichert'); onDone && onDone();
    },
    body: `
      <p class="note" style="margin-top:8px">Für Foto und Text Erkennung nutzt die App Claude von Anthropic. Dafür brauchst du einmalig einen eigenen API Schlüssel. Kosten grob 2 bis 5 Cent pro Foto.</p>
      <div class="list">
        <a class="row" href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener" style="color:var(--blue);text-decoration:none"><div class="grow">1. Schlüssel bei Anthropic erstellen</div><span class="chev">↗</span></a>
        <div class="row"><div class="grow">2. Guthaben aufladen (z. B. 5 $) unter Billing</div></div>
        <div class="row"><div class="grow">3. Schlüssel kopieren und hier einfügen</div></div>
      </div>
      <div class="list"><label class="row"><div class="grow">API Schlüssel</div><input id="key" type="password" placeholder="sk-ant-…" autocomplete="off" style="max-width:60%"></label></div>
      <p class="note">Der Schlüssel bleibt nur auf diesem iPhone gespeichert und geht direkt an Anthropic.</p>`,
  });
}

function showAiResult(out, res, meal) {
  const items = res?.items || [];
  if (!items.length) { out.innerHTML = '<div class="empty">Nichts erkannt.</div>'; return; }
  const targetMeal = MEALS.some(m => m.id === res.meal) ? res.meal : (AI_MEAL_MAP[res.meal] || meal);
  out.innerHTML = `
    <div class="section-title">Erkannt · bitte prüfen</div>
    <div class="list">${items.map((it, i) => `
      <label class="row"><input type="checkbox" checked data-i="${i}" style="max-width:none;width:20px;height:20px;-webkit-appearance:auto;appearance:auto;accent-color:var(--blue)">
        <div class="grow"><div class="title">${esc(it.name)}</div>
        <div class="meta">${fmt(it.amount_g)} g · P ${fmt(it.protein_g)} K ${fmt(it.carbs_g)} F ${fmt(it.fat_g)}${it.confidence != null ? ' · ' + Math.round(it.confidence * 100) + ' %' : ''}</div></div>
        <span class="value">${fmt(it.kcal)}</span></label>`).join('')}
    </div>
    <button class="btn" id="ai-add">Zu ${MEALS.find(m => m.id === targetMeal).label} hinzufügen</button>`;
  out.querySelector('#ai-add').onclick = () => {
    out.querySelectorAll('input[data-i]:checked').forEach(cb => {
      const it = items[cb.dataset.i];
      data.entries.push({ id: uid(), date: state.day, meal: targetMeal, name: it.name, brand: '', amount_g: Number(it.amount_g) || 0, kcal: Math.round(it.kcal || 0), protein_g: +it.protein_g || 0, carbs_g: +it.carbs_g || 0, fat_g: +it.fat_g || 0, source: 'ai', barcode: null, foodId: null, createdAt: Date.now() });
    });
    save(); haptic(); closeSheet(); render(); toast('Hinzugefügt');
  };
}

function openWeightSheet() {
  const body = openSheet({
    title: 'Gewicht', right: 'Sichern',
    onRight: () => {
      const kg = parseNum(body.querySelector('#kg').value);
      if (!(kg > 30 && kg < 300)) return toast('Bitte Gewicht in kg eingeben');
      data.profile.weight = kg; data.profile.weightLog = logWeight(data.profile, kg);
      save(); closeSheet(); render(); toast(`Neues Tagesziel: ${fmt(targets().kcal)} kcal`);
    },
    body: `<div class="list"><label class="row"><div class="grow">Heute (kg)</div><input id="kg" type="text" inputmode="decimal" value="${String(data.profile.weight).replace('.', ',')}"></label></div>`,
  });
  body.querySelector('#kg').focus();
}

function openEditProfile() {
  const body = openSheet({
    title: 'Daten und Ziel', right: 'Sichern',
    onRight: () => {
      const p = readProfileForm(body, data.profile);
      if (!p) return;
      if (p.weight !== data.profile.weight) p.weightLog = logWeight(p, p.weight);
      data.profile = p; save(); closeSheet(); render(); toast(`Tagesziel: ${fmt(targets().kcal)} kcal`);
    },
    body: profileForm(data.profile),
  });
  wireProfileForm(body, data.profile);
}

/* ---------- Events ---------- */
document.getElementById('tabbar').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  state.tab = b.dataset.tab; window.scrollTo(0, 0); render();
});

$('#view').addEventListener('click', e => {
  const t = e.target.closest('[data-act],[data-add],[data-entry],[data-water],[data-theme],[data-quick]');
  if (!t) return;
  if (t.dataset.quick) {
    const meal = mealByTime(), q = t.dataset.quick;
    if (q === 'scan') return openScanSheet(meal);
    if (q === 'search') { openAddSheet(meal); return setTimeout(() => $('#q')?.focus(), 350); }
    return openAiSheet(q, meal);
  }
  if (t.dataset.add) return openAddSheet(t.dataset.add);
  if (t.dataset.entry) {
    const en = data.entries.find(x => x.id === t.dataset.entry);
    const food = (en.foodId && data.foods[en.foodId]) || { id: en.foodId, name: en.name, brand: en.brand, per100: en.amount_g ? { kcal: en.kcal / en.amount_g * 100, protein: en.protein_g / en.amount_g * 100, carbs: en.carbs_g / en.amount_g * 100, fat: en.fat_g / en.amount_g * 100 } : { kcal: 0, protein: 0, carbs: 0, fat: 0 } };
    return openFoodSheet(food, en.meal, en);
  }
  if (t.dataset.water) {
    const cur = data.water[state.day] || 0;
    data.water[state.day] = Math.max(0, cur + Number(t.dataset.water) * data.settings.glass);
    save(); haptic(); return render();
  }
  if (t.dataset.theme) { data.settings.theme = t.dataset.theme; save(); applyTheme(); return render(); }
  const a = t.dataset.act;
  if (a === 'prev') { state.day = shiftDay(state.day, -1); render(); }
  else if (a === 'next') { state.day = shiftDay(state.day, 1); render(); }
  else if (a === 'weigh') openWeightSheet();
  else if (a === 'edit-profile') openEditProfile();
  else if (a === 'export') {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob); link.download = `kalorien-backup-${todayKey()}.json`; link.click();
  } else if (a === 'reset') {
    if (confirm('Wirklich alle Daten löschen?')) { data = defaultData(); save(); applyTheme(); state.tab = 'today'; render(); }
  }
});

$('#view').addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.split) {
    data.profile.split = { ...DEFAULT_SPLIT, ...data.profile.split, [t.dataset.split]: Math.max(0, parseNum(t.value)) };
    save();
  } else if (t.dataset.act === 'glass') { data.settings.glass = Number(t.value); save(); }
  else if (t.dataset.act === 'apikey') { localStorage.setItem('kt.anthropicKey', t.value.trim()); toast('Schlüssel gespeichert'); }
  else if (t.dataset.act === 'import' && t.files[0]) {
    t.files[0].text().then(txt => {
      const d = JSON.parse(txt);
      if (!d || !Array.isArray(d.entries)) throw new Error();
      data = { ...defaultData(), ...d }; save(); applyTheme(); render(); toast('Backup importiert');
    }).catch(() => toast('Ungültige Backup Datei'));
  }
});

// Tageswechsel, wenn die App über Mitternacht offen bleibt
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.tab === 'today') render();
});

applyTheme();
render();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Für Tests / andere Module
window.KT = { data: () => data, addEntries: (items, meal) => showAiResult(document.createElement('div'), { items, meal }, meal) };
