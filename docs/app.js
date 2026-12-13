/* 가나소프트 영업 앱 — 휴대폰용 정적 페이지. 시트(Apps Script 웹 앱)와는 팀 키로만 통신한다. */
(function () {
  'use strict';
  var CFG = window.GANA_CONFIG;
  var TABS = ['고객', '담당자', '계약', '유지보수', '청구', '영업기회', 'CS이력', '산출물'];

  // ── 저장소(막혀 있어도 동작) ──
  var LS = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 무시 */ } },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) { /* 무시 */ } }
  };

  // ── 상태 ──
  var state = {
    key: LS.get('gana.key') || '', name: LS.get('gana.name') || '',
    view: 'today', prevView: 'today', custId: '', q: '', mineOnly: LS.get('gana.mine') === '1',
    data: null, fetchedAt: 0, loading: false, exp: {}, scroll: {},
    users: [], setupStep: 'key', setupErr: '',
    thread: LS.get('gana.thread') || '', chat: [], pending: [], chatLoaded: false
  };
  try { var c = JSON.parse(LS.get('gana.cache') || 'null'); if (c && c.tabs) { state.data = c.tabs; state.fetchedAt = c.at; } } catch (e) { /* 캐시 무시 */ }

  // ── 도우미 ──
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]; }); };
  var kst = function (d) { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(d || new Date()); };
  var dayDiff = function (a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5); };
  var won = function (n) { return (Number(n) || 0).toLocaleString('ko-KR') + '원'; };
  var wonShort = function (n) {
    n = Number(n) || 0;
    if (n >= 1e8) return (Math.round(n / 1e6) / 100).toLocaleString('ko-KR') + '억';
    if (n >= 1e4) return Math.round(n / 1e4).toLocaleString('ko-KR') + '만';
    return n.toLocaleString('ko-KR');
  };
  var prod = function (p) { return String(p || '').replace(/^가나\s*/, ''); };
  var rowsOf = function (t) { return (state.data && state.data[t]) || []; };
  var toastTimer;
  function toast(msg) {
    var t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2800);
  }
  var ICON = {
    today: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17M8.5 14.5l2.3 2.3 4.7-4.8"/></svg>',
    cust: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>'
  };

  // ── 서버 호출 ──
  function api(body) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 45000);
    return fetch(CFG.apiUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ctrl.signal })
      .then(function (res) { return res.json(); })
      .then(function (j) { if (!j.ok) { var e = new Error(j.error || '오류'); e.code = j.code; throw e; } return j.data; })
      .catch(function (e) {
        if (e.code) throw e;
        var x = new Error(e.name === 'AbortError' ? '응답이 너무 늦어요. 잠시 뒤 다시 해 주세요' : '서버에 연결하지 못했어요. 네트워크를 확인해 주세요');
        x.code = 'NETWORK'; throw x;
      })
      .then(function (d) { clearTimeout(timer); return d; }, function (e) { clearTimeout(timer); throw e; });
  }
  function logout(msg) {
    LS.del('gana.key'); LS.del('gana.name'); LS.del('gana.cache');
    state.key = ''; state.name = ''; state.data = null; state.setupStep = 'key'; state.setupErr = msg || '';
    render();
  }
  function loadAll(quiet) {
    if (state.loading) return Promise.resolve();
    state.loading = true; paintRefresh();
    return api({ action: 'list.multi', key: state.key, tabs: TABS }).then(function (d) {
      state.data = d.tabs; state.fetchedAt = Date.now();
      LS.set('gana.cache', JSON.stringify({ at: state.fetchedAt, tabs: d.tabs }));
    }).catch(function (e) {
      if (e.code === 'BAD_KEY') { logout('접근 키가 바뀌었어요. 새 키를 입력해 주세요.'); return; }
      if (!quiet || !state.data) toast(e.message);
    }).then(function () { state.loading = false; paintRefresh(); if (state.view !== 'chat') renderMain(); });
  }

  // ── 화면 골격 ──
  function render() {
    var app = $('#app');
    if (!state.key || !state.name) { app.innerHTML = setupHtml(); bindSetup(); return; }
    var titles = { today: '오늘 챙길 일', customers: '고객', customer: '고객', chat: '대화', settings: '설정' };
    var tab = state.view === 'customer' ? 'customers' : state.view === 'settings' ? '' : state.view;
    app.innerHTML =
      '<header class="head"><h1>' + titles[state.view] + '</h1>' +
      '<button class="iconbtn" id="btn-refresh" aria-label="새로 고침">' + ICON.refresh + '</button>' +
      '<button class="iconbtn" id="btn-settings" aria-label="설정">' + ICON.user + '</button></header>' +
      '<main id="main"></main>' +
      '<div class="tabbar"><nav aria-label="메뉴">' +
      [['today', '오늘', ICON.today], ['customers', '고객', ICON.cust], ['chat', '대화', ICON.chat]].map(function (t) {
        return '<button class="tab' + (t[0] === 'chat' && state.unread ? ' dot' : '') + '" data-act="tab" data-v="' + t[0] + '"' + (tab === t[0] ? ' aria-current="page"' : '') + '>' + t[2] + '<span>' + t[1] + '</span></button>';
      }).join('') + '</nav></div>';
    $('#btn-refresh').onclick = function () { loadAll(false); if (state.view === 'chat') refreshChat(); };
    $('#btn-settings').onclick = function () { go('settings'); };
    app.querySelectorAll('[data-act="tab"]').forEach(function (b) { b.onclick = function () { go(b.dataset.v); }; });
    paintRefresh();
    renderMain();
  }
  function paintRefresh() { var b = $('#btn-refresh'); if (b) b.classList.toggle('spin', state.loading); }
  function go(view, custId) {
    var m = $('main'); if (m) state.scroll[state.view] = window.scrollY;
    if (view === 'customer') { state.prevView = state.view === 'customer' ? state.prevView : state.view; state.custId = custId; }
    state.view = view; render();
    window.scrollTo(0, view === 'customer' ? 0 : (state.scroll[view] || 0));
  }
  function renderMain() {
    var m = $('#main'); if (!m) return;
    if (state.view === 'chat') return renderChat(m);
    if (state.view === 'settings') { m.innerHTML = settingsHtml(); bindSettings(); return; }
    if (!state.data) { m.innerHTML = '<div class="empty">' + (state.loading ? '불러오는 중이에요…' : '데이터를 불러오지 못했어요.<br>오른쪽 위 새로 고침을 눌러 주세요.') + '</div>'; return; }
    if (state.view === 'today') m.innerHTML = todayHtml();
    else if (state.view === 'customers') m.innerHTML = customersHtml();
    else if (state.view === 'customer') m.innerHTML = customerHtml();
    bindMain();
  }

  // ── 처음 열기: 팀 키 + 이름 ──
  function setupHtml() {
    var s = state;
    return '<div class="setup"><img class="logo" src="icon.svg" alt="">' +
      '<div><h1>가나소프트 영업</h1><p class="muted" style="margin:6px 0 0">처음 한 번만 입력하면 이 휴대폰에 기억돼요.</p></div>' +
      (s.setupStep === 'key'
        ? '<form id="f-key" autocomplete="off"><label for="in-key">팀 접근 키</label><div style="height:8px"></div>' +
          '<input id="in-key" type="password" inputmode="text" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="영업팀 공용 키" required>' +
          '<div class="err" id="err" role="alert">' + esc(s.setupErr) + '</div><button class="btn" style="width:100%" type="submit">확인</button></form>'
        : '<div><label>내 이름을 골라 주세요</label><div style="height:10px"></div><div class="names">' +
          s.users.map(function (u) { return '<button data-name="' + esc(u) + '">' + esc(u) + '</button>'; }).join('') + '</div>' +
          '<div class="err" id="err" role="alert">' + esc(s.setupErr) + '</div>' +
          '<button class="btn ghost" id="back-key" style="width:100%;margin-top:8px">키 다시 입력</button></div>') +
      '</div>';
  }
  function bindSetup() {
    var f = $('#f-key');
    if (f) {
      f.onsubmit = function (ev) {
        ev.preventDefault();
        var key = $('#in-key').value.trim(); if (!key) return;
        var btn = f.querySelector('button'); btn.disabled = true; btn.textContent = '확인 중…';
        api({ action: 'list.multi', key: key, tabs: ['사용자'] }).then(function (d) {
          state.key = key; state.users = d.tabs['사용자'].map(function (u) { return u['이름']; });
          state.setupStep = 'name'; state.setupErr = ''; render();
        }).catch(function (e) {
          state.setupErr = e.code === 'BAD_KEY' ? '키가 올바르지 않아요. 다시 확인해 주세요.' : e.message;
          render();
        });
      };
      setTimeout(function () { var i = $('#in-key'); if (i) i.focus(); }, 50);
    }
    document.querySelectorAll('[data-name]').forEach(function (b) {
      b.onclick = function () {
        state.name = b.dataset.name; LS.set('gana.key', state.key); LS.set('gana.name', state.name);
        state.setupStep = 'key'; state.view = 'today'; render(); loadAll(false);
      };
    });
    var back = $('#back-key'); if (back) back.onclick = function () { state.key = ''; state.setupStep = 'key'; render(); };
  }

  // ── 오늘 챙길 일 ──
  function mine(owner) { return !state.mineOnly || owner === state.name; }
  function sections() {
    var T = kst(), cur = T.slice(0, 7);
    var cname = {}; rowsOf('고객').forEach(function (c) { cname[c['고객ID']] = c['고객사명']; });
    var mtOwner = {}; rowsOf('유지보수').forEach(function (m) { mtOwner[m['유지보수ID']] = m['담당영업']; });
    var nm = function (r) { return r['고객사명'] || cname[r['고객ID']] || r['고객명'] || ''; };

    var soon = rowsOf('유지보수').filter(function (m) { return m['상태'] === '무상' && m['무상종료일'] && mine(m['담당영업']) && dayDiff(T, m['무상종료일']) >= 0 && dayDiff(T, m['무상종료일']) <= 90; })
      .sort(function (a, b) { return a['무상종료일'] < b['무상종료일'] ? -1 : 1; }).map(function (m) {
        var d = dayDiff(T, m['무상종료일']);
        return { cust: m['고객ID'], title: nm(m), sub: prod(m['제품']) + ' · ' + m['무상종료일'] + ' 종료 · ' + m['담당영업'], chip: d === 0 ? '오늘' : 'D-' + d, tone: d <= 30 ? 'red' : d <= 60 ? 'amber' : '' };
      });

    var miss = rowsOf('유지보수').filter(function (m) { return m['상태'] !== '유상' && m['무상종료일'] && m['무상종료일'] < T && mine(m['담당영업']); })
      .sort(function (a, b) { return a['무상종료일'] < b['무상종료일'] ? -1 : 1; }).map(function (m) {
        var lab = m['상태'] === '무상' ? '무상 종료 지남' : m['상태'] || '상태 없음';
        return { cust: m['고객ID'], title: nm(m), sub: prod(m['제품']) + ' · ' + m['무상종료일'] + ' 종료 · ' + m['담당영업'], note: m['메모'], chip: lab, tone: m['상태'] === '협의중' ? 'amber' : 'red' };
      });

    var billRows = rowsOf('청구').filter(function (b) { return b['청구월'] === cur && b['상태'] === '예정' && mine(mtOwner[b['유지보수ID']]); }).sort(function (a, b) { return b['금액'] - a['금액']; });
    var bill = billRows.map(function (b) { return { cust: b['고객ID'], title: nm(b), sub: prod(b['제품']) + ' · ' + (mtOwner[b['유지보수ID']] || ''), chip: wonShort(b['금액']) + '원', tone: '' }; });
    var billSum = billRows.reduce(function (s, b) { return s + (Number(b['금액']) || 0); }, 0);

    var lateRows = rowsOf('청구').filter(function (b) { return b['상태'] === '미수' && mine(mtOwner[b['유지보수ID']]); }).sort(function (a, b) { return a['청구월'] < b['청구월'] ? -1 : a['청구월'] > b['청구월'] ? 1 : b['금액'] - a['금액']; });
    var late = lateRows.map(function (b) { return { cust: b['고객ID'], title: nm(b), sub: prod(b['제품']) + ' · ' + b['청구월'] + ' 청구분 · ' + (mtOwner[b['유지보수ID']] || ''), chip: wonShort(b['금액']) + '원', tone: 'red' }; });
    var lateSum = lateRows.reduce(function (s, b) { return s + (Number(b['금액']) || 0); }, 0);

    var todo = rowsOf('영업기회').filter(function (o) { return o['기한'] && o['기한'] < T && o['단계'] !== '실주' && mine(o['담당영업']); })
      .sort(function (a, b) { return a['기한'] < b['기한'] ? -1 : 1; }).map(function (o) {
        var d = dayDiff(o['기한'], T);
        return { cust: o['고객ID'], title: nm(o) || o['고객명'], sub: o['다음할일'] + ' · ' + o['사업명'] + ' · ' + o['담당영업'], chip: d + '일 지남', tone: d > 14 ? 'red' : 'amber' };
      });

    var docs = rowsOf('산출물').filter(function (d) { return (d['상태'] === '초안' || d['상태'] === '승인대기') && mine(d['담당영업'] || d['작성에이전트']); })
      .sort(function (a, b) { return a['일시'] < b['일시'] ? 1 : -1; });

    return [
      { id: 'soon', title: '무상 유지보수 종료 임박', desc: '90일 안에 무상 기간이 끝나요', tone: 'amber', items: soon, label: '종료 임박' },
      { id: 'miss', title: '갱신 누락', desc: '무상이 끝났는데 유상 계약이 아직이에요', tone: 'red', items: miss, label: '갱신 누락' },
      { id: 'bill', title: '이번 달 계산서 발행 예정', desc: bill.length ? cur.replace('-', '년 ') + '월 · 합계 ' + won(billSum) : cur.replace('-', '년 ') + '월 발행할 건이 없어요', tone: 'brand', items: bill, label: '발행 예정' },
      { id: 'late', title: '수금 지연', desc: late.length ? '미수 합계 ' + won(lateSum) : '미수가 없어요', tone: 'red', items: late, label: '수금 지연' },
      { id: 'todo', title: '기한 지난 영업 할 일', desc: '다음 할 일의 기한이 지났어요', tone: 'amber', items: todo, label: '기한 지남' },
      { id: 'docs', title: '승인 대기 초안', desc: '검토 후 고객에게 보낼 문서예요', tone: 'brand', docs: docs, items: docs, label: '승인 대기' }
    ];
  }
  function todayHtml() {
    var secs = sections(), T = kst();
    var h = '<div class="hello"><h2>' + esc(state.name) + '님, 오늘 챙길 일</h2><div class="muted small">' + T.replace(/-/g, '.') + ' 기준</div></div>';
    h += '<div class="tools"><button class="pill" id="p-mine" aria-pressed="' + state.mineOnly + '">내 담당만</button><span class="stamp">' + (state.fetchedAt ? stamp(state.fetchedAt) : '') + '</span></div>';
    h += '<div class="tiles">' + secs.map(function (s) {
      var tone = s.items.length === 0 ? 'zero' : (s.tone === 'red' ? 'red' : s.tone === 'amber' ? 'amber' : '');
      return '<button class="tile ' + tone + '" data-act="jump" data-id="s-' + s.id + '"><span class="n">' + s.items.length + '</span><span class="l">' + s.label + '</span></button>';
    }).join('') + '</div>';
    secs.forEach(function (s) {
      var open = !!state.exp[s.id], list = open ? s.items : s.items.slice(0, 5);
      h += '<section class="card" id="s-' + s.id + '"><div class="sec-head ' + s.tone + '"><h2>' + s.title + '</h2><span class="count">' + s.items.length + '</span></div><div class="sec-desc">' + esc(s.desc) + '</div>';
      if (!s.items.length) h += '<div class="empty" style="padding:14px">해당하는 건이 없어요 👍</div>';
      else if (s.docs) h += list.map(docHtml).join('');
      else h += list.map(function (it) {
        return '<button class="row" ' + (it.cust ? 'data-act="cust" data-id="' + esc(it.cust) + '"' : '') + '><span class="row-main"><b>' + esc(it.title) + '</b><span class="sub">' + esc(it.sub) + '</span>' + (it.note ? '<span class="note">' + esc(it.note) + '</span>' : '') + '</span><span class="chip ' + it.tone + '">' + esc(it.chip) + '</span></button>';
      }).join('');
      if (s.items.length > 5) h += '<button class="more" data-act="more" data-id="' + s.id + '">' + (open ? '접기' : '나머지 ' + (s.items.length - 5) + '건 더 보기') + '</button>';
      h += '</section>';
    });
    return h;
  }
  function stamp(at) { var m = Math.round((Date.now() - at) / 60000); return m < 1 ? '방금 갱신' : m < 60 ? m + '분 전 갱신' : Math.round(m / 60) + '시간 전 갱신'; }
  function docHtml(d) {
    var cust = rowsOf('고객').filter(function (c) { return c['고객ID'] === d['고객ID']; })[0];
    return '<div class="doc"><div class="top"><div class="row-main"><b>' + esc(d['제목']) + '</b><span class="sub">' + esc((cust ? cust['고객사명'] + ' · ' : '') + d['유형'] + ' · ' + (d['담당영업'] || d['작성에이전트']) + ' · ' + String(d['일시']).slice(5, 16)) + '</span></div>' +
      (d['드라이브링크'] ? '<a class="open" href="' + esc(d['드라이브링크']) + '" target="_blank" rel="noopener">문서 열기</a>' : '') + '</div>' +
      (d['검토메모'] ? '<details><summary>검토 메모 보기</summary><pre>' + esc(d['검토메모']) + '</pre></details>' : '') + '</div>';
  }

  // ── 고객 목록 · 상세 ──
  function customersHtml() {
    return '<div class="search"><input id="q" type="search" placeholder="고객사 이름 · 업종 · 지역 · 담당 검색" value="' + esc(state.q) + '" autocomplete="off"></div><div id="clist">' + custListHtml() + '</div>';
  }
  function custListHtml() {
    var q = state.q.trim().toLowerCase();
    var list = rowsOf('고객').filter(function (c) { return !q || [c['고객사명'], c['업종'], c['지역'], c['담당영업']].join(' ').toLowerCase().indexOf(q) >= 0; })
      .sort(function (a, b) { return a['고객사명'] < b['고객사명'] ? -1 : 1; });
    if (!list.length) return '<div class="empty">검색 결과가 없어요</div>';
    return '<div class="muted small" style="padding:0 4px 8px">' + list.length + '곳</div><div class="card">' + list.map(function (c, i) {
      return '<button class="row" style="' + (i === 0 ? 'border-top:0' : '') + '" data-act="cust" data-id="' + esc(c['고객ID']) + '"><span class="row-main"><b>' + esc(c['고객사명']) + '</b><span class="sub">' + esc([c['업종'], c['지역'], c['담당영업']].filter(Boolean).join(' · ')) + '</span></span>' + (c['상태'] === '예정' ? '<span class="chip brand">예정 고객</span>' : '') + '</button>';
    }).join('') + '</div>';
  }
  function statusChip(s) { return '<span class="chip ' + ({ '유상': 'green', '무상': 'brand', '협의중': 'amber', '미계약': 'red', '수금': 'green', '발행': 'brand', '예정': '', '미수': 'red' }[s] || '') + '">' + esc(s || '미정') + '</span>'; }
  function customerHtml() {
    var id = state.custId, T = kst();
    var c = rowsOf('고객').filter(function (x) { return x['고객ID'] === id; })[0];
    if (!c) return '<button class="back" data-act="back">‹ 목록</button><div class="empty">고객을 찾지 못했어요</div>';
    var by = function (t) { return rowsOf(t).filter(function (r) { return r['고객ID'] === id; }); };
    var contacts = by('담당자'), contracts = by('계약'), mts = by('유지보수'), bills = by('청구'), opps = by('영업기회'), cs = by('CS이력');
    var contractSum = contracts.reduce(function (s, r) { return s + (Number(r['계약금액']) || 0); }, 0);
    var feeSum = mts.filter(function (m) { return m['상태'] === '유상'; }).reduce(function (s, m) { return s + (Number(m['연유지보수료']) || 0); }, 0);
    var open = opps.filter(function (o) { return o['단계'] !== '실주' && o['단계'] !== '수주 확정'; });
    var oppSum = open.reduce(function (s, o) { return s + (Number(o['예상금액']) || 0); }, 0);
    var late = bills.filter(function (b) { return b['상태'] === '미수'; });
    var h = '<button class="back" data-act="back">‹ ' + (state.prevView === 'today' ? '오늘' : '고객 목록') + '</button>';
    h += '<section class="card cust-hero"><h2>' + esc(c['고객사명']) + (c['상태'] === '예정' ? ' <span class="chip brand">예정 고객</span>' : '') + '</h2>' +
      '<div class="muted">' + esc([c['업종'], c['지역']].filter(Boolean).join(' · ')) + '</div>' +
      '<dl class="kv"><dt>담당 영업</dt><dd>' + esc(c['담당영업'] || '미정') + '</dd>' +
      (c['사용자수'] !== '' ? '<dt>사용자</dt><dd>' + Number(c['사용자수']).toLocaleString('ko-KR') + '명</dd>' : '') +
      (c['최초구축일'] ? '<dt>최초 구축</dt><dd>' + esc(c['최초구축일']) + '</dd>' : '') +
      (c['비고'] ? '<dt>비고</dt><dd>' + esc(c['비고']) + '</dd>' : '') + '</dl>' +
      contacts.map(function (p) { return '<div class="contact"><div><b>' + esc(p['이름']) + '</b><div class="small muted">' + esc(p['부서직책']) + '</div></div>' + (p['연락처'] ? '<a class="tel" href="tel:' + esc(String(p['연락처']).replace(/[^0-9+]/g, '')) + '">전화 ' + esc(p['연락처']) + '</a>' : '') + '</div>'; }).join('') + '</section>';
    h += '<div class="jump">' + [['s-c', '계약 ' + contracts.length], ['s-m', '유지보수 ' + mts.length], ['s-b', '청구 ' + bills.length], ['s-o', '영업기회 ' + opps.length], ['s-s', 'CS ' + cs.length]].map(function (j) { return '<button class="pill" data-act="jump" data-id="' + j[0] + '">' + j[1] + '</button>'; }).join('') + '</div>';
    h += '<div class="card"><div class="stats" style="padding-top:12px"><div class="stat"><div class="v">' + wonShort(contractSum) + '원</div><div class="k">계약 합계 · ' + contracts.length + '건</div></div><div class="stat"><div class="v">' + wonShort(feeSum) + '원</div><div class="k">연 유지보수료(유상)</div></div><div class="stat"><div class="v">' + wonShort(oppSum) + '원</div><div class="k">진행 중 영업기회 · ' + open.length + '건</div></div><div class="stat"><div class="v" style="' + (late.length ? 'color:var(--red)' : '') + '">' + late.length + '건</div><div class="k">미수</div></div></div></div>';

    h += '<section class="card" id="s-c"><div class="sec-head"><h2>계약</h2><span class="count">' + contracts.length + '</span></div>' +
      (contracts.length ? contracts.slice().sort(function (a, b) { return a['계약일'] < b['계약일'] ? 1 : -1; }).map(function (r) { return '<div class="item"><div class="main"><div class="t">' + esc(r['계약명']) + '</div><div class="s">' + esc(r['구분'] + ' · ' + (r['계약일'] || '날짜 없음') + (r['검수일'] ? ' → 검수 ' + r['검수일'] : '') + ' · ' + r['담당영업']) + '</div></div><div class="amt">' + wonShort(r['계약금액']) + '원</div></div>'; }).join('') : '<div class="empty">계약이 없어요</div>') + '</section>';

    h += '<section class="card" id="s-m"><div class="sec-head"><h2>유지보수</h2><span class="count">' + mts.length + '</span></div>' +
      (mts.length ? mts.map(function (r) {
        var d = r['무상종료일'] ? dayDiff(T, r['무상종료일']) : null;
        var endTxt = r['상태'] === '무상' ? '무상 종료 ' + r['무상종료일'] + (d !== null ? (d >= 0 ? ' (D-' + d + ')' : ' (' + (-d) + '일 지남)') : '') : '무상 종료 ' + (r['무상종료일'] || '-');
        return '<div class="item"><div class="main"><div class="t">' + esc(prod(r['제품'])) + ' ' + statusChip(r['상태']) + '</div><div class="s">' + esc(endTxt + (r['청구주기'] ? ' · ' + r['청구주기'] + ' 청구' : '')) + '</div>' + (r['메모'] ? '<div class="s">' + esc(r['메모']) + '</div>' : '') + '</div><div class="amt">' + (r['연유지보수료'] !== '' ? wonShort(r['연유지보수료']) + '원<div class="s" style="text-align:right;font-weight:400">연</div>' : '<span class="muted">-</span>') + '</div></div>';
      }).join('') : '<div class="empty">유지보수 내역이 없어요</div>') + '</section>';

    var rank = { '미수': 0, '발행': 1, '예정': 2, '수금': 3 };
    var active = bills.filter(function (b) { return b['상태'] !== '수금'; }).sort(function (a, b) { return rank[a['상태']] - rank[b['상태']] || (a['청구월'] < b['청구월'] ? -1 : 1); });
    var paid = bills.filter(function (b) { return b['상태'] === '수금'; }).sort(function (a, b) { return a['청구월'] < b['청구월'] ? 1 : -1; });
    var billItem = function (r) { return '<div class="item"><div class="main"><div class="t">' + esc(r['청구월']) + ' · ' + esc(prod(r['제품'])) + '</div></div>' + statusChip(r['상태']) + '<div class="amt">' + wonShort(r['금액']) + '원</div></div>'; };
    var planned = active.filter(function (b) { return b['상태'] === '예정'; }), other = active.filter(function (b) { return b['상태'] !== '예정'; });
    h += '<section class="card" id="s-b"><div class="sec-head"><h2>청구</h2><span class="count">' + bills.length + '</span></div>' +
      (bills.length ? other.map(billItem).join('') + planned.slice(0, 4).map(billItem).join('') +
        (planned.length > 4 ? '<details class="fold"><summary>예정 회차 ' + (planned.length - 4) + '건 더 보기</summary>' + planned.slice(4).map(billItem).join('') + '</details>' : '') +
        (paid.length ? '<details class="fold"><summary>수금 완료 ' + paid.length + '건 보기</summary>' + paid.map(billItem).join('') + '</details>' : '') : '<div class="empty">청구 내역이 없어요</div>') + '</section>';

    h += '<section class="card" id="s-o"><div class="sec-head"><h2>영업기회</h2><span class="count">' + opps.length + '</span></div>' +
      (opps.length ? opps.slice().sort(function (a, b) { return Number(b['예상금액']) - Number(a['예상금액']); }).map(function (r) {
        var over = r['기한'] && r['기한'] < T && r['단계'] !== '실주';
        return '<div class="item"><div class="main"><div class="t">' + esc(r['사업명']) + ' <span class="chip brand">' + esc(r['단계']) + (r['확률'] !== '' ? ' ' + Math.round(r['확률'] * 100) + '%' : '') + '</span></div><div class="s">' + esc(prod(r['제품']) + ' · ' + r['담당영업'] + (r['예상계약월'] ? ' · 예상 ' + r['예상계약월'] : '')) + '</div>' + (r['다음할일'] ? '<div class="s">다음: ' + esc(r['다음할일']) + (r['기한'] ? ' · ' + esc(r['기한']) : '') + (over ? ' <span class="chip red">' + dayDiff(r['기한'], T) + '일 지남</span>' : '') + '</div>' : '') + (r['메모'] ? '<div class="s">' + esc(r['메모']) + '</div>' : '') + '</div><div class="amt">' + wonShort(r['예상금액']) + '원</div></div>';
      }).join('') : '<div class="empty">영업기회가 없어요</div>') + '</section>';

    var csSorted = cs.slice().sort(function (a, b) { return a['시작일'] < b['시작일'] ? 1 : -1; });
    var csItem = function (r) { return '<div class="item"><div class="main"><div class="t">' + esc(r['제목']) + '</div><div class="s">' + esc(r['시작일'] + ' · ' + r['유형'] + ' · ' + r['담당자'] + (r['소요시간'] !== '' ? ' · ' + r['소요시간'] + '시간' : '')) + '</div></div><span class="chip ' + (/유상/.test(r['비용구분']) ? 'amber' : '') + '">' + esc(r['비용구분']) + '</span></div>'; };
    h += '<section class="card" id="s-s"><div class="sec-head"><h2>CS 이력</h2><span class="count">' + cs.length + '</span></div>' +
      (cs.length ? csSorted.slice(0, 5).map(csItem).join('') + (cs.length > 5 ? '<details class="fold"><summary>이전 ' + (cs.length - 5) + '건 더 보기</summary>' + csSorted.slice(5).map(csItem).join('') + '</details>' : '') : '<div class="empty">CS 이력이 없어요</div>') + '</section>';
    return h;
  }

  function bindMain() {
    var m = $('#main');
    m.onclick = function (ev) {
      var t = ev.target.closest('[data-act]'); if (!t) return;
      var a = t.dataset.act;
      if (a === 'cust') go('customer', t.dataset.id);
      else if (a === 'back') { go(state.prevView === 'today' ? 'today' : 'customers'); }
      else if (a === 'more') { state.exp[t.dataset.id] = !state.exp[t.dataset.id]; renderMain(); }
      else if (a === 'jump') { var el = document.getElementById(t.dataset.id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    };
    var pm = $('#p-mine'); if (pm) pm.onclick = function () { state.mineOnly = !state.mineOnly; LS.set('gana.mine', state.mineOnly ? '1' : '0'); renderMain(); };
    var q = $('#q');
    if (q) q.oninput = function () { state.q = q.value; $('#clist').innerHTML = custListHtml(); };
  }

  // ── 설정 ──
  function settingsHtml() {
    return '<div class="settings"><div class="card"><h3>내 이름</h3><div class="names" id="names">' +
      ((state.users.length ? state.users : ['박지호', '정민준', '이서연', '최하은', '김도윤']).map(function (u) { return '<button data-name="' + esc(u) + '" aria-pressed="' + (u === state.name) + '">' + esc(u) + '</button>'; }).join('')) + '</div></div>' +
      '<div class="card"><h3>답 소리</h3><button class="pill" id="s-auto" aria-pressed="' + state.autoplay + '">답이 오면 자동으로 들려주기</button><p class="small muted" style="margin:10px 0 0">끄면 "소리로 듣기" 버튼을 눌러야 나와요.</p></div>' +
      '<div class="card"><h3>데이터</h3><div class="small muted">마지막 갱신: ' + (state.fetchedAt ? new Date(state.fetchedAt).toLocaleString('ko-KR') : '없음') + '</div><div style="height:10px"></div><button class="btn ghost" id="s-refresh" style="width:100%">지금 새로 불러오기</button></div>' +
      '<div class="card"><h3>접근 키</h3><button class="btn ghost" id="s-out" style="width:100%">키 · 이름 지우고 처음부터</button><p class="small muted" style="margin:10px 0 0">키가 바뀌면 이 휴대폰에서 다시 입력해야 해요.</p></div>' +
      '<div class="card"><h3>도움말</h3><a class="btn ghost" style="display:flex;align-items:center;justify-content:center;text-decoration:none" href="guide.html">사용 안내 보기</a></div>' +
      '<p class="small muted" style="text-align:center">가나소프트 영업 앱 v' + esc(CFG.version) + '</p></div>';
  }
  function bindSettings() {
    document.querySelectorAll('#names [data-name]').forEach(function (b) { b.onclick = function () { state.name = b.dataset.name; LS.set('gana.name', state.name); renderMain(); toast('이름을 ' + state.name + '(으)로 바꿨어요'); }; });
    $('#s-auto').onclick = function (e) { state.autoplay = !state.autoplay; LS.set('gana.autoplay', state.autoplay ? '1' : '0'); e.currentTarget.setAttribute('aria-pressed', state.autoplay); };
    $('#s-refresh').onclick = function () { loadAll(false); };
    $('#s-out').onclick = function () { if (confirm('이 휴대폰에 저장된 키와 이름을 지울까요?')) logout(''); };
    if (!state.users.length && state.key) api({ action: 'list.multi', key: state.key, tabs: ['사용자'] }).then(function (d) { state.users = d.tabs['사용자'].map(function (u) { return u['이름']; }); if (state.view === 'settings') renderMain(); }).catch(function () { /* 기본 목록 사용 */ });
  }

  // ── 대화(무전기) ──
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var EXAMPLES = ['이음물류 건 지금 어떻게 돼?', '이번 달 계산서 발행 대상 알려 줘', '다음 달 무상 유지보수 끝나는 고객이 누구야?'];
  var STATUS_LABEL = { '접수': '전달됨', '처리중': '처리 중', '완료': '완료', '오류': '처리 오류' };
  state.seen = {}; state.auto = {}; state.blobs = {}; state.playing = ''; state.unread = false; state.busy = false;
  state.autoplay = LS.get('gana.autoplay') !== '0';
  function newThread() { state.thread = 'T' + Date.now().toString(36); LS.set('gana.thread', state.thread); state.chat = []; state.pending = []; state.seen = {}; state.auto = {}; state.chatLoaded = false; stopAudio(); }
  if (!state.thread) newThread();
  var kstMs = function (s) { return Date.parse(String(s).replace(' ', 'T') + '+09:00'); };

  // 작은 마크다운 → 안전한 HTML (먼저 이스케이프한 뒤 표시 규칙만 적용)
  function md(src) {
    var lines = String(src || '').replace(/\r/g, '').split('\n'), out = [], i = 0;
    var inl = function (s) { return esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>'); };
    var cells = function (l) { return l.trim().replace(/^\||\|$/g, '').split('|').map(function (c) { return c.trim(); }); };
    while (i < lines.length) {
      var l = lines[i];
      if (/^\s*\|/.test(l) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
        var head = cells(l), body = []; i += 2;
        while (i < lines.length && /^\s*\|/.test(lines[i])) { body.push(cells(lines[i])); i++; }
        out.push('<div class="tbl"><table><thead><tr>' + head.map(function (c) { return '<th>' + inl(c) + '</th>'; }).join('') + '</tr></thead><tbody>' + body.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + inl(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>');
      } else if (/^\s*[-*]\s+/.test(l)) {
        var li = []; while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { li.push('<li>' + inl(lines[i].replace(/^\s*[-*]\s+/, '')) + '</li>'); i++; }
        out.push('<ul>' + li.join('') + '</ul>');
      } else if (/^\s*\d+\.\s+/.test(l)) {
        var ol = []; while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) { ol.push('<li>' + inl(lines[i].replace(/^\s*\d+\.\s+/, '')) + '</li>'); i++; }
        out.push('<ol>' + ol.join('') + '</ol>');
      } else if (/^#{1,6}\s+/.test(l)) { out.push('<p><b>' + inl(l.replace(/^#+\s+/, '')) + '</b></p>'); i++; }
      else if (!l.trim()) { i++; }
      else {
        var par = []; while (i < lines.length && lines[i].trim() && !/^\s*(\||[-*]\s|\d+\.\s|#{1,6}\s)/.test(lines[i])) { par.push(inl(lines[i])); i++; }
        if (!par.length) { par.push(inl(lines[i])); i++; }
        out.push('<p>' + par.join('<br>') + '</p>');
      }
    }
    return out.join('');
  }

  // ── 소리(자동 재생) ──
  var player = new Audio(); player.preload = 'auto';
  var audioUnlocked = false;
  window.__ganaPlayer = player; // 시험용: 재생 상태 확인
  var SILENT = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
  // 휴대폰 브라우저는 사용자가 화면을 한 번 만진 뒤에야 소리를 허용한다. 첫 터치 때 조용한 소리로 미리 열어 둔다.
  function unlockAudio() {
    if (audioUnlocked) return;
    try { player.src = SILENT; var p = player.play(); if (p && p.then) p.then(function () { audioUnlocked = true; player.pause(); }).catch(function () { /* 다음 터치에 다시 */ }); else audioUnlocked = true; } catch (e) { /* 무시 */ }
  }
  ['pointerdown', 'touchstart', 'keydown'].forEach(function (t) { document.addEventListener(t, unlockAudio, true); });
  function stopAudio() { try { player.pause(); } catch (e) { /* 무시 */ } if (state.playing) { state.playing = ''; if (state.view === 'chat') paintMsgs(); } }
  function getAudioUrl(id) {
    if (state.blobs[id]) return Promise.resolve(state.blobs[id]);
    return api({ action: 'audio.get', key: state.key, id: id }).then(function (d) {
      var bin = atob(d.base64), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return (state.blobs[id] = URL.createObjectURL(new Blob([bytes], { type: d.mime || 'audio/mp4' })));
    });
  }
  function playAudio(rowId, fileId, auto) {
    if (state.playing === rowId) { stopAudio(); return; }
    stopAudio(); state.playing = rowId + ':loading'; paintMsgs();
    getAudioUrl(fileId).then(function (url) {
      player.src = url; player.onended = function () { state.playing = ''; paintMsgs(); };
      return player.play();
    }).then(function () { state.playing = rowId; paintMsgs(); }).catch(function (e) {
      state.playing = ''; paintMsgs();
      toast(auto && e && e.name === 'NotAllowedError' ? '소리가 막혀 있어요. "소리로 듣기"를 눌러 주세요' : '음성을 불러오지 못했어요');
    });
  }

  // ── 화면 ──
  function renderChat(m) {
    state.unread = false;
    m.innerHTML =
      '<div class="chatwrap"><div class="chathead"><span class="grow">' + esc(state.name) + '님의 대화</span><button class="pill" id="c-new">새 대화</button></div>' +
      '<div class="msgs" id="msgs"></div>' +
      '<div class="composer"><div class="textrow"><textarea id="c-text" rows="1" placeholder="글로 물어봐도 돼요" aria-label="질문 입력"></textarea><button class="btn send" id="c-send">보내기</button></div>' +
      '<div class="live" id="live" aria-live="polite"></div>' +
      '<div class="pttwrap"><button class="ptt" id="ptt" aria-label="누르고 있는 동안 말하기">' + ICON.mic + '</button><span class="ring"></span><span class="ring r2"></span></div>' +
      '<div class="pttlabel" id="pttlabel">' + (SR ? '누르고 있는 동안 말하세요' : '이 브라우저는 음성 입력을 지원하지 않아요') + '</div></div></div>';
    var dot = $('.tab[data-v="chat"]'); if (dot) dot.classList.remove('dot');
    paintMsgs();
    $('#c-new').onclick = function () { newThread(); paintMsgs(); toast('새 대화를 시작했어요'); };
    var ta = $('#c-text'), send = $('#c-send');
    ta.oninput = function () { ta.style.height = '44px'; ta.style.height = Math.min(ta.scrollHeight, 96) + 'px'; };
    send.onclick = function () { var t = ta.value.trim(); if (!t) return; ta.value = ''; ta.style.height = '44px'; sendMessage(t); };
    ta.onkeydown = function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send.click(); } };
    $('#msgs').onclick = function (e) {
      var r = e.target.closest('[data-retry]'); if (r) { retrySend(r.dataset.retry); return; }
      var h = e.target.closest('[data-ex]'); if (h) { ta.value = h.dataset.ex; ta.focus(); return; }
      var l = e.target.closest('[data-listen]'); if (l) playAudio(l.dataset.listen, l.dataset.audio, false);
    };
    bindPtt();
    if (!state.chatLoaded) refreshChat(); else ensureChatPoll();
  }
  function paintMsgs() {
    var box = $('#msgs'); if (!box) return;
    var rows = state.chat.slice().sort(function (a, b) { return String(a['일시']) < String(b['일시']) ? -1 : 1; });
    var h = '', last = rows.length ? rows[rows.length - 1] : null;
    rows.forEach(function (r) {
      var me = r['역할'] === '사용자', time = esc(String(r['일시']).slice(11, 16));
      if (me) {
        h += '<div class="bubble me">' + esc(r['내용']) + '</div><div class="meta">' + time + ' · ' + esc(STATUS_LABEL[r['상태']] || r['상태']) + '</div>';
        if (r['상태'] === '오류') h += '<div class="bubble bot err">' + esc(r['진행'] || '답을 만들지 못했어요. 다시 질문해 주세요') + '</div>';
        else if ((r['상태'] === '접수' || r['상태'] === '처리중') && r === last) {
          var wait = Date.now() - kstMs(r['일시']);
          var txt = r['진행'] || (r['상태'] === '접수' ? (wait > 90000 ? '아직 차례를 기다리고 있어요. 답이 늦어지면 PC가 꺼져 있는지 확인해 주세요' : '질문을 받았어요. 곧 시작해요') : '답을 준비하는 중');
          h += '<div class="bubble bot working" aria-live="polite"><span class="dots"><i></i><i></i><i></i></span><span>' + esc(txt) + '</span></div>';
        }
      } else {
        var st = state.playing === r['대화ID'] ? 'play' : state.playing === r['대화ID'] + ':loading' ? 'load' : '';
        if (!r['음성파일ID'] && r['진행'] === '음성 준비 중') h += '<div class="listenrow"><button class="listen load" disabled>소리 준비 중…</button></div>';
        if (r['음성파일ID']) h += '<div class="listenrow"><button class="listen ' + st + '" data-listen="' + esc(r['대화ID']) + '" data-audio="' + esc(r['음성파일ID']) + '">' +
          (st === 'play' ? '<svg viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>멈추기' : st === 'load' ? '불러오는 중…' : '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z"/></svg>소리로 듣기') + '</button>' +
          (r['음성요약'] ? '<details class="spoken"><summary>음성 요약 글</summary><div>' + esc(r['음성요약']) + '</div></details>' : '') + '</div>';
        h += '<div class="bubble bot md">' + md(r['내용']) + '</div>';
        h += '<div class="meta botm">' + time + '</div>';
      }
    });
    state.pending.forEach(function (p) {
      h += '<div class="bubble me">' + esc(p.text) + '</div><div class="meta">' + (p.failed ? '보내지 못했어요 <button class="retry" data-retry="' + p.id + '">다시 보내기</button>' : '보내는 중…') + '</div>';
    });
    if (!h) h = '<div class="muted" style="text-align:center;margin-top:18px">버튼을 누른 채 말하거나 글로 물어보세요</div><div class="hints">' + EXAMPLES.map(function (x) { return '<button data-ex="' + esc(x) + '">' + esc(x) + '</button>'; }).join('') + '</div>';
    var key = rows.length + ':' + state.pending.length + ':' + (last ? last['상태'] : ''), prevTop = box.scrollTop;
    box.innerHTML = h;
    if (key !== state.paintKey) { // 새 말풍선이 생겼을 때만 위치를 옮긴다. 새 답은 시작 부분이 보이게
      state.paintKey = key;
      var bots = box.querySelectorAll('.bubble.bot.md');
      var tgt = bots.length ? bots[bots.length - 1] : null, prev = tgt && tgt.previousElementSibling;
      if (prev && prev.classList.contains('listenrow')) tgt = prev; // 소리로 듣기 버튼이 있으면 그 줄부터 보이게
      box.scrollTop = last && last['역할'] === '에이전트' && tgt ? Math.max(tgt.offsetTop - 10, 0) : box.scrollHeight;
    } else box.scrollTop = prevTop;
  }

  // ── 대화 불러오기 · 새 답 알림 · 답이 올 때까지 확인 ──
  var chatTimer = null, chatPollSince = 0;
  function hasPending() { return state.pending.length > 0 || state.chat.some(function (r) { return (r['역할'] === '사용자' && (r['상태'] === '접수' || r['상태'] === '처리중')) || (r['역할'] === '에이전트' && r['진행'] === '음성 준비 중'); }); }
  function ensureChatPoll() {
    if (chatTimer || !hasPending()) return;
    chatPollSince = Date.now();
    chatTimer = setInterval(function () {
      if (!hasPending() || Date.now() - chatPollSince > 20 * 60000) { clearInterval(chatTimer); chatTimer = null; return; }
      refreshChat();
    }, 2500);
  }
  function refreshChat() {
    if (state.busy) return Promise.resolve();
    state.busy = true;
    return api({ action: 'list', key: state.key, tab: '대화', where: { '스레드ID': state.thread }, limit: 200 }).then(function (rows) {
      var first = !state.chatLoaded;
      var waiting = LS.get('gana.await') === state.thread;
      rows.forEach(function (r) {
        if (r['역할'] !== '에이전트') return;
        var id = r['대화ID'], fresh = !state.seen[id]; state.seen[id] = true;
        if (first) { state.auto[id] = true; return; } // 처음 불러온 옛 답은 알리거나 자동 재생하지 않는다
        if (fresh && waiting && state.view !== 'chat') { state.unread = true; var t = $('.tab[data-v="chat"]'); if (t) t.classList.add('dot'); toast('답이 도착했어요 — 대화에서 확인하세요'); }
        if (r['음성파일ID'] && !state.auto[id] && waiting) {          // 음성이 준비되면(답보다 늦을 수 있다) 자동으로 들려준다
          state.auto[id] = true; LS.del('gana.await');
          if (state.autoplay) setTimeout(function () { playAudio(id, r['음성파일ID'], true); }, 300);
        } else if (!r['음성파일ID'] && !r['진행'] && waiting && !state.auto[id]) { state.auto[id] = true; LS.del('gana.await'); } // 음성 없이 끝난 답
      });
      state.chat = rows; state.chatLoaded = true;
      if (state.view === 'chat') paintMsgs();
      ensureChatPoll();
    }).catch(function (e) { if (e.code === 'BAD_KEY') logout('접근 키가 바뀌었어요. 새 키를 입력해 주세요.'); else if (state.view === 'chat') toast(e.message); })
      .then(function () { state.busy = false; });
  }
  function sendMessage(text) {
    var p = { id: 'p' + Date.now() + Math.random().toString(36).slice(2, 6), text: text, failed: false };
    state.pending.push(p); paintMsgs(); return doSend(p);
  }
  function doSend(p) {
    p.failed = false;
    return api({ action: 'chat.send', key: state.key, user: state.name, thread: state.thread, text: p.text }).then(function () {
      state.pending = state.pending.filter(function (x) { return x !== p; });
      LS.set('gana.await', state.thread);
      state.busy = false; return refreshChat();
    }).then(function () { if (state.view === 'chat') { toast('질문을 보냈어요'); } }).catch(function (e) {
      p.failed = true; paintMsgs(); toast(e.message);
    });
  }
  function retrySend(id) { var p = state.pending.filter(function (x) { return x.id === id; })[0]; if (p) { paintMsgs(); doSend(p); } }

  // 누르는 동안 말하고, 손을 떼면 보낸다. 위로 90px 이상 밀고 떼면 취소.
  var ptt = null;
  function bindPtt() {
    var btn = $('#ptt'); if (!btn) return;
    if (!SR) { btn.disabled = true; btn.onclick = function () { toast('이 브라우저는 음성 입력을 지원하지 않아요. 글로 입력해 주세요'); }; return; }
    btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    btn.addEventListener('pointerdown', pttDown);
    btn.addEventListener('pointermove', pttMove);
    btn.addEventListener('pointerup', pttUp);
    btn.addEventListener('pointercancel', pttUp);
  }
  function pttUI(mode) {
    var b = $('#ptt'), live = $('#live'), lab = $('#pttlabel'); if (!b) return;
    b.classList.toggle('listening', mode === 'listening'); b.classList.toggle('cancel', mode === 'cancel');
    live.className = 'live' + (mode === 'listening' ? ' on' : mode === 'cancel' ? ' cancel' : '');
    lab.textContent = mode === 'listening' ? '손을 떼면 보내요 · 위로 밀면 취소' : mode === 'cancel' ? '손을 떼면 취소돼요' : '누르고 있는 동안 말하세요';
    if (mode === 'idle') live.textContent = '';
    else if (mode === 'cancel') live.textContent = '취소하려면 손을 떼세요';
    else if (!ptt || !(ptt.text + ptt.interim)) live.textContent = '듣고 있어요…';
  }
  function pttDown(e) {
    if (ptt) return;
    stopAudio();
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (x) { /* 무시 */ }
    var rec = new SR();
    ptt = { rec: rec, startedAt: Date.now(), startY: e.clientY, cancel: false, text: '', interim: '', released: false, done: false, err: '' };
    var me = ptt;
    rec.lang = 'ko-KR'; rec.interimResults = true; rec.continuous = true; rec.maxAlternatives = 1;
    rec.onresult = function (ev) {
      var fin = '', itm = '';
      for (var i = 0; i < ev.results.length; i++) { var r = ev.results[i]; if (r.isFinal) fin += r[0].transcript; else itm += r[0].transcript; }
      me.text = fin; me.interim = itm;
      var live = $('#live'); if (live && !me.cancel && !me.done) live.textContent = (fin + ' ' + itm).trim() || '듣고 있어요…';
    };
    rec.onerror = function (ev) { me.err = ev.error; };
    rec.onend = function () { pttFinish(me); };
    try { rec.start(); } catch (x) { me.err = 'start'; }
    pttUI('listening');
    if (navigator.vibrate) navigator.vibrate(18);
  }
  function pttMove(e) {
    if (!ptt || ptt.released) return;
    var c = ptt.startY - e.clientY > 90;
    if (c !== ptt.cancel) { ptt.cancel = c; pttUI(c ? 'cancel' : 'listening'); if (!c && ptt) { var l = $('#live'); l.textContent = (ptt.text + ' ' + ptt.interim).trim() || '듣고 있어요…'; } }
  }
  function pttUp() {
    if (!ptt || ptt.released) return;
    var me = ptt; me.released = true;
    try { me.rec.stop(); } catch (x) { /* 무시 */ }
    if (navigator.vibrate) navigator.vibrate(8);
    me.timer = setTimeout(function () { pttFinish(me); }, 1800); // 인식기가 끝났다고 알려 주지 않을 때를 대비
  }
  function pttFinish(me) {
    if (me.done) return; me.done = true; clearTimeout(me.timer);
    if (ptt === me) ptt = null;
    pttUI('idle');
    var text = (me.text + ' ' + me.interim).replace(/\s+/g, ' ').trim();
    if (me.cancel) { toast('취소했어요'); return; }
    var ERR = { 'not-allowed': '마이크 권한을 허용해 주세요', 'service-not-allowed': '마이크 권한을 허용해 주세요', 'audio-capture': '마이크를 사용할 수 없어요', 'network': '음성 인식 서버에 연결하지 못했어요. 글로 입력해 주세요', 'no-speech': '말소리가 들리지 않았어요. 다시 말씀해 주세요', 'language-not-supported': '한국어 음성 입력을 지원하지 않는 기기예요. 글로 입력해 주세요' };
    if (!text && ERR[me.err]) { toast(ERR[me.err]); return; }
    if (Date.now() - me.startedAt < 500) { toast('버튼을 누른 채로 말씀하세요'); return; }
    if (!text) { toast('잘 듣지 못했어요. 다시 말씀해 주세요'); return; }
    sendMessage(text);
  }

  // ── 시작 ──
  render();
  if (state.key && state.name) { loadAll(!!state.data); if (LS.get('gana.await') === state.thread) refreshChat(); }
  // 앱이 다시 보일 때 5분이 지났으면 조용히 갱신
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && state.key && state.name && Date.now() - state.fetchedAt > 5 * 60000) loadAll(true);
  });
})();
