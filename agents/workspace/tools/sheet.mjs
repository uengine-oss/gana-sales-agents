#!/usr/bin/env node
// 영업 시트 도구 — 에이전트가 시트를 읽고 쓰는 유일한 통로. Apps Script 웹 앱만 호출한다.
// 숫자(합계 · 건수 · 날짜 범위 · 산술)는 모두 이 도구가 코드로 계산한다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
} else if (cmd === 'digest') {
  // 자주 묻는 현황 질문의 답을 코드가 한 번에 계산해 준다(조회 여러 번 + 암산을 대신함). 계산 기준은 앱 '오늘 챙길 일'과 같다.
  const kind = pos[1], T = kst(), cur = T.slice(0, 7), owner = typeof flag('owner') === 'string' ? flag('owner') : null;
  const TABS = ['고객', '담당자', '계약', '유지보수', '청구', '영업기회', 'CS이력', '활동이력', '산출물'];
  if (!['today', 'maintenance', 'billing', 'customer', 'pipeline'].includes(kind)) die('사용법: digest today | maintenance [--month next|this|YYYY-MM] [--owner 이름] | billing [--month this|next|YYYY-MM] | customer <고객사 이름> | pipeline [--owner 이름]');
  const multi = (await api({ action: 'list.multi', tabs: TABS })).tabs;
  const cname = Object.fromEntries(multi['고객'].map((c) => [c['고객ID'], c['고객사명']]));
  const mtOwner = Object.fromEntries(multi['유지보수'].map((m) => [m['유지보수ID'], m['담당영업']]));
  const dd = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
  const mine = (o) => !owner || o === owner;
  const sum = (a, f) => a.reduce((s, x) => s + (Number(f(x)) || 0), 0);
  const top = (a, n) => ({ total: a.length, shown: Math.min(n, a.length), rows: a.slice(0, n) });
  const monthOf = (m) => (m === 'next' ? addMonth(cur, 1) : m === 'this' || !m ? cur : m);
  const mtRow = (m) => ({ 고객사명: cname[m['고객ID']] || '', 제품: m['제품'], 상태: m['상태'], 무상종료일: m['무상종료일'], 남은일수: m['상태'] === '무상' && m['무상종료일'] ? dd(T, m['무상종료일']) : null, ...(m['상태'] !== '무상' && m['무상종료일'] && m['무상종료일'] < T ? { 무상종료후_경과일수: dd(m['무상종료일'], T) } : {}), 담당영업: m['담당영업'], 연유지보수료: m['연유지보수료'], 청구주기: m['청구주기'], 유상시작월: m['유상시작월'], 메모: m['메모'] });
  const billRow = (b) => ({ 고객사명: cname[b['고객ID']] || '', 제품: b['제품'], 청구월: b['청구월'], 금액: b['금액'], 상태: b['상태'], 담당영업: mtOwner[b['유지보수ID']] || '' });
  const oppRow = (o) => ({ 고객사명: cname[o['고객ID']] || o['고객명'], 사업명: o['사업명'], 제품: o['제품'], 단계: o['단계'], 확률: o['확률'], 예상금액: o['예상금액'], 다음할일: o['다음할일'], 기한: o['기한'], 기한지남일수: o['기한'] && o['기한'] < T ? dd(o['기한'], T) : 0, 담당영업: o['담당영업'], 메모: o['메모'] });
  const byStatus = (rows) => Object.fromEntries(['예정', '발행', '수금', '미수'].map((s) => { const r = rows.filter((b) => b['상태'] === s); return [s, { 건수: r.length, 합계: sum(r, (b) => b['금액']) }]; }));
  const MT = multi['유지보수'].filter((m) => mine(m['담당영업'])), BL = multi['청구'].filter((b) => mine(mtOwner[b['유지보수ID']])), OP = multi['영업기회'].filter((o) => mine(o['담당영업']));
  const soon = (from, to) => MT.filter((m) => m['상태'] === '무상' && m['무상종료일'] && m['무상종료일'] >= from && m['무상종료일'] <= to).sort((a, b) => (a['무상종료일'] < b['무상종료일'] ? -1 : 1)).map(mtRow);
  const lapsed = MT.filter((m) => m['상태'] !== '유상' && m['무상종료일'] && m['무상종료일'] < T).sort((a, b) => (a['무상종료일'] < b['무상종료일'] ? -1 : 1)).map(mtRow);
  const o = { ok: true, kind, today: T, ...(owner ? { owner } : {}) };
  if (kind === 'today') {
    const bill = BL.filter((b) => b['청구월'] === cur && b['상태'] === '예정'), late = BL.filter((b) => b['상태'] === '미수');
    const todo = OP.filter((x) => x['기한'] && x['기한'] < T && x['단계'] !== '실주').sort((a, b) => (a['기한'] < b['기한'] ? -1 : 1));
    const docs = multi['산출물'].filter((d) => d['상태'] === '초안' || d['상태'] === '승인대기');
    Object.assign(o, {
      무상종료임박_90일: { ...top(soon(T, kst(90)), 10) }, 갱신누락_무상종료후_유상아님: { ...top(lapsed, 10) },
      이번달_발행예정: { 월: cur, 건수: bill.length, 합계: sum(bill, (b) => b['금액']), ...top(bill.sort((a, b) => b['금액'] - a['금액']).map(billRow), 10) },
      수금지연_미수: { 건수: late.length, 합계: sum(late, (b) => b['금액']), ...top(late.sort((a, b) => (a['청구월'] < b['청구월'] ? -1 : 1)).map(billRow), 10) },
      기한지난_영업할일: top(todo.map(oppRow), 10), 승인대기_초안: { 건수: docs.length, 제목: docs.slice(0, 8).map((d) => d['제목']) },
    });
  } else if (kind === 'maintenance') {
    const m = flag('month'); let from, to;
    if (typeof flag('from') === 'string') { from = flag('from'); to = typeof flag('to') === 'string' ? flag('to') : from; } else { const r = monthRange(monthOf(m || 'next')); from = r.start; to = r.end; }
    const thisRest = to > monthRange(cur).end ? soon(kst(1), monthRange(cur).end) : [];
    Object.assign(o, { 기간: { from, to }, 무상종료_해당기간: top(soon(from, to), 30), ...(thisRest.length ? { 같은달_남은기간_무상종료: top(thisRest, 10) } : {}), 갱신누락_무상종료후_유상아님: { ...top(lapsed, 15), 상태별: Object.fromEntries(['무상', '협의중', '미계약'].map((s) => [s, lapsed.filter((x) => x['상태'] === s).length])) } });
  } else if (kind === 'billing') {
    const ym = monthOf(flag('month')), inMonth = BL.filter((b) => b['청구월'] === ym), late = BL.filter((b) => b['상태'] === '미수'), sent = BL.filter((b) => b['상태'] === '발행');
    Object.assign(o, {
      청구월: ym, 그달_상태별: byStatus(inMonth),
      그달_발행예정: { 건수: inMonth.filter((b) => b['상태'] === '예정').length, 합계: sum(inMonth.filter((b) => b['상태'] === '예정'), (b) => b['금액']), ...top(inMonth.filter((b) => b['상태'] === '예정').sort((a, b) => b['금액'] - a['금액']).map(billRow), 40) },
      수금지연_미수_전체: { 건수: late.length, 합계: sum(late, (b) => b['금액']), ...top(late.sort((a, b) => (a['청구월'] < b['청구월'] ? -1 : b['금액'] - a['금액'])).map(billRow), 25) },
      발행_수금대기_전체: { 건수: sent.length, 합계: sum(sent, (b) => b['금액']) },
    });
  } else if (kind === 'pipeline') {
    const stages = ['발굴', '견적', '제안', '협상', '수주 확정', '실주'];
    const st = Object.fromEntries(stages.map((s) => { const r = OP.filter((x) => x['단계'] === s); return [s, { 건수: r.length, 예상금액합: sum(r, (x) => x['예상금액']), 확률가중합: Math.round(sum(r, (x) => (Number(x['예상금액']) || 0) * (Number(x['확률']) || 0))) }]; }));
    const open = OP.filter((x) => x['단계'] !== '실주'), overdue = open.filter((x) => x['기한'] && x['기한'] < T);
    Object.assign(o, { 단계별: st, 실주제외_합계: { 건수: open.length, 예상금액합: sum(open, (x) => x['예상금액']), 확률가중합: Math.round(sum(open, (x) => (Number(x['예상금액']) || 0) * (Number(x['확률']) || 0))) }, 기한지난_할일: { 건수: overdue.length }, 금액큰순_상위: open.sort((a, b) => b['예상금액'] - a['예상금액']).slice(0, 6).map(oppRow), 메모: 'V11 업그레이드 건의 예상금액은 가격 미정 상태의 추정치' });
  } else {
    const q = pos.slice(2).join(' ').trim(); if (!q) die('사용법: digest customer <고객사 이름>');
    const hits = multi['고객'].filter((c) => String(c['고객사명']).includes(q));
    if (hits.length !== 1) { out({ ok: true, kind, today: T, 후보: hits.map((c) => ({ 고객사명: c['고객사명'], 업종: c['업종'], 지역: c['지역'] })), 안내: hits.length ? '고객이 여러 곳이라 하나로 정해지지 않음' : '일치하는 고객이 없음' }); process.exit(0); }
    const c = hits[0], id = c['고객ID'], by = (t) => multi[t].filter((r) => r['고객ID'] === id);
    const contracts = by('계약'), mts = by('유지보수'), bills = by('청구'), cs = by('CS이력').sort((a, b) => (a['시작일'] < b['시작일'] ? 1 : -1));
    const rank = { 미수: 0, 발행: 1, 예정: 2, 수금: 3 }, active = bills.filter((b) => b['상태'] !== '수금').sort((a, b) => rank[a['상태']] - rank[b['상태']] || (a['청구월'] < b['청구월'] ? -1 : 1));
    Object.assign(o, {
      고객: { 고객사명: c['고객사명'], 업종: c['업종'], 지역: c['지역'], 담당영업: c['담당영업'], 사용자수: c['사용자수'], 최초구축일: c['최초구축일'], 상태: c['상태'], 비고: c['비고'] },
      담당자: by('담당자').map((p) => ({ 이름: p['이름'], 부서직책: p['부서직책'], 연락처: p['연락처'] })),
      계약: { 건수: contracts.length, 금액합: sum(contracts, (r) => r['계약금액']), 목록: contracts.map((r) => ({ 계약명: r['계약명'], 구분: r['구분'], 제품: r['제품'], 계약금액: r['계약금액'], 계약일: r['계약일'], 검수일: r['검수일'], 담당영업: r['담당영업'] })) },
      유지보수: { 목록: mts.map(mtRow), 유상_연유지보수료합: sum(mts.filter((m) => m['상태'] === '유상'), (m) => m['연유지보수료']) },
      청구: { 상태별: byStatus(bills), 미수_발행_예정_앞쪽: active.slice(0, 8).map(billRow), 예정_전체건수: bills.filter((b) => b['상태'] === '예정').length },
      영업기회: by('영업기회').map(oppRow), CS이력: { 건수: cs.length, 유형별: Object.fromEntries([...new Set(cs.map((r) => r['유형']))].map((t) => [t, cs.filter((r) => r['유형'] === t).length])), 최근: cs.slice(0, 5).map((r) => ({ 시작일: r['시작일'], 유형: r['유형'], 제목: r['제목'], 비용구분: r['비용구분'] })) },
      활동이력_최근: by('활동이력').slice(-5).map((r) => ({ 일시: r['일시'], 유형: r['유형'], 내용: r['내용'] })),
    });
  }
  out(o);
} else if (cmd === 'paid-start') {
  // 유상 유지보수 시작월 제안: 무상 종료가 아직이면 종료 다음 날이 속한 달, 이미 지났거나 없으면 오늘이 속한 달
  const id = pos[1]; if (!id) die('사용법: paid-start <유지보수ID>');
  const m = (await api({ action: 'list', tab: '유지보수', where: { '유지보수ID': id } }))[0];
  if (!m) die('유지보수ID 를 찾을 수 없음: ' + id);
  const t = kst();
  if (m['무상종료일'] && m['무상종료일'] > t) {
    const next = new Date(Date.parse(m['무상종료일'] + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
    out({ ok: true, maintenanceId: id, suggestedStartMonth: next.slice(0, 7), basis: `무상 종료일(${m['무상종료일']}) 다음 날(${next})이 속한 달`, today: t });
  } else out({ ok: true, maintenanceId: id, suggestedStartMonth: t.slice(0, 7), basis: m['무상종료일'] ? `무상 종료일(${m['무상종료일']})이 이미 지남 → 오늘이 속한 달` : '무상 종료일 없음 → 오늘이 속한 달', today: t });
} else if (cmd === 'billing-plan') {
  // 청구규칙 탭에 따라 앞으로 발행할 회차를 청구 탭에 '예정'으로 만든다. --apply 없으면 미리보기만.
  const apply = !!flag('apply'), agent = flag('as');
  if (apply && (!agent || agent === true)) die('--apply 는 --as <에이전트 이름> 필요');
  const today = kst(), cur = today.slice(0, 7);
  const through = flag('through') ? String(flag('through')) : addMonth(cur, 12);
  if (!/^\d{4}-\d{2}$/.test(through)) die('--through 는 YYYY-MM');
  const rules = Object.fromEntries((await api({ action: 'list', tab: '청구규칙', limit: 100 })).map((r) => [r['청구주기'], r]));
  for (const k of ['월', '분기', '연', '연(신규)']) if (!rules[k]) die('청구규칙 탭에 없는 규칙: ' + k);
  if (rules['연']['기준'] !== '기존청구월' || rules['연(신규)']['기준'] !== '유상시작월') die('청구규칙 탭의 연 청구 기준 키워드를 이 도구가 해석하지 못함');
  const ruleMonths = (k) => String(rules[k]['청구월']).split(',').map((x) => Number(x.trim())).filter(Boolean);
  const per = { '월': 12, '분기': 4, '연': 1 };
  const custName = Object.fromEntries((await api({ action: 'list', tab: '고객', limit: 2000 })).map((c) => [c['고객ID'], c['고객사명']]));
  let maints = await api({ action: 'list', tab: '유지보수', limit: 2000 });
  if (flag('maint')) maints = maints.filter((m) => m['유지보수ID'] === flag('maint'));
  if (flag('maint') && !maints.length) die('유지보수ID 를 찾을 수 없음: ' + flag('maint'));
  const bills = await api({ action: 'list', tab: '청구', limit: 2000 });
  const have = new Set(bills.map((b) => b['청구ID']));
  const planned = [], skipped = [], gaps = [], stale = [];
  for (const m of maints.filter((x) => x['상태'] === '유상')) {
    const name = `${custName[m['고객ID']] || m['고객ID']} ${m['제품']}`;
    const cycle = m['청구주기'], fee = m['연유지보수료'];
    if (!per[cycle] || fee === '' || !(fee > 0)) { skipped.push({ id: m['유지보수ID'], name, reason: `유상인데 청구주기(${cycle || '빈칸'}) 또는 연유지보수료(${fee === '' ? '빈칸' : fee})가 없음 → 확인 필요` }); continue; }
    const mine = bills.filter((b) => b['유지보수ID'] === m['유지보수ID']);
    const S = m['유상시작월'] || '';
    const lower = S && S > cur ? S : cur;
    const amount = Math.round(fee / per[cycle]);
    let months = [];
    if (cycle === '연') {
      const actual = [...new Set(mine.filter((b) => b['상태'] !== '예정').map((b) => Number(b['청구월'].slice(5))))];
      const sched = [...new Set(mine.map((b) => Number(b['청구월'].slice(5))))];
      const base = actual.length ? actual : S ? [Number(S.slice(5))] : sched;
      if (base.length !== 1) { skipped.push({ id: m['유지보수ID'], name, reason: base.length ? `연 청구월이 여러 달(${base.join(',')}) → 확인 필요` : '연 청구인데 지난 청구 이력도 유상시작월도 없음 → 확인 필요' }); continue; }
      for (let ym = lower; ym <= through; ym = addMonth(ym, 1)) if (Number(ym.slice(5)) === base[0]) months.push(ym);
    } else {
      const rm = ruleMonths(cycle);
      for (let ym = lower; ym <= through; ym = addMonth(ym, 1)) if (rm.includes(Number(ym.slice(5)))) months.push(ym);
      // 올해 이미 지난 규칙 월 중 중간에 빠진 회차(뒤쪽 회차는 있는데 앞쪽이 없는 경우)
      const year = cur.slice(0, 4), lastBilled = mine.map((b) => b['청구월']).filter((x) => x.startsWith(year)).sort().pop();
      for (let ym = `${year}-01`; ym < cur; ym = addMonth(ym, 1)) if (rm.includes(Number(ym.slice(5))) && (!S || ym >= S) && lastBilled && ym < lastBilled && !mine.some((b) => b['청구월'] === ym)) gaps.push({ id: m['유지보수ID'], name, month: ym });
    }
    for (const b of mine.filter((x) => x['상태'] === '예정')) if (b['금액'] !== amount || !months.includes(b['청구월'])) stale.push({ billId: b['청구ID'], name, month: b['청구월'], amount: b['금액'], plannedAmount: amount, note: months.includes(b['청구월']) ? '금액이 다름' : '현재 규칙에 없는 월' });
    for (const ym of months) {
      const id = `BL-${m['유지보수ID']}-${ym.replace('-', '')}`;
      if (have.has(id)) continue;
      planned.push({ '청구ID': id, '유지보수ID': m['유지보수ID'], '고객ID': m['고객ID'], '제품': m['제품'], '청구월': ym, '금액': amount, '상태': '예정', '비고': '청구규칙에 따라 생성', _name: name, _cycle: cycle });
    }
  }
  const byMonth = {}, byMaint = {};
  planned.forEach((r) => { byMonth[r['청구월']] = (byMonth[r['청구월']] || 0) + 1; const k = r['유지보수ID']; (byMaint[k] ??= { id: k, name: r._name, cycle: r._cycle, amountEach: r['금액'], months: [] }).months.push(r['청구월']); });
  let created = 0;
  if (apply && planned.length) {
    const rows = planned.map(({ _name, _cycle, ...r }) => r);
    for (let i = 0; i < rows.length; i += 100) { const r = await api({ action: 'append', agent, tab: '청구', rows: rows.slice(i, i + 100), ...who2() }); created += r.ids.length; }
  }
  function who2() { return { reason: '청구규칙에 따른 예정 회차 생성' + (flag('maint') ? ` (${flag('maint')})` : ''), ...(typeof flag('by') === 'string' ? { by: flag('by') } : {}) }; }
  const total = planned.reduce((s, r) => s + r['금액'], 0);
  out({ ok: true, mode: apply ? 'applied' : 'preview', today, through, plannedRows: planned.length, createdRows: created, plannedAmountTotal: total, byMonth, contractsWithNewRows: Object.keys(byMaint).length, ...(flag('detail') || Object.keys(byMaint).length <= 5 ? { contracts: Object.values(byMaint).map((x) => ({ ...x, months: x.months.length > 4 ? `${x.months[0]} ~ ${x.months[x.months.length - 1]} (${x.months.length}회)` : x.months.join(',') })) } : { contractsNote: '계약별 목록은 --detail 로 본다' }), skipped, gaps, stale });
} else if (cmd === 'doc-spec') {
  console.log(fs.readFileSync(path.join(here, '..', '.claude', 'skills', 'gana-docx', 'SKILL.md'), 'utf8'));
} else if (cmd === 'append' || cmd === 'update' || cmd === 'doc-save' || cmd === 'doc-docx') {
  const agent = flag('as');
  if (!agent || agent === true) die('--as <에이전트 이름> 필요(영업현황 | 계약수금 | 제안서 | 응대 | 오케스트레이터)');
  const who = () => ({ ...(typeof flag('by') === 'string' ? { by: flag('by') } : {}), ...(typeof flag('reason') === 'string' ? { reason: flag('reason') } : {}) });
  let data = {};
  if (flag('json')) { try { data = JSON.parse(flag('json')); } catch { die('--json 이 올바른 JSON이 아님'); } }
  if (cmd === 'append') {
    const tab = pos[1]; if (!tab) die('사용법: append <탭> --as 이름 --json \'{...}\'');
    out({ ok: true, ...(await api({ action: 'append', agent, tab, rows: Array.isArray(data) ? data : [data], ...who() })) });
  } else if (cmd === 'update') {
    const [tab, id] = [pos[1], pos[2]]; if (!tab || !id) die('사용법: update <탭> <ID> --as 이름 --json \'{열:값}\'');
    out({ ok: true, ...(await api({ action: 'update', agent, tab, id, patch: data, ...who() })) });
  } else if (cmd === 'doc-docx') {
    // 명세(JSON) → 회사 양식 워드 파일 + 앱 미리보기 + 검토 메모. 고객용 본문에 내부 표현이 있으면 만들지 않는다.
    let raw = '';
    if (flag('spec')) raw = fs.readFileSync(String(flag('spec')), 'utf8'); else if (flag('spec-stdin')) raw = fs.readFileSync(0, 'utf8');
    if (!raw.trim()) die('doc-docx: 명세가 비어 있음(--spec-stdin 또는 --spec 경로). 형식은 `node tools/sheet.mjs doc-spec`');
    let spec; try { spec = JSON.parse(raw); } catch (e) { die('명세가 올바른 JSON이 아님: ' + e.message); }
    const { buildDocument } = await import(pathToFileURL(path.join(here, '..', '.claude', 'skills', 'gana-docx', 'build.mjs')).href);
    let built;
    try { built = await buildDocument(spec, { outDir: path.join(here, '..', 'out') }); } catch (e) { die(e.message); }
    let customerId = spec.customerId || '';
    if (!customerId) { const hit = (await api({ action: 'list', tab: '고객', limit: 2000 })).filter((c) => c['고객사명'] === spec.customer); if (hit.length === 1) customerId = hit[0]['고객ID']; }
    let title = spec.title.includes(spec.customer) ? spec.title : `${spec.customer} ${spec.title}`;
    // 같은 고객 · 같은 제목의 문서가 이미 있으면 v2, v3 … 로 구분한다
    const sameTitle = (await api({ action: 'list', tab: '산출물', limit: 2000 })).filter((r) => r['제목'] === title || String(r['제목']).startsWith(title + ' v'));
    if (sameTitle.length) title = `${title} v${sameTitle.length + 1}`;
    const bytes = fs.readFileSync(built.docxPath);
    const saved = await api({ action: 'doc.save', agent, title, fileName: title, type: spec.type, customerId, owner: spec.owner, summary: spec.summary, status: '초안',
      content: built.previewMd, reviewMemo: built.reviewText, fileBase64: bytes.toString('base64'), fileExt: 'docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ...who() });
    out({ ok: true, ...saved, title, pages: built.totalPages, tocPages: built.tocPages, quoteTotals: built.quoteTotals, warnings: built.warnings, localFile: built.docxPath, reviewMemo: built.reviewText });
  } else {
    let content = '';
    if (flag('content-file')) content = fs.readFileSync(String(flag('content-file')), 'utf8');
    else if (flag('content-stdin')) content = fs.readFileSync(0, 'utf8');
    if (!content.trim()) die('doc-save: 본문이 비어 있음(--content-file 또는 --content-stdin)');
    // 고객에게 나가는 글(답변 메일 · 견적 · 제안서)은 내부 번호 · 작업 메모를 본문에 넣지 않는다. 근거는 reviewMemo 로 분리한다.
    if (['답변메일', '견적', '견적서', '제안서', '보고서'].includes(data.type)) {
      const bad = [[/\b(CU|CT|CO|MT|BL|OP|AC|CS|PR|DC|TK|AL|CH|RL)\d{3,}\b/, '내부 번호'], [/#\d{4,}/, '내부 번호'], [/sheet\.mjs|\bcalc\b|\bagg\b|billing-plan|doc-save|\.mjs/i, '도구 · 명령어'], [/시트|도구|에이전트|제품가격|청구규칙|감사로그/, '내부 시스템 용어'], [/확인 ?필요|검토 ?필요|가정|추정치|초안|TODO|내부용/, '작업 메모']]
        .map(([re, why]) => { const m = content.match(re); return m ? `"${m[0]}"(${why})` : null; }).filter(Boolean);
      if (bad.length) die(`고객용 본문에 내부 표현이 있음: ${bad.join(', ')} — 본문에서 빼고 reviewMemo(검토 메모)로 옮기세요`);
    }
    out({ ok: true, ...(await api({ action: 'doc.save', agent, title: data.title, type: data.type, customerId: data.customerId, owner: data.owner, summary: data.summary, status: data.status, content, reviewMemo: data.reviewMemo, ...who() })) });
  }
} else {
  console.log(`사용법: node tools/sheet.mjs <명령>
  today                         오늘 · 이번 달 · 다음 달 범위(날짜 계산은 이걸로)
  schema [탭]                   탭과 열 목록
  query <탭> [필터] [--sort 열[:desc]] [--limit N] [--cols a,b]
  agg <탭> --fn sum|count|avg|min|max [--col 열] [--weight 열] [--group-by 열] [필터]
  days <시작> <끝>              두 날짜 사이 일수(끝 − 시작). 남은 일수는 today 날짜와 종료일로 이 명령을 쓴다
  calc "<식>"                   산술(숫자와 + - * / ( ) 만)
  append <탭> --as 이름 [--by 요청자 --reason "요청 원문"] --json '{...}'
  update <탭> <ID> --as 이름 [--by 요청자 --reason "요청 원문"] --json '{열:값}'   (삭제 · 값 비우기는 불가, 감사로그에 이전→이후가 남음)
  digest today|maintenance|billing|customer <이름>|pipeline   자주 묻는 현황의 답을 한 번에 계산(조회 여러 번 대신 이걸 먼저 쓴다)
  paid-start <유지보수ID>       유상 시작월 제안(무상 종료 전이면 종료 다음 달, 아니면 오늘 달)
  billing-plan [--maint ID] [--through YYYY-MM] [--detail] [--apply --as 이름]   청구규칙 탭대로 앞으로의 회차를 '예정'으로 생성(미리보기가 기본)
  doc-save --as 이름 --json '{"title","type","customerId","owner","summary","status","reviewMemo"}' --content-stdin|--content-file 경로   (메일 · 확인 목록 등 글 문서)
  doc-docx --as 이름 --spec-stdin|--spec 경로   회사 양식 워드 문서(제안서 · 견적서 · 보고서). 명세 형식은 doc-spec
  doc-spec                      워드 문서 명세 형식과 작성 규칙
필터: --where 열=값(a|b 는 또는) --not 열=값 --between 열=시작..끝 --gte --lte --contains 열=텍스트 --empty 열 --nonempty 열 --customer 이름`);
  process.exit(cmd ? 1 : 0);
}
