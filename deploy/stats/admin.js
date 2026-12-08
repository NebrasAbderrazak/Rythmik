// Admin page: asks for the key, fetches /admin/stats.json and draws it.
'use strict';

const STORE = 'rk-admin-key';
const statsUrl = '/admin/stats.json';
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';

let key = localStorage.getItem(STORE) || sessionStorage.getItem(STORE) || '';

const fmt = new Intl.NumberFormat();
const pick = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);

function svg(tag, attrs, parent) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (parent) parent.appendChild(el);
  return el;
}

/** Bars per day; with two series they sit side by side. */
function barChart(target, days, series) {
  const W = Math.max(280, target.clientWidth), H = 140, top = 8, bottom = 18, left = 24;
  const max = Math.max(1, ...days.flatMap((d) => series.map((s) => d[s.key])));
  const step = (W - left) / days.length;
  const bar = Math.max(1, (step - 2) / series.length);
  const y = (v) => H - bottom - (v / max) * (H - top - bottom);

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' });
  svg('title', {}, root).textContent = series
    .map((s) => `${s.name}: ${days.reduce((a, d) => a + d[s.key], 0)} in ${days.length} days`)
    .join(', ');

  for (const v of [0, max]) {
    svg('line', { class: 'grid', x1: left, x2: W, y1: y(v), y2: y(v) }, root);
    svg('text', { class: 'axis', x: 0, y: y(v) + 3 }, root).textContent = fmt.format(v);
  }
  days.forEach((d, i) => {
    series.forEach((s, j) => {
      const value = d[s.key];
      if (!value) return;
      const rect = svg('rect', { class: s.cls, x: left + i * step + 1 + j * bar, y: y(value), width: bar, height: H - bottom - y(value), rx: 1.5 }, root);
      svg('title', {}, rect).textContent = `${d.day}: ${value} ${s.name}`;
    });
    const fromEnd = days.length - 1 - i;
    if (fromEnd % 7 === 0) {
      const x = left + i * step + step / 2;
      svg('text', { class: 'axis', x, y: H - 4, 'text-anchor': fromEnd === 0 ? 'end' : 'middle' }, root).textContent = d.day.slice(5);
    }
  });
  target.replaceChildren(root);
}

function render(s) {
  for (const el of document.querySelectorAll('[data-k]')) {
    const v = pick(s, el.dataset.k);
    el.textContent = v == null ? '–' : fmt.format(v);
  }
  $('updated').textContent = `Updated ${new Date(s.generatedAt).toLocaleString()}` + (s.since ? ` · counted since ${s.since}` : '');
  $('click').textContent = s.total.views ? `${Math.min(100, Math.round((s.total.opens / s.total.views) * 100))}%` : '–';

  barChart($('chart-visits'), s.days, [
    { key: 'views', name: 'landing views', cls: 'a' },
    { key: 'opens', name: 'studio opens', cls: 'b' },
  ]);
  barChart($('chart-music'), s.days, [
    { key: 'play', name: 'sessions that played', cls: 'a' },
    { key: 'exports', name: 'exports', cls: 'b' },
  ]);

  const rows = s.weeks.slice().reverse().map((w) => {
    const tr = document.createElement('tr');
    for (const v of [w.week, w.views, w.opens, w.play, w.record, w.exports, w['share-link'], w.clip]) {
      const td = document.createElement('td');
      td.textContent = typeof v === 'number' ? fmt.format(v) : v;
      tr.appendChild(td);
    }
    return tr;
  });
  $('weeks').replaceChildren(...rows);
}

function showLogin(message) {
  $('stats').hidden = true;
  $('refresh').hidden = true;
  $('signout').hidden = true;
  $('login').hidden = false;
  $('error').textContent = message || '';
  $('key').focus();
}

async function load() {
  $('refresh').disabled = true;
  try {
    const res = await fetch(statsUrl, { headers: { Authorization: `Bearer ${key}` }, cache: 'no-store' });
    if (res.status === 401) {
      forget();
      return showLogin('That key is not right.');
    }
    if (res.status === 404) throw new Error('No numbers yet: the stats job has not run.');
    if (!res.ok) throw new Error(`The server answered ${res.status}.`);
    const data = await res.json();
    $('login').hidden = true;
    $('stats').hidden = false;
    render(data);
    $('refresh').hidden = false;
    $('signout').hidden = false;
  } catch (e) {
    showLogin(e instanceof Error ? e.message : 'Could not load the numbers.');
  } finally {
    $('refresh').disabled = false;
  }
}

function forget() {
  key = '';
  localStorage.removeItem(STORE);
  sessionStorage.removeItem(STORE);
}

$('login').addEventListener('submit', (e) => {
  e.preventDefault();
  key = $('key').value.trim();
  $('key').value = '';
  ($('remember').checked ? localStorage : sessionStorage).setItem(STORE, key);
  load();
});
$('refresh').addEventListener('click', load);
$('signout').addEventListener('click', () => {
  forget();
  showLogin();
});

if (key) load();
else showLogin();
