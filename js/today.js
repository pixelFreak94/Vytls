// today.js — the Today room: the day as a lifeline (manual §16.9, §28.5, §28.8; DEV_PLAN §2, §4).
// renderToday(body) is idempotent: it rebuilds the body every time. Sheets live on document.body,
// so a re-render never closes one that is open. Thresholds are read from settings on every render.

import * as store from './store.js';
import { openCounter, resumeIfRunning, clearUnfinished } from './kicks.js';
import { onCountEnded } from './alerts.js';

const HOUR = 3600000;
const TEST_AFTER = 2 * HOUR;               // sugar test: meal finished + 2 hours (DEV_PLAN §2)
const TYPO_LOW = 40, TYPO_HIGH = 400;      // typo guard (DEV_PLAN §2)
const MAX_TIMER = 2 ** 31 - 1;

const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (v === true) n.setAttribute(k, '');
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  n.append(...kids);
  return n;
};

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const cssNum = (name) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;

/** A clock time on a day key as a timestamp. Times before dayStartHour belong to the next calendar date (DECISIONS 17). */
function stampFor(key, time) {
  const [y, m, d] = key.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const dt = new Date(y, m - 1, d, h, mi, 0, 0);
  if (h < store.get().settings.dayStartHour) dt.setDate(dt.getDate() + 1);
  return dt.getTime();
}

// ---- the day as a list of nodes ----------------------------------------

/** Sugar state against her set target (strictly above = flagged). */
function sugarFlag(kind, value) {
  const t = store.get().settings.targets;
  return value > (kind === 'fasting' ? t.fasting : t.afterMeal) ? 'above' : 'settled';
}

function buildNodes(day, now, past) {
  const nodes = [];
  const f = day.fasting;
  nodes.push({ id: 'fasting', kind: 'fasting', done: f?.value != null, rec: f });
  for (const meal of store.MEALS) {
    const m = day.meals[meal];
    const testAt = m.finishedAt ? m.finishedAt + TEST_AFTER : null;
    nodes.push({ id: `${meal}-meal`, kind: 'meal', meal, done: !!m.finishedAt, rec: m });
    nodes.push({ id: `${meal}-kicks`, kind: 'kicks', meal, done: !!m.kicks?.endedAt, rec: m.kicks, past });
    nodes.push({
      id: `${meal}-sugar`, kind: 'sugar', meal, done: m.sugar?.value != null, rec: m.sugar,
      testAt, due: !past && m.sugar?.value == null && testAt != null && now >= testAt,
    });
  }
  return nodes;
}

// a count ended early below the goal is incomplete and not counted (DEV_PLAN §5)
const countLogged = (nodes) => nodes.filter((n) => n.kind !== 'meal' && n.done && n.rec?.outcome !== 'ended-early').length;

/** A meal's snacks as nodes, in time order. Not one of the 7; the ball never rests on one. */
function snackNodes(m, meal) {
  return store.snacksOf(m).map((x) => ({ id: `${meal}-snack-${x.at}`, kind: 'snack', meal, done: true, rec: x }));
}

/** "Milk tea, Cake rusk, 2 small" */
const snackWhat = (x) => (x.foods ?? []).map(store.foodName).filter(Boolean).join(', ');

// ---- pieces ------------------------------------------------------------

function chip(cls, ...kids) { return el('span', { class: `chip ${cls}` }, ...kids); }

function valueChip(n) {
  if (!n.done) return chip('chip--dash', '–');
  if (n.kind === 'sugar' || n.kind === 'fasting') {
    const v = n.rec.value;
    if (sugarFlag(n.kind, v) === 'above') {
      return chip('chip--above', el('span', { class: 'chip-mark', 'aria-hidden': 'true', text: '▲' }), `${v} above`);
    }
    return chip('chip--settled', el('span', { class: 'chip-mark', 'aria-hidden': 'true', text: '✓' }), String(v));
  }
  if (n.kind === 'kicks') {
    const taps = store.kickCount(n.rec);
    if (n.rec.outcome === 'window-expired') return chip('chip--passed', `${taps} of ${store.get().settings.kicks.goal}`);
    if (n.rec.outcome === 'ended-early') return chip('chip--dash', `${taps} · incomplete`);
    return chip('chip--settled', el('span', { class: 'chip-mark', 'aria-hidden': 'true', text: '✓' }), String(taps));
  }
  return chip('chip--settled', el('span', { class: 'chip-mark', 'aria-hidden': 'true', text: '✓' }));
}

function labelFor(n) {
  if (n.kind === 'fasting') return n.done ? hhmm(n.rec.at) : 'not logged';
  if (n.kind === 'snack') return [hhmm(n.rec.at), snackWhat(n.rec)].filter(Boolean).join(' · ');
  if (n.kind === 'meal') {
    const what = store.mealText(n.rec);
    return (n.done ? `finished ${hhmm(n.rec.finishedAt)}` : 'not logged') + (what ? ` · ${what}` : '');
  }
  if (n.kind === 'kicks') {
    const k = n.rec;
    if (k?.startedAt && !k.endedAt) return `${k.leftAt ? 'still counting' : 'counting'} · ${k.taps.length} of ${store.get().settings.kicks.goal}`;
    if (!n.done) return 'not logged';
    if (k.outcome === 'ended-early') return `unfinished · tap to ${n.past ? 'add it later' : 'count again'}`;
    const late = k.late ? ' · added later' : '';
    if (k.outcome === 'window-expired') return `window passed${late}`;
    return `${store.kickCount(k)} in ${Math.max(1, Math.round((k.endedAt - k.startedAt) / 60000))} min${late}`;
  }
  if (n.done) return hhmm(n.rec.at);
  if (n.testAt) return `${n.due ? 'due now · ' : ''}test at ${hhmm(n.testAt)}`;
  return 'not logged';
}

const TITLES = { fasting: 'sugar', meal: 'meal', kicks: 'movements', sugar: 'sugar', snack: 'snack' };

// ---- which day is shown ----------------------------------------------------
// Today by default. Past days can be opened to fill in what was missed; readings and counts
// already logged on a past day are locked (owner's call). Meals and snacks stay editable on any day (0.8.0).
let viewKey = null;
const shownKey = () => viewKey ?? store.todayKey();
/** Show a given day on Today (History's day tap uses this). */
export function setViewDay(key) { viewKey = key && key < store.todayKey() ? key : null; }
const isPast = () => shownKey() < store.todayKey();

function shortDate(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).toLowerCase();
}

const ordinal = (n) => {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] ?? 'th'}`;
};

/** "12th of Nov/26": the day leads, the rest supports it (owner, 0.4.0). */
function dateLine(key) {
  const [y, m, d] = key.split('-').map(Number);
  const mon = new Date(y, m - 1, d).toLocaleDateString('en-GB', { month: 'short' });
  return el('span', { class: 'day-date' },
    el('span', { class: 'day-date-n', text: ordinal(d) }),
    el('span', { class: 'day-date-rest', text: ` of ${mon}/${String(y).slice(2)}` }));
}

function dayStepper(logged) {
  const key = shownKey();
  const today = store.todayKey();
  const pos = store.dayPosition(key);
  const first = store.get().settings.startDate;
  const step = (dir) => {
    const next = store.addDays(key, dir);
    viewKey = next >= today ? null : next;
    if (bodyRef) renderToday(bodyRef);
  };
  const btn = (dir, label, glyph, disabled) => {
    const b = el('button', { class: 'btn-icon day-step', type: 'button', 'aria-label': label, disabled }, glyph);
    b.addEventListener('click', () => step(dir));
    return b;
  };
  // the date and its small lines sit together as one group, in heading ink
  const sub = `${logged} of 7 logged`;
  return el('div', { class: 'day-stepper reveal-item' },
    btn(-1, 'previous day', '‹', key <= first),
    el('div', { class: 'day-name', 'aria-live': 'polite' }, dateLine(key), el('p', { class: 'label label--legible day-sub', text: sub })),
    btn(1, 'next day', '›', key >= today));
}

function nodeRow(n, state) {
  const dot = el('span', { class: 'node-dot', 'aria-hidden': 'true' });
  if (state.docked) dot.append(el('span', { class: 'ball' }));
  const inner = [
    el('span', { class: 'node-text' },
      el('span', { class: 'item-title', text: TITLES[n.kind] }),
      el('span', { class: 'label label--legible', text: labelFor(n) })),
    valueChip(n),
  ];
  const locked = isPast() && n.done && !editableAnyDay(n);   // past readings are kept as logged
  const tappable = canTap(n, shownKey());
  const hit = tappable
    ? el('button', { class: 'node-hit', type: 'button', 'data-node': n.id }, ...inner)
    : el('div', { class: 'node-hit', 'data-node': n.id }, ...inner);
  const flag = n.done && (n.kind === 'sugar' || n.kind === 'fasting') ? sugarFlag(n.kind, n.rec.value) : null;
  const li = el('li', {
    class: 'node reveal-item',
    'data-kind': n.kind,
    'data-state': n.done ? 'done' : n.due ? 'due' : 'open',
    ...(locked ? { 'data-locked': '' } : {}),
    ...(n.kind === 'kicks' && n.rec?.outcome === 'window-expired' ? { 'data-flag': 'passed' } : {}),
    ...(n.kind === 'kicks' && n.rec?.outcome === 'ended-early' ? { 'data-flag': 'incomplete' } : {}),
    ...(flag ? { 'data-flag': flag } : {}),
  }, dot, hit);
  if (tappable) hit.addEventListener('click', () => openFor(n, shownKey()));
  return li;
}

/** Whether a step can be opened. Past entries are kept once logged (DECISIONS 32). Movements are
 *  counted live, so only today: an open step, a running count, or an unfinished one (counted again). */
const running = (k) => !!(k?.startedAt && !k.endedAt);
const editableAnyDay = (n) => n.kind === 'meal' || n.kind === 'snack';

function canTap(n, key) {
  const past = key < store.todayKey();
  if (editableAnyDay(n)) return true;   // a wrong dish or time can be fixed on any day (owner, 0.8.0)
  if (n.kind === 'kicks') {
    // past days: a count can be added later by hand, and a late one fixed (owner, 0.8.1; DECISIONS 59)
    if (past) return !running(n.rec) && (!n.done || n.rec?.outcome === 'ended-early' || !!n.rec?.late);
    return !n.done || n.rec?.outcome === 'ended-early';
  }
  return !(past && n.done);
}

// ---- render ------------------------------------------------------------

let bodyRef = null;
let dueTimer = null;
let lastBall = { key: null, y: null };

export function renderToday(body) {
  bodyRef = body;
  clearTimeout(dueTimer);
  const now = Date.now();
  if (viewKey && viewKey >= store.todayKey()) viewKey = null;   // the day rolled over
  const day = store.getDay(shownKey());
  const nodes = buildNodes(day, now, isPast());
  const logged = countLogged(nodes);
  const complete = logged === 7;
  const dock = complete ? null : nodes.find((n) => !n.done);
  const hadLifeline = !!body.querySelector('.lifeline');

  // rows in order, so the lit part of the spine can be worked out by index
  const rows = [];   // { li, hasDot, nodeId }
  // tier 1: the four parts of the day are headings; their steps sit under them
  const head = (text, lead) => ({ li: el('li', { class: `node-head reveal-item${lead ? ' is-lead' : ''}` }, el('h2', { class: 'group-title', text })), nodeId: null, hasDot: false });
  rows.push(head('fasting', true));
  rows.push({ li: nodeRow(nodes[0], { docked: dock === nodes[0] }), nodeId: nodes[0].id, hasDot: true });
  store.MEALS.forEach((meal, i) => {
    rows.push(head(meal));
    const [mealN, kicksN, sugarN] = nodes.slice(1 + i * 3, 4 + i * 3);
    const testAt = sugarN.rec?.at ?? Infinity;
    const snacks = snackNodes(day.meals[meal], meal);
    const step = (n) => rows.push({ li: nodeRow(n, { docked: dock === n }), nodeId: n.id, hasDot: true });
    step(mealN); step(kicksN);
    snacks.filter((x) => x.rec.at <= testAt).forEach(step);
    step(sugarN);
    snacks.filter((x) => x.rec.at > testAt).forEach(step);
    // a snack can be added in any meal's part of the day, whether or not the meal was logged (owner, 0.7.2)
    if (store.canLog()) {
      const add = el('button', { class: 'snack-add', type: 'button', 'data-node': `${meal}-snack-add`, text: '+ add snack' });
      add.addEventListener('click', () => openSnackSheet({ id: `${meal}-snack-add`, kind: 'snack', meal, done: false, rec: null }, shownKey()));
      rows.push({ li: el('li', { class: 'node-add reveal-item' }, add), nodeId: null, hasDot: false });
    }
  });
  const closeDot = el('span', { class: 'node-dot is-mark', 'aria-hidden': 'true' });
  if (complete) closeDot.append(el('span', { class: 'ball' }));
  const closeLi = el('li', { class: 'node-close reveal-item' }, closeDot);
  if (complete) closeLi.append(el('p', { class: 'close-line body', text: 'rest.' }));
  // the moment the seventh entry lands, a soft glow opens on the day's last node (owner, 0.6.2)
  if (complete && hadLifeline && lastBall.key && lastBall.key !== 'rest') closeLi.classList.add('is-arriving');
  rows.push({ li: closeLi, nodeId: 'rest', hasDot: true });

  const dockIndex = complete ? rows.length - 1 : rows.findIndex((r) => r.nodeId === dock.id);
  rows.forEach((r, i) => {
    if (r.hasDot) {
      if (i <= dockIndex) r.li.classList.add('lit-top');
      if (i < dockIndex) r.li.classList.add('lit-bot');
    } else if (i < dockIndex) {
      r.li.classList.add('lit-top', 'lit-bot');
    }
  });
  rows[1].li.classList.add('is-first');


  const list = el('ol', { class: 'lifeline' }, ...rows.map((r) => r.li));
  // a gentle nudge when the last backup is over 7 days old (DEV_PLAN §8); the one plz (manual §28.11)
  const last = store.get().settings.lastBackupAt;
  const hasData = Object.keys(store.get().days).length > 0;
  const nudge = hasData && !store.isTestDevice() && (!last || now - last > 7 * 24 * HOUR)
    ? el('button', { class: 'backup-nudge reveal-item', type: 'button', text: 'back up your data, plz' })
    : null;
  nudge?.addEventListener('click', () => document.querySelector('#nav [data-go="report"]')?.click());
  body.replaceChildren(el('div', { class: 'today' }, dayStepper(logged), ...(nudge ? [nudge] : []), list));

  // the "due now" state changes with the clock, so wake up when the next test time passes
  const next = nodes.filter((n) => n.testAt && !n.done && n.testAt > now).map((n) => n.testAt).sort((a, b) => a - b)[0];
  if (next) {
    dueTimer = setTimeout(() => { if (bodyRef?.isConnected) renderToday(bodyRef); }, Math.min(next - now + 500, MAX_TIMER));
  }

  const key = complete ? 'rest' : dock.id;
  requestAnimationFrame(() => requestAnimationFrame(() => settle(list, key, hadLifeline)));
}

// After layout (the room may have been hidden while rendering): hop the ball, then place the docked node on the focus line.
function settle(list, key, animate) {
  const scroller = list.closest('.scroller');
  if (!list.isConnected || !scroller || !scroller.clientHeight) return;
  const ball = list.querySelector('.ball');
  if (!ball) return;
  const lr = list.getBoundingClientRect();
  const br = ball.getBoundingClientRect();
  const y = br.top + br.height / 2 - lr.top;

  if (animate && lastBall.key && lastBall.key !== key && lastBall.y != null && !reduced()) {
    ball.style.setProperty('--hop-dy', `${lastBall.y - y}px`);
    ball.classList.add('is-hopping');
    ball.addEventListener('animationend', () => ball.classList.remove('is-hopping'), { once: true });
  }
  lastBall = { key, y };

  const sr = scroller.getBoundingClientRect();
  const top = lr.top - sr.top + scroller.scrollTop + y - cssNum('--focus-line') * scroller.clientHeight;
  scroller.scrollTo({ top: Math.max(0, top), behavior: animate && !reduced() ? 'smooth' : 'auto' });
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && bodyRef?.isConnected && bodyRef.closest('.room')?.hidden === false) renderToday(bodyRef);
});

// ---- sheets (manual §16.7, §16.12) -----------------------------------------

let openSheetEl = null;

/** Fade a sheet's veil out, then remove it (manual §13.4: close waits for the fade).
 *  It stops taking touches and stops counting as an open dialog at once. */
export function fadeOut(node) {
  node.inert = true;
  node.querySelectorAll('[role="dialog"]').forEach((d) => d.removeAttribute('role'));
  node.classList.add('is-closing');
  const gone = () => node.remove();
  node.addEventListener('animationend', gone, { once: true });
  const ms = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--d-sheet')) || 0;
  setTimeout(gone, ms + 100);   // in case the animation never runs
}

function closeSheet(returnTo) {
  if (!openSheetEl) return;
  const { back } = openSheetEl;
  openSheetEl.cleanup();
  fadeOut(openSheetEl.veil);
  openSheetEl = null;
  if (back) { back(); return; }   // a step opened from History's day card returns to the card
  if (typeof returnTo === 'function') returnTo = returnTo();
  const target = returnTo instanceof Element ? returnTo : returnTo && document.querySelector(`[data-node="${returnTo}"]`);
  target?.focus?.({ preventScroll: true });
}

/** Open a step's sheet (or the counter). back: reopen whatever the step was opened from. */
function openFor(n, key, back) {
  if (!store.canLog()) return;
  if (n.kind === 'kicks') {
    if (key < store.todayKey() && !running(n.rec)) openLateSheet(n, key, back);
    else if (n.rec?.outcome === 'ended-early') openUnfinishedSheet(n, key, back);
    else if (!openCounter(key, n.meal)) resumeIfRunning();
  } else if (n.kind === 'meal') openMealSheet(n, key, back);
  else if (n.kind === 'snack') openSnackSheet(n, key, back);
  else openReadingSheet(n, key, back);
}

/** The shared frame: veil, dialog, head with a close button. Returns the parts to fill. */
function frame({ eyebrow, title, nodeId, back }) {
  if (openSheetEl) openSheetEl.back = null;   // replacing a sheet never reopens the one before
  closeSheet();
  const titleId = 'sheet-title';
  const close = el('button', { class: 'btn btn-ghost sheet-close', type: 'button', text: 'close' });
  const head = el('div', { class: 'sheet-head' },
    el('div', { class: 'sheet-titles' },
      el('span', { class: 'label label--legible', text: eyebrow }),
      el('h2', { class: 'item-title', id: titleId, text: title })),
    close);
  const form = el('form', { class: 'sheet-form', novalidate: true });
  const sheet = el('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId }, head, form);
  const veil = el('div', { class: 'sheet-veil' }, sheet);
  document.body.append(veil);

  const onKey = (e) => { if (e.key === 'Escape') closeSheet(nodeId); };
  const vv = window.visualViewport;
  const fit = () => {
    if (!vv) return;
    veil.style.setProperty('--vv-h', `${vv.height}px`);
    veil.style.setProperty('--vv-top', `${vv.offsetTop}px`);
  };
  fit();
  document.addEventListener('keydown', onKey);
  vv?.addEventListener('resize', fit);
  vv?.addEventListener('scroll', fit);
  const cleanup = () => {
    document.removeEventListener('keydown', onKey);
    vv?.removeEventListener('resize', fit);
    vv?.removeEventListener('scroll', fit);
  };
  openSheetEl = { veil, cleanup, back };

  close.addEventListener('click', () => closeSheet(nodeId));
  veil.addEventListener('click', (e) => { if (e.target === veil) closeSheet(nodeId); });
  return { form, sheet, veil };
}

/** One day as a card over History (manual §28.10). Its steps open right here, with Today's rules
 *  (past entries locked once logged); saving or closing a step comes back to the card. */
export function openDaySheet(key, { returnTo } = {}) {
  const today = store.todayKey();
  const past = key < today;
  const nodes = buildNodes(store.getDay(key), Date.now(), past);
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const pos = store.dayPosition(key);
  const { form, veil } = frame({
    eyebrow: [date.toLocaleDateString('en-GB', { weekday: 'short' }).toLowerCase(),
      pos ? `day ${pos.day}` : null, `${countLogged(nodes)} of 7 logged`].filter(Boolean).join(' · '),
    title: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }),
    nodeId: returnTo,
  });
  veil.classList.add('sheet-veil--card');

  const again = () => openDaySheet(key, { returnTo });
  const goal = store.get().settings.kicks.goal;
  const open = (n) => {
    // the counter is a full screen of its own: the card closes first
    if (n.kind === 'kicks' && n.rec?.outcome !== 'ended-early' && !(past && !running(n.rec))) { closeSheet(); openFor(n, key); }
    else openFor(n, key, again);
  };

  // A calm table (owner, 0.6.1): one row per part of the day, three cells that mirror the History
  // grid, the dish and foods on one quiet line beneath. A cell opens its step when it can.
  const cell = (n, part) => {
    let text = '–', cls = '';
    if (n.kind === 'fasting' || n.kind === 'sugar') {
      if (n.done) { const above = sugarFlag(n.kind, n.rec.value) === 'above'; text = `${above ? '▲ ' : ''}${n.rec.value}`; cls = above ? 'hg-above' : 'dc-settled'; }
    } else if (n.kind === 'meal') {
      if (n.done) { text = hhmm(n.rec.finishedAt); cls = 'dc-settled'; }
    } else if (n.rec?.startedAt) {
      const k = n.rec;
      if (!k.endedAt) { text = `${k.taps.length}/${goal}…`; }
      else if (k.outcome === 'reached') { text = `${Math.max(1, Math.round((k.endedAt - k.startedAt) / 60000))} min`; cls = 'hg-reached'; }
      else if (k.outcome === 'window-expired') { text = `${store.kickCount(k)}/${goal}`; cls = 'hg-expired'; }
      else { text = `${store.kickCount(k)}/${goal}`; cls = 'dc-unfinished'; }
    }
    const can = store.canLog() && canTap(n, key);
    if (can && text === '–') { text = '+'; cls = 'dc-add'; }
    const label = `${part} ${TITLES[n.kind]}: ${labelFor(n)}`;
    if (!can) return el('span', { class: `dc-cell ${cls}`, 'aria-label': label, text });
    const b = el('button', { class: `dc-cell is-tappable ${cls}`, type: 'button', 'aria-label': label, text });
    b.addEventListener('click', () => open(n));
    return b;
  };
  const blank = () => el('span', { class: 'dc-cell dc-blank', 'aria-hidden': 'true' });
  const rows = [el('div', { class: 'dc-row dc-cols', 'aria-hidden': 'true' },
    el('span'), el('span', { text: 'meal' }), el('span', { text: 'sugar' }), el('span', { text: 'moves' }))];
  rows.push(el('div', { class: 'dc-row' }, el('h3', { class: 'day-card-head', text: 'fasting' }), blank(), cell(nodes[0], 'fasting'), blank()));
  if (nodes[0].rec?.note) rows.push(el('p', { class: 'dc-foods dc-note', text: nodes[0].rec.note }));
  store.MEALS.forEach((meal, i) => {
    const [mealN, kicksN, sugarN] = nodes.slice(1 + i * 3, 4 + i * 3);
    rows.push(el('div', { class: 'dc-row' }, el('h3', { class: 'day-card-head', text: meal }),
      cell(mealN, meal), cell(sugarN, meal), cell(kicksN, meal)));
    const m = mealN.rec;
    const what = store.mealText(m);
    if (what) rows.push(el('p', { class: 'dc-foods', text: what }));
    for (const x of store.snacksOf(m)) {
      const text = `snack ${hhmm(x.at)} · ${snackWhat(x)}${x.note ? ` (${x.note})` : ''}`;
      if (!store.canLog()) { rows.push(el('p', { class: 'dc-foods dc-snack', text })); continue; }
      // a snack opens to be fixed, on any day (owner, 0.8.0)
      const b = el('button', { class: 'dc-foods dc-snack is-tappable', type: 'button', text });
      b.addEventListener('click', () => open({ id: `${meal}-snack-${x.at}`, kind: 'snack', meal, done: true, rec: x }));
      rows.push(b);
    }
    for (const note of [m.note, sugarN.rec?.note]) if (note) rows.push(el('p', { class: 'dc-foods dc-note', text: note }));
  });
  // the values settle in one after another (owner, 0.6.2)
  rows.flatMap((r) => [...r.querySelectorAll('.dc-cell:not(.dc-blank)')]).forEach((c, i) => c.style.setProperty('--i', i));
  form.append(el('div', { class: 'day-card' }, ...rows));

  form.addEventListener('submit', (e) => e.preventDefault());
  veil.querySelector('.sheet-close')?.focus({ preventScroll: true });
}

/** An optional short note ("walked after lunch"). Kept on the phone like everything else. */
function noteField(value) {
  const input = el('input', {
    class: 'field-input', id: 'sheet-note', name: 'note', type: 'text', enterkeyhint: 'done', maxlength: '140',
    placeholder: 'optional', autocomplete: 'off', autocapitalize: 'sentences', autocorrect: 'on', spellcheck: 'true',
  });
  input.value = value ?? '';
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
  const wrap = el('div', { class: 'field' },
    el('label', { class: 'field-label', for: 'sheet-note', text: 'note' }),
    el('div', { class: 'field-row' }, input));
  return { wrap, input, value: () => input.value.trim().replace(/\s+/g, ' ') };
}

function timeField(ts) {
  const input = el('input', { class: 'field-input', id: 'sheet-time', name: 'time', type: 'time', value: hhmm(ts ?? Date.now()), required: true });
  const note = el('p', { class: 'field-note', role: 'status', hidden: true });
  const wrap = el('div', { class: 'field' },
    el('label', { class: 'field-label', for: 'sheet-time', text: 'time' }),
    el('div', { class: 'field-row' }, input), note);
  const error = (msg) => { wrap.classList.add('is-error'); note.textContent = msg; note.hidden = false; input.setAttribute('aria-invalid', 'true'); };
  input.addEventListener('input', () => { wrap.classList.remove('is-error'); note.hidden = true; input.removeAttribute('aria-invalid'); });
  return { wrap, input, error };
}

function openReadingSheet(n, key, back) {
  const isFasting = n.kind === 'fasting';
  const rec = n.rec;
  const editing = n.done;
  const { form } = frame({
    eyebrow: isFasting ? 'fasting' : `after ${n.meal}${n.testAt ? ` · test at ${hhmm(n.testAt)}` : ''}`,
    title: 'blood sugar',
    nodeId: n.id,
    back,
  });

  // the one large field
  const input = el('input', {
    class: 'reading-input', id: 'sheet-reading', name: 'reading', type: 'text',
    inputmode: 'numeric', pattern: '[0-9]*', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    'aria-label': 'blood sugar in mg/dL', autofocus: true,
  });
  if (editing) input.value = String(rec.value);
  const note = el('p', { class: 'field-note', role: 'status', hidden: true });
  const reading = el('div', { class: 'field reading' },
    el('div', { class: 'field-row' }, input, el('span', { class: 'field-unit reading-unit', 'aria-hidden': 'true', text: 'mg/dL' })), note);
  form.append(reading);

  // snacks eaten after the meal and before this test, so the reading is read with them (owner, 0.7.0)
  if (!isFasting) {
    for (const x of store.snacksBeforeTest(store.getDay(key).meals[n.meal])) {
      form.append(el('p', { class: 'field-note sheet-snack', text: `snack at ${hhmm(x.at)} · ${snackWhat(x)}` }));
    }
  }

  // fasted 8 hours (fasting only)
  let fasted = rec?.fasted8h ?? false;
  if (isFasting) {
    const tg = el('button', { class: 'toggle', type: 'button', role: 'switch', 'aria-checked': String(fasted), 'aria-labelledby': 'fasted-label' });
    const val = el('span', { class: 'toggle-value', text: fasted ? 'yes' : 'no' });
    tg.addEventListener('click', () => {
      fasted = !fasted;
      tg.classList.add('is-live');
      tg.setAttribute('aria-checked', String(fasted));
      val.textContent = fasted ? 'yes' : 'no';
    });
    form.append(el('div', { class: 'toggle-row' }, tg, el('span', { class: 'value', id: 'fasted-label', text: 'fasted 8 hours' }), val));
  }

  const time = timeField(rec?.at);
  const memo = noteField(rec?.note);
  form.append(time.wrap, memo.wrap);

  // actions: save (and delete when editing); a typo guard swaps them for a confirm
  const save = el('button', { class: 'btn btn-filled', type: 'submit', text: 'save' });
  const actions = el('div', { class: 'sheet-actions' });
  const del = editing ? el('button', { class: 'btn btn-ghost', type: 'button', text: 'delete' }) : null;
  const change = el('button', { class: 'btn btn-ghost', type: 'button', text: 'change', hidden: true });
  const confirmBtn = el('button', { class: 'btn btn-filled', type: 'button', text: 'yes, save', hidden: true });
  actions.append(...[del, change, confirmBtn, save].filter(Boolean));
  form.append(actions);

  const showNote = (msg) => { reading.classList.add('is-error'); note.textContent = msg; note.hidden = false; input.setAttribute('aria-invalid', 'true'); };
  const clearNote = () => {
    reading.classList.remove('is-error'); note.hidden = true; input.removeAttribute('aria-invalid');
    confirmBtn.hidden = true; change.hidden = true; save.hidden = false; if (del) del.hidden = false;
  };
  input.addEventListener('input', clearNote);

  const commit = () => {
    const value = Number(input.value.trim());
    if (!time.input.value) { time.error('Pick a time.'); return; }
    const at = stampFor(key, time.input.value);
    store.updateDay(key, (d) => {
      const extra = memo.value() ? { note: memo.value() } : {};
      if (isFasting) d.fasting = { value, at, fasted8h: fasted, ...extra };
      else d.meals[n.meal].sugar = { value, at, ...extra };
    });
    closeSheet(n.id);
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = input.value.trim();
    if (!/^\d{1,3}$/.test(raw) || Number(raw) === 0) { showNote('Whole numbers only, like 92.'); input.focus(); return; }
    const v = Number(raw);
    if (v < TYPO_LOW || v > TYPO_HIGH) {
      showNote(`Is this right? ${v} mg/dL`);
      save.hidden = true; if (del) del.hidden = true; change.hidden = false; confirmBtn.hidden = false;
      confirmBtn.focus();
      return;
    }
    commit();
  });
  confirmBtn.addEventListener('click', commit);
  change.addEventListener('click', () => { clearNote(); input.focus(); input.select(); });
  del?.addEventListener('click', () => {
    store.updateDay(key, (d) => { if (isFasting) d.fasting = null; else d.meals[n.meal].sugar = null; });
    closeSheet(n.id);
  });

  input.focus();
}

/** An ingredient list: add field, suggestions from past foods, the added foods with remove.
 *  items is held by the sheet and saved with it; id keeps each field's label paired when there are several. */
function foodsField(items, id = 'sheet-food') {
  const current = () => items;
  const push = (f) => items.push(f);
  const drop = (i) => items.splice(i, 1);
  const input = el('input', {
    class: 'field-input', id, type: 'text', enterkeyhint: 'done',
    // the iPhone keyboard capitalises and corrects spelling as she types
    placeholder: 'Rice, 1 cup', autocomplete: 'off', autocapitalize: 'sentences', autocorrect: 'on', spellcheck: 'true',
  });
  const add = el('button', { class: 'btn btn-ghost food-add', type: 'button', text: 'add' });
  const sugg = el('div', { class: 'food-suggest', role: 'group', 'aria-label': 'suggestions' });
  const list = el('ul', { class: 'food-list' });
  const wrap = el('div', { class: 'field foods' },
    el('label', { class: 'field-label', for: id, text: 'ingredients' }),
    el('div', { class: 'field-row food-row' }, input, add), sugg, list);

  const addFood = (raw) => {
    const f = store.foodName(raw);
    input.value = '';
    if (f && !current().some((x) => x.toLowerCase() === f.toLowerCase())) {
      push(f);
      store.noteFood(f);
    }
    paint();
  };
  const paint = () => {
    const have = current();
    list.replaceChildren(...have.map((f, i) => {
      const rm = el('button', { class: 'food-remove', type: 'button', 'aria-label': `remove ${f}`, text: '×' });
      rm.addEventListener('click', () => {
        drop(i);
        paint();
      });
      return el('li', { class: 'food-item' }, el('span', { class: 'food-name', text: store.foodName(f) }), rm);
    }));
    const q = input.value.trim().toLowerCase();
    const picks = store.get().foodHistory
      .map(store.foodName)
      .filter((f, i, all) => all.indexOf(f) === i && !have.some((h) => store.foodName(h) === f) && (!q || f.toLowerCase().includes(q))).slice(0, 5);
    sugg.hidden = picks.length === 0;
    sugg.replaceChildren(...picks.map((f) => {
      const b = el('button', { class: 'food-chip', type: 'button', text: f });
      b.addEventListener('click', () => { addFood(f); input.focus(); });
      return b;
    }));
  };
  input.addEventListener('input', paint);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addFood(input.value); } });
  add.addEventListener('click', () => { addFood(input.value); input.focus(); });
  paint();
  return { wrap, add: addFood, input };
}

const intField = (id, label, unit) => {
  const input = el('input', {
    class: 'field-input', id, type: 'text', inputmode: 'numeric', pattern: '[0-9]*', autocomplete: 'off', spellcheck: 'false',
  });
  const note = el('p', { class: 'field-note', role: 'status', hidden: true });
  const wrap = el('div', { class: 'field' },
    el('label', { class: 'field-label', for: id, text: label }),
    el('div', { class: 'field-row' }, input, ...(unit ? [el('span', { class: 'field-unit', 'aria-hidden': 'true', text: unit })] : [])), note);
  const error = (msg) => { wrap.classList.add('is-error'); note.textContent = msg; note.hidden = false; input.setAttribute('aria-invalid', 'true'); input.focus(); };
  input.addEventListener('input', () => { wrap.classList.remove('is-error'); note.hidden = true; input.removeAttribute('aria-invalid'); });
  const value = () => (/^\d{1,3}$/.test(input.value.trim()) ? Number(input.value.trim()) : null);
  return { wrap, input, error, value };
};

/** A movement count on a past day, typed in afterwards (owner, 0.8.1; DECISIONS 59). It is marked
 *  "added later" and never becomes part of "her usual" for A2. Saving one below the goal, or slower
 *  than usual, still raises the alert, as a live count would. */
function openLateSheet(n, key, back) {
  const { goal, windowMinutes } = store.get().settings.kicks;
  const rec = n.rec?.late ? n.rec : null;
  const { form } = frame({ eyebrow: `${n.meal} · movements`, title: 'add later', nodeId: n.id, back });
  form.append(el('p', { class: 'field-note', text: `Shown as added later. The live counter is for today.` }));
  const time = timeField(rec?.startedAt);
  time.wrap.querySelector('label').textContent = 'started';
  const count = intField('sheet-count', `movements, up to ${goal}`, `of ${goal}`);
  const mins = intField('sheet-mins', `minutes to reach ${goal}`, 'min');
  if (rec) {
    count.input.value = String(rec.count ?? 0);
    if (rec.outcome === 'reached') mins.input.value = String(Math.max(1, Math.round((rec.endedAt - rec.startedAt) / 60000)));
  }
  const sync = () => { mins.wrap.hidden = count.value() !== goal; };
  count.input.addEventListener('input', sync);
  sync();
  const memo = noteField(rec?.note);
  form.append(time.wrap, count.wrap, mins.wrap, memo.wrap);

  const save = el('button', { class: 'btn btn-filled', type: 'submit', text: 'save' });
  const del = n.rec?.endedAt ? el('button', { class: 'btn btn-ghost', type: 'button', text: n.rec.late ? 'delete' : 'clear' }) : null;
  form.append(el('div', { class: 'sheet-actions' }, ...[del, save].filter(Boolean)));

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!time.input.value) { time.error('Pick a time.'); return; }
    const c = count.value();
    if (c == null || c > goal) { count.error(`A whole number from 0 to ${goal}.`); return; }
    const startedAt = stampFor(key, time.input.value);
    let endedAt, outcome;
    if (c === goal) {
      const m = mins.value();
      if (!m || m > windowMinutes) { mins.error(`A whole number from 1 to ${windowMinutes}.`); return; }
      endedAt = startedAt + m * 60000; outcome = 'reached';
    } else {
      endedAt = startedAt + windowMinutes * 60000; outcome = 'window-expired';
    }
    const kicks = { late: true, enteredAt: Date.now(), startedAt, endedAt, taps: [], count: c, outcome, ...(memo.value() ? { note: memo.value() } : {}) };
    store.updateDay(key, (d) => { d.meals[n.meal].kicks = kicks; });
    closeSheet(n.id);
    onCountEnded({ key, meal: n.meal, kicks });   // A1 below the goal, A2 slower than usual
  });
  del?.addEventListener('click', () => {
    store.updateDay(key, (d) => { d.meals[n.meal].kicks = null; });
    closeSheet(n.id);
  });
  time.input.focus();
}

/** An unfinished count (ended early) on today: count it again, or clear it. Finished counts stay as logged. */
function openUnfinishedSheet(n, key, back) {
  const goal = store.get().settings.kicks.goal;
  const { form } = frame({ eyebrow: `${n.meal} · movements`, title: 'unfinished count', nodeId: n.id, back });
  form.append(el('p', { class: 'body', text: `${n.rec.taps?.length ?? 0} of ${goal} counted, then ended early. Counting again starts a fresh count and replaces this one.` }));
  const again = el('button', { class: 'btn btn-filled', type: 'button', text: 'count again' });
  const clear = el('button', { class: 'btn btn-ghost', type: 'button', text: 'clear' });
  form.append(el('div', { class: 'sheet-actions' }, clear, again));
  form.addEventListener('submit', (e) => e.preventDefault());
  again.addEventListener('click', () => {
    if (openSheetEl) openSheetEl.back = null;   // the counter takes the screen; no card under it
    closeSheet();
    if (!openCounter(key, n.meal, { again: true })) resumeIfRunning();
  });
  clear.addEventListener('click', () => { clearUnfinished(key, n.meal); closeSheet(n.id); });
  again.focus();
}

const blankDish = () => ({ name: '', foods: [] });

/** One dish in a meal: its name (a saved name brings back its ingredients) and its own ingredients.
 *  dish is the sheet's draft; nothing is saved until the sheet is. */
function dishBlock(dish, i, { removable, onRemove }) {
  const id = `sheet-dish-${i}`;
  const input = el('input', {
    class: 'field-input', id, type: 'text', enterkeyhint: 'done',
    placeholder: 'Chicken biryani', autocomplete: 'off', autocapitalize: 'sentences', autocorrect: 'on', spellcheck: 'true',
  });
  input.value = store.foodName(dish.name);
  const rm = removable
    ? el('button', { class: 'food-remove', type: 'button', 'aria-label': `remove ${store.foodName(dish.name) || 'this dish'}`, text: '×' })
    : null;
  rm?.addEventListener('click', onRemove);
  const sugg = el('div', { class: 'food-suggest', role: 'group', 'aria-label': 'saved dishes' });
  const foods = foodsField(dish.foods, `sheet-food-${i}`);
  const wrap = el('div', { class: 'dish-block' },
    el('div', { class: 'field foods' },
      el('label', { class: 'field-label', for: id, text: 'dish' }),
      el('div', { class: 'field-row food-row' }, input, ...(rm ? [rm] : [])), sugg),
    foods.wrap);

  const commit = () => {
    const name = store.foodName(input.value);
    input.value = name;
    if (name === store.foodName(dish.name)) return;
    dish.name = name;
    rm?.setAttribute('aria-label', `remove ${name || 'this dish'}`);
    const saved = store.findDish(name);
    if (saved) for (const f of saved.foods) foods.add(f);   // ones already listed stay once
    paint();
  };
  const paint = () => {
    const q = input.value.trim().toLowerCase();
    const picks = store.get().dishes
      .filter((x) => x.name.toLowerCase() !== q && (!q || x.name.toLowerCase().includes(q))).slice(0, 5);
    sugg.hidden = picks.length === 0;
    sugg.replaceChildren(...picks.map((x) => {
      const b = el('button', { class: 'food-chip', type: 'button', text: x.name });
      b.addEventListener('click', () => { input.value = x.name; commit(); });
      return b;
    }));
  };
  input.addEventListener('input', paint);
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); input.blur(); } });
  paint();
  /** Take in whatever is typed but not yet added, before saving. */
  const flush = () => { commit(); if (foods.input.value.trim()) foods.add(foods.input.value); };
  return { wrap, flush, input };
}

/** A meal: its time, one or more dishes, each with its ingredients, and a note. Works as a draft:
 *  save keeps it, close leaves the meal as it was. Editable on any day (owner, 0.8.0). */
function openMealSheet(n, key, back) {
  const editing = n.done;
  const { form } = frame({ eyebrow: n.meal, title: 'meal', nodeId: n.id, back });

  const time = timeField(n.rec.finishedAt);
  const draft = structuredClone(store.dishesOf(n.rec));
  if (!draft.length) draft.push(blankDish());
  const box = el('div', { class: 'dishes' });
  let blocks = [];
  const paint = () => {
    blocks = draft.map((d, i) => dishBlock(d, i, {
      // × takes a dish out, the same as an ingredient; the last empty one stays as the place to type
      removable: draft.length > 1 || !!d.name || d.foods.length > 0,
      onRemove: () => {
        blocks.forEach((b) => b.flush());
        draft.splice(i, 1);
        if (!draft.length) draft.push(blankDish());
        paint();
      },
    }));
    box.replaceChildren(...blocks.map((b) => b.wrap));
  };
  paint();
  const addDish = el('button', { class: 'btn btn-ghost dish-add', type: 'button', text: '+ add another dish' });
  addDish.addEventListener('click', () => {
    blocks.forEach((b) => b.flush());
    draft.push(blankDish());
    paint();
    blocks.at(-1).input.focus();
  });
  const memo = noteField(n.rec.note);

  // one tap repeats yesterday's dishes for this meal, while this one is still empty
  const prev = store.getDay(store.addDays(key, -1)).meals[n.meal];
  const prevWhat = store.mealText(prev);
  const empty = () => draft.every((d) => !d.name && !d.foods.length);
  if (prevWhat && empty()) {
    const same = el('button', { class: 'btn btn-ghost same-as', type: 'button' },
      el('span', { text: 'same as yesterday' }), el('span', { class: 'same-as-what', text: prevWhat }));
    same.addEventListener('click', () => {
      draft.splice(0, draft.length, ...structuredClone(store.dishesOf(prev)));
      for (const f of store.mealFoods(prev)) store.noteFood(f);
      paint();
      same.remove();
    });
    form.append(same);
  }
  form.append(time.wrap, box, addDish, memo.wrap);

  const save = el('button', { class: 'btn btn-filled', type: 'submit', text: editing ? 'save' : 'meal finished' });
  const clear = editing ? el('button', { class: 'btn btn-ghost', type: 'button', text: 'clear' }) : null;
  form.append(el('div', { class: 'sheet-actions' }, ...[clear, save].filter(Boolean)));

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!time.input.value) { time.error('Pick a time.'); return; }
    blocks.forEach((b) => b.flush());
    const dishes = draft
      .map((d) => ({ name: store.foodName(d.name), foods: [...d.foods] }))
      .filter((d) => d.name || d.foods.length);
    const at = stampFor(key, time.input.value);
    store.updateDay(key, (d) => {
      const m = d.meals[n.meal];
      m.dishes = dishes; m.finishedAt = at; m.note = memo.value();
      delete m.dish; delete m.foods;
    });
    // remember each named dish with its ingredients, so typing its name brings them back
    for (const d of dishes) if (d.name && d.foods.length) store.noteDish(d.name, d.foods);
    closeSheet(n.id);
  });
  clear?.addEventListener('click', () => {
    store.updateDay(key, (d) => { d.meals[n.meal].finishedAt = null; });
    closeSheet(n.id);
  });
  save.focus();
}

/** A saved dish or ingredient from Settings: rename it, change a dish's ingredients, or remove it
 *  from the suggestions. The same card as a step's sheet (owner, 0.8.0). */
export function openNameSheet({ eyebrow, name, foods = null, onSave, onForget, returnTo }) {
  const { form } = frame({ eyebrow, title: name, nodeId: returnTo });
  const input = el('input', {
    class: 'field-input', id: 'sheet-name', type: 'text', enterkeyhint: 'done',
    autocomplete: 'off', autocapitalize: 'sentences', autocorrect: 'on', spellcheck: 'true',
  });
  input.value = name;
  const note = el('p', { class: 'field-note', role: 'status', hidden: true });
  const wrap = el('div', { class: 'field' },
    el('label', { class: 'field-label', for: 'sheet-name', text: 'name' }),
    el('div', { class: 'field-row' }, input), note);
  input.addEventListener('input', () => { wrap.classList.remove('is-error'); note.hidden = true; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
  form.append(wrap);
  const list = foods ? [...foods] : null;
  const ff = list ? foodsField(list) : null;
  if (ff) form.append(ff.wrap);
  form.append(el('p', { class: 'field-note', text: list
    ? 'A new name is fixed in every meal. Ingredients changed here are what the name brings back; meals already logged keep theirs.'
    : 'A new name is fixed in every meal.' }));

  const save = el('button', { class: 'btn btn-filled', type: 'submit', text: 'save' });
  const del = el('button', { class: 'btn btn-ghost', type: 'button', text: 'remove' });
  form.append(el('div', { class: 'sheet-actions' }, del, save));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (ff?.input.value.trim()) ff.add(ff.input.value);
    const to = store.foodName(input.value);
    if (!to) { wrap.classList.add('is-error'); note.textContent = 'Type a name.'; note.hidden = false; input.focus(); return; }
    onSave(to, list);
    closeSheet(returnTo);
  });
  del.addEventListener('click', () => { onForget(); closeSheet(returnTo); });
  save.focus();
}

/** A snack after a meal: its time, what was eaten and an optional note. It does not move the
 *  meal's 2-hour test time; it is shown beside that test's reading instead (owner, 0.7.0). */
function openSnackSheet(n, key, back) {
  const editing = n.done;
  const { form } = frame({ eyebrow: `after ${n.meal}`, title: 'snack', nodeId: n.id, back });
  const list = [...(n.rec?.foods ?? [])];
  const time = timeField(n.rec?.at);
  const foods = foodsField(list);
  const memo = noteField(n.rec?.note);
  const note = el('p', { class: 'field-note', role: 'status', hidden: true });
  form.append(time.wrap, foods.wrap, note, memo.wrap);

  const save = el('button', { class: 'btn btn-filled', type: 'submit', text: 'save' });
  const del = editing ? el('button', { class: 'btn btn-ghost', type: 'button', text: 'delete' }) : null;
  form.append(el('div', { class: 'sheet-actions' }, ...[del, save].filter(Boolean)));

  const without = (snacks) => snacks.filter((x) => !(editing && x.at === n.rec.at));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (foods.input.value.trim()) foods.add(foods.input.value);   // typed but not yet added
    if (!time.input.value) { time.error('Pick a time.'); return; }
    if (!list.length) { note.textContent = 'Add what was eaten.'; note.hidden = false; foods.input.focus(); return; }
    let at = stampFor(key, time.input.value);
    const others = without(store.getDay(key).meals[n.meal].snacks ?? []);
    while (others.some((x) => x.at === at)) at += 1;   // two snacks in one minute keep their own ids
    store.updateDay(key, (d) => {
      const m = d.meals[n.meal];
      m.snacks = [...without(m.snacks ?? []), { at, foods: list, ...(memo.value() ? { note: memo.value() } : {}) }];
    });
    closeSheet(`${n.meal}-snack-${at}`);
  });
  del?.addEventListener('click', () => {
    store.updateDay(key, (d) => { d.meals[n.meal].snacks = without(d.meals[n.meal].snacks ?? []); });
    closeSheet(`${n.meal}-snack-add`);
  });
  (editing ? save : foods.input).focus();
}
