#!/usr/bin/env node
// 영업 시트 도구 — 에이전트가 시트를 읽고 쓰는 유일한 통로. Apps Script 웹 앱만 호출한다.
// 숫자(합계 · 건수 · 날짜 범위 · 산술)는 모두 이 도구가 코드로 계산한다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(fs.readFileSync(path.join(here, 'schema.json'), 'utf8'));
const out = (o) => { console.log(JSON.stringify(o)); };
const die = (msg, code = 1) => { console.error(JSON.stringify({ ok: false, error: msg })); process.exit(code); };

// ── 인자 파싱: 위치 인자 + --플래그 값(반복 가능) ──
const argv = process.argv.slice(2);
const pos = [], flags = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) {
    const k = argv[i].slice(2);
    const next = argv[i + 1];
    const v = next === undefined || next.startsWith('--') ? true : (i++, next);
    (flags[k] ??= []).push(v);
  } else pos.push(argv[i]);
}
const flag = (k) => flags[k]?.[flags[k].length - 1];
const cmd = pos[0];

function kst(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 864e5);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(d);
}
const monthRange = (ym) => { const [y, m] = ym.split('-').map(Number); const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return { start: `${ym}-01`, end: `${ym}-${String(last).padStart(2, '0')}` }; };
const addMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };

// ── 안전한 산술 ──
function calc(expr) {
  if (!/^[0-9+\-*/().,%\s]+$/.test(expr)) die('calc: 숫자와 + - * / ( ) . 만 쓸 수 있음');
  const e = expr.replace(/,/g, '');
  let r;
  try { r = Function(`"use strict"; return (${e});`)(); } catch { die('calc: 식 오류'); }
  if (!isFinite(r)) die('calc: 계산 불가');
  return Math.round(r * 1e6) / 1e6;
}

if (cmd === 'today') {
  const t = kst(), ym = t.slice(0, 7), nm = addMonth(ym, 1);
  out({ ok: true, today: t, thisMonth: monthRange(ym), nextMonth: monthRange(nm), plus30days: kst(30), plus60days: kst(60), plus90days: kst(90) });
  process.exit(0);
}
if (cmd === 'days') {
  const [a, b] = [pos[1], pos[2]];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a || '') || !/^\d{4}-\d{2}-\d{2}$/.test(b || '')) die('사용법: days <시작 YYYY-MM-DD> <끝 YYYY-MM-DD> (끝 − 시작 일수)');
  out({ ok: true, from: a, to: b, days: Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) });
  process.exit(0);
}
if (cmd === 'calc') { out({ ok: true, expr: pos[1], result: calc(pos.slice(1).join(' ')) }); process.exit(0); }
if (cmd === 'schema') {
  const tab = pos[1];
  if (tab) { const d = schema.TABS[tab]; if (!d) die('없는 탭: ' + tab); out({ ok: true, tab, columns: d.cols, numeric: d.nums, allowedValues: d.enums }); }
  else out({ ok: true, tabs: Object.fromEntries(Object.entries(schema.TABS).map(([k, v]) => [k, v.cols])) });
  process.exit(0);
}

// ── 설정과 API 호출 ──
let cfg;
try { cfg = JSON.parse(fs.readFileSync(path.join(here, '..', '.sheet-config.json'), 'utf8')); } catch { die('.sheet-config.json 이 없음. agents/install-workspace.mjs 로 설치하세요'); }
async function api(body) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(cfg.apiUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ key: cfg.agentKey, ...body }), signal: AbortSignal.timeout(60000) });
      const txt = await res.text();
      let j; try { j = JSON.parse(txt); } catch { throw new Error('웹 앱이 JSON이 아닌 응답을 줌(일시 장애 가능)'); }
      if (!j.ok) { const e = new Error(`${j.code}: ${j.error}`); e.final = true; throw e; }
      return j.data;
    } catch (e) { lastErr = e; if (e.final) break; await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); }
  }
  die(String(lastErr.message || lastErr));
}

// ── 조회 · 필터 ──
const norm = (v) => (v === null || v === undefined ? '' : v);
async function loadRows(tab) {
  const def = schema.TABS[tab];
  if (!def) die('없는 탭: ' + tab + ' (사용 가능: ' + Object.keys(schema.TABS).join(', ') + ')');
  let rows = await api({ action: 'list', tab, limit: 2000 });
  if (def.cols.includes('고객ID')) {
    const custs = tab === '고객' ? rows : await api({ action: 'list', tab: '고객', limit: 2000 });
    const name = Object.fromEntries(custs.map((c) => [c['고객ID'], c['고객사명']]));
    rows = rows.map((r) => ({ ...r, '고객사명': name[r['고객ID']] || r['고객명'] || '' }));
  }
  return rows;
}
const isNum = (tab, col) => (schema.TABS[tab]?.nums || []).includes(col);
const cmp = (tab, col, a, b) => (isNum(tab, col) ? Number(a) - Number(b) : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
const kv = (s) => { const i = String(s).indexOf('='); if (i < 0) die(`필터 형식 오류(열=값): ${s}`); return [s.slice(0, i), s.slice(i + 1)]; };

async function filtered(tab) {
  let rows = await loadRows(tab);
  const cols = new Set([...schema.TABS[tab].cols, '고객사명']);
  const need = (c) => { if (!cols.has(c)) die(`${tab} 탭에 없는 열: ${c} (열: ${[...cols].join(', ')})`); return c; };
  for (const s of flags.where || []) { const [c, v] = kv(s); need(c); const set = v.split('|'); rows = rows.filter((r) => set.includes(String(norm(r[c])))); }
  for (const s of flags.not || []) { const [c, v] = kv(s); need(c); const set = v.split('|'); rows = rows.filter((r) => !set.includes(String(norm(r[c])))); }
  for (const s of flags.between || []) { const [c, v] = kv(s); need(c); const [a, b] = v.split('..'); rows = rows.filter((r) => r[c] !== '' && cmp(tab, c, r[c], a) >= 0 && cmp(tab, c, r[c], b) <= 0); }
  for (const s of flags.gte || []) { const [c, v] = kv(s); need(c); rows = rows.filter((r) => r[c] !== '' && cmp(tab, c, r[c], v) >= 0); }
  for (const s of flags.lte || []) { const [c, v] = kv(s); need(c); rows = rows.filter((r) => r[c] !== '' && cmp(tab, c, r[c], v) <= 0); }
  for (const s of flags.contains || []) { const [c, v] = kv(s); need(c); rows = rows.filter((r) => String(norm(r[c])).includes(v)); }
  for (const c of flags.empty || []) { need(c); rows = rows.filter((r) => r[c] === ''); }
  for (const c of flags.nonempty || []) { need(c); rows = rows.filter((r) => r[c] !== ''); }
  for (const q of flags.customer || []) rows = rows.filter((r) => String(r['고객사명'] || '').includes(q) || String(r['고객명'] || '').includes(q));
  return rows;
}

if (cmd === 'query') {
  const tab = pos[1];
  if (!tab) die('사용법: query <탭> [--where 열=값] [--between 열=시작..끝] [--customer 이름] [--sort 열[:desc]] [--limit N] [--cols 열,열]');
  let rows = await filtered(tab);
  const total = rows.length;
  if (flag('sort')) { const [c, d] = String(flag('sort')).split(':'); rows = [...rows].sort((a, b) => (d === 'desc' ? -1 : 1) * cmp(tab, c, norm(a[c]), norm(b[c]))); }
  const limit = flag('limit') ? Number(flag('limit')) : 50;
  rows = rows.slice(0, limit);
  if (flag('cols')) { const cs = String(flag('cols')).split(','); rows = rows.map((r) => Object.fromEntries(cs.map((c) => [c, r[c]]))); }
  out({ ok: true, tab, total, returned: rows.length, rows });
} else if (cmd === 'agg') {
  const tab = pos[1], fn = flag('fn') || 'count', col = flag('col'), by = flag('group-by'), weight = flag('weight');
  if (!tab) die('사용법: agg <탭> --fn sum|count|avg|min|max [--col 열] [--weight 열] [--group-by 열] [필터...]');
  if (fn !== 'count' && !col) die('--col 필요');
  const rows = await filtered(tab);
  const groups = {};
  for (const r of rows) {
    const k = by ? String(norm(r[by])) || '(빈칸)' : '전체';
    const g = (groups[k] ??= { key: k, count: 0, n: 0, sum: 0, min: null, max: null });
    g.count++;
    if (col && r[col] !== '' && r[col] !== null) {
      let x = Number(r[col]); if (!isFinite(x)) die(`${col} 은(는) 숫자 열이 아님`);
      if (weight) x *= Number(r[weight] || 0);
      g.n++; g.sum += x; g.min = g.min === null ? x : Math.min(g.min, x); g.max = g.max === null ? x : Math.max(g.max, x);
    }
  }
  const val = (g) => ({ count: g.count, sum: g.sum, avg: g.n ? g.sum / g.n : null, min: g.min, max: g.max })[fn];
  const list = Object.values(groups).map((g) => ({ key: g.key, value: Math.round(val(g) * 100) / 100, rows: g.count, valuesUsed: g.n })).sort((a, b) => b.value - a.value);
  const all = Object.values(groups);
  const total = { rows: rows.length, value: fn === 'count' ? rows.length : fn === 'sum' ? Math.round(all.reduce((s, g) => s + g.sum, 0) * 100) / 100 : undefined };
  out({ ok: true, tab, fn, col: col || null, weight: weight || null, groupBy: by || null, total, groups: list });
} else if (cmd === 'append' || cmd === 'update' || cmd === 'doc-save') {
  const agent = flag('as');
  if (!agent || agent === true) die('--as <에이전트 이름> 필요(영업현황 | 계약수금 | 제안서 | 응대 | 오케스트레이터)');
  let data = {};
  if (flag('json')) { try { data = JSON.parse(flag('json')); } catch { die('--json 이 올바른 JSON이 아님'); } }
  if (cmd === 'append') {
    const tab = pos[1]; if (!tab) die('사용법: append <탭> --as 이름 --json \'{...}\'');
    out({ ok: true, ...(await api({ action: 'append', agent, tab, rows: Array.isArray(data) ? data : [data] })) });
  } else if (cmd === 'update') {
    const [tab, id] = [pos[1], pos[2]]; if (!tab || !id) die('사용법: update <탭> <ID> --as 이름 --json \'{열:값}\'');
    out({ ok: true, row: await api({ action: 'update', agent, tab, id, patch: data }) });
  } else {
    let content = '';
    if (flag('content-file')) content = fs.readFileSync(String(flag('content-file')), 'utf8');
    else if (flag('content-stdin')) content = fs.readFileSync(0, 'utf8');
    if (!content.trim()) die('doc-save: 본문이 비어 있음(--content-file 또는 --content-stdin)');
    out({ ok: true, ...(await api({ action: 'doc.save', agent, title: data.title, type: data.type, customerId: data.customerId, owner: data.owner, summary: data.summary, status: data.status, content })) });
  }
} else {
  console.log(`사용법: node tools/sheet.mjs <명령>
  today                         오늘 · 이번 달 · 다음 달 범위(날짜 계산은 이걸로)
  schema [탭]                   탭과 열 목록
  query <탭> [필터] [--sort 열[:desc]] [--limit N] [--cols a,b]
  agg <탭> --fn sum|count|avg|min|max [--col 열] [--weight 열] [--group-by 열] [필터]
  days <시작> <끝>              두 날짜 사이 일수(끝 − 시작). 남은 일수는 today 날짜와 종료일로 이 명령을 쓴다
  calc "<식>"                   산술(숫자와 + - * / ( ) 만)
  append <탭> --as 이름 --json '{...}'
  update <탭> <ID> --as 이름 --json '{열:값}'
  doc-save --as 이름 --json '{"title","type","customerId","owner","summary","status"}' --content-stdin|--content-file 경로
필터: --where 열=값(a|b 는 또는) --not 열=값 --between 열=시작..끝 --gte --lte --contains 열=텍스트 --empty 열 --nonempty 열 --customer 이름`);
  process.exit(cmd ? 1 : 0);
}
