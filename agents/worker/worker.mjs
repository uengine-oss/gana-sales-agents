#!/usr/bin/env node
// 영업팀 대화 워커 — 이 PC 에서 계속 돈다. 시트(웹 앱)의 대화 탭에 질문이 올라오면
// 에이전트 폴더의 오케스트레이터(claude -p)로 답을 만들고, 진행 상황 · 화면용 답 · 음성 요약(음성 파일)을 시트에 적는다.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { synthesize } from './tts.mjs';
import { interpretEvent, buildPrompt, parseAnswer, speechClean, kstNow, shorten } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8'));
const sheet = JSON.parse(fs.readFileSync(path.join(cfg.workspace, '.sheet-config.json'), 'utf8'));
const tmpDir = path.join(here, 'tmp'); fs.mkdirSync(tmpDir, { recursive: true });
const stateDir = path.join(here, 'state'); fs.mkdirSync(stateDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }), ...a);

// ── 중복 실행 방지 ──
const lock = path.join(stateDir, 'worker.pid');
try { const old = Number(fs.readFileSync(lock, 'utf8')); if (old && old !== process.pid) { try { process.kill(old, 0); log('이미 실행 중(pid ' + old + ')'); process.exit(3); } catch { /* 죽은 pid */ } } } catch { /* 없음 */ }
fs.writeFileSync(lock, String(process.pid));
process.on('exit', () => { try { if (Number(fs.readFileSync(lock, 'utf8')) === process.pid) fs.rmSync(lock); } catch { /* 무시 */ } });
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { log(sig + ' 받음, 종료'); process.exit(0); });

// ── 웹 앱 호출 ──
async function api(body, retries = 3) {
  let last;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(sheet.apiUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: sheet.agentKey, ...body }), signal: AbortSignal.timeout(90000) });
      const j = JSON.parse(await res.text());
      if (!j.ok) { const e = new Error(`${j.code}: ${j.error}`); e.final = true; throw e; }
      return j.data;
    } catch (e) { last = e; if (e.final) break; await sleep(1500 * (i + 1)); }
  }
  throw last;
}

// ── 진행 상황을 대화 행의 '진행' 칸에 적는다(2.5초 이상 간격, 같은 문구는 건너뜀) ──
function progressWriter(rowId) {
  let current = '', sent = '', timer = null, lastAt = 0, closed = false, chain = Promise.resolve();
  const flush = () => {
    timer = null; if (closed || current === sent) return;
    sent = current; lastAt = Date.now();
    chain = chain.then(() => api({ action: 'update', agent: 'dispatcher', tab: '대화', id: rowId, patch: { '진행': sent } }, 2).catch((e) => log('진행 기록 실패:', e.message)));
  };
  return {
    set(text) { if (closed || !text || text === current) return; current = text; if (!timer) timer = setTimeout(flush, Math.max(0, 2500 - (Date.now() - lastAt))); },
    async close() { closed = true; clearTimeout(timer); await chain; },
  };
}

// 이벤트 한 줄을 시간표 항목으로(속도 분석용)
function timeline(ev, ms) {
  if (ev.type === 'system') return { ms, k: 'init' };
  if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
    const parts = ev.message.content.map((c) => (c.type === 'tool_use' ? (c.name === 'Bash' ? 'Bash:' + String((c.input && c.input.command) || '').replace(/\s+/g, ' ').slice(0, 70) : c.name + (c.input && c.input.subagent_type ? ':' + c.input.subagent_type : '')) : c.type));
    return { ms, k: ev.parent_tool_use_id ? 'sub-turn' : 'turn', v: parts.join(' + ') };
  }
  if (ev.type === 'user') return { ms, k: ev.parent_tool_use_id ? 'sub-result' : 'result' };
  if (ev.type === 'result') return { ms, k: 'final' };
  return null;
}

// ── claude -p 실행(스트림으로 진행 상황을 읽는다) ──
function runClaude(prompt, onEvent) {
  return new Promise((resolve) => {
    const env = { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ''}` };
    const p = spawn(cfg.claude.bin, ['-p', prompt, '--output-format', 'stream-json', '--verbose'], { cwd: cfg.workspace, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', result = null, stderr = '';
    const t0 = Date.now(), events = [];
    const killer = setTimeout(() => { log('시간 초과로 중단'); p.kill('SIGTERM'); setTimeout(() => p.kill('SIGKILL'), 5000); }, cfg.claude.timeoutMs);
    p.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        try { const ev = JSON.parse(line); events.push(timeline(ev, Date.now() - t0)); if (ev.type === 'result') result = ev; else onEvent(ev); } catch { /* 줄이 깨졌으면 건너뜀 */ }
      }
    });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (code) => { clearTimeout(killer); resolve({ code, result, stderr: stderr.slice(-400), events: events.filter(Boolean), ms: Date.now() - t0 }); });
    p.on('error', (e) => { clearTimeout(killer); resolve({ code: -1, result: null, stderr: String(e.message) }); });
  });
}

// ── 질문 하나 처리 ──
async function handle(chat) {
  const id = chat['대화ID'], thread = chat['스레드ID'], user = chat['사용자'], text = chat['내용'];
  const t0 = Date.now(), T = { queueWaitMs: Math.max(0, t0 - Date.parse(String(chat['일시']).replace(' ', 'T') + '+09:00')) };
  log(`질문 시작 ${id} (${user}): ${shorten(text, 60)}`);
  const pw = progressWriter(id);
  try {
    pw.set('질문을 받았어요. 분석하는 중');
    // 이어지는 질문을 위해 같은 스레드의 앞 대화를 시트에서 읽는다
    const rows = (await api({ action: 'list', tab: '대화', where: { '스레드ID': thread }, limit: 200 }))
      .filter((r) => r['대화ID'] !== id && r['일시'] <= chat['일시'] && (r['역할'] === '에이전트' || r['상태'] === '완료'))
      .sort((a, b) => (a['일시'] < b['일시'] ? -1 : 1)).slice(-cfg.history.turns);
    const history = rows.map((r) => ({ role: r['역할'] === '사용자' ? '사용자' : '답', text: shorten(r['내용'], cfg.history.maxChars) }));
    const prompt = buildPrompt({ user, now: kstNow(), history, text });

    let run, answer;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const st = { agents: {} };
      run = await runClaude(prompt, (ev) => pw.set(interpretEvent(ev, st)));
      answer = run.result && !run.result.is_error ? parseAnswer(run.result.result) : null;
      if (answer && answer.screen) break;
      log(`답 생성 실패(시도 ${attempt}): code=${run.code} ${run.result ? run.result.subtype : ''} ${run.stderr.replace(/\s+/g, ' ')}`);
      if (Date.now() - t0 > 240000) break;
      pw.set('다시 시도하는 중');
    }
    T.claudeMs = run.ms; T.events = run.events;
    if (!answer || !answer.screen) throw new Error('답을 만들지 못함');

    // 화면 답을 먼저 시트에 적고(사용자는 바로 읽는다), 음성은 만들어지는 대로 같은 답 행에 붙인다
    const spoken = speechClean(answer.voice);
    const ta = Date.now();
    const ap = await api({ action: 'append', agent: 'dispatcher', tab: '대화', rows: [{ '스레드ID': thread, '사용자': user, '역할': '에이전트', '내용': answer.screen, '상태': '완료', '처리자': '오케스트레이터', '음성요약': spoken, '진행': spoken ? '음성 준비 중' : '' }], reason: '앱 채팅 답변' });
    const answerId = ap.ids[0]; T.appendMs = Date.now() - ta;
    await pw.close();
    const tq = Date.now();
    await api({ action: 'update', agent: 'dispatcher', tab: '대화', id, patch: { '상태': '완료', '진행': '' } }); T.closeMs = Date.now() - tq; T.totalMs = Date.now() - t0;
    const r = run.result || {};
    log(`화면 답 전달 ${id}: ${Math.round(T.totalMs / 1000)}초, $${(r.total_cost_usd || 0).toFixed(2)}, 도구 호출 ${run.events.filter((e) => /Bash|Agent/.test(e.v || '')).length}회${answer.usedFallback ? ', 음성 블록 없어 대체' : ''}`);
    let audioId = '';
    if (spoken) {
      try {
        const tt = Date.now();
        const out = await synthesize(spoken, cfg.tts, tmpDir, `ans-${id}`); T.ttsMs = Date.now() - tt;
        const bytes = fs.readFileSync(out.file);
        const tu = Date.now();
        const saved = await api({ action: 'audio.save', agent: 'dispatcher', fileBase64: bytes.toString('base64'), mimeType: out.mime, fileExt: out.ext, name: `ans-${id}` });
        T.uploadMs = Date.now() - tu; audioId = saved.id; fs.rmSync(out.file, { force: true });
      } catch (e) { log('음성 만들기 실패(텍스트 답만 남김):', e.message); }
      await api({ action: 'update', agent: 'dispatcher', tab: '대화', id: answerId, patch: { '음성파일ID': audioId, '진행': '' } }).catch((e) => log('음성 연결 실패:', e.message));
      T.audioReadyMs = Date.now() - t0;
    }
    log(`질문 완료 ${id}: 화면 ${Math.round(T.totalMs / 1000)}초 · 음성 ${Math.round((T.audioReadyMs || T.totalMs) / 1000)}초${audioId ? ' (' + audioId.slice(0, 6) + '…)' : ''}`);
    try { fs.appendFileSync(path.join(here, 'logs', 'timing.jsonl'), JSON.stringify({ id, q: text, ...T }) + '\n'); } catch { /* 무시 */ }
  } catch (e) {
    log(`질문 실패 ${id}:`, e.message);
    await pw.close();
    await api({ action: 'update', agent: 'dispatcher', tab: '대화', id, patch: { '상태': '오류', '진행': '답을 만들지 못했어요. 잠시 뒤 다시 질문해 주세요' } }).catch((x) => log('오류 기록 실패:', x.message));
  }
}

// ── 메인 루프 ──
const queue = []; let running = 0, lastActivity = 0;
function pump() {
  while (running < cfg.concurrency && queue.length) {
    const chat = queue.shift(); running++;
    handle(chat).catch((e) => log('처리 예외', e.message)).finally(() => { running--; lastActivity = Date.now(); pump(); });
  }
}
const nextDelay = () => {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', hour12: false }).format(new Date()));
  if (running || queue.length || Date.now() - lastActivity < cfg.poll.activeWindowMs) return cfg.poll.activeMs;
  return hour >= 21 || hour < 7 ? cfg.poll.nightIdleMs : cfg.poll.idleMs;
};

async function main() {
  log(`워커 시작 (pid ${process.pid}, 작업 폴더 ${cfg.workspace}, 음성 ${cfg.tts.provider}/${cfg.tts.voice})`);
  // 재시작 직전에 처리 중이던 질문은 다시 접수로 돌려 다시 답한다
  try {
    const stuck = await api({ action: 'list', tab: '대화', where: { '상태': '처리중', '처리자': 'dispatcher' }, limit: 50 });
    for (const r of stuck) { await api({ action: 'update', agent: 'dispatcher', tab: '대화', id: r['대화ID'], patch: { '상태': '접수' } }); log('처리 중이던 질문을 접수로 되돌림', r['대화ID']); }
  } catch (e) { log('시작 점검 실패:', e.message); }
  for (;;) {
    try {
      const r = await api({ action: 'poll', agent: 'dispatcher' });
      for (const f of r.failed || []) log('시간 초과로 오류 처리됨:', JSON.stringify(f));
      for (const c of r.chats || []) { queue.push(c); lastActivity = Date.now(); }
      if (r.chats && r.chats.length) log(`새 질문 ${r.chats.length}건 접수`);
      pump();
    } catch (e) { log('poll 오류:', e.message); }
    await sleep(nextDelay());
  }
}
main();
