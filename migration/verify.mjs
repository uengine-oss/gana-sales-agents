// 원본(엑셀 · CSV 직접 계산) ↔ 시트(API 재조회) 건수 · 합계 대조, 그리고 정리본과 셀 단위 비교
import fs from 'node:fs';
import { call } from './api.mjs';
import { parseWon, parseUsers, parseRate, parseCsv } from './lib.mjs';
const raw = JSON.parse(fs.readFileSync('data/raw_sales.json', 'utf8'));
const rawPrice = JSON.parse(fs.readFileSync('data/raw_price.json', 'utf8'));
const v = (c) => (c && c.v !== null && c.v !== undefined && c.v !== '' ? (typeof c.v === 'string' ? c.v.trim() : c.v) : '');
const body = (sheet, label, src = raw) => { const rows = src[sheet]; const i = rows.findIndex((r) => String(v(r.cells[0])) === label); return rows.slice(i + 1).filter((r) => r.cells.some((c) => v(c) !== '')); };
const sum = (a) => a.reduce((x, y) => x + y, 0);
const won = (c) => { const x = parseWon(v(c)); return typeof x === 'number' ? x : 0; };
const fmt = (n) => (typeof n === 'number' ? (Number.isInteger(n) ? n.toLocaleString('ko-KR') : n.toFixed(2)) : n);

const sheet = {};
for (const tab of ['고객', '담당자', '계약', '유지보수', '청구', '영업기회', 'CS이력', '제품가격']) sheet[tab] = await call({ action: 'list', tab, limit: 2000 });
const S = (tab, col) => sum(sheet[tab].map((r) => (typeof r[col] === 'number' ? r[col] : 0)));
const nonEmpty = (tab, col) => sheet[tab].filter((r) => r[col] !== '' && r[col] !== null).length;

const rows = []; // [항목, 원본, 시트]
const add = (item, a, b, note = '') => rows.push([item, a, b, a === b ? '일치' : note || '불일치']);

const cust = body('고객현황', 'No').filter((r) => /^\d+$/.test(String(v(r.cells[0]))));
const dec = JSON.parse(fs.readFileSync('data/decisions.json', 'utf8'));
const newN = (dec.newCustomers || []).length;
add('고객 건수 (원본 + 예정 고객 등록)', cust.length + newN, sheet['고객'].length);
add('  └ 고객현황 원본 고객', cust.length, sheet['고객'].filter((r) => r['상태'] !== '예정').length);
add('  └ 예정 고객(영업기회에서 등록)', newN, sheet['고객'].filter((r) => r['상태'] === '예정').length);
add('고객 사용자수 합', sum(cust.map((r) => { const x = parseUsers(v(r.cells[9])); return typeof x === 'number' ? x : 0; })), S('고객', '사용자수'));
add('담당자 건수', cust.length, sheet['담당자'].length);
add('고객 최초구축일 입력 건수', cust.filter((r) => v(r.cells[8]) !== '').length, nonEmpty('고객', '최초구축일'));

const ct = body('계약', '고객');
add('계약 건수', ct.length, sheet['계약'].length);
add('계약금액 합(원)', sum(ct.map((r) => won(r.cells[4]))), S('계약', '계약금액'));
for (const p of ['가나 독스볼트', '가나 DRM', '가나 프라이버시 스캐너']) add(`  └ ${p}`, sum(ct.filter((r) => v(r.cells[3]) === p).map((r) => won(r.cells[4]))), sum(sheet['계약'].filter((r) => r['제품'] === p).map((r) => r['계약금액'] || 0)));
add('계약일 입력 건수', ct.filter((r) => v(r.cells[5]) !== '').length, nonEmpty('계약', '계약일'));
add('검수일 입력 건수', ct.filter((r) => v(r.cells[6]) !== '').length, nonEmpty('계약', '검수일'));

const mt = body('유지보수', '고객사');
add('유지보수 건수', mt.length, sheet['유지보수'].length);
add('연 유지보수료 합(원)', sum(mt.map((r) => won(r.cells[4]))), S('유지보수', '연유지보수료'));
add('연 유지보수료 입력 건수', mt.filter((r) => v(r.cells[4]) !== '').length, nonEmpty('유지보수', '연유지보수료'));
add('무상 종료일 입력 건수', mt.filter((r) => v(r.cells[2]) !== '').length, nonEmpty('유지보수', '무상종료일'));
add('유지보수 상태 입력 건수(Y/N 5건 확정 포함)', mt.length, nonEmpty('유지보수', '상태'));
add('  └ 유상', mt.filter((r) => ['유상 계약', 'Y'].includes(v(r.cells[3]))).length, sheet['유지보수'].filter((r) => r['상태'] === '유상').length);
add('  └ 미계약', mt.filter((r) => ['미계약', 'N'].includes(v(r.cells[3]))).length, sheet['유지보수'].filter((r) => r['상태'] === '미계약').length);

const bl = body('2026 계산서', '고객사').filter((r) => v(r.cells[0]) && !String(v(r.cells[0])).startsWith('※'));
const cells = []; bl.forEach((r) => { for (let m = 0; m < 12; m++) { const s = v(r.cells[4 + m]); if (s) cells.push({ s, amt: won(r.cells[3]) }); } });
add('청구 회차 수 (가로 표의 표시 칸)', cells.length, sheet['청구'].length);
add('청구 금액 합(원)', sum(cells.map((c) => c.amt)), S('청구', '금액'));
for (const st of ['수금', '발행', '미수']) {
  add(`  └ ${st} 건수`, cells.filter((c) => c.s === st).length, sheet['청구'].filter((r) => r['상태'] === st).length);
  add(`  └ ${st} 금액(원)`, sum(cells.filter((c) => c.s === st).map((c) => c.amt)), sum(sheet['청구'].filter((r) => r['상태'] === st).map((r) => r['금액'] || 0)));
}

const op = body('영업기회', '사업명');
const rawAmt = sum(op.map((r) => won(r.cells[3])));
add('영업기회 건수', op.length, sheet['영업기회'].length);
add('예상금액 합(원)', rawAmt, S('영업기회', '예상금액'), `원본−시트 = ${fmt(rawAmt - S('영업기회', '예상금액'))} (가온전자 PoC 정정 72,000,000)`);
add('영업기회 고객ID 연결 건수', op.length, sheet['영업기회'].filter((r) => r['고객ID'] !== '').length);
const wRaw = sum(op.map((r) => { const p = parseRate(v(r.cells[5])); return won(r.cells[3]) * (typeof p === 'number' ? p : 0); }));
const wSheet = sum(sheet['영업기회'].map((r) => (r['예상금액'] || 0) * (r['확률'] || 0)));
add('확률 가중 예상금액(원)', Math.round(wRaw), Math.round(wSheet), `원본−시트 = ${fmt(Math.round(wRaw - wSheet))} (정정 72,000,000 × 확률 95% = 68,400,000)`);

const csv = parseCsv(fs.readFileSync('자료/CS_지원이력_내보내기.csv', 'utf8')).slice(1);
add('CS 건수', csv.length, sheet['CS이력'].length);
add('CS 소요시간 합(h)', Math.round(sum(csv.map((r) => Number(r[9]))) * 10) / 10, Math.round(S('CS이력', '소요시간') * 10) / 10);
for (const k of ['장애', '정기 점검', '교육 요청', '기술 문의', '기능 개선 요청', '업그레이드 문의']) add(`  └ ${k}`, csv.filter((r) => r[2] === k).length, sheet['CS이력'].filter((r) => r['유형'] === k).length);
add('CS 유상(건별) 건수', csv.filter((r) => r[10] === '유상(건별)').length, sheet['CS이력'].filter((r) => r['비용구분'] === '유상(건별)').length);

const pr = body('가격표', '제품', rawPrice);
add('가격표 건수', pr.length + 1, sheet['제품가격'].length, '시트는 V11 업그레이드(가격 미정) 1행 추가');
add('정가 합(원)', sum(pr.map((r) => won(r.cells[3]))), S('제품가격', '정가'));

console.log('| 항목 | 원본 | 시트 | 결과 |\n|---|---:|---:|---|');
rows.forEach(([a, b, c, d]) => console.log(`| ${a} | ${fmt(b)} | ${fmt(c)} | ${d} |`));
console.log(`\n요약: ${rows.filter((r) => r[3] === '일치').length}개 일치 / ${rows.filter((r) => r[3] !== '일치').length}개 차이(설명 있음)`);

// 정리본 ↔ 시트 셀 단위 비교
let diffs = 0, cellsChecked = 0;
for (const tab of Object.keys(sheet)) {
  const clean = JSON.parse(fs.readFileSync(`data/clean/${tab}.json`, 'utf8'));
  const cols = Object.keys(clean[0]);
  if (clean.length !== sheet[tab].length) { console.log(`${tab}: 행 수 다름`, clean.length, sheet[tab].length); diffs++; continue; }
  clean.forEach((r, i) => cols.forEach((c) => { cellsChecked++; if (String(r[c] ?? '') !== String(sheet[tab][i][c] ?? '')) { diffs++; if (diffs < 8) console.log(`${tab} ${i + 2}행 ${c}: 정리본 ${JSON.stringify(r[c])} / 시트 ${JSON.stringify(sheet[tab][i][c])}`); } }));
}
console.log(`\n정리본↔시트 셀 단위 비교: ${cellsChecked.toLocaleString()}칸 중 불일치 ${diffs}`);

// 유지보수료 ↔ 청구 금액 교차 점검
const per = { '월': 12, '분기': 4, '연': 1 };
const mismatch = [];
for (const m of sheet['유지보수']) {
  const bs = sheet['청구'].filter((b) => b['유지보수ID'] === m['유지보수ID']);
  if (!bs.length || m['연유지보수료'] === '' || !per[m['청구주기']]) continue;
  const expect = bs[0]['금액'] * per[m['청구주기']];
  if (Math.abs(expect - m['연유지보수료']) > per[m['청구주기']]) mismatch.push(`${m['유지보수ID']} ${m['고객ID']} ${m['제품']} 연 ${fmt(m['연유지보수료'])} vs 회당×${per[m['청구주기']]} = ${fmt(expect)}`);
}
console.log(`\n연 유지보수료 ↔ (청구 회당 금액×연 횟수) 불일치: ${mismatch.length}건`, mismatch.slice(0, 10));
