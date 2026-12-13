// 최초 1회 초기화. 키가 아직 없을 때만 동작하고, 만든 키를 이 응답으로 한 번 돌려준다.
function bootstrap_() {
  if (isInitialized_()) fail_('ALREADY_INITIALIZED', '이미 초기화되어 있음');
  const ss = ss_();
  ss.setSpreadsheetTimeZone(TZ);
  ss.rename('가나소프트 영업관리 DB');

  // 설정 탭(기본 시트를 재사용)
  let cfg = ss.getSheetByName(SETTINGS_TAB);
  if (!cfg) { cfg = ss.getSheets()[0]; cfg.setName(SETTINGS_TAB); }
  cfg.clear();
  cfg.getRange(1, 1, 1, 3).setValues([SETTINGS_COLS]);
  cfg.setFrozenRows(1);
  cfg.getRange(1, 1, 1, 3).setFontWeight('bold');
  cfg.getRange(1, 1, cfg.getMaxRows(), 3).setNumberFormat('@');
  cfg.setColumnWidth(2, 360);

  Object.keys(TABS).forEach(function (tab) {
    const d = TABS[tab];
    let sh = ss.getSheetByName(tab);
    if (!sh) sh = ss.insertSheet(tab);
    sh.clear();
    sh.getRange(1, 1, 1, d.cols.length).setValues([d.cols]).setFontWeight('bold').setBackground('#e8eef7');
    sh.setFrozenRows(1);
    d.cols.forEach(function (c, i) {
      sh.getRange(1, i + 1, sh.getMaxRows(), 1).setNumberFormat(d.nums.indexOf(c) >= 0 ? '#,##0.##' : '@');
    });
    sh.getRange(1, 1, 1, d.cols.length).setNumberFormat('@');
  });

  const users = ss.getSheetByName('사용자');
  users.getRange(2, 1, SEED_USERS.length, 2).setValues(SEED_USERS);

  const folder = DriveApp.createFolder('가나소프트 영업 산출물');
  try { folder.setSharing(DriveApp.Access.DOMAIN_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { /* 도메인 공유 정책에 막히면 소유자만 열람 */ }

  const mk = function (p) { return p + Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8); };
  const teamKey = mk('gt_'), agentKey = mk('ga_');
  setSetting_('드라이브폴더ID', folder.getId(), '산출물 파일 저장 폴더');
  setSetting_('드라이브폴더링크', folder.getUrl(), '');
  setSetting_('스키마버전', API_VERSION, '');
  setSetting_('팀키', teamKey, '앱용 키(조회 · 채팅 · 승인). 바꾸면 즉시 이전 키가 막힘');
  setSetting_('에이전트키', agentKey, 'PC 에이전트용 키(쓰기 포함). 바꾸면 즉시 이전 키가 막힘');
  audit_('system', 'bootstrap', '', '', '초기화');
  return { teamKey: teamKey, agentKey: agentKey, folderUrl: folder.getUrl(), spreadsheetUrl: ss.getUrl() };
}
