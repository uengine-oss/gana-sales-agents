#!/usr/bin/env node
// 엑셀 프로파일러 — 새 회사 엑셀을 처음 받았을 때 "무엇이 어떻게 지저분한지"를 한 번에 보여 준다.
// 사용: node profile-xlsx.mjs <파일.xlsx> [--md]      (exceljs 필요: npm i exceljs)
// 보여 주는 것: 시트별 머리글 행 위치 · 열별 값 유형 · 섞인 표기 패턴 · 빈칸 비율 · 가로 월 표 · 주석 행 · 시트 사이 연결키 후보
import ExcelJS from 'exceljs';
import path from 'node:path';

const file = process.argv[2];
if (!file) { console.error('사용법: node profile-xlsx.mjs <파일.xlsx>'); process.exit(1); }
const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(file);

const plain = (c) => {
  let v = c.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) v = v.result !== undefined ? v.result : v.text !== undefined ? v.text : v.richText ? v.richText.map((r) => r.text).join('') : JSON.stringify(v);
  return v instanceof Date ? { date: v.toISOString().slice(0, 10) } : v;
};
const mask = (s) => String(s).replace(/[0-9]+/g, (m) => '9'.repeat(Math.min(m.length, 4))).replace(/[가-힣]+/g, '가').replace(/[A-Za-z]+/g, 'A').slice(0, 26);
const looksDateish = (s) => /\d{2,4}\s*[-./년]\s*\d{1,2}/.test(s) || /^\d{2}\/\d{2}\/\d{2}$/.test(s);
const looksAmount = (s) => /^[\d,.]+\s*(억|만|원)?$/.test(s) || /[\d.]+\s*(억|만)/.test(s);

const sheets = [];
wb.eachSheet((ws) => {
  const rows = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => { const cells = []; for (let c = 1; c <= ws.columnCount; c++) cells.push(plain(row.getCell(c))); rows.push({ n, cells }); });
  const filled = (r) => r.cells.filter((v) => v !== null && v !== undefined && v !== '').length;
  // 머리글 행: 앞쪽 10행 중 문자 칸이 3개 이상이고 서로 다른 값이 많은 첫 행
  let h = rows.findIndex((r, i) => i < 10 && r.cells.filter((v) => typeof v === 'string' && v.trim()).length >= 3 && new Set(r.cells.filter(Boolean)).size >= 3);
  if (h < 0) h = 0;
  const head = rows[h].cells.map((v, i) => String(v ?? `(열${i + 1})`).trim());
  const body = rows.slice(h + 1).filter((r) => filled(r) > 0);
  const notes = body.filter((r) => filled(r) === 1 && typeof r.cells.find((v) => v) === 'string' && /^[※*★]/.test(String(r.cells.find((v) => v)))).map((r) => r.cells.find((v) => v));
  const data = body.filter((r) => filled(r) >= 2);
  const cols = head.map((name, j) => {
    const vals = data.map((r) => r.cells[j]).filter((v) => v !== null && v !== undefined && v !== '');
    const kinds = { 빈칸: data.length - vals.length, 숫자: 0, 날짜값: 0, 문자: 0 };
    const pat = {};
    const strs = [];
    vals.forEach((v) => { if (v && v.date) kinds.날짜값++; else if (typeof v === 'number') kinds.숫자++; else { kinds.문자++; strs.push(String(v).trim()); pat[mask(v)] = (pat[mask(v)] || 0) + 1; } });
    const dateish = strs.filter(looksDateish).length, amt = strs.filter(looksAmount).length;
    const flags = [];
    if (kinds.날짜값 && dateish) flags.push('날짜: 진짜 날짜값과 글자 날짜가 섞임');
    if (dateish >= 2 && Object.keys(pat).length > 1) flags.push(`날짜 표기 ${Object.keys(pat).length}종`);
    if (strs.some((s) => /^\d{2}\/\d{2}\/\d{2}$/.test(s))) flags.push('두 자리 연도(연/월/일 · 일/월/연 모호)');
    if (kinds.숫자 && amt) flags.push('금액: 숫자와 "8,500만"/"1.5억" 같은 글자가 섞임');
    if (strs.length && strs.filter((s) => /%$/.test(s)).length && kinds.숫자) flags.push('비율: 0.3 과 30% 가 섞임');
    if (strs.length && strs.filter((s) => /\d+\s*명$/.test(s)).length) flags.push('숫자에 단위 글자("명")가 붙음');
    const distinct = new Set(vals.map((v) => (v && v.date) || String(v).trim()));
    if (distinct.size <= 12 && distinct.size > 1 && kinds.문자) flags.push(`분류값 ${distinct.size}종: ${[...distinct].slice(0, 12).join(' / ')}`);
    if (kinds.문자 && [...distinct].some((v) => typeof v === 'string' && v !== v.trim())) flags.push('앞뒤 공백');
    return { name, n: vals.length, kinds, flags, pats: Object.entries(pat).sort((a, b) => b[1] - a[1]).slice(0, 6), samples: [...distinct].slice(0, 4), distinct };
  });
  const months = head.filter((x) => /^(\d{1,2})월$/.test(x)).length;
  sheets.push({ name: ws.name, dims: `${ws.rowCount}행 × ${ws.columnCount}열`, headerRow: rows[h].n, titleRows: h, dataRows: data.length, cols, notes, wide: months >= 6 });
});

// 시트 사이 연결키 후보: 한 시트 열의 값의 60% 이상이 다른 시트 열의 값 집합에 들어 있으면(안 맞는 값이 곧 확인할 대상) 같은 대상을 가리키는 열
const links = [];
for (const a of sheets) for (const ca of a.cols) {
  if (ca.distinct.size < 5) continue;
  for (const b of sheets) if (b !== a) for (const cb of b.cols) {
    if (cb.distinct.size < 5) continue;
    const inter = [...cb.distinct].filter((v) => ca.distinct.has(v)).length;
    const bigger = ca.distinct.size > cb.distinct.size || (ca.distinct.size === cb.distinct.size && sheets.indexOf(a) < sheets.indexOf(b));
    if (inter >= 5 && inter / cb.distinct.size >= 0.6 && bigger) links.push(`${b.name}.${cb.name} → ${a.name}.${ca.name} (${inter}/${cb.distinct.size} 일치${inter < cb.distinct.size ? ', 안 맞는 값: ' + [...cb.distinct].filter((v) => !ca.distinct.has(v)).slice(0, 5).join(', ') : ''})`);
  }
}

console.log(`# ${path.basename(file)} 프로파일\n`);
for (const s of sheets) {
  console.log(`## 시트 "${s.name}" — ${s.dims}, 머리글 ${s.headerRow}행(위에 제목 등 ${s.titleRows}행), 데이터 ${s.dataRows}행`);
  if (s.wide) console.log('- ⚠ 월이 가로로 펼쳐진 표 → 회차마다 한 줄로 세로화 필요');
  s.notes.forEach((n) => console.log(`- ⚠ 주석 행: ${String(n).slice(0, 90)}`));
  for (const c of s.cols) {
    console.log(`- **${c.name}** — 값 ${c.n}개 (빈칸 ${c.kinds.빈칸}, 숫자 ${c.kinds.숫자}, 날짜값 ${c.kinds.날짜값}, 글자 ${c.kinds.문자}) 예: ${c.samples.map((x) => (x && x.date) || x).join(' · ')}`);
    c.flags.forEach((f) => console.log(`  - ⚠ ${f}`));
    if (c.pats.length > 1 && (c.flags.some((f) => /표기|두 자리/.test(f)))) console.log(`  - 표기 패턴: ${c.pats.map(([p, k]) => `${p} ${k}건`).join(', ')}`);
  }
  console.log('');
}
console.log('## 시트 사이 연결 후보\n' + (links.length ? links.map((l) => '- ' + l).join('\n') : '- (없음)'));
