// 가나소프트 고객용 워드 문서 생성기 — 표지 · 목차 · 본문 · 머리글/바닥글을 한 양식으로 만든다.
// 같은 명세(JSON)로 워드 파일, 앱 미리보기용 본문 텍스트, 영업 대표용 검토 메모를 함께 만든다.
// 사용(단독): node .claude/skills/gana-docx/build.mjs <명세.json> [출력 폴더]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, AlignmentType,
  BorderStyle, ShadingType, Footer, Header, PageNumber, TabStopType, LeaderType, Bookmark, InternalHyperlink,
  LevelFormat, VerticalAlign, TableLayoutType, Tab,
} from 'docx';

const here = path.dirname(fileURLToPath(import.meta.url));
export const brand = JSON.parse(fs.readFileSync(path.join(here, 'brand.json'), 'utf8'));
const FONT = { ascii: brand.font, hAnsi: brand.font, eastAsia: brand.font, cs: brand.font };
const C = { brand: brand.color, text: brand.textColor, muted: brand.mutedColor, line: brand.lineColor, tint: brand.tintColor };
const PAGE_W = 11906, PAGE_H = 16838, MX = 1247, MT = 1417, MB = 1247;
const CONTENT_W = PAGE_W - 2 * MX;
const TYPES = ['제안서', '견적서', '보고서', '기타'];

// ── 고객용 본문 검사: 내부 번호 · 작업 메모 · 내부 용어가 들어가면 만들지 않는다 ──
const LINT = [
  [/\b(CU|CT|CO|MT|BL|OP|AC|CS|PR|DC|TK|AL|CH|RL)\d{3,}\b/, '내부 번호'],
  [/#\d{4,}/, '내부 번호(#숫자)'],
  [/sheet\.mjs|\bcalc\b|\bagg\b|\bquery\b|billing-plan|doc-save|doc-docx|\.mjs|tools\//i, '도구 · 명령어'],
  [/시트|도구|에이전트|오케스트레이터|제품가격|청구규칙|감사로그/, '내부 시스템 용어'],
  [/확인 ?필요|검토 ?필요|가정|추정치|초안|TODO|TBD|미확정|내부용|영업 ?대표/, '작업 메모 · 내부 표현'],
];
function walkText(spec, fn) {
  fn('제목', spec.title); fn('부제', spec.subtitle); fn('고객사', spec.customer); fn('담당', spec.owner);
  (spec.sections || []).forEach((s, i) => {
    fn(`섹션 ${i + 1} 제목`, s.heading);
    (s.blocks || []).forEach((b, j) => {
      const w = `섹션 ${i + 1} 블록 ${j + 1}`;
      fn(w, b.text); (b.items || []).forEach((it) => fn(w, typeof it === 'string' ? it : [it?.name, it?.spec, it?.unit].join(' ')));
      (b.header || []).forEach((h) => fn(w + ' 표 머리글', h)); (b.rows || []).forEach((r) => r.forEach((c) => fn(w + ' 표', c)));
      fn(w, b.vatNote); (b.notes || []).forEach((n) => fn(w, n)); fn(w, b.priceText);
    });
  });
}
export function lintSpec(spec) {
  const out = [];
  walkText(spec, (where, text) => {
    if (text === undefined || text === null || text === '') return;
    for (const [re, why] of LINT) { const m = String(text).match(re); if (m) out.push({ where, found: m[0], reason: why, text: String(text).slice(0, 80) }); }
  });
  return out;
}

function validate(spec) {
  const e = [];
  if (!spec || typeof spec !== 'object') throw new Error('명세가 JSON 객체가 아님');
  if (!TYPES.includes(spec.type)) e.push(`type 은 ${TYPES.join(' | ')} 중 하나`);
  if (!spec.title) e.push('title 필요');
  if (!spec.customer) e.push('customer(고객사명) 필요');
  if (!Array.isArray(spec.sections) || !spec.sections.length) e.push('sections 가 비어 있음');
  (spec.sections || []).forEach((s, i) => {
    if (!s.heading) e.push(`sections[${i}].heading 필요`);
    (s.blocks || []).forEach((b, j) => {
      const t = b.type, w = `sections[${i}].blocks[${j}]`;
      if (!['paragraph', 'bullets', 'numbered', 'table', 'callout', 'subheading', 'quote', 'pagebreak'].includes(t)) e.push(`${w}.type 알 수 없음: ${t}`);
      if (['paragraph', 'callout', 'subheading'].includes(t) && !b.text) e.push(`${w}.text 필요`);
      if (['bullets', 'numbered'].includes(t) && !(b.items || []).length) e.push(`${w}.items 필요`);
      if (t === 'table') { if (!(b.header || []).length || !(b.rows || []).length) e.push(`${w}: header 와 rows 필요`); (b.rows || []).forEach((r) => { if (r.length !== b.header.length) e.push(`${w}: 행의 칸 수가 머리글과 다름`); }); }
      if (t === 'quote') (b.items || []).forEach((it, k) => {
        if (!it.name) e.push(`${w}.items[${k}].name 필요`);
        if (!(Number.isFinite(it.qty) && it.qty > 0)) e.push(`${w}.items[${k}].qty 는 양수`);
        if (!(it.unitPrice === null || it.unitPrice === undefined || (Number.isInteger(it.unitPrice) && it.unitPrice >= 0))) e.push(`${w}.items[${k}].unitPrice 는 원 단위 정수 또는 null(가격 미정)`);
      });
    });
  });
  const r = spec.review;
  if (!r || !Array.isArray(r.evidence) || !r.evidence.length) e.push('review.evidence(근거) 필요 — 영업 대표용 검토 메모는 고객용 본문과 별도로 반드시 남긴다');
  if (e.length) { const err = new Error('명세 오류: ' + e.join(' / ')); err.problems = e; throw err; }
}

// ── 견적 계산(정수 연산) ──
const won = (n) => Number(n).toLocaleString('ko-KR');
function computeQuote(b) {
  let total = 0, unknown = 0;
  const items = (b.items || []).map((it) => {
    const known = it.unitPrice !== null && it.unitPrice !== undefined;
    let amount = null;
    if (known) { const per = 1000 - Math.round((it.discountRate || 0) * 1000); amount = Math.round((it.qty * it.unitPrice * per) / 1000); total += amount; } else unknown++;
    return { ...it, amount };
  });
  return { items, total, unknown, hasDiscount: items.some((i) => i.discountRate) };
}

// ── 날짜 ──
const kstToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
const koDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${y}년 ${m}월 ${d}일`; };

// ── 워드 구성 요소 ──
const run = (text, o = {}) => new TextRun({ text, font: FONT, size: o.size, bold: o.bold, color: o.color, italics: o.italics });
function runs(text, o = {}) {
  return String(text).split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((seg) => (seg.startsWith('**') && seg.endsWith('**') ? run(seg.slice(2, -2), { ...o, bold: true }) : run(seg, o)));
}
const para = (text, o = {}) => new Paragraph({ alignment: o.align, spacing: { after: o.after ?? 120, before: o.before ?? 0, line: o.line ?? 330 }, keepNext: o.keepNext, indent: o.indent, children: runs(text, { size: o.size ?? 21, color: o.color ?? C.text, bold: o.bold }) });
const thin = { style: BorderStyle.SINGLE, size: 4, color: C.line };
const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };

function widthsFor(n, ratios) {
  const r = ratios && ratios.length === n ? ratios : Array(n).fill(1);
  const sum = r.reduce((a, b) => a + b, 0);
  const w = r.map((x) => Math.floor((CONTENT_W * x) / sum));
  w[n - 1] += CONTENT_W - w.reduce((a, b) => a + b, 0);
  return w;
}
function cell(text, w, o = {}) {
  const lines = String(text ?? '').split('\n');
  return new TableCell({
    width: { size: w, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
    shading: o.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: o.fill } : undefined,
    margins: { top: 70, bottom: 70, left: 110, right: 110 },
    borders: { top: thin, bottom: thin, left: thin, right: thin },
    children: lines.map((l) => new Paragraph({ alignment: o.align, keepNext: o.keep, spacing: { line: 300 }, children: runs(l, { size: 19, bold: o.bold, color: o.color ?? C.text }) })),
  });
}
function mkTable(header, rows, ratios, align = [], extraRows = []) {
  const ws = widthsFor(header.length, ratios);
  const al = (i) => (align[i] === 'right' ? AlignmentType.RIGHT : align[i] === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT);
  // 짧은 표(14줄 이하)는 쪽이 갈라지지 않게 한 덩어리로 둔다(마지막 줄만 keepNext 해제)
  const total = rows.length + extraRows.length, small = total <= 14;
  const head = new TableRow({ tableHeader: true, cantSplit: true, children: header.map((h, i) => cell(h, ws[i], { fill: C.brand, bold: true, color: 'FFFFFF', align: AlignmentType.CENTER, keep: small })) });
  const body = rows.map((r, k) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, ws[i], { align: al(i), keep: small && k + extraRows.length < total - 0 && !(k === rows.length - 1 && !extraRows.length) })) }));
  const extra = extraRows.map((r) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, ws[i], { align: al(i), bold: true, fill: C.tint })) }));
  return new Table({ width: { size: CONTENT_W, type: WidthType.DXA }, columnWidths: ws, layout: TableLayoutType.FIXED, rows: [head, ...body, ...extra] });
}
const gap = (n = 120) => new Paragraph({ spacing: { after: n }, children: [] });

function quoteTable(q, b) {
  const hasDisc = q.hasDiscount, priceText = b.priceText || '별도 협의';
  const header = ['품목', '구분', '수량', '단가(원)', ...(hasDisc ? ['할인'] : []), '금액(원)'];
  const rows = q.items.map((it) => [
    it.name, [it.spec, it.unit].filter(Boolean).join(' · '), String(it.qty),
    it.unitPrice === null || it.unitPrice === undefined ? priceText : won(it.unitPrice),
    ...(hasDisc ? [it.discountRate ? `${Math.round(it.discountRate * 100)}%` : '-'] : []),
    it.amount === null ? priceText : won(it.amount),
  ]);
  const n = header.length;
  const totalRow = Array(n).fill(''); totalRow[0] = '합계'; totalRow[n - 1] = won(q.total);
  const ratios = hasDisc ? [3, 3, 1, 2.2, 1.2, 2.4] : [3.2, 3.2, 1, 2.3, 2.5];
  const align = hasDisc ? ['left', 'left', 'center', 'right', 'center', 'right'] : ['left', 'left', 'center', 'right', 'right'];
  const out = [mkTable(header, rows, ratios, align, [totalRow])];
  const notes = [];
  if (b.vatNote) notes.push(b.vatNote);
  if (q.unknown) notes.push(`${priceText} 항목은 합계에 포함되어 있지 않습니다.`);
  (b.notes || []).forEach((x) => notes.push(x));
  notes.forEach((t) => out.push(para(`※ ${t}`, { size: 18, color: C.muted, after: 40, before: 60 })));
  out.push(gap());
  return out;
}

let listSeq = 0;
function blockNodes(b, keepNext = false) {
  switch (b.type) {
    case 'paragraph': return [para(b.text, { keepNext })];
    case 'subheading': return [new Paragraph({ heading: HeadingLevel.HEADING_2, keepNext: true, children: runs(b.text, { size: 25, bold: true, color: C.text }) })];
    case 'bullets': return b.items.map((t) => new Paragraph({ numbering: { reference: 'bullets', level: 0 }, spacing: { after: 70, line: 330 }, children: runs(t, { size: 21, color: C.text }) }));
    case 'numbered': { const inst = ++listSeq; return b.items.map((t) => new Paragraph({ numbering: { reference: 'numbers', level: 0, instance: inst }, spacing: { after: 70, line: 330 }, children: runs(t, { size: 21, color: C.text }) })); }
    case 'table': return [mkTable(b.header, b.rows, b.widths, b.align || []), gap()];
    case 'callout': return [new Table({ width: { size: CONTENT_W, type: WidthType.DXA }, columnWidths: [CONTENT_W], layout: TableLayoutType.FIXED, rows: [new TableRow({ cantSplit: true, children: [new TableCell({ width: { size: CONTENT_W, type: WidthType.DXA }, shading: { type: ShadingType.CLEAR, color: 'auto', fill: C.tint }, margins: { top: 120, bottom: 120, left: 200, right: 160 }, borders: { top: none, bottom: none, right: none, left: { style: BorderStyle.SINGLE, size: 24, color: C.brand } }, children: b.text.split('\n').map((l) => new Paragraph({ spacing: { after: 40, line: 320 }, children: runs(l, { size: 21, color: C.text }) })) })] })] }), gap()];
    case 'quote': return quoteTable(computeQuote(b), b);
    case 'pagebreak': return [new Paragraph({ pageBreakBefore: true, children: [] })];
    default: return [];
  }
}

function makeDoc(spec, pages) {
  const date = koDate(spec.date || kstToday());
  const headings = spec.sections.map((s, i) => ({ id: `sec${i + 1}`, text: `${i + 1}. ${s.heading}` }));
  const showToc = spec.toc !== false;

  // 표지
  const cover = [
    new Paragraph({ spacing: { before: 600, after: 0 }, children: [run(brand.company, { size: 30, bold: true, color: C.brand })] }),
    new Paragraph({ spacing: { after: 0 }, children: [run(brand.tagline, { size: 20, color: C.muted })] }),
    new Paragraph({ spacing: { before: 3600, after: 160 }, children: [run(spec.type === '기타' ? '' : spec.type, { size: 28, bold: true, color: C.brand })] }),
    new Paragraph({ spacing: { after: 240, line: 400 }, children: runs(spec.title, { size: 56, bold: true, color: C.text }) }),
    ...(spec.subtitle ? [new Paragraph({ spacing: { after: 240 }, children: runs(spec.subtitle, { size: 26, color: C.muted }) })] : []),
    new Paragraph({ spacing: { after: 480 }, border: { bottom: { style: BorderStyle.SINGLE, size: 24, color: C.brand, space: 10 } }, children: [] }),
    new Paragraph({ spacing: { after: 100 }, children: [run(`${spec.customer} 귀중`, { size: 34, bold: true, color: C.text })] }),
    new Paragraph({ spacing: { before: 2400, after: 60 }, children: [run(date, { size: 24, color: C.text })] }),
    new Paragraph({ spacing: { after: 60 }, children: [run(`${brand.company}${spec.owner ? ` · 담당 ${spec.owner}` : ''}`, { size: 24, color: C.text })] }),
  ];

  // 목차(쪽수는 생성 후 실제 렌더링에서 읽어 넣는다)
  const toc = !showToc ? [] : [
    new Paragraph({ spacing: { after: 360 }, border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: C.brand, space: 8 } }, children: [run('목차', { size: 36, bold: true, color: C.brand })] }),
    ...headings.map((h) => new Paragraph({
      spacing: { after: 160, line: 340 }, tabStops: [{ type: TabStopType.RIGHT, position: CONTENT_W, leader: LeaderType.DOT }],
      children: [new InternalHyperlink({ anchor: h.id, children: [run(h.text, { size: 23, color: C.text }), new TextRun({ children: [new Tab(), pages?.[h.id] ? String(pages[h.id]) : ''], font: FONT, size: 23, color: C.text })] })],
    })),
  ];

  // 본문
  const body = [];
  spec.sections.forEach((s, i) => {
    body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, keepNext: true, pageBreakBefore: i === 0, children: [new Bookmark({ id: headings[i].id, children: [run(headings[i].text, { size: 32, bold: true, color: C.brand })] })] }));
    (s.blocks || []).forEach((b, k) => { const nx = s.blocks[k + 1]; body.push(...blockNodes(b, !!nx && ['table', 'quote'].includes(nx.type))); }); // 표 바로 앞 문단은 표와 같은 쪽에
  });

  const header = new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { after: 0 }, border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: C.line, space: 6 } }, children: [run(`${brand.company}  |  ${spec.title}`, { size: 17, color: C.muted })] })] });
  const footer = new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 18, color: C.muted })] })] });
  const page = { size: { width: PAGE_W, height: PAGE_H }, margin: { top: MT, bottom: MB, left: MX, right: MX, header: 600, footer: 600 } };

  return new Document({
    creator: brand.company, title: `${spec.customer} ${spec.title}`, description: spec.type,
    styles: {
      default: { document: { run: { font: FONT, size: 21, color: C.text } } },
      paragraphStyles: [
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 32, bold: true, color: C.brand }, paragraph: { spacing: { before: 360, after: 200 }, outlineLevel: 0 } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 25, bold: true, color: C.text }, paragraph: { spacing: { before: 240, after: 120 }, outlineLevel: 1 } },
      ],
    },
    numbering: { config: [
      { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 560, hanging: 280 } } } }] },
      { reference: 'numbers', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 560, hanging: 360 } } } }] },
    ] },
    sections: [
      { properties: { page }, children: cover },
      { properties: { page }, headers: { default: header }, footers: { default: footer }, children: [...toc, ...body] },
    ],
  });
}

// ── 앱 미리보기용 본문 텍스트와 검토 메모 ──
export function previewMarkdown(spec) {
  const L = [`# ${spec.title}`, `${spec.customer} 귀중 · ${koDate(spec.date || kstToday())} · ${brand.company}${spec.owner ? ` 담당 ${spec.owner}` : ''}`, ''];
  spec.sections.forEach((s, i) => {
    L.push(`## ${i + 1}. ${s.heading}`, '');
    (s.blocks || []).forEach((b) => {
      if (b.type === 'paragraph') L.push(b.text, '');
      else if (b.type === 'subheading') L.push(`### ${b.text}`, '');
      else if (b.type === 'bullets') { b.items.forEach((t) => L.push(`- ${t}`)); L.push(''); }
      else if (b.type === 'numbered') { b.items.forEach((t, k) => L.push(`${k + 1}. ${t}`)); L.push(''); }
      else if (b.type === 'callout') L.push(...b.text.split('\n').map((l) => `> ${l}`), '');
      else if (b.type === 'table') { L.push(`| ${b.header.join(' | ')} |`, `|${b.header.map(() => '---').join('|')}|`); b.rows.forEach((r) => L.push(`| ${r.map((c) => String(c).replace(/\n/g, ' ')).join(' | ')} |`)); L.push(''); }
      else if (b.type === 'quote') {
        const q = computeQuote(b), pt = b.priceText || '별도 협의';
        L.push('| 품목 | 구분 | 수량 | 단가(원) | 금액(원) |', '|---|---|---|---|---|');
        q.items.forEach((it) => L.push(`| ${it.name} | ${[it.spec, it.unit].filter(Boolean).join(' · ')} | ${it.qty} | ${it.unitPrice == null ? pt : won(it.unitPrice)} | ${it.amount == null ? pt : won(it.amount)} |`));
        L.push(`| **합계** | | | | **${won(q.total)}** |`, '');
        if (b.vatNote) L.push(`※ ${b.vatNote}`, '');
      }
    });
  });
  return L.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
export function reviewMemoText(spec, quoteTotals) {
  const r = spec.review || {}, L = [];
  const sec = (t, a) => { if (a && a.length) { L.push(`[${t}]`); a.forEach((x) => L.push(`- ${x}`)); L.push(''); } };
  sec('가정', r.assumptions); sec('근거', r.evidence);
  if (quoteTotals.length) sec('견적 계산(도구 계산값)', quoteTotals.flatMap((q) => [...q.items.map((i) => `${i.name}: ${i.unitPrice == null ? '가격 미정(고객 문서에는 별도 협의로 표기)' : `${won(i.unitPrice)}원 × ${i.qty}${i.discountRate ? ` × (1−${i.discountRate})` : ''} = ${won(i.amount)}원`}`), `합계 ${won(q.total)}원${q.unknown ? ` (가격 미정 ${q.unknown}건 제외)` : ''}`]));
  sec('확인 필요', r.confirm);
  return L.join('\n').trim();
}

// ── 렌더링으로 쪽수 읽기(목차 쪽수) ──
function soffice() { for (const p of ['soffice', '/opt/homebrew/bin/soffice', '/Applications/LibreOffice.app/Contents/MacOS/soffice']) { try { execFileSync(p, ['--version'], { stdio: 'ignore', timeout: 30000 }); return p; } catch { /* 다음 후보 */ } } return null; }
function renderPdf(docxPath, outDir) {
  const so = soffice(); if (!so) return null;
  const profile = path.join(os.tmpdir(), 'gana-docx-lo-profile');
  try {
    execFileSync(so, ['--headless', `-env:UserInstallation=${pathToFileURL(profile).href}`, '--convert-to', 'pdf', '--outdir', outDir, docxPath], { stdio: 'ignore', timeout: 180000 });
    const pdf = path.join(outDir, path.basename(docxPath).replace(/\.docx$/, '.pdf'));
    const text = execFileSync('pdftotext', ['-layout', pdf, '-'], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
    return { pdf, pageTexts: text.split('\f').slice(0, -1) };
  } catch { return null; }
}
const norm = (s) => s.replace(/\s+/g, ' ').trim();
function findPages(spec, pageTexts) {
  const first = spec.toc === false ? 1 : 2; // 표지(1) · 목차(2) 다음 쪽부터 찾는다
  const pages = {};
  spec.sections.forEach((s, i) => {
    const needle = norm(`${i + 1}. ${s.heading}`);
    const idx = pageTexts.findIndex((t, k) => k >= first && norm(t).includes(needle));
    pages[`sec${i + 1}`] = idx >= 0 ? idx + 1 : null;
  });
  return pages;
}

export async function buildDocument(spec, opts = {}) {
  validate(spec);
  const problems = lintSpec(spec);
  if (problems.length) { const e = new Error('고객용 본문에 내부 표현이 있음: ' + problems.slice(0, 8).map((p) => `[${p.where}] "${p.found}"(${p.reason})`).join(' / ') + ' — 본문에서 빼고 review(검토 메모)로 옮기세요'); e.problems = problems; throw e; }
  const outDir = path.resolve(opts.outDir || path.join(process.cwd(), 'out'));
  fs.mkdirSync(outDir, { recursive: true });
  spec = { ...spec, date: spec.date || kstToday() };
  const base = `${spec.customer}_${spec.title}_${spec.date}`.replace(/[\\/:*?"<>|\s]+/g, '_');
  const docxPath = path.join(outDir, base + '.docx');
  const write = async (pages) => fs.writeFileSync(docxPath, await Packer.toBuffer(makeDoc(spec, pages)));
  const warnings = [];
  await write(null);
  let pages = null, totalPages = null, pdf = null;
  if (opts.render !== false) {
    let r = renderPdf(docxPath, outDir);
    if (r && spec.toc !== false) {
      pages = findPages(spec, r.pageTexts);
      await write(pages);
      r = renderPdf(docxPath, outDir); // 쪽수를 넣은 뒤 다시 확인
      const again = r ? findPages(spec, r.pageTexts) : pages;
      if (JSON.stringify(again) !== JSON.stringify(pages)) { pages = again; await write(pages); r = renderPdf(docxPath, outDir) || r; }
    }
    if (r) { totalPages = r.pageTexts.length; pdf = r.pdf; if (pages && Object.values(pages).some((p) => p === null)) warnings.push('일부 제목의 쪽수를 찾지 못해 목차에서 비워 둠'); }
    else warnings.push('LibreOffice 렌더링을 못 해 목차에 쪽수를 넣지 못함');
  }
  const quoteTotals = [];
  spec.sections.forEach((s) => (s.blocks || []).forEach((b) => { if (b.type === 'quote') { const q = computeQuote(b); quoteTotals.push({ items: q.items.map((i) => ({ name: i.name, unitPrice: i.unitPrice ?? null, qty: i.qty, discountRate: i.discountRate || 0, amount: i.amount })), total: q.total, unknown: q.unknown }); } }));
  return { docxPath, pdfPath: pdf, totalPages, tocPages: pages, quoteTotals, previewMd: previewMarkdown(spec), reviewText: reviewMemoText(spec, quoteTotals), warnings, spec };
}

// 단독 실행
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , specPath, outDir] = process.argv;
  if (!specPath) { console.error('사용법: node build.mjs <명세.json> [출력 폴더]'); process.exit(1); }
  try {
    const { spec, previewMd, reviewText, ...r } = await buildDocument(JSON.parse(fs.readFileSync(specPath, 'utf8')), { outDir });
    console.log(JSON.stringify({ ok: true, ...r, reviewMemo: reviewText }, null, 1));
  } catch (e) { console.error(JSON.stringify({ ok: false, error: e.message })); process.exit(1); }
}
