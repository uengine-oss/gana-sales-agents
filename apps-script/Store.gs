// 시트 읽기 · 쓰기 계층. 모든 쓰기는 잠금 안에서 검증을 거친다.

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function tabDef_(tab) {
  const d = TABS[tab];
  if (!d) fail_('NO_TAB', '알 수 없는 탭: ' + tab);
  return d;
}

function sheet_(tab) {
  const sh = ss_().getSheetByName(tab);
  if (!sh) fail_('NO_TAB', '시트에 탭이 없음: ' + tab);
  return sh;
}

function fail_(code, msg) {
  const e = new Error(msg);
  e.code = code;
  throw e;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }

function fmt_(v) {
  if (v instanceof Date) {
    const s = Utilities.formatDate(v, TZ, 'yyyy-MM-dd HH:mm:ss');
    return s.slice(11) === '00:00:00' ? s.slice(0, 10) : s;
  }
  return v;
}

function newId_(prefix, i) {
  return prefix + Utilities.formatDate(new Date(), TZ, 'yyMMddHHmmss') + (Math.floor(Math.random() * 900) + 100) + (i ? '-' + i : '');
}

function readTab_(tab) {
  const d = tabDef_(tab), sh = sheet_(tab), n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, d.cols.length).getValues()
    .filter(function (r) { return r.some(function (v) { return v !== ''; }); })
    .map(function (r) {
      const o = {};
      d.cols.forEach(function (c, i) { o[c] = fmt_(r[i]); });
      return o;
    });
}

// 값 검증 · 변환. 숫자 열은 숫자로, 열거형은 허용값만.
function normalize_(tab, obj) {
  const d = tabDef_(tab), out = {};
  Object.keys(obj || {}).forEach(function (k) {
    if (d.cols.indexOf(k) < 0) fail_('BAD_FIELD', tab + ' 탭에 없는 열: ' + k);
    let v = obj[k];
    if (v === null || v === undefined) v = '';
    if (d.nums.indexOf(k) >= 0) {
      if (v !== '') {
        const x = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
        if (!isFinite(x)) fail_('BAD_VALUE', k + ' 은(는) 숫자여야 함: ' + v);
        v = x;
      }
    } else {
      if (typeof v === 'object') fail_('BAD_VALUE', k + ' 값 형식 오류');
      v = String(v);
      if (v.length > 45000) v = v.slice(0, 45000) + '…(잘림)';
      const en = d.enums[k];
      if (en && v !== '' && en.indexOf(v) < 0) fail_('BAD_VALUE', k + ' 허용값: ' + en.join(' / ') + ' (받은 값: ' + v + ')');
    }
    out[k] = v;
  });
  return out;
}

function matchWhere_(row, where) {
  return Object.keys(where || {}).every(function (k) {
    const want = where[k];
    const have = String(row[k] === undefined ? '' : row[k]);
    return Array.isArray(want) ? want.map(String).indexOf(have) >= 0 : have === String(want);
  });
}

function listRows_(tab, where, limit, order) {
  let rows = readTab_(tab).filter(function (r) { return matchWhere_(r, where); });
  if (order === 'desc') rows = rows.reverse();
  const max = Math.min(Number(limit) || 500, 2000);
  return rows.slice(0, max);
}

function appendRows_(tab, rows, actor) {
  return withLock_(function () {
    const d = tabDef_(tab), sh = sheet_(tab);
    const existing = {};
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().forEach(function (r) { existing[String(r[0])] = true; });
    const ids = [];
    const matrix = rows.map(function (r, i) {
      const c = normalize_(tab, r);
      const pk = d.cols[0];
      if (!c[pk]) {
        if (!d.prefix) fail_('NO_ID', tab + ' 탭은 ' + pk + ' 값이 필요함');
        c[pk] = newId_(d.prefix, i);
      }
      if (existing[String(c[pk])]) fail_('DUP_ID', '이미 있는 ID: ' + c[pk]);
      existing[String(c[pk])] = true;
      if (d.stamp && !c[d.stamp]) c[d.stamp] = now_();
      ids.push(c[pk]);
      return d.cols.map(function (k) { return c[k] === undefined ? '' : c[k]; });
    });
    if (matrix.length) sh.getRange(sh.getLastRow() + 1, 1, matrix.length, d.cols.length).setValues(matrix);
    audit_(actor, 'append', tab, ids.length > 3 ? ids[0] + ' 외 ' + (ids.length - 1) + '건' : ids.join(','), '');
    return ids;
  });
}

function updateRow_(tab, id, patch, actor) {
  return withLock_(function () { return updateRowRaw_(tab, id, patch, actor); });
}

// 잠금 없이 수정(이미 잠금 안에 있을 때 사용)
function updateRowRaw_(tab, id, patch, actor) {
  {
    const d = tabDef_(tab), sh = sheet_(tab), n = sh.getLastRow();
    if (n < 2) fail_('NOT_FOUND', tab + ': ' + id);
    const ids = sh.getRange(2, 1, n - 1, 1).getValues();
    const i = ids.findIndex(function (r) { return String(r[0]) === String(id); });
    if (i < 0) fail_('NOT_FOUND', tab + ': ' + id);
    const clean = normalize_(tab, patch);
    delete clean[d.cols[0]];
    const rng = sh.getRange(i + 2, 1, 1, d.cols.length);
    const vals = rng.getValues()[0];
    Object.keys(clean).forEach(function (k) { vals[d.cols.indexOf(k)] = clean[k]; });
    rng.setValues([vals]);
    audit_(actor, 'update', tab, id, Object.keys(clean).join(','));
    const o = {};
    d.cols.forEach(function (c, j) { o[c] = fmt_(vals[j]); });
    return o;
  }
}

// 탭 전체 교체(이관용). 헤더는 유지한다.
function replaceAll_(tab, rows, actor) {
  return withLock_(function () {
    const d = tabDef_(tab), sh = sheet_(tab);
    const seen = {};
    const matrix = rows.map(function (r) {
      const c = normalize_(tab, r);
      const pk = d.cols[0];
      if (!c[pk]) fail_('NO_ID', tab + ': ' + pk + ' 누락');
      if (seen[String(c[pk])]) fail_('DUP_ID', tab + ': 중복 ID ' + c[pk]);
      seen[String(c[pk])] = true;
      return d.cols.map(function (k) { return c[k] === undefined ? '' : c[k]; });
    });
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, d.cols.length).clearContent();
    if (matrix.length) sh.getRange(2, 1, matrix.length, d.cols.length).setValues(matrix);
    audit_(actor, 'replaceAll', tab, '', matrix.length + '행');
    return matrix.length;
  });
}

function audit_(actor, action, tab, id, detail) {
  const sh = ss_().getSheetByName('감사로그');
  if (!sh) return;
  sh.getRange(sh.getLastRow() + 1, 1, 1, 6).setValues([[now_(), actor, action, tab, id, detail]]);
}

// ── 설정 탭 ──
function getSetting_(name) {
  const sh = ss_().getSheetByName(SETTINGS_TAB);
  if (!sh || sh.getLastRow() < 2) return '';
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
  for (let i = 0; i < rows.length; i++) if (rows[i][0] === name) return String(rows[i][1]).trim();
  return '';
}

function setSetting_(name, value, note) {
  const sh = ss_().getSheetByName(SETTINGS_TAB);
  const n = sh.getLastRow();
  if (n > 1) {
    const rows = sh.getRange(2, 1, n - 1, 1).getValues();
    for (let i = 0; i < rows.length; i++) if (rows[i][0] === name) { sh.getRange(i + 2, 2).setValue(value); return; }
  }
  sh.getRange(n + 1, 1, 1, 3).setValues([[name, value, note || '']]);
}
