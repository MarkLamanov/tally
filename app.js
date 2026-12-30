'use strict';

/* ---------- Saved data ----------
   Everything lives in one object, stored on this device:
   {
     goals: { cal, protein } or null,
     foods: [{ id, name, serving, cal, protein }],
     log:   { "2026-12-30": [{ id, foodId, name, serving, cal, protein, qty }] },
     creatine: { on: true, taken: ["2026-12-30"] },
     lastBackup: "2026-12-30" or null
   }
   Log entries keep their own copy of the numbers, so editing a saved food
   never changes past days. */

// Don't rename this: it's where existing logs are stored.
const STORE_KEY = 'food-log-data';
const $ = (id) => document.getElementById(id);

let data = load();
let currentDay = dayKey(new Date());
let viewedDay = currentDay;
let tab = 'today';

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Turns anything (saved data or a backup file) into a safe, complete object.
// Throws if it isn't Tally data at all.
function clean(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.foods) || !raw.log || typeof raw.log !== 'object') {
    throw new Error('Not Tally data');
  }
  const amount = (n) => (Number.isFinite(n) && n >= 0 ? n : 0);
  const item = (x) => ({
    id: String(x.id || newId()),
    name: String(x.name || 'Unnamed'),
    serving: String(x.serving || ''),
    cal: amount(x.cal),
    protein: amount(x.protein),
  });
  const log = {};
  for (const [day, entries] of Object.entries(raw.log)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Array.isArray(entries)) continue;
    log[day] = entries.filter(Boolean).map((e) => ({
      ...item(e),
      foodId: e.foodId ? String(e.foodId) : null,
      qty: amount(e.qty) || 1,
    }));
  }
  const g = raw.goals;
  return {
    goals: g && g.cal > 0 && g.protein > 0 ? { cal: Number(g.cal), protein: Number(g.protein) } : null,
    foods: raw.foods.filter(Boolean).map(item),
    log,
    // Older data has no creatine part, so it starts switched on and empty.
    creatine: {
      on: raw.creatine?.on !== false,
      taken: Array.isArray(raw.creatine?.taken)
        ? raw.creatine.taken.filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day)) : [],
    },
    lastBackup: typeof raw.lastBackup === 'string' ? raw.lastBackup : null,
  };
}

function load() {
  const saved = localStorage.getItem(STORE_KEY);
  if (saved) {
    try {
      return clean(JSON.parse(saved));
    } catch {
      // Keep the unreadable copy instead of overwriting it.
      localStorage.setItem(STORE_KEY + '-unreadable', saved);
    }
  }
  return { goals: null, foods: [], log: {}, creatine: { on: true, taken: [] }, lastBackup: null };
}

// Makes a change, saves it and redraws. If saving fails, the change is undone.
function change(fn, message, canUndo = true) {
  const before = JSON.stringify(data);
  fn();
  if (!save()) {
    data = JSON.parse(before);
    render();
    toast("Couldn't save. This device may be out of storage.");
    return false;
  }
  render();
  $('toast').hidden = true; // an older Undo would also undo this change
  if (message) {
    toast(message, canUndo && 'Undo', () => {
      data = JSON.parse(before);
      save();
      render();
    });
  }
  return true;
}

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

/* ---------- Dates and numbers ---------- */

function dayKey(date) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}
function dayDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function shiftDay(key, days) {
  const date = dayDate(key);
  date.setDate(date.getDate() + days);
  return dayKey(date);
}
function dayName(key) {
  if (key === currentDay) return 'Today';
  if (key === shiftDay(currentDay, -1)) return 'Yesterday';
  return dayDate(key).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

// Accepts "12.5" and "12,5". Returns NaN for anything else.
function readNumber(input) {
  const text = input.value.trim().replace(',', '.');
  return /^(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
}
const showCal = (n) => Math.round(n).toLocaleString();
const showGrams = (n) => (Math.round(n * 10) / 10).toLocaleString();
const facts = (x, qty = 1) => `${showCal(x.cal * qty)} cal, ${showGrams(x.protein * qty)} g protein`;

// Leaves out whichever number is 0, so quick entries stay short.
function entryFacts({ cal, protein, qty }) {
  if (!protein) return `${showCal(cal * qty)} cal`;
  if (!cal) return `${showGrams(protein * qty)} g protein`;
  return facts({ cal, protein }, qty);
}

/* ---------- Drawing the screens ---------- */

// Text is always added as plain text, never as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function render() {
  for (const name of ['today', 'foods', 'settings']) $('screen-' + name).hidden = name !== tab;
  for (const button of document.querySelectorAll('nav button')) {
    if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  renderToday();
  renderFoods();
  $('creatine-on').checked = data.creatine.on;
  $('last-backup').textContent = data.lastBackup
    ? `Last backup: ${dayDate(data.lastBackup).toLocaleDateString()}`
    : 'No backup saved yet.';
}

// One arc per goal. The numbers are also written out beside the rings.
function rings(protein, cal) {
  const ring = (kind, radius, eaten, goal) => {
    const percent = goal ? Math.min(100, (eaten / goal) * 100) : 0;
    const circle = `cx="66" cy="66" r="${radius}" pathLength="100"`;
    return `<circle class="track" ${circle}/>`
      + (percent > 0 ? `<circle class="${kind}" ${circle} stroke-dasharray="${percent} 100"/>` : '');
  };
  const box = el('div');
  box.innerHTML = `<svg class="rings" viewBox="0 0 132 132" aria-hidden="true">${
    ring('protein', 59, protein, data.goals?.protein)}${ring('calories', 43, cal, data.goals?.cal)}</svg>`;
  return box;
}

function stat(kind, label, eaten, goal, show, unit) {
  const left = goal ? goal - eaten : eaten;
  const over = left < 0 && show(Math.abs(left)) !== '0';
  const box = el('div', { className: 'stat ' + kind },
    el('strong', { textContent: show(Math.abs(left)) }),
    el('div', { className: 'name', textContent: `${label} ${!goal ? 'eaten' : over ? 'over goal' : 'left'}` }));
  if (goal) box.append(el('div', { className: 'hint', textContent: `${show(eaten)} of ${show(goal)}${unit}` }));
  return box;
}

function renderToday() {
  const entries = data.log[viewedDay] || [];
  const sum = (key) => entries.reduce((total, e) => total + e[key] * e.qty, 0);

  $('day-title').textContent = dayName(viewedDay);
  $('next-day').disabled = viewedDay >= currentDay;
  $('totals').replaceChildren(
    rings(sum('protein'), sum('cal')),
    el('div', { className: 'stats' },
      stat('protein', 'g protein', sum('protein'), data.goals?.protein, showGrams, ' g'),
      stat('calories', 'calories', sum('cal'), data.goals?.cal, showCal, '')),
  );
  $('go-goals').hidden = Boolean(data.goals);

  const taken = data.creatine.taken.includes(viewedDay);
  const isToday = viewedDay === currentDay;
  $('creatine').hidden = !data.creatine.on;
  $('creatine').setAttribute('aria-pressed', taken);
  $('creatine-title').textContent = taken ? 'Creatine taken' : isToday ? 'Take your creatine' : 'Creatine not marked';
  $('creatine-hint').textContent = taken ? 'Tap to unmark' : isToday ? "Tap when you've had it" : 'Tap if you had it that day';

  const quick = mostUsedFoods().slice(0, 6);
  $('quick-list').hidden = quick.length === 0;
  $('quick-list').replaceChildren(...quick.map((food) =>
    el('button', { textContent: food.name, onclick: () => logFood(food) })));

  $('entry-list').hidden = entries.length === 0;
  $('entry-empty').hidden = entries.length > 0;
  $('entry-list').replaceChildren(...entries.map((entry) => {
    const count = entry.qty === 1 ? '' : ` × ${entry.qty.toLocaleString()}`;
    return el('li', {}, el('button', { className: 'item', onclick: () => openSheet('entry', entry) },
      el('b', { textContent: entry.name + count }),
      el('span', { className: 'hint', textContent: entryFacts(entry) })));
  }));
}

function renderFoods() {
  const query = $('food-search').value.trim().toLowerCase();
  const foods = data.foods
    .filter((f) => f.name.toLowerCase().includes(query))
    .sort((a, b) => a.name.localeCompare(b.name));

  $('adding-to').textContent = `Tap + to add a serving to ${dayName(viewedDay).replace('Today', 'today').replace('Yesterday', 'yesterday')}. Tap a name to edit it.`;
  $('adding-to').hidden = data.foods.length === 0;
  $('food-search').hidden = data.foods.length === 0;
  $('food-list').hidden = foods.length === 0;
  $('food-empty').hidden = foods.length > 0;
  $('food-empty').textContent = data.foods.length
    ? 'No foods match your search.'
    : 'Save the foods you eat often, then add them with one tap.';
  $('food-list').replaceChildren(...foods.map((food) => {
    const add = el('button', { className: 'round', textContent: '+', onclick: () => logFood(food) });
    add.setAttribute('aria-label', `Add ${food.name}`);
    return el('li', {},
      el('button', { className: 'item', onclick: () => openSheet('food', food) },
        el('b', { textContent: food.name }),
        el('span', { className: 'hint', textContent: (food.serving ? food.serving + ': ' : '') + facts(food) })),
      add);
  }));
}

// Foods logged most in the last 30 days come first.
function mostUsedFoods() {
  const since = shiftDay(currentDay, -30);
  const uses = {};
  for (const [day, entries] of Object.entries(data.log)) {
    if (day < since) continue;
    for (const e of entries) if (e.foodId) uses[e.foodId] = (uses[e.foodId] || 0) + 1;
  }
  return [...data.foods].sort((a, b) =>
    (uses[b.id] || 0) - (uses[a.id] || 0) || a.name.localeCompare(b.name));
}

/* ---------- Logging and editing ---------- */

function logFood(food) {
  refreshDay();
  change(() => {
    const entries = (data.log[viewedDay] ||= []);
    // The same food again adds a serving instead of a second row.
    const same = entries.find((e) => e.foodId === food.id && e.name === food.name
      && e.serving === food.serving && e.cal === food.cal && e.protein === food.protein);
    if (same) same.qty += 1;
    else entries.push({ ...food, id: newId(), foodId: food.id, qty: 1 });
  }, `Added ${food.name}`);
}

// Logs only calories or only protein, with no name needed.
// kind is 'cal' or 'protein'.
function logQuick(kind) {
  refreshDay();
  const input = $('quick-' + kind);
  const isCal = kind === 'cal';
  const amount = readNumber(input);
  if (!(amount > 0)) {
    $('quick-error').textContent = `Enter the ${isCal ? 'calories' : 'protein'} as a number above 0.`;
    input.focus();
    return;
  }
  const saved = change(() => {
    (data.log[viewedDay] ||= []).push({
      id: newId(), foodId: null, name: isCal ? 'Quick calories' : 'Quick protein', serving: '',
      cal: 0, protein: 0, [kind]: amount, qty: 1,
    });
  }, isCal ? `Added ${showCal(amount)} calories` : `Added ${showGrams(amount)} g protein`);
  if (!saved) return;
  input.value = '';
  $('quick-error').textContent = '';
  input.blur(); // closes the phone keyboard
}

// Marks creatine as taken, or not taken, on the day being viewed.
function toggleCreatine() {
  refreshDay();
  const day = viewedDay;
  const { taken } = data.creatine;
  change(() => {
    data.creatine.taken = taken.includes(day) ? taken.filter((d) => d !== day) : [...taken, day];
  });
}

let editing = null; // { kind: 'food' | 'entry', id: null when new, day }

function openSheet(kind, item) {
  if (!item) refreshDay();
  editing = { kind, id: item ? item.id : null, day: viewedDay };
  const isEntry = kind === 'entry';
  $('sheet-title').textContent = item ? (isEntry ? 'Edit entry' : 'Edit food') : (isEntry ? 'Add to log' : 'New food');
  $('sheet-submit').textContent = item ? 'Save changes' : (isEntry ? 'Add' : 'Save food');
  $('f-name').value = item ? item.name : '';
  $('f-serving').value = item ? item.serving : '';
  $('f-cal').value = item ? item.cal : '';
  $('f-protein').value = item ? item.protein : '';
  $('f-qty').value = isEntry && item ? item.qty : 1;
  $('f-save').checked = false;
  $('row-serving').hidden = isEntry;
  $('row-qty').hidden = !isEntry;
  $('row-save').hidden = !isEntry || Boolean(item);
  $('sheet-delete').hidden = !item;
  $('sheet-error').textContent = '';
  $('sheet').showModal();
}

function submitSheet(event) {
  event.preventDefault();
  const { kind, id, day } = editing;
  const isEntry = kind === 'entry';
  const name = $('f-name').value.trim();
  const cal = readNumber($('f-cal'));
  const protein = readNumber($('f-protein'));
  const qty = isEntry ? readNumber($('f-qty')) : 1;

  const fail = (message, field) => { $('sheet-error').textContent = message; $(field).focus(); };
  if (!name) return fail('Enter a name.', 'f-name');
  if (Number.isNaN(cal)) return fail('Enter the calories as a number, such as 250.', 'f-cal');
  if (Number.isNaN(protein)) return fail('Enter the protein as a number, such as 20. Use 0 if there is none.', 'f-protein');
  if (!(qty > 0)) return fail('Enter how many servings, such as 1 or 0.5.', 'f-qty');

  const values = { name, cal, protein, serving: $('f-serving').value.trim() };
  const saved = change(() => {
    if (id) {
      const list = isEntry ? data.log[day] : data.foods;
      Object.assign(list.find((x) => x.id === id), values, isEntry ? { qty } : {});
      return;
    }
    const food = { id: newId(), ...values };
    if (!isEntry || $('f-save').checked) data.foods.push(food);
    if (isEntry) {
      const foodId = $('f-save').checked ? food.id : null;
      (data.log[day] ||= []).push({ ...food, id: newId(), foodId, qty });
    }
  }, id ? 'Changes saved' : isEntry ? `Added ${name}` : `Saved ${name}`);
  if (saved) $('sheet').close();
  else $('sheet-error').textContent = "Couldn't save. This device may be out of storage.";
}

function deleteFromSheet() {
  const { kind, id, day } = editing;
  $('sheet').close();
  change(() => {
    if (kind === 'food') data.foods = data.foods.filter((f) => f.id !== id);
    else data.log[day] = data.log[day].filter((e) => e.id !== id);
  }, 'Deleted');
}

function stepQty(amount) {
  const now = readNumber($('f-qty')) || 0;
  $('f-qty').value = Math.max(0.5, now + amount);
}

/* ---------- Settings ---------- */

function fillGoals() {
  $('goal-cal').value = data.goals ? data.goals.cal : '';
  $('goal-protein').value = data.goals ? data.goals.protein : '';
  $('goals-error').textContent = '';
}

function saveGoals(event) {
  event.preventDefault();
  const cal = readNumber($('goal-cal'));
  const protein = readNumber($('goal-protein'));
  if (!(cal > 0) || !(protein > 0)) {
    $('goals-error').textContent = 'Enter both goals as numbers above 0.';
    return;
  }
  $('goals-error').textContent = '';
  document.activeElement?.blur();
  change(() => { data.goals = { cal, protein }; }, 'Goals saved', false);
}

async function backup() {
  const today = dayKey(new Date());
  const name = `tally-backup-${today}.json`;
  const file = new File([JSON.stringify({ ...data, lastBackup: today }, null, 2)], name, { type: 'application/json' });
  const isPhone = matchMedia('(pointer: coarse)').matches;
  if (isPhone && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] }); // iPhone: choose "Save to Files"
    } catch (error) {
      if (error.name !== 'AbortError') toast("Couldn't save the backup. Try again.");
      return;
    }
  } else {
    const url = URL.createObjectURL(file);
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  change(() => { data.lastBackup = dayKey(new Date()); }, 'Backup created', false);
}

async function restore(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  let restored;
  try {
    restored = clean(JSON.parse(await file.text()));
  } catch {
    toast("That file isn't a Tally backup.");
    return;
  }
  const days = Object.values(restored.log).filter((entries) => entries.length).length;
  if (!confirm(`Replace everything in the app with this backup? It has ${restored.foods.length} saved foods and ${days} logged days.`)) return;
  change(() => { data = restored; }, 'Backup restored');
  fillGoals();
}

/* ---------- Messages ---------- */

let toastTimer;
function toast(message, action, onAction) {
  clearTimeout(toastTimer);
  $('toast-text').textContent = message;
  $('toast-action').hidden = !action;
  $('toast-action').textContent = action || '';
  $('toast-action').onclick = () => { $('toast').hidden = true; onAction(); fillGoals(); };
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}

/* ---------- Starting up ---------- */

// If midnight passed while the app was open, move on to the new day.
function refreshDay() {
  const now = dayKey(new Date());
  if (now === currentDay) return;
  if (viewedDay === currentDay) viewedDay = now;
  currentDay = now;
  render();
}

function showTab(name) {
  tab = name;
  if (name === 'settings') fillGoals();
  render();
  scrollTo(0, 0);
}

for (const button of document.querySelectorAll('nav button')) button.onclick = () => showTab(button.dataset.tab);
$('prev-day').onclick = () => { viewedDay = shiftDay(viewedDay, -1); render(); };
$('next-day').onclick = () => { if (viewedDay < currentDay) viewedDay = shiftDay(viewedDay, 1); render(); };
$('go-goals').onclick = () => { showTab('settings'); $('goal-cal').focus(); };
$('add-entry').onclick = () => openSheet('entry');
for (const kind of ['cal', 'protein']) {
  $(`quick-${kind}-form`).onsubmit = (event) => { event.preventDefault(); logQuick(kind); };
  $('quick-' + kind).oninput = () => { $('quick-error').textContent = ''; };
}
$('creatine').onclick = toggleCreatine;
$('creatine-on').onchange = (event) => {
  const on = event.target.checked;
  change(() => { data.creatine.on = on; }, on ? 'Creatine reminder on' : 'Creatine reminder off', false);
};
$('new-food').onclick = () => openSheet('food');
$('food-search').oninput = renderFoods;
$('sheet-form').onsubmit = submitSheet;
$('sheet-cancel').onclick = () => $('sheet').close();
$('sheet-delete').onclick = deleteFromSheet;
$('qty-minus').onclick = () => stepQty(-0.5);
$('qty-plus').onclick = () => stepQty(0.5);
$('goals-form').onsubmit = saveGoals;
$('backup').onclick = backup;
$('restore').onclick = () => $('restore-file').click();
$('restore-file').onchange = restore;

document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshDay(); });
setInterval(refreshDay, 60000);

render();
navigator.storage?.persist?.(); // ask the device not to clear our data

// Offline support. Skipped on the PC preview (unless the address has ?offline)
// so code changes show up straight away.
const isPreview = ['localhost', '127.0.0.1'].includes(location.hostname);
if ('serviceWorker' in navigator && (!isPreview || location.search.includes('offline'))) {
  const isUpdate = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (isUpdate) toast('A new version is ready.', 'Reload', () => location.reload());
  });
  navigator.serviceWorker.register('sw.js').then((registration) => {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) registration.update().catch(() => {});
    });
  }).catch(() => {});
}
