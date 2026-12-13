#!/usr/bin/env node
// 운영 도구 — 이 PC 의 관리자가 쓴다.   사용: node agents/admin.mjs <명령>
//   status                     한눈에 점검(서버 · 워커 · 대기열 · 최근 24시간 · 응답 시간 · 비용 · 앱)
//   logs [줄 수]               워커 로그 끝부분
//   costs [일 수] [--per-day N] 질문당 비용 집계와 월 예상
//   restart-worker | stop-worker | start-worker
//   users                      영업 대표 목록
//   add-user <이름> [역할] [--dry-run]
//   rotate-key team|agent --yes 접근 키를 새로 만든다(이전 키는 즉시 막힘)
//   show-key team              팀 키를 화면에 보여 준다(영업팀에 전달할 때)
//   selftest                   질문 하나를 실제로 보내 답이 오는지 확인
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localPath = path.join(root, 'local.config.json');
const WORKSPACE = process.env.GANA_WORKSPACE || '/Users/Shared/sales-agents/gana-sales-workspace';
const WORKER = process.env.GANA_WORKER || '/Users/Shared/sales-agents/gana-sales-worker';
const LABEL = 'org.uengine.gana-sales-worker';
const PAGES = process.env.GANA_PAGES_URL || 'https://uengine-oss.github.io/gana-sales-agents/';
const uid = String(process.getuid());
const cfg = () => JSON.parse(fs.readFileSync(localPath, 'utf8'));
const argv = process.argv.slice(2), cmd = argv[0], rest = argv.slice(1);
const flag = (n) => rest.includes('--' + n);
const pos = rest.filter((a) => !a.startsWith('--'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kstMs = (s) => Date.parse(String(s).replace(' ', 'T') + '+09:00');
const ok = (m) => console.log('  ✓', m), bad = (m) => console.log('  ✗', m), info = (m) => console.log('   ', m);

async function api(body, key) {
  const c = cfg();
  const t = Date.now();
  const res = await fetch(c.apiUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ key: key || c.agentKey, ...body }), signal: AbortSignal.timeout(60000) });
  const j = JSON.parse(await res.text());
  if (!j.ok) throw Object.assign(new Error(`${j.code}: ${j.error}`), { code: j.code });
  j.__ms = Date.now() - t;
  return j.data;
}
const sh = (c, a) => { try { return execFileSync(c, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
const workerState = () => {
  const out = sh('launchctl', ['print', `gui/${uid}/${LABEL}`]);
  if (!out) return { loaded: false };
  const pid = (/\n\tpid = (\d+)/.exec(out) || [])[1];
  const state = (/\n\tstate = (\w+)/.exec(out) || [])[1];
  return { loaded: true, state, pid: pid ? Number(pid) : null, etime: pid ? sh('ps', ['-o', 'etime=', '-p', pid]).trim() : '' };
};
const readLog = () => { try { return fs.readFileSync(path.join(WORKER, 'logs/worker.log'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
const logTime = (l) => { const m = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/.exec(l); return m ? kstMs(m[1]) : null; };
const costLines = () => readLog().map((l) => { const m = /^(\d{4}-\d{2}-\d{2}) .*\$(\d+\.\d+)/.exec(l); const s = /(\d+)초/.exec(l); return m && /질문 완료|화면 답 전달/.test(l) ? { day: m[1], cost: Number(m[2]), sec: s ? Number(s[1]) : null, t: logTime(l) } : null; }).filter(Boolean);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const won = (n) => '$' + n.toFixed(2);

async function status() {
  console.log('\n[서버 · 웹 앱]');
  try { const t = Date.now(); const p = await api({ action: 'ping' }); ok(`응답 정상 · 버전 ${p.version} · 응답 ${Date.now() - t}ms`); } catch (e) { bad('서버 호출 실패: ' + e.message + ' → Apps Script 배포 · 에이전트 키를 확인하세요'); }
  console.log('\n[워커 — 질문에 답을 만드는 프로그램]');
  const w = workerState();
  if (!w.loaded) { fs.existsSync(path.join(os.homedir(), 'Library/LaunchAgents', LABEL + '.plist')) ? bad('꺼져 있음(중지된 상태) → node agents/admin.mjs start-worker') : bad('설치되어 있지 않음 → node agents/install-worker.mjs'); }
  else if (w.state !== 'running' || !w.pid) bad(`등록은 되어 있으나 실행 중이 아님(상태 ${w.state}) → node agents/admin.mjs restart-worker`);
  else ok(`실행 중 · pid ${w.pid} · 켜진 지 ${w.etime}`);
  const log = readLog(), last = log[log.length - 1];
  if (last) info(`마지막 로그: ${last.slice(0, 110)}`);
  const errs = log.filter((l) => /실패|오류|시간 초과/.test(l) && logTime(l) > Date.now() - 24 * 3600e3);
  if (errs.length) { bad(`최근 24시간 로그에 오류 ${errs.length}건 (마지막: ${errs[errs.length - 1].slice(0, 100)})`); } else ok('최근 24시간 로그에 오류 없음');
  console.log('\n[질문 · 답]');
  try {
    const rows = await api({ action: 'list', tab: '대화', limit: 2000 });
    const qs = rows.filter((r) => r['역할'] === '사용자'), now = Date.now();
    const waiting = qs.filter((r) => r['상태'] === '접수' || r['상태'] === '처리중');
    const old = waiting.filter((r) => now - kstMs(r['일시']) > 5 * 60e3);
    if (!waiting.length) ok('기다리는 질문 없음'); else (old.length ? bad : info)(`기다리는 질문 ${waiting.length}건${old.length ? ` (5분 넘게 대기 ${old.length}건 → 워커 상태 · 로그 확인)` : ''}`);
    const day = qs.filter((r) => now - kstMs(r['일시']) < 24 * 3600e3);
    const by = {}; day.forEach((r) => { by[r['상태']] = (by[r['상태']] || 0) + 1; });
    info(`최근 24시간 질문 ${day.length}건 ${JSON.stringify(by)}`);
  } catch (e) { bad('대화 탭을 읽지 못함: ' + e.message); }
  const tl = path.join(WORKER, 'logs/timing.jsonl');
  if (fs.existsSync(tl)) {
    const t = fs.readFileSync(tl, 'utf8').split('\n').filter(Boolean).slice(-20).map((l) => JSON.parse(l));
    const tot = t.map((x) => x.totalMs / 1000), aud = t.map((x) => (x.audioReadyMs || x.totalMs) / 1000);
    if (tot.length) info(`최근 ${tot.length}건 응답 시간(중앙값): 화면 답 ${med(tot).toFixed(0)}초 · 음성까지 ${med(aud).toFixed(0)}초 (목표 60초 이내)`);
  }
  console.log('\n[비용(최근 7일, claude 호출 기준 추정)]');
  const cl = costLines().filter((c) => c.t > Date.now() - 7 * 864e5);
  if (cl.length) info(`${cl.length}건 · 합계 ${won(cl.reduce((s, c) => s + c.cost, 0))} · 질문당 평균 ${won(cl.reduce((s, c) => s + c.cost, 0) / cl.length)}`); else info('집계할 질문이 없음');
  console.log('\n[앱 — GitHub Pages]');
  try { const r = await fetch(PAGES + 'config.js', { signal: AbortSignal.timeout(20000) }); const v = /version: "([\d.]+)"/.exec(await r.text()); r.ok ? ok(`접속 정상 · 앱 버전 ${v ? v[1] : '?'}`) : bad('HTTP ' + r.status); } catch (e) { bad('앱 주소에 접속하지 못함: ' + e.message); }
  console.log('\n[에이전트 폴더]');
  for (const f of ['CLAUDE.md', '.claude/settings.json', '.sheet-config.json', 'tools/sheet.mjs', 'tools/schema.json']) (fs.existsSync(path.join(WORKSPACE, f)) ? ok : bad)(f);
  console.log('');
}

async function costs() {
  const days = Number(pos[0]) || 7, perDay = (rest.indexOf('--per-day') >= 0 && Number(rest[rest.indexOf('--per-day') + 1])) || null;
  const cl = costLines().filter((c) => c.t > Date.now() - days * 864e5);
  if (!cl.length) { console.log('집계할 질문이 없음'); return; }
  const byDay = {}; cl.forEach((c) => { (byDay[c.day] ??= []).push(c.cost); });
  console.log(`\n최근 ${days}일 · 질문 ${cl.length}건\n| 날짜 | 질문 수 | 합계 | 평균 |\n|---|---:|---:|---:|`);
  for (const [d, a] of Object.entries(byDay).sort()) console.log(`| ${d} | ${a.length} | ${won(a.reduce((s, x) => s + x, 0))} | ${won(a.reduce((s, x) => s + x, 0) / a.length)} |`);
  const avg = cl.reduce((s, c) => s + c.cost, 0) / cl.length;
  const fast = cl.filter((c) => c.cost < 0.4), slow = cl.filter((c) => c.cost >= 0.4);
  console.log(`\n질문당 평균 ${won(avg)}${fast.length ? ` (간단한 현황 질문 평균 ${won(fast.reduce((s, c) => s + c.cost, 0) / fast.length)}, 문서·복합 질문 평균 ${slow.length ? won(slow.reduce((s, c) => s + c.cost, 0) / slow.length) : '-'})` : ''}`);
  console.log('\n월 예상(평일 22일 기준, 평균 단가 적용)\n| 하루 질문 수 | 월 예상 |\n|---:|---:|');
  for (const n of perDay ? [perDay] : [10, 30, 60]) console.log(`| ${n} | ${won(avg * n * 22)} |`);
  console.log('\n※ claude 가 보고한 금액(API 단가 환산)입니다. 구독 요금제를 쓰면 청구액이 아니라 사용 한도 소진으로 나타납니다.');
}

function worker(action) {
  const w = workerState();
  if (action === 'stop') { if (!w.loaded) { console.log('이미 꺼져 있음'); return; } execFileSync('launchctl', ['bootout', `gui/${uid}/${LABEL}`], { stdio: 'inherit' }); console.log('워커를 껐습니다. 다시 켜기: node agents/admin.mjs start-worker (로그인할 때도 자동으로 켜짐)'); return; }
  if (!w.loaded) { const plist = path.join(os.homedir(), 'Library/LaunchAgents', LABEL + '.plist'); if (!fs.existsSync(plist)) { console.log('설치되어 있지 않음 → node agents/install-worker.mjs'); process.exit(1); } execFileSync('launchctl', ['bootstrap', `gui/${uid}`, plist], { stdio: 'inherit' }); }
  else execFileSync('launchctl', ['kickstart', '-k', `gui/${uid}/${LABEL}`], { stdio: 'inherit' });
  return sleep(4000).then(() => { const n = workerState(); console.log(n.state === 'running' && n.pid ? `워커 실행 중 (pid ${n.pid})` : '워커가 아직 켜지지 않음 → logs 확인'); });
}

async function users() { const u = await api({ action: 'list', tab: '사용자' }); console.log(u.map((x) => `${x['이름']} (${x['역할'] || '-'})`).join('\n')); return u; }
async function addUser() {
  const name = pos[0], role = pos[1] || '영업';
  if (!name) { console.log('사용법: node agents/admin.mjs add-user <이름> [역할] [--dry-run]'); process.exit(1); }
  const cur = await api({ action: 'list', tab: '사용자' });
  if (cur.some((u) => u['이름'] === name)) { console.log(`이미 있는 이름입니다: ${name}`); process.exit(1); }
  if (flag('dry-run')) { console.log(`[미리보기] 사용자 탭에 추가: ${name} (${role}) — 현재 ${cur.length}명`); return; }
  await api({ action: 'append', agent: 'migration', tab: '사용자', row: { '이름': name, '역할': role }, reason: '영업 대표 추가' });
  console.log(`추가했습니다: ${name} (${role}). 앱 "내 이름 고르기"에 바로 나타납니다. 이제 ${cur.length + 1}명.`);
}
async function rotate() {
  const which = pos[0];
  if (!['team', 'agent'].includes(which)) { console.log('사용법: node agents/admin.mjs rotate-key team|agent --yes'); process.exit(1); }
  if (!flag('yes')) { console.log(`${which === 'team' ? '팀 키(앱용)' : '에이전트 키(PC용)'}를 새로 만듭니다. 이전 키는 즉시 막힙니다.\n${which === 'team' ? '→ 영업 대표 모두 앱에서 새 키를 다시 입력해야 합니다.' : '→ 이 PC 의 설정과 워커를 자동으로 갱신합니다.'}\n진행하려면 --yes 를 붙이세요.`); return; }
  const r = await api({ action: 'admin.rotateKey', agent: 'migration', which });
  const c = cfg(); c[which === 'team' ? 'teamKey' : 'agentKey'] = r.key; fs.writeFileSync(localPath, JSON.stringify(c, null, 2), { mode: 0o600 });
  if (which === 'agent') {
    const sp = path.join(WORKSPACE, '.sheet-config.json');
    if (fs.existsSync(sp)) { const s = JSON.parse(fs.readFileSync(sp, 'utf8')); s.agentKey = r.key; fs.writeFileSync(sp, JSON.stringify(s, null, 2), { mode: 0o600 }); }
    await worker('restart');
    try { await api({ action: 'ping' }, r.key); ok('새 에이전트 키로 서버 호출 정상'); } catch (e) { bad('새 키 확인 실패: ' + e.message); }
  } else console.log('새 팀 키를 만들었습니다. 영업팀에 전달하려면: node agents/admin.mjs show-key team');
}
async function selftest() {
  const c = cfg(), user = (await api({ action: 'list', tab: '사용자' }))[0]['이름'];
  const thread = 'S' + Date.now().toString(36), t0 = Date.now();
  const sent = await api({ action: 'chat.send', user, thread, text: '[자가 점검] 오늘 챙길 일을 한 줄로 알려 줘' }, c.teamKey);
  console.log(`질문을 올렸습니다(${user}) — 답을 기다립니다…`);
  let answer = null;
  while (Date.now() - t0 < 180e3) {
    await sleep(2000);
    const rows = await api({ action: 'list', tab: '대화', where: { '스레드ID': thread }, limit: 20 });
    answer = rows.find((r) => r['역할'] === '에이전트');
    const q = rows.find((r) => r['대화ID'] === sent.id);
    if (q && q['상태'] === '오류') { bad('워커가 오류로 처리함: ' + q['진행']); process.exit(1); }
    if (answer && answer['음성파일ID']) break;
  }
  const s = ((Date.now() - t0) / 1000).toFixed(0);
  if (!answer) { bad(`${s}초 안에 답이 오지 않음 → status · logs 확인`); process.exit(1); }
  ok(`답 도착 (${s}초 · 음성 ${answer['음성파일ID'] ? '있음' : '없음'})`);
  info('답: ' + answer['내용'].replace(/\s+/g, ' ').slice(0, 160));
}

try {
  if (cmd === 'status') await status();
  else if (cmd === 'logs') console.log(readLog().slice(-(Number(pos[0]) || 40)).join('\n'));
  else if (cmd === 'costs') await costs();
  else if (cmd === 'restart-worker') await worker('restart');
  else if (cmd === 'stop-worker') await worker('stop');
  else if (cmd === 'start-worker') await worker('start');
  else if (cmd === 'users') await users();
  else if (cmd === 'add-user') await addUser();
  else if (cmd === 'rotate-key') await rotate();
  else if (cmd === 'show-key') { if (pos[0] !== 'team') { console.log('사용법: show-key team'); process.exit(1); } console.log(cfg().teamKey); }
  else if (cmd === 'selftest') await selftest();
  else console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 14).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
} catch (e) { console.error('오류:', e.message); process.exit(1); }
