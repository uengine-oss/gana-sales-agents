// 가나소프트 영업팀 API — 시트에 붙은 웹 앱. 앱과 이 PC의 에이전트는 이 웹 앱만 부른다.
const API_VERSION = '0.6.0';
const TZ = 'Asia/Seoul';

function doGet() {
  return json_({ ok: true, service: 'gana-sales-api', version: API_VERSION, initialized: isInitialized_() });
}

function doPost(e) {
  let out;
  try {
    const req = JSON.parse(e.postData.contents);
    out = route_(req);
  } catch (err) {
    out = { ok: false, code: err.code || 'ERROR', error: String(err.message || err) };
  }
  return json_(out);
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function isInitialized_() {
  return !!getSetting_('에이전트키');
}

function safeEq_(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function authenticate_(key) {
  const agentKey = getSetting_('에이전트키'), teamKey = getSetting_('팀키');
  if (!agentKey) fail_('NOT_INITIALIZED', '초기화되지 않음');
  key = String(key || '');
  if (safeEq_(key, agentKey)) return 'agent';
  if (safeEq_(key, teamKey)) return 'team';
  Utilities.sleep(1500); // 무차별 대입 지연
  fail_('BAD_KEY', '접근 키가 올바르지 않음');
}

function route_(req) {
  if (req.action === 'bootstrap') return { ok: true, data: bootstrap_() };
  const role = authenticate_(req.key);
  const a = ACTIONS[req.action];
  if (!a) fail_('UNKNOWN_ACTION', '알 수 없는 동작: ' + req.action);
  if (a.roles.indexOf(role) < 0) fail_('FORBIDDEN', req.action + ' 동작은 ' + role + ' 키로 할 수 없음');
  return { ok: true, data: a.run(req, role) };
}

function checkUser_(name) {
  const ok = readTab_('사용자').some(function (u) { return u['이름'] === name; });
  if (!ok) fail_('BAD_USER', '등록되지 않은 사용자: ' + name);
  return name;
}

function audioFolder_() {
  let id = getSetting_('음성폴더ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* 아래에서 다시 만든다 */ } }
  const parentId = getSetting_('드라이브폴더ID');
  if (!parentId) fail_('NOT_INITIALIZED', '드라이브 폴더가 설정되지 않음');
  const f = DriveApp.getFolderById(parentId).createFolder('음성 답변');
  setSetting_('음성폴더ID', f.getId(), '음성 답변 파일 폴더(자동 생성)');
  return f;
}

function auditOpts_(req, noClear) {
  return { by: req.by ? checkUser_(String(req.by)) : '', reason: req.reason ? String(req.reason) : '', noClear: noClear };
}

function checkAgentWrite_(req, tab) {
  const allowed = AGENT_WRITE[req.agent];
  if (!allowed) fail_('BAD_AGENT', '알 수 없는 에이전트: ' + req.agent);
  if (allowed.indexOf(tab) < 0) fail_('FORBIDDEN', req.agent + ' 에이전트는 ' + tab + ' 탭에 쓸 수 없음');
}

function checkRead_(tab, role) {
  tabDef_(tab);
  if (role === 'team' && TEAM_HIDDEN.indexOf(tab) >= 0) fail_('FORBIDDEN', tab + ' 탭은 읽을 수 없음');
}

const ACTIONS = {
  ping: { roles: ['team', 'agent'], run: function (req, role) { return { role: role, version: API_VERSION, serverTime: now_() }; } },

  list: { roles: ['team', 'agent'], run: function (req, role) {
    checkRead_(req.tab, role);
    return listRows_(req.tab, req.where, req.limit, req.order);
  } },

  // 여러 탭을 한 번에 읽는다(휴대폰 앱이 호출 횟수를 줄이기 위함). 팀 키는 감사로그를 읽을 수 없다.
  'list.multi': { roles: ['team', 'agent'], run: function (req, role) {
    const tabs = Array.isArray(req.tabs) ? req.tabs : [];
    if (!tabs.length || tabs.length > 14) fail_('BAD_VALUE', 'tabs 는 1~14개');
    const out = {};
    tabs.forEach(function (t) { checkRead_(t, role); out[t] = listRows_(t, null, 2000); });
    return { serverTime: now_(), tabs: out };
  } },

  // 음성 답변 파일 저장(PC 워커). 드라이브 폴더 안 '음성 답변' 하위 폴더에 비공개로 둔다.
  'audio.save': { roles: ['agent'], run: function (req) {
    checkAgentWrite_(req, '대화');
    const b64 = String(req.fileBase64 || '');
    if (!b64) fail_('BAD_VALUE', 'fileBase64 필요');
    if (b64.length > 8 * 1024 * 1024) fail_('TOO_BIG', '음성 파일이 너무 큼(약 6MB 초과)');
    const ext = String(req.fileExt || 'm4a').replace(/[^a-z0-9]/gi, '');
    const name = String(req.name || ('voice-' + now_().replace(/[^0-9]/g, ''))).replace(/[\\/:*?"<>|]/g, '_');
    const blob = Utilities.newBlob(Utilities.base64Decode(b64), req.mimeType || 'audio/mp4', name + '.' + ext);
    const file = audioFolder_().createFile(blob);
    return { id: file.getId(), url: file.getUrl(), bytes: file.getSize() };
  } },

  // 앱이 음성 답변을 받아 간다(팀 키). 음성 폴더 안의 파일만 줄 수 있다.
  'audio.get': { roles: ['team', 'agent'], run: function (req) {
    const id = String(req.id || '');
    if (!/^[A-Za-z0-9_-]{10,80}$/.test(id)) fail_('BAD_VALUE', '파일 ID 형식 오류');
    let file;
    try { file = DriveApp.getFileById(id); } catch (e) { fail_('NOT_FOUND', '음성 파일을 찾을 수 없음'); }
    const folderId = audioFolder_().getId(), parents = file.getParents();
    let ok = false;
    while (parents.hasNext()) { if (parents.next().getId() === folderId) ok = true; }
    if (!ok) fail_('FORBIDDEN', '음성 폴더 밖의 파일은 줄 수 없음');
    const blob = file.getBlob();
    return { mime: blob.getContentType(), base64: Utilities.base64Encode(blob.getBytes()) };
  } },

  // ── 앱(팀 키) ──
  'chat.send': { roles: ['team'], run: function (req) {
    const user = checkUser_(req.user);
    const text = String(req.text || '').trim();
    if (!text) fail_('BAD_VALUE', '내용이 비어 있음');
    const ids = appendRows_('대화', [{ '스레드ID': req.thread || '', '사용자': user, '역할': '사용자', '내용': text, '상태': '접수' }], '팀:' + user);
    return { id: ids[0] };
  } },

  'doc.review': { roles: ['team'], run: function (req) {
    const user = checkUser_(req.user);
    if (['승인', '반려'].indexOf(req.decision) < 0) fail_('BAD_VALUE', 'decision 은 승인 또는 반려');
    const cur = listRows_('산출물', { '산출물ID': req.id })[0];
    if (!cur) fail_('NOT_FOUND', '산출물: ' + req.id);
    if (cur['상태'] !== '승인대기') fail_('BAD_STATE', '승인대기 상태가 아님 (현재: ' + cur['상태'] + ')');
    return updateRow_('산출물', req.id, { '상태': req.decision, '승인자': user, '승인일시': now_(), '검토의견': req.comment || '' }, '팀:' + user);
  } },

  'alert.read': { roles: ['team'], run: function (req) {
    const user = checkUser_(req.user);
    return updateRow_('알림', req.id, { '읽음': 'Y' }, '팀:' + user);
  } },

  // ── PC 에이전트(에이전트 키) ──
  // 새 대화·작업을 원자적으로 가져가고 처리중으로 바꾼다. 오래 멈춘 건은 오류 처리해 알려 준다.
  poll: { roles: ['agent'], run: function (req) {
    return withLock_(function () {
      const who = req.agent || 'dispatcher', t = now_();
      const staleMs = 15 * 60 * 1000;
      const old = function (s) { return !s || (Date.now() - new Date(String(s).replace(' ', 'T') + '+09:00').getTime()) > staleMs; };
      const failed = [];
      readTab_('대화').filter(function (r) { return r['상태'] === '처리중' && old(r['처리시작']); }).forEach(function (r) {
        updateRowRaw_('대화', r['대화ID'], { '상태': '오류' }, who);
        failed.push({ tab: '대화', id: r['대화ID'], thread: r['스레드ID'], user: r['사용자'] });
      });
      readTab_('작업').filter(function (r) { return r['상태'] === '진행' && old(r['시작일시']); }).forEach(function (r) {
        updateRowRaw_('작업', r['작업ID'], { '상태': '오류', '결과': '처리 시간 초과', '완료일시': t }, who);
        failed.push({ tab: '작업', id: r['작업ID'] });
      });
      const chats = readTab_('대화').filter(function (r) { return r['역할'] === '사용자' && r['상태'] === '접수'; }).slice(0, 5);
      chats.forEach(function (r) { updateRowRaw_('대화', r['대화ID'], { '상태': '처리중', '처리자': who, '처리시작': t }, who); });
      const tasks = readTab_('작업').filter(function (r) { return r['상태'] === '대기'; }).slice(0, 5);
      tasks.forEach(function (r) { updateRowRaw_('작업', r['작업ID'], { '상태': '진행', '시작일시': t }, who); });
      return { chats: chats, tasks: tasks, failed: failed };
    });
  } },

  // 채팅으로 받은 변경을 에이전트가 반영한다. 요청자(by)와 사유(reason)는 감사로그에 남는다. 삭제 동작은 없다.
  append: { roles: ['agent'], run: function (req) {
    checkAgentWrite_(req, req.tab);
    const rows = req.rows || (req.row ? [req.row] : []);
    return { ids: appendRows_(req.tab, rows, req.agent, auditOpts_(req, false)) };
  } },

  update: { roles: ['agent'], run: function (req) {
    checkAgentWrite_(req, req.tab);
    return updateRow_(req.tab, req.id, req.patch, req.agent, auditOpts_(req, req.agent !== 'migration' && NO_CLEAR_TABS.indexOf(req.tab) >= 0));
  } },

  // 접근 키를 새로 만든다(관리자용). 이전 키는 즉시 막힌다. 새 키는 응답으로 한 번만 돌려주고 감사로그에는 남기지 않는다.
  'admin.rotateKey': { roles: ['agent'], run: function (req) {
    if (req.agent !== 'migration') fail_('FORBIDDEN', 'admin.rotateKey 는 migration 전용');
    if (['team', 'agent'].indexOf(req.which) < 0) fail_('BAD_VALUE', 'which 는 team 또는 agent');
    const key = (req.which === 'team' ? 'gt_' : 'ga_') + Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    setSetting_(req.which === 'team' ? '팀키' : '에이전트키', key, '');
    audit_('migration', 'rotateKey', '설정', req.which === 'team' ? '팀키' : '에이전트키', '키를 새로 만듦(값은 기록하지 않음)');
    return { which: req.which, key: key };
  } },

  // 기존 시트에 새 탭 · 열을 더한다(이미 있으면 건너뜀)
  'admin.upgrade': { roles: ['agent'], run: function (req) {
    if (req.agent !== 'migration') fail_('FORBIDDEN', 'admin.upgrade 는 migration 전용');
    return upgrade_();
  } },

  replaceAll: { roles: ['agent'], run: function (req) {
    if (req.agent !== 'migration') fail_('FORBIDDEN', 'replaceAll 은 migration 전용');
    checkAgentWrite_(req, req.tab);
    return { count: replaceAll_(req.tab, req.rows || [], req.agent) };
  } },

  // 문서를 드라이브 폴더에 파일로 저장하고 산출물 행을 만든다. 앱은 시트의 내용 열로 바로 보여 준다.
  'doc.save': { roles: ['agent'], run: function (req) {
    checkAgentWrite_(req, '산출물');
    const folderId = getSetting_('드라이브폴더ID');
    if (!folderId) fail_('NOT_INITIALIZED', '드라이브 폴더가 설정되지 않음');
    const title = String(req.title || '').trim();
    if (!title) fail_('BAD_VALUE', 'title 필요');
    const content = String(req.content || '');
    const base = (req.fileName || title).replace(/[\\/:*?"<>|]/g, '_');
    let file;
    if (req.fileBase64) {
      // 워드 등 바이너리 파일. content 는 앱 미리보기용 본문 텍스트
      const b64 = String(req.fileBase64);
      if (b64.length > 20 * 1024 * 1024) fail_('TOO_BIG', '파일이 너무 큼(20MB 초과)');
      const ext = String(req.fileExt || 'bin').replace(/[^a-z0-9]/gi, '');
      const mime = req.mimeType || 'application/octet-stream';
      file = DriveApp.getFolderById(folderId).createFile(Utilities.newBlob(Utilities.base64Decode(b64), mime, base + '.' + ext));
    } else {
      file = DriveApp.getFolderById(folderId).createFile(base + '.md', content, 'text/markdown');
    }
    const ids = appendRows_('산출물', [{
      '유형': req.type || '', '고객ID': req.customerId || '', '제목': title, '담당영업': req.owner || '',
      '상태': req.status || '초안', '드라이브링크': file.getUrl(), '요약': req.summary || '',
      '내용': content, '작성에이전트': req.agent, '검토메모': req.reviewMemo || ''
    }], req.agent, { reason: '문서 저장: ' + title });
    return { id: ids[0], url: file.getUrl() };
  } }
};
