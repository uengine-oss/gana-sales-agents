// 파싱 공통 함수: 날짜 · 금액 · 비율 · CSV
export const TODAY = '2026-12-13';

const valid = (y, m, d) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
export const dayNum = (s) => Date.parse(s + 'T00:00:00Z') / 86400000;

// 반환: { iso, alt, raw, twoDigit } | null(빈칸) | { error }
// 두 자리 연도(99/99/99)는 연/월/일을 기본으로 하되 일/월/연 후보를 alt 로 함께 돌려준다.
export function parseDate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object' && v.date) return { iso: v.date.slice(0, 10), raw: v.date.slice(0, 10), alt: null, twoDigit: false };
  const s = String(v).trim();
  let m;
  if ((m = s.match(/^(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})$/)) || (m = s.match(/^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일$/))) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    return valid(y, mo, d) ? { iso: iso(y, mo, d), raw: s, alt: null, twoDigit: false } : { error: '존재하지 않는 날짜', raw: s };
  }
  if ((m = s.match(/^(\d{2})\/(\d{2})\/(\d{2})$/))) {
    const [a, b, c] = [+m[1], +m[2], +m[3]];
    const p = valid(2000 + a, b, c) ? iso(2000 + a, b, c) : null;       // 연/월/일
    const alt = valid(2000 + c, b, a) ? iso(2000 + c, b, a) : null;     // 일/월/연
    if (!p && !alt) return { error: '존재하지 않는 날짜', raw: s };
    return { iso: p || alt, alt: p && alt ? alt : null, raw: s, twoDigit: true, onlyAlt: !p };
  }
  return { error: '알 수 없는 날짜 형식', raw: s };
}

// 금액: 숫자 | "85,000,000" | "8,500만" | "1.5억"
export function parseWon(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Math.round(v);
  const s = String(v).replace(/\s/g, '');
  let m;
  if ((m = s.match(/^([\d,]*\.?\d+)억$/))) return Math.round(parseFloat(m[1].replace(/,/g, '')) * 1e8);
  if ((m = s.match(/^([\d,]*\.?\d+)만$/))) return Math.round(parseFloat(m[1].replace(/,/g, '')) * 1e4);
  if ((m = s.match(/^[\d,]+$/))) return parseInt(s.replace(/,/g, ''), 10);
  return { error: '알 수 없는 금액 형식', raw: String(v) };
}

export function parseUsers(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  const m = String(v).replace(/[\s,]/g, '').match(/^(\d+)명?$/);
  return m ? parseInt(m[1], 10) : { error: '알 수 없는 사용자수', raw: String(v) };
}

export function parseRate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v > 1 ? v / 100 : v;
  const m = String(v).trim().match(/^(\d+(?:\.\d+)?)%$/);
  return m ? parseFloat(m[1]) / 100 : { error: '알 수 없는 확률', raw: String(v) };
}

export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur.replace(/\r$/, '')); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ''));
}

export const pad = (n, w = 3) => String(n).padStart(w, '0');
export const addYear = (s, n = 1) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() + n); return d.toISOString().slice(0, 10); };
