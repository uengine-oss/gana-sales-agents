#!/usr/bin/env node
// 대화 속도 · 정확도 시험: 앱과 같은 경로(팀 키 chat.send)로 질문을 올리고 답이 올 때까지 재서 정답 기준으로 채점한다.
// 사용: node bench.mjs <케이스.json> [--only 번호,…]
//   케이스: [{ "name", "q", "thread": "이전 케이스 name(이어지는 질문)", "all": [["필수 후보1","후보2"], …], "none": ["나오면 안 되는 말"] }]
import fs from 'node:fs';
const cfg = JSON.parse(fs.readFileSync(process.env.GANA_LOCAL_CONFIG || new URL('../../local.config.json', import.meta.url), 'utf8'));
const cases = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const only = (process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',').map(Number) : null);
const user = process.env.BENCH_USER || '이서연';
const call = async (body, key = cfg.teamKey) => { const r = await (await fetch(cfg.apiUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ key, ...body }) })).json(); if (!r.ok) throw new Error(r.code + ' ' + r.error); return r.data; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const threads = {}; const rows = [];
for (const [i, c] of cases.entries()) {
  if (only && !only.includes(i + 1)) continue;
  const thread = c.thread ? threads[c.thread] : 'B' + Date.now().toString(36) + i; threads[c.name] = thread;
  const t0 = Date.now(); const sec = () => +((Date.now() - t0) / 1000).toFixed(1);
  const sent = await call({ action: 'chat.send', user, thread, text: c.q });
  let claimed = null, answerAt = null, audioAt = null, answer = null, err = null;
  const before = new Set((await call({ action: 'list', tab: '대화', where: { '스레드ID': thread }, limit: 50 })).filter((r) => r['역할'] === '에이전트').map((r) => r['대화ID']));
  while (sec() < 420) {
    await sleep(1000);
    const list = await call({ action: 'list', tab: '대화', where: { '스레드ID': thread }, limit: 50 });
    const qrow = list.find((r) => r['대화ID'] === sent.id), a = list.filter((r) => r['역할'] === '에이전트' && !before.has(r['대화ID'])).pop();
    if (!claimed && qrow && qrow['상태'] !== '접수') claimed = sec();
    if (qrow && qrow['상태'] === '오류') { err = qrow['진행']; break; }
    if (a && !answerAt) { answerAt = sec(); answer = a; }
    if (a && a['음성파일ID'] && !audioAt) { audioAt = sec(); answer = a; break; }
    if (a && !a['진행'] && !a['음성파일ID'] && answerAt && sec() - answerAt > 40) break; // 음성 없이 끝난 경우
  }
  const text = answer ? answer['내용'] + '\n' + (answer['음성요약'] || '') : '';
  const miss = (c.all || []).filter((alts) => !alts.some((s) => text.includes(s))).map((a) => a[0]);
  const bad = (c.none || []).filter((s) => (answer ? answer['내용'] : '').includes(s));
  rows.push({ n: i + 1, name: c.name, claimed, answerAt, audioAt, ok: !err && answer && !miss.length && !bad.length, miss, bad, err, chars: answer ? answer['내용'].length : 0, voiceChars: answer ? (answer['음성요약'] || '').length : 0 });
  console.log(`[${i + 1}] ${c.name}: 접수 후 처리 시작 ${claimed}s · 답 ${answerAt}s · 음성 ${audioAt}s · ${rows[rows.length - 1].ok ? '정답' : '오답/누락 ' + JSON.stringify({ miss, bad, err })}`);
}
console.log('\n| # | 질문 | 처리 시작 | 화면 답 | 음성까지 | 채점 |\n|---|---|---:|---:|---:|---|');
for (const r of rows) console.log(`| ${r.n} | ${r.name} | ${r.claimed}s | ${r.answerAt}s | ${r.audioAt}s | ${r.ok ? '정답' : '실패 ' + [...r.miss, ...r.bad, r.err].filter(Boolean).join(',')} |`);
const ans = rows.filter((r) => r.answerAt); if (ans.length) console.log(`\n평균: 화면 답 ${(ans.reduce((s, r) => s + r.answerAt, 0) / ans.length).toFixed(0)}초, 음성까지 ${(rows.filter((r) => r.audioAt).reduce((s, r) => s + r.audioAt, 0) / Math.max(1, rows.filter((r) => r.audioAt).length)).toFixed(0)}초 · 정답 ${rows.filter((r) => r.ok).length}/${rows.length}`);
