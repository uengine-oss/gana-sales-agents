// 원본(영업관리 엑셀 · 가격표 · CS CSV) → 시트 탭별 정리본(data/clean/*.json) + 확인 필요 목록(data/issues.json)
// 애매한 값은 임의로 고치지 않고 비워 둔 채 issues 에 올린다. 사용자가 정한 정정(decisions.json)만 적용한다.
import fs from 'node:fs';
import { parseDate, parseWon, parseUsers, parseRate, parseCsv, pad, dayNum, addYear, TODAY } from './lib.mjs';

const raw = JSON.parse(fs.readFileSync('data/raw_sales.json', 'utf8'));
const rawPrice = JSON.parse(fs.readFileSync('data/raw_price.json', 'utf8'));
const decisions = fs.existsSync('data/decisions.json') ? JSON.parse(fs.readFileSync('data/decisions.json', 'utf8')) : {};
const val = (c) => (c && c.v !== null && c.v !== undefined && c.v !== '' ? (typeof c.v === 'string' ? c.v.trim() : c.v) : '');

function table(sheet, headerLabel) {
  const rows = raw[sheet] || rawPrice[sheet];
  const headerIdx = rows.findIndex((r) => String(val(r.cells[0])) === headerLabel);
  if (headerIdx < 0) throw new Error(`${sheet}: 머리글 '${headerLabel}' 행을 찾지 못함`);
  const head = rows[headerIdx].cells.map((c) => String(val(c)));
  return rows.slice(headerIdx + 1).map((r) => {
    const o = { _row: r.n };
    head.forEach((h, i) => { o[h] = val(r.cells[i]); });
    return o;
  }).filter((o) => Object.entries(o).some(([k, v]) => k !== '_row' && v !== ''));
}

const issues = [];
const twoDigit = [];
const note2 = (sheet, row, field, rawv, chosen, rule) => twoDigit.push({ sheet, row, field, raw: rawv, chosen, rule });
let issueSeq = 0;
const issue = (cat, sheet, row, field, original, proposal, note, extra = {}) =>
  issues.push({ id: 'Q' + pad(++issueSeq), cat, sheet, row, field, original, proposal, note, ...extra });

// ── 원본 읽기 ──
const custRaw = table('고객현황', 'No').filter((r) => typeof r['No'] === 'number' || /^\d+$/.test(String(r['No'])));
const contractRaw = table('계약', '고객');
const mtRaw = table('유지보수', '고객사');
const billRaw = table('2026 계산서', '고객사').filter((r) => r['고객사'] && !String(r['고객사']).startsWith('※'));
const oppRaw = table('영업기회', '사업명');
const priceRaw = table('가격표', '제품');
const footnote = raw['고객현황'].map((r) => String(val(r.cells[0]))).find((s) => s.startsWith('※')) || '';

// ── 고객 / 담당자 ──
const custId = {};
custRaw.forEach((r) => { custId[r['고객사명']] = 'CU' + pad(+r['No']); });
const newCust = [];
(decisions.newCustomers || []).forEach((n, i) => {
  const id = 'CU' + pad(custRaw.length + i + 1);
  const owners = [...new Set(oppRaw.filter((o) => o['고객(예정 포함)'] === n.name).map((o) => o['담당']))];
  if (!n.owner && owners.length !== 1) issue('연결', '영업기회', '', '담당', `${n.name}: ${owners.join(', ')}`, '', '신규 고객의 영업기회 담당자가 한 명이 아님');
  custId[n.name] = id;
  newCust.push({ '고객ID': id, '고객사명': n.name, '업종': n.industry, '지역': n.region, '담당영업': n.owner || (owners.length === 1 ? owners[0] : ''), '최초구축일': '', '사용자수': '', '비고': '영업기회에서 등록한 예정 고객', '상태': '예정' });
});
const idOf = (name) => custId[name] || '';

// ── 계약 (날짜 쌍 대조) ──
const contracts = contractRaw.map((r, i) => {
  const id = 'CO' + pad(i + 1);
  const a = parseDate(r['계약일']), b = parseDate(r['검수일']);
  const cands = (p) => (p ? [p.iso, ...(p.alt ? [p.alt] : [])] : [null]);
  const ok = (x, y) => x && y && dayNum(y) - dayNum(x) >= 0 && dayNum(y) - dayNum(x) <= 1100;
  let sd = a && !a.error ? a.iso : '', ed = b && !b.error ? b.iso : '';
  if (a?.error) issue('날짜', '계약', r._row, '계약일', r['계약일'], '', a.error);
  if (b?.error) issue('날짜', '계약', r._row, '검수일', r['검수일'], '', b.error);
  if (a?.twoDigit || b?.twoDigit) {
    const combos = [];
    for (const x of cands(a)) for (const y of cands(b)) if (!x || !y || ok(x, y)) combos.push([x, y]);
    const primary = combos.find(([x, y]) => x === (a?.iso ?? null) && y === (b?.iso ?? null));
    if (combos.length === 1) { sd = combos[0][0] || ''; ed = combos[0][1] || ''; if (a?.twoDigit) note2('계약', r._row, '계약일', r['계약일'], sd, '계약일≤검수일(3년 이내)을 만족하는 해석이 하나뿐'); if (b?.twoDigit) note2('계약', r._row, '검수일', r['검수일'], ed, '계약일≤검수일(3년 이내)을 만족하는 해석이 하나뿐'); }
    else if (primary && combos.length >= 1 && !(a?.alt && b?.alt)) { sd = primary[0] || ''; ed = primary[1] || ''; if (a?.twoDigit) note2('계약', r._row, '계약일', r['계약일'], sd, '연/월/일 해석(다른 날짜 칸이 명확해 충돌 없음)'); if (b?.twoDigit) note2('계약', r._row, '검수일', r['검수일'], ed, '연/월/일 해석(다른 날짜 칸이 명확해 충돌 없음)'); }
    else { issue('날짜', '계약', r._row, '계약일/검수일', `${r['계약일']} / ${r['검수일']}`, '', '두 자리 연도 표기를 연/월/일로 볼지 일/월/연으로 볼지 확정 불가', { customer: r['고객'] }); sd = ''; ed = ''; }
  } else if (sd && ed && !ok(sd, ed)) {
    issue('날짜', '계약', r._row, '계약일/검수일', `${sd} / ${ed}`, '', '검수일이 계약일보다 빠르거나 3년 넘게 차이(표기는 명확해서 값은 그대로 입력함)', { customer: r['고객'], info: true });
  }
  const amt = parseWon(r['계약금액']);
  if (amt && amt.error) issue('금액', '계약', r._row, '계약금액', r['계약금액'], '', amt.error);
  if (!idOf(r['고객'])) issue('연결', '계약', r._row, '고객', r['고객'], '', '고객현황에 없는 고객');
  return { _row: r._row, '계약ID': id, '고객ID': idOf(r['고객']), '계약명': r['계약명'], '구분': r['구분'], '제품': r['제품'],
    '계약금액': amt && !amt.error ? amt : '', '계약일': sd, '검수일': ed, '담당영업': r['담당'] };
});

// ── 고객 최초구축일: 해당 고객 신규 구축 계약의 가장 이른 검수일과 대조 ──
const firstInspect = {};
contracts.filter((c) => c['구분'] === '신규 구축' && c['검수일']).forEach((c) => {
  if (!firstInspect[c['고객ID']] || c['검수일'] < firstInspect[c['고객ID']]) firstInspect[c['고객ID']] = c['검수일'];
});
const customers = [], contacts = [], custInfo = {};
custRaw.forEach((r) => {
  const id = custId[r['고객사명']];
  const d = parseDate(r['최초구축일']);
  let built = '';
  if (d?.error) issue('날짜', '고객현황', r._row, '최초구축일', r['최초구축일'], '', d.error, { customer: r['고객사명'] });
  else if (d) {
    built = d.iso;
    if (d.twoDigit) {
      const ref = firstInspect[id];
      const near = (x) => ref && Math.abs(dayNum(x) - dayNum(ref)) <= 400;
      if (d.alt && ref && near(d.alt) && !near(d.iso)) { issue('날짜', '고객현황', r._row, '최초구축일', r['최초구축일'], d.alt, '일/월/연으로 읽어야 계약 자료와 맞음', { customer: r['고객사명'] }); built = ''; }
      else if (d.alt && ref && near(d.iso)) note2('고객현황', r._row, '최초구축일', r['최초구축일'], d.iso, '해당 고객 신규 구축 검수일과 400일 이내');
      else if (d.alt && !ref) { issue('날짜', '고객현황', r._row, '최초구축일', r['최초구축일'], '', '두 자리 연도 표기이고 대조할 계약이 없음', { customer: r['고객사명'] }); built = ''; }
    }
  }
  const users = parseUsers(r['사용자수']);
  if (users && users.error) issue('형식', '고객현황', r._row, '사용자수', r['사용자수'], '', users.error);
  custInfo[id] = { name: r['고객사명'], owner: r['담당영업'], products: r['구축제품'], built, rawBuilt: r['최초구축일'] };
  customers.push({ _row: r._row, '고객ID': id, '고객사명': r['고객사명'], '업종': r['업종'], '지역': r['지역'], '담당영업': r['담당영업'],
    '최초구축일': built, '사용자수': users && !users.error ? users : '', '비고': r['비고'], '상태': '' });
  const parts = String(r['고객 담당자']).split(/\s+/);
  contacts.push({ _row: r._row, '담당ID': 'CT' + pad(+r['No']), '고객ID': id, '이름': parts[0] || '', '부서직책': parts.slice(1).join(' '), '연락처': r['연락처'], '비고': '' });
});

for (const c of customers) {
  const ref = firstInspect[c['고객ID']];
  if (c['최초구축일'] && ref && Math.abs(dayNum(c['최초구축일']) - dayNum(ref)) > 400)
    issue('날짜', '고객현황', c._row, '최초구축일', `${c['고객사명']}: ${c['최초구축일']}`, '', `계약 시트의 첫 검수일(${ref})과 1년 넘게 다름. 표기는 명확해서 값은 그대로 입력함`, { customer: c['고객사명'], info: true });
}
// ── 유지보수 ──
const prodKey = (s) => String(s).replace(/^가나\s*/, '').trim();
const statusMap = { '유상 계약': '유상', '무상 중': '무상', '무상': '무상', '협의중': '협의중', '미계약': '미계약' };
const billIndex = {};
billRaw.forEach((b) => { (billIndex[`${b['고객사']}|${prodKey(b['제품'])}`] ??= []).push(b); });
const maints = mtRaw.map((r, i) => {
  const id = 'MT' + pad(i + 1);
  const d = parseDate(r['무상 종료']);
  let end = '';
  const ref = contracts.find((c) => c['고객ID'] === idOf(r['고객사']) && prodKey(c['제품']) === prodKey(r['제품']) && c['구분'] === '신규 구축' && c['검수일']);
  const refEnd = ref ? addYear(ref['검수일']) : '';
  if (d?.error) issue('날짜', '유지보수', r._row, '무상 종료', r['무상 종료'], '', d.error, { customer: r['고객사'] });
  else if (d) {
    end = d.iso;
    if (d.twoDigit) {
      const near = (x) => refEnd && Math.abs(dayNum(x) - dayNum(refEnd)) <= 45;
      if (d.alt && near(d.alt) && !near(d.iso)) { issue('날짜', '유지보수', r._row, '무상 종료', r['무상 종료'], d.alt, '일/월/연으로 읽어야 검수일+1년과 맞음', { customer: r['고객사'] }); end = ''; }
      else if (near(d.iso)) note2('유지보수', r._row, '무상 종료', r['무상 종료'], d.iso, '구축 검수일+1년과 45일 이내');
      else if (!near(d.iso)) { issue('날짜', '유지보수', r._row, '무상 종료', r['무상 종료'], '', refEnd ? `두 자리 연도 표기. 검수일+1년(${refEnd})과도 안 맞음` : '두 자리 연도 표기이고 대조할 구축 계약이 없음', { customer: r['고객사'] }); end = ''; }
    }
  }
  let status = statusMap[r['유지보수 상태']];
  if (!status && decisions.statusFix?.[id]) status = decisions.statusFix[id];
  if (!status) {
    const hasBill = (billIndex[`${r['고객사']}|${prodKey(r['제품'])}`] || []).length > 0;
    issue('상태', '유지보수', r._row, '유지보수 상태', r['유지보수 상태'], r['유지보수 상태'] === 'Y' ? '유상' : '미계약',
      `Y/N 표기. 연 유지보수료 ${r['연 유지보수료'] || '없음'}, 계산서 시트 ${hasBill ? '있음' : '없음'}`, { customer: r['고객사'] });
    status = '';
  }
  const fee = parseWon(r['연 유지보수료']);
  if (fee && fee.error) issue('금액', '유지보수', r._row, '연 유지보수료', r['연 유지보수료'], '', fee.error);
  if (!idOf(r['고객사'])) issue('연결', '유지보수', r._row, '고객사', r['고객사'], '', '고객현황에 없는 고객');
  if (status === '무상' && end && end < TODAY) issue('상태', '유지보수', r._row, '유지보수 상태', `${r['유지보수 상태']} / 무상 종료 ${end}`, '', '무상 종료일이 이미 지났는데 상태가 무상', { customer: r['고객사'], info: true });
  return { _row: r._row, '유지보수ID': id, '고객ID': idOf(r['고객사']), '제품': r['제품'], '무상종료일': end, '상태': status,
    '연유지보수료': fee && !fee.error ? fee : '', '청구주기': r['청구 주기'], '담당영업': r['담당'], '메모': r['메모'], _cust: r['고객사'], _rawStatus: r['유지보수 상태'] };
});
const mtIndex = {};
maints.forEach((m) => { (mtIndex[`${m._cust}|${prodKey(m['제품'])}`] ??= []).push(m); });

// 청구주기 빈칸: 계산서 시트의 주기로 채울 수 있는지(제안만, 적용 안 함)
maints.filter((m) => m['청구주기'] === '' && (m['상태'] === '유상' || m._rawStatus === '유상 계약')).forEach((m) => {
  const b = (billIndex[`${m._cust}|${prodKey(m['제품'])}`] || [])[0];
  issue('청구주기', '유지보수', m._row, '청구 주기', '(빈칸)', b ? b['주기'] : '', b ? '계산서 시트에 같은 고객·제품이 있음' : '유상 계약인데 청구 주기도 계산서도 없음', { customer: m._cust, product: m['제품'] });
});

// ── 청구: 가로 12칸 → 회차별 1행 ──
const bills = [];
const STAT = { '수금': '수금', '미수': '미수', '발행': '발행' };
billRaw.forEach((b) => {
  const key = `${b['고객사']}|${prodKey(b['제품'])}`;
  const ms = mtIndex[key] || [];
  if (ms.length !== 1) { issue('연결', '2026 계산서', b._row, '고객사/제품', `${b['고객사']} / ${b['제품']}`, '', ms.length ? '유지보수 행이 여러 개' : '유지보수 시트에 같은 고객·제품이 없음'); }
  const m = ms.length === 1 ? ms[0] : null;
  const amt = parseWon(b['회당 금액']);
  if (m) {
    if (m['청구주기'] && m['청구주기'] !== b['주기']) issue('청구주기', '2026 계산서', b._row, '주기', `계산서 ${b['주기']} / 유지보수 ${m['청구주기']}`, '', '두 시트의 청구 주기가 다름', { customer: b['고객사'], product: b['제품'] });
  }
  for (let mo = 1; mo <= 12; mo++) {
    const cell = b[`${mo}월`];
    if (!cell) continue;
    if (!STAT[cell]) { issue('형식', '2026 계산서', b._row, `${mo}월`, cell, '', '알 수 없는 상태 표기'); continue; }
    bills.push({ _row: b._row, '청구ID': `BL-${m ? m['유지보수ID'] : 'R' + b._row}-2026${pad(mo, 2)}`, '유지보수ID': m ? m['유지보수ID'] : '', '고객ID': idOf(b['고객사']),
      '제품': m ? m['제품'] : '가나 ' + prodKey(b['제품']), '청구월': `2026-${pad(mo, 2)}`, '금액': amt && !amt.error ? amt : '', '상태': STAT[cell], '발행일': '', '수금일': '', '비고': '' });
  }
});

// ── 영업기회 ──
const opps = oppRaw.map((r, i) => {
  const id = 'OP' + pad(i + 1);
  let amt = parseWon(r['예상금액']);
  if (amt && amt.error) { issue('금액', '영업기회', r._row, '예상금액', r['예상금액'], '', amt.error); amt = ''; }
  const dec = decisions.oppAmount?.find((x) => x.customer === r['고객(예정 포함)'] && x.title === r['사업명']);
  let note = '';
  if (dec && amt === dec.from) { amt = dec.to; note = dec.note; }
  const rate = parseRate(r['확률']);
  const due = parseDate(r['언제까지']);
  let dueIso = '';
  if (due?.error) issue('날짜', '영업기회', r._row, '언제까지', r['언제까지'], '', due.error);
  else if (due) {
    dueIso = due.iso;
    if (due.twoDigit) note2('영업기회', r._row, '언제까지', r['언제까지'], due.iso, '2026~2027년 범위에서 해석이 하나뿐');
    if (due.twoDigit && !(due.iso >= '2026-01-01' && due.iso <= '2027-12-31' && !(due.alt && due.alt >= '2026-01-01' && due.alt <= '2027-12-31'))) { issue('날짜', '영업기회', r._row, '언제까지', r['언제까지'], '', '두 자리 연도 표기를 확정할 수 없음'); dueIso = ''; }
  }
  const ym = String(r['예상 계약']).match(/^(\d{4})\.(\d{2})$/);
  if (r['예상 계약'] && !ym) issue('날짜', '영업기회', r._row, '예상 계약', r['예상 계약'], '', '알 수 없는 월 표기');
  if (!idOf(r['고객(예정 포함)'])) issue('신규고객', '영업기회', r._row, '고객(예정 포함)', r['고객(예정 포함)'], '', '고객현황에 없는 고객(신규 고객 후보). 고객ID 비워 둠', { info: false });
  return { _row: r._row, '기회ID': id, '사업명': r['사업명'], '고객ID': idOf(r['고객(예정 포함)']), '고객명': r['고객(예정 포함)'], '제품': r['제품'],
    '예상금액': amt, '단계': r['단계'], '확률': rate && !rate.error ? rate : '', '예상계약월': ym ? `${ym[1]}-${ym[2]}` : '', '담당영업': r['담당'],
    '다음할일': r['다음 할 일'], '기한': dueIso, '메모': [r['메모'], note, decisions.oppMemo?.[id]].filter(Boolean).join(' · ') };
});
// PoC 금액 점검, V11 가격 미정 표기
opps.filter((o) => /PoC/.test(o['사업명']) && o['제품'] === '가나 AI 문서검색' && o['예상금액'] !== 8000000).forEach((o) =>
  issue('가격', '영업기회', o._row, '예상금액', o['예상금액'], '', `PoC 정가는 800만 원(4주)인데 ${o['고객명']} 건은 ${o['예상금액'].toLocaleString()}원. PoC 외 본 사업 포함인지 확인`, { customer: o['고객명'] }));
opps.filter((o) => /V11/.test(o['사업명'])).forEach((o) =>
  issue('가격', '영업기회', o._row, '예상금액', o['예상금액'], '', 'V11 업그레이드 가격이 미정인데 예상금액이 들어 있음(추정치로 보임). 그대로 둘지, 비울지', { customer: o['고객명'], info: true }));

// ── CS ──
const csv = parseCsv(fs.readFileSync('자료/CS_지원이력_내보내기.csv', 'utf8'));
const csHead = csv[0];
const csRows = csv.slice(1).map((r, i) => { const o = { _row: i + 2 }; csHead.forEach((h, j) => { o[h] = (r[j] ?? '').trim(); }); return o; });
const cs = csRows.map((r) => {
  const hours = r['소요시간(h)'] === '' ? '' : Number(r['소요시간(h)']);
  if (hours !== '' && !isFinite(hours)) issue('형식', 'CS', r._row, '소요시간(h)', r['소요시간(h)'], '', '숫자가 아님');
  const s = parseDate(r['시작일']), e = parseDate(r['완료일']);
  if (s?.error || e?.error) issue('날짜', 'CS', r._row, '시작일/완료일', `${r['시작일']} / ${r['완료일']}`, '', '날짜 형식 오류');
  if (!idOf(r['프로젝트'])) issue('연결', 'CS', r._row, '프로젝트', r['프로젝트'], '', '고객현황에 없는 고객');
  return { _row: r._row, 'CS번호': r['#'], '고객ID': idOf(r['프로젝트']), '유형': r['유형'], '상태': r['상태'], '제목': r['제목'], '요청영업': r['요청 경로(영업)'], '담당자': r['담당자'],
    '시작일': s && !s.error ? s.iso : '', '완료일': e && !e.error ? e.iso : '', '소요시간': hours, '비용구분': r['비용 구분'] };
});

// ── 제품가격 ──
const prices = priceRaw.map((r, i) => {
  const won = parseWon(r['정가(원)']);
  const isRate = won && won.error;
  return { _row: r._row, '가격ID': 'PR' + pad(i + 1), '제품': r['제품'], '구분': r['구분'], '단위': r['단위'], '정가': isRate ? '' : won ?? '',
    '비고': [isRate ? `정가: ${r['정가(원)']}` : '', r['비고']].filter(Boolean).join(' · ') };
});
if (decisions.addV11Price) prices.push({ _row: '', '가격ID': 'PR' + pad(prices.length + 1), '제품': '업그레이드', '구분': '독스볼트 V10→V11', '단위': '1식', '정가': '', '비고': '가격 미정 — 견적에 금액을 쓰지 말 것(영업팀 확인, 2026-12)' });

// ── 교차 점검(정보성): 담당 변경 · 구축제품 불일치 ──
if (footnote) issue('담당', '고객현황', '', '주석', footnote.replace('※ ', ''), '', '해당 고객의 과거 계약·유지보수는 이전 담당(이서연)으로 남아 있을 수 있음. 그대로 둠', { info: true });
for (const [id, c] of Object.entries(custInfo)) {
  const have = new Set(contracts.filter((x) => x['고객ID'] === id && x['구분'] === '신규 구축').map((x) => prodKey(x['제품'])));
  const said = new Set(String(c.products).split(',').map((s) => prodKey(s)).filter(Boolean));
  const missing = [...said].filter((p) => !have.has(p)), extra = [...have].filter((p) => !said.has(p));
  if (missing.length || extra.length) issue('구축제품', '고객현황', '', '구축제품', `${c.name}: 고객현황 [${c.products}]`, '', `계약 시트 기준 신규 구축 제품 [${[...have].join(', ')}]. ${missing.length ? '고객현황에만 있음: ' + missing.join(',') + '. ' : ''}${extra.length ? '계약에만 있음: ' + extra.join(',') : ''}`, { customer: c.name, info: true });
}

// ── 저장 ──
const strip = (rows) => rows.map(({ _row, _cust, _rawStatus, ...rest }) => rest);
fs.mkdirSync('data/clean', { recursive: true });
const out = { '고객': customers.concat(newCust), '담당자': contacts, '계약': contracts, '유지보수': maints, '청구': bills, '영업기회': opps, 'CS이력': cs, '제품가격': prices };
for (const [tab, rows] of Object.entries(out)) fs.writeFileSync(`data/clean/${tab}.json`, JSON.stringify(strip(rows), null, 1));
fs.writeFileSync('data/issues.json', JSON.stringify(issues, null, 1));
fs.writeFileSync('data/twodigit.json', JSON.stringify(twoDigit, null, 1));
fs.writeFileSync('data/clean_rowsrc.json', JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.map((r) => r._row)]))));
const cnt = {};
issues.forEach((i) => { const k = i.cat + (i.info ? '(참고)' : ''); cnt[k] = (cnt[k] || 0) + 1; });
console.log('탭별 행 수:', Object.entries(out).map(([k, v]) => `${k} ${v.length}`).join(' · '));
console.log('두 자리 연도 판정:', twoDigit.length, '건');
console.log('이슈:', JSON.stringify(cnt));
