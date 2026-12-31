/* Daily Log · interactive workspace. Original sheets and storage remain authoritative. */
(() => {
  'use strict';
  const K = window.DiaryCore;
  if (!K) return;
  const { key, meta, list, group, sum, shift, period, unique } = K;
  const names = {
    1: '오늘의 요약',
    2: '진행·지연 구분',
    3: '업무 타이머',
    4: '이월 분류와 대기함',
    5: '프로젝트',
    6: '가용시간 계산',
    7: '소요시간 추천',
    8: '목표 관리',
    9: '주간·월간 회고',
    10: '생활 모드',
    11: '빠른 조작과 통합 검색',
    14: '회의 후속 업무',
    16: '성과 정리',
    17: '인수인계',
    19: '시작·마감 브리핑',
    20: '생활 흐름',
  };
  const defaults = {
    mode: 'auto',
    start: '09:00',
    end: '18:00',
    buffer: 90,
    calendar: false,
    off: [],
    classic: false,
  };
  let prefs = { ...defaults },
    owner = '',
    view = 'home',
    selected = '',
    detail = '',
    periodKey = 'week',
    anchor = '',
    phase = 'start',
    projectId = '',
    projectScope = 'month',
    reportKind = '',
    filterText = '',
    notesOnly = false;
  let loading = 0,
    stamp = '',
    timer = null,
    cache = {},
    failed = new Set(),
    pending = new Map(),
    cal = [],
    calState = '',
    calRequest = 0,
    range = [],
    serial = 0,
    refreshId = 0,
    carryResolve = null;
  const section = $('desk'),
    content = $('deskMain'),
    modal = $('deskModal'),
    body = $('deskBody');
  const get = (k, f) => {
    try {
      return JSON.parse(localStorage.getItem('daily2:' + owner + ':' + k)) ?? f;
    } catch {
      return f;
    }
  };
  function set(k, v) {
    try {
      localStorage.setItem('daily2:' + owner + ':' + k, JSON.stringify(v));
      return true;
    } catch {
      toast('기기에 저장할 공간이 부족해요. 이 창을 닫기 전에 확인해 주세요.');
      return false;
    }
  }
  const on = (n) => !prefs.classic && !prefs.off.includes(+n);
  const personal = () =>
    on(10) && (prefs.mode === 'life' || (prefs.mode === 'auto' && leaveModeActiveOn(curDate)));
  const e = (x) => esc(String(x ?? '')),
    fmt = (n) =>
      n < 60
        ? Math.round(n) + '분'
        : Math.floor(n / 60) + '시간' + (Math.round(n % 60) ? ' ' + Math.round(n % 60) + '분' : '');
  const btn = (a, l, v = '', cl = '') =>
    `<button type="button" class="dx-btn ${cl}" data-act="${a}" data-val="${e(v)}">${e(l)}</button>`;
  const opt = (v, l, sel) => `<option value="${e(v)}"${sel ? ' selected' : ''}>${e(l)}</option>`;
  const hint = (s) => `<p class="dx-tip">${e(s)}</p>`;
  const field = (id, label, value = '', type = 'text', extra = '') =>
    `<label>${e(label)}<input id="dx-${id}" type="${type}" value="${e(value)}" ${extra}></label>`;
  const value = (id) => $('dx-' + id)?.value.trim() || '';
  const panel = (title, html, cl = '') =>
    `<section class="dx-panel ${cl}"><h3>${e(title)}</h3>${html}</section>`;
  const empty = (s) => hint(s || '아직 기록이 없습니다.');
  const summary = (label, value) => `<div><span>${e(label)}</span><b>${e(value)}</b></div>`;
  const line = (s, d = '') => `<div class="dx-line"><span>${e(s)}</span><small>${e(d)}</small></div>`;
  const statuses = { wait: '대기', doing: '진행 중', hold: '보류', done: '완료' };
  const routes = {
    active: '진행 목록',
    reply: '회신 대기',
    snooze: '다시 보기',
    hold: '보류',
    park: '프로젝트 대기',
    closed: '진행 종료',
  };
  const bins = {
    over: '기한 초과',
    must: '오늘 마감',
    planned: '오늘 실행',
    replan: '일정 재확인',
    timed: '시간이 정해진 일',
    review: '다시 확인',
    free: '실행일 미정',
    park: '대기·보류',
    future: '예정',
    done: '완료',
    closed: '진행 종료',
  };
  function live(all = false) {
    let rows = day.cats.flatMap((c) => c.tasks.map((t) => ({ t, c, life: !!c.priv, save: markDirty })));
    for (const [tasks, box, save] of [
      [DiaryDays.items('inbox'), 'inbox', markInbox],
      [DiaryDays.items('priv'), 'priv', markPriv],
    ])
      for (const t of tasks) rows.push({ t, box, life: box === 'priv', save });
    return rows
      .filter((r) => all || r.life === personal())
      .map((r) => ({
        ...r,
        id: key(r.t),
        ds: curDate,
        pid: r.life ? 'life:' + (meta(r.t).project || '개인 용무') : r.c ? K.project(r.c) : 'inbox',
      }));
  }
  const current = (id) => live(true).find((r) => r.id === id);
  const titled = (x) => x.t.text.trim();
  const cname = (x) => (x.life || x.c?.priv ? meta(x.t).project || '개인 용무' : x.c?.name || '기타 업무');
  function snapshot() {
    const days = {};
    for (const [ym, md] of Object.entries(cache))
      for (const [dd, d] of Object.entries(md)) days[ym + '-' + dd] = d;
    days[curDate] = day;
    return days;
  }
  function historyRows(a, b, life = personal()) {
    const out = K.entries(snapshot(), a, b, life);
    if (curDate >= a && curDate <= b)
      out.push(...live(true).filter((r) => r.box && r.life === life && titled(r)));
    return K.visibleRows(out).sort((x, y) => x.ds.localeCompare(y.ds));
  }
  function patch(ds, raw) {
    const ym = ds.slice(0, 7),
      md = cache[ym];
    if (!md) return;
    if (raw) md[ds.slice(-2)] = normalize(raw);
    else delete md[ds.slice(-2)];
  }
  async function fetchMonth(ym) {
    if (cache[ym] && !failed.has(ym)) return;
    if (pending.has(ym)) return pending.get(ym);
    const uid = owner,
      token = pending;
    const p = (async () => {
      try {
        const [y, m] = ym.split('-');
        let md = yearCache[+y]?.[m];
        if (!md) {
          const snap = await withTimeout(db.ref(`diaries/${uid}/${y}/${m}`).get(), 7500);
          md = snap.val() || {};
        }
        if (uid !== owner || pending !== token) return;
        const fresh = {};
        for (const [dd, d] of Object.entries(md)) if (/^\d\d$/.test(dd) && d) fresh[dd] = normalize(d);
        cache[ym] = fresh;
        failed.delete(ym);
      } catch {
        if (owner === uid && pending === token) failed.add(ym);
      }
    })();
    pending.set(ym, p);
    try {
      await p;
    } finally {
      token.delete(ym);
    }
  }
  async function span(a, b) {
    const arr = K.months(a, b),
      uid = owner,
      context = pending;
    for (let i = 0; i < arr.length && owner === uid && pending === context; i += 4)
      await Promise.all(arr.slice(i, i + 4).map(fetchMonth));
  }
  function warning(a, b) {
    let bad = K.months(a, b).filter((m) => failed.has(m));
    return bad.length
      ? `<div class="dx-warn">일부 기간을 읽지 못했습니다. ${e(bad.join(', '))} 제외 · 부분 집계 ${btn('refresh', '다시 읽기')}</div>`
      : '';
  }
  async function calendar(force = false) {
    const seq = ++calRequest,
      ds = curDate;
    cal = [];
    if (!prefs.calendar || prefs.classic || (!on(6) && !personal())) {
      calState = '';
      return;
    }
    calState = '일정 확인 중';
    try {
      const j = await withTimeout(
        calendarApiFetch(
          '/api/events?date=' + encodeURIComponent(ds) + '&calendar=' + (personal() ? 'family' : 'work'),
        ),
        9500,
      );
      if (seq !== calRequest || ds !== curDate) return;
      const bucket = j.calendars?.[personal() ? 'family' : 'work'];
      if (!bucket || !Array.isArray(bucket.events) || bucket.error) throw Error();
      cal = [
        ...new Map(
          bucket.events
            .filter((ev) => window.DiaryLinks?.valid(ev) ?? ev.status !== 'cancelled')
            .map((ev) => [ev.id, ev]),
        ).values(),
      ];
      calState = personal() ? '가족 캘린더' : '업무 캘린더';
    } catch {
      if (seq !== calRequest) return;
      calState = '캘린더 조회 실패 · Diary만 반영';
    }
    schedule();
  }
  function close() {
    if (carryResolve) {
      const done = carryResolve;
      carryResolve = null;
      done(false);
    }
    modal.classList.add('hidden');
    body.replaceChildren();
    detail = '';
  }
  function show(title, html, kind = '') {
    detail = kind;
    $('deskTitle').textContent = title;
    body.innerHTML = html;
    modal.classList.remove('hidden');
    modal.querySelector('.dx-dialog').scrollTop = 0;
    $('deskClose').focus({ preventScroll: true });
  }
  function featureGroup(label, numbers) {
    return `<details><summary>${label}</summary><div class="dx-grid">${numbers
      .map(
        (n) =>
          `<label class="dx-check"><input type="checkbox" name="features" value="${n}" ${prefs.off.includes(n) ? '' : 'checked'}>${names[n]}</label>`,
      )
      .join('')}</div></details>`;
  }
  function settings() {
    $('settingsMenu').classList.add('hidden');
    show(
      '화면 설정',
      `<form id="dx-pref"><div class="dx-stack">
  <label class="dx-check"><input id="dx-classic" type="checkbox" ${prefs.classic ? 'checked' : ''}>기존 목록 중심으로 사용</label>
  ${hint('이 기기에서만 추가 화면을 감춥니다. 작성한 기록은 그대로 남습니다.')}
  <label>기본 모드<select id="dx-mode">${[
    ['auto', '휴직 기간에 생활 모드'],
    ['life', '개인생활'],
    ['work', '업무'],
  ]
    .map(([k, v]) => opt(k, v, k === prefs.mode))
    .join('')}</select></label>
  <details id="dayPlan"><summary>하루 시간과 캘린더</summary>
  <div class="dx-grid">${field('start', '하루 시작', prefs.start, 'time', 'required') + field('end', '하루 종료', prefs.end, 'time', 'required') + field('buffer', '식사와 예비시간(분)', prefs.buffer, 'number', 'min="0" max="1440" required')}</div>
  <label class="dx-check"><input type="checkbox" id="dx-calendar" ${prefs.calendar ? 'checked' : ''}>Google Calendar 일정도 읽어 가용시간에 반영</label>
  ${hint('업무 모드에서는 업무 일정, 생활 모드에서는 가족 일정을 읽습니다. 일정은 이 화면에서 수정하지 않습니다.')}
  </details>
  ${featureGroup('오늘 화면과 생활', [1, 10, 11, 8, 9, 19, 20])}
  ${featureGroup('업무와 시간 관리', [2, 3, 4, 5, 6, 7])}
  ${featureGroup('협업과 자료 정리', [14, 16, 17])}
  ${hint('기능 선택은 이 기기에 저장됩니다. 중복 방지, 저장 확인과 일기 잠금은 항상 적용됩니다.')}
  <button class="dx-btn strong" type="submit">적용</button></div></form>`,
      'settings',
    );
    $('dx-pref').addEventListener(
      'invalid',
      (ev) => {
        const group = ev.target.closest('details');
        if (group) group.open = true;
      },
      true,
    );
    $('dx-pref').onsubmit = (ev) => {
      ev.preventDefault();
      if (value('start') >= value('end')) {
        $('dayPlan').open = true;
        $('dx-end').focus();
        return toast('종료가 시작보다 늦어야 합니다');
      }
      const v = {
        mode: value('mode'),
        start: value('start'),
        end: value('end'),
        buffer: +value('buffer'),
        calendar: $('dx-calendar').checked,
        classic: $('dx-classic').checked,
        off: [...body.querySelectorAll('[name=features]:not(:checked)')].map((b) => +b.value),
      };
      if ((v.classic || v.off.includes(3)) && timer && !pause('pause')) return;
      if (!set('prefs', v)) return;
      prefs = v;
      close();
      stamp = '';
      activate();
      renderAll();
      if (!$('archiveView').classList.contains('hidden')) refreshArchive();
      if (!$('goalView').classList.contains('hidden')) renderGoals();
    };
  }
  function reset() {
    owner = '';
    stamp = '';
    loading = 0;
    serial++;
    calRequest++;
    pending = new Map();
    cache = {};
    failed.clear();
    cal = [];
    timer = null;
    Object.keys(yearCache).forEach((y) => delete yearCache[y]);
    close();
    content.replaceChildren();
    $('deskTimer').replaceChildren();
    section.hidden = true;
    document.body.classList.remove('dx-classic', 'dx-sheetless');
    prefs = { ...defaults };
    projectId = '';
    selected = '';
    filterText = '';
    anchor = '';
    notesOnly = false;
    range = [];
  }
  function unavailable() {
    stamp = '';
    close();
    content.replaceChildren();
    section.hidden = true;
    document.body.classList.remove('dx-sheetless');
  }
  function modeChanged() {
    stamp = '';
    activate();
  }
  function peekLoad() {
    if (!owner || !peekOpen) return;
    const [a, b] = period(curDate, 'week');
    if (K.months(a, b).every((m) => cache[m] || failed.has(m))) return;
    span(a, b).then(() => {
      if (peekOpen && owner) renderPeek();
    });
  }
  function activate() {
    if (!USER || !dayReady || curDate !== dayOwner) return;
    if (owner !== USER.uid) {
      reset();
      owner = USER.uid;
      prefs = { ...defaults, ...get('prefs', {}) };
      timer = get('running', null);
    }
    if (stamp === curDate) {
      schedule();
      return;
    }
    stamp = curDate;
    anchor = curDate;
    selected = '';
    projectId = '';
    filterText = '';
    phase = new Date().getHours() >= 16 ? 'end' : 'start';
    document.body.classList.toggle('dx-classic', prefs.classic);
    section.hidden = !!prefs.classic;
    calendar();
    go(on(1) ? 'home' : 'list');
  }
  function schedule() {
    clearTimeout(refreshId);
    refreshId = setTimeout(() => {
      if (
        owner &&
        dayReady &&
        dayOwner === curDate &&
        !prefs.classic &&
        !$('dx-doc') &&
        !(
          content.contains(document.activeElement) &&
          /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)
        )
      )
        draw();
    }, 90);
  }
  const features = () =>
    [
      ['home', personal() ? '오늘의 생활' : '오늘의 업무', 1],
      ['list', '전체 목록', 0],
      ['queue', '대기함', 4],
      ['projects', '프로젝트', 5],
      ['find', '업무·메모 찾기', 11],
      ['review', '회고', 9],
      ['brief', '브리핑', 19],
      ['trend', '생활 흐름', 20],
      ['annual', '성과 정리', 16],
      ['handover', '인수인계', 17],
    ].filter(([k, l, n]) => (!n || on(n)) && (!personal() || !['annual', 'handover'].includes(k)));
  function syncTabs() {
    const today = !$('todayView').classList.contains('hidden');
    const active = today && ['home', 'list'].includes(view) ? view : 'more';
    const home = features().find(([key]) => key === 'home');
    $('tabToday').hidden = !home;
    if (home) $('tabToday').textContent = home[1];
    for (const [id, key] of [
      ['tabToday', 'home'],
      ['tabList', 'list'],
      ['moreBtn', 'more'],
    ]) {
      const b = $(id);
      b.classList.toggle('on', key === active);
      if (key === active) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
  }
  function prepareMore() {
    const available = new Set(features().map(([key]) => key));
    const ready = !!owner && dayReady;
    const mode = $('switchMode');
    mode.hidden = !ready || !on(10);
    mode.textContent = personal() ? '업무 모드로 전환' : '생활 모드로 전환';
    $('moreMenu').querySelector('[data-act=urgent]').hidden = !ready || personal() || !on(2);
    for (const b of $('moreMenu').querySelectorAll('[data-act=view]')) {
      b.hidden = !ready || !available.has(b.dataset.val);
      b.classList.toggle('on', !$('todayView').classList.contains('hidden') && view === b.dataset.val);
    }
    for (const [id, page] of [
      ['tabGoal', 'goalView'],
      ['tabArchive', 'archiveView'],
      ['diaryBtn', 'diaryView'],
    ])
      $(id).classList.toggle('on', !$(page).classList.contains('hidden'));
  }
  function nav() {
    section.dataset.page = view;
    section.dataset.today = curDate === todayStr() ? 'yes' : 'no';
    syncTabs();
    const title = $('deskSectionTitle');
    title.hidden = view === 'home' || view === 'list';
    title.textContent = title.hidden ? '' : features().find(([key]) => key === view)?.[1] || '';
    document.body.classList.toggle('dx-sheetless', !prefs.classic && view !== 'list');
    $('fabCat').title = view === 'list' || prefs.classic ? '업무 카테고리 추가' : '할 일 추가';
    $('fabCat').querySelector('.fl').textContent = view === 'list' || prefs.classic ? '업무' : '추가';
    tick();
  }
  const projectScopes = { week: '주간', month: '월간', three: '3개월', year: '연간', custom: '직접 설정' };
  function initialProjectRange() {
    const saved = get('projectPeriod', {});
    projectScope = Object.hasOwn(projectScopes, saved.scope) ? saved.scope : 'month';
    if (projectScope === 'custom') {
      // A link from a specific category must include the page the user came from.
      if (
        !K.projectRangeError(saved.from, saved.to) &&
        (!projectId || (saved.from <= curDate && curDate <= saved.to))
      )
        return [saved.from, saved.to];
      projectScope = 'month';
    }
    return K.projectRange(curDate, projectScope);
  }
  function projectNav() {
    return `<div class="project-nav">
      <button class="dx-btn" data-act="prev" aria-label="이전 기간">‹</button>
      <button class="dx-btn project-period" data-act="projectPeriod" aria-haspopup="dialog">
        <span>기간 설정${projectScope === 'custom' ? '' : ' · ' + projectScopes[projectScope]} ▾</span><b>${range.join(' – ')}</b>
      </button>
      <button class="dx-btn" data-act="next" aria-label="다음 기간">›</button>
      <button class="dx-btn" data-act="refresh" aria-label="새로고침" title="새로고침">↻</button>
    </div>`;
  }
  function chooseProjectPeriod() {
    let choice = projectScope;
    show(
      '프로젝트 조회 기간',
      `<form id="dx-project-period" class="dx-stack">
        <div class="dx-actions">${Object.entries(projectScopes)
          .map(([k, label]) => `<button type="button" class="dx-btn" data-scope="${k}">${label}</button>`)
          .join('')}</div>
        <div class="dx-grid">${
          field('projectFrom', '시작일', range[0], 'date', 'required') +
          field('projectTo', '종료일', range[1], 'date', 'required')
        }</div>
        ${hint('주간·월간·3개월·연간은 일지 날짜를 기준으로 합니다. 날짜를 직접 고르면 양쪽 날짜를 모두 포함해요.')}
        <p id="dx-period-error" role="alert" hidden></p>
        <button type="submit" class="dx-btn strong">적용</button>
      </form>`,
      'projectPeriod',
    );
    const form = $('dx-project-period'),
      from = $('dx-projectFrom'),
      to = $('dx-projectTo'),
      error = $('dx-period-error'),
      buttons = form.querySelectorAll('[data-scope]');
    function highlight() {
      for (const b of buttons) {
        b.classList.toggle('active', b.dataset.scope === choice);
        b.setAttribute('aria-pressed', String(b.dataset.scope === choice));
      }
      error.hidden = true;
    }
    for (const b of buttons)
      b.onclick = () => {
        choice = b.dataset.scope;
        if (choice !== 'custom') [from.value, to.value] = K.projectRange(curDate, choice);
        highlight();
        if (choice === 'custom') from.focus();
      };
    form.oninput = form.onchange = () => {
      choice = 'custom';
      highlight();
    };
    highlight();
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const next = [from.value, to.value];
      const message = K.projectRangeError(...next);
      if (message) {
        error.textContent = message;
        error.hidden = false;
        return;
      }
      projectScope = choice;
      range = next;
      set('projectPeriod', { scope: choice, from: next[0], to: next[1] });
      close();
      go('projects', true);
    };
  }
  async function go(next, keep = false) {
    if (!owner || !dayReady) return;
    const enteringProjects = next === 'projects' && (!keep || view !== 'projects');
    const seq = ++serial;
    loading = 0;
    view = features().some(([v]) => v === next) ? next : 'list';
    if (!keep) {
      anchor = curDate;
      projectId = '';
      filterText = '';
      selected = '';
      notesOnly = false;
    }
    nav();
    content.innerHTML = '';
    if (view === 'list' || prefs.classic) return;
    if (['home', 'queue'].includes(view)) {
      draw();
      return;
    }
    const scope =
      view === 'review' ? periodKey : view === 'trend' ? 'trend' : view === 'brief' ? 'week' : 'year';
    if (view === 'projects') {
      if (enteringProjects) range = initialProjectRange();
    } else range = period(anchor, scope);
    if (['find', 'handover'].includes(view)) {
      range[0] = String(+anchor.slice(0, 4) - 1) + '-01-01';
      if (anchor === curDate) range[1] = curDate;
    }
    loading = seq;
    content.innerHTML = hint('기록을 불러오고 있습니다…');
    await span(range[0], range[1]);
    if (seq === serial) {
      loading = 0;
      draw();
    }
  }
  function tick() {
    const box = $('deskTimer');
    if (!timer || !on(3)) {
      if (box.firstChild) box.replaceChildren();
      return;
    }
    const clock = restHMS(Math.max(0, Date.now() - timer.start));
    if (box.dataset.sid === timer.sid && box.firstChild) {
      box.querySelector('b').textContent = clock;
      return;
    }
    box.dataset.sid = timer.sid;
    box.innerHTML = `<span>측정 중 · ${e(timer.label)}</span><b>${clock}</b>${btn('pause', '일시정지')}`;
  }
  function timerTarget() {
    const row = current(timer.key);
    if (row && !row.t.historical) return row;
    // Past rows are copies. Stop a running timer on its original task.
    for (const [tasks, save] of [
      [priv, markPriv],
      [inbox, markInbox],
    ]) {
      const t = tasks.find((item) => key(item) === timer.key);
      if (t) return { t, save };
    }
  }
  function pause(type = 'pause') {
    if (!timer) return true;
    const task = timerTarget();
    if (!task && dayReady && timer.date === curDate) {
      toast('측정한 업무를 찾지 못했습니다. 측정 표시를 눌러 정리해 주세요.');
      return false;
    }
    if (!task || !dayReady || timer.date !== curDate || dayOwner !== curDate) {
      toast('측정을 시작한 날짜에서 정지해 주세요.');
      return false;
    }
    const t = task.t,
      p = (t.plus ||= {}),
      end = Date.now();
    p.log = list(p.log);
    if (!p.log.some((z) => z.id === timer.sid))
      p.log.push({
        id: timer.sid,
        type,
        date: curDate,
        start: timer.start,
        ms: Math.max(0, end - timer.start),
      });
    if (curDate < todayStr()) DiaryDays.captureActivity(t, curDate);
    task.save();
    if (curDate < todayStr()) {
      renderInbox();
      renderPriv();
    }
    timer = null;
    set('running', null);
    tick();
    paintTaskTimers();
    refreshHistory(t);
    schedule();
    return true;
  }
  function ready(x) {
    if (
      !x ||
      !x.t.text?.trim() ||
      current(x.id)?.t !== x.t ||
      !dayReady ||
      dayOwner !== curDate ||
      !USER ||
      USER.uid !== owner
    ) {
      toast('일지를 다시 확인해 주세요.');
      return false;
    }
    return true;
  }
  function start(x) {
    if (x && timer?.key === x.id) return pause();
    if (!ready(x) || x.t.done) return;
    if (window.DiaryLinks?.has(x.t) && !x.t.gcalId) return toast('Google 일정 등록 후 시작해 주세요');
    if (curDate !== todayStr() || restStart) return toast('오늘 날짜에서 휴식을 마친 뒤 시작해 주세요.');
    if (timer && !pause('switch')) return;
    const v = { sid: uid8() + uid8(), date: curDate, key: x.id, label: x.t.text, start: Date.now() };
    if (!set('running', v)) return;
    timer = v;
    const p = (x.t.plus ||= {});
    p.route = 'active';
    p.review = '';
    x.t.status = 'doing';
    x.save();
    renderAll();
    tick();
    schedule();
  }
  async function complete(x) {
    if (!ready(x) || x.t.done || window.Pocket?.busy) return;
    if (window.DiaryLinks?.has(x.t)) return toast('Google 일정 반영 후 완료해 주세요');
    if (timer?.key === x.id && !pause('finish')) return;
    const t = x.t,
      metaDone = { doneAt: curDate, completedAt: Date.now() };
    if (x.box) {
      const arr = x.life ? priv : inbox;
      await completeBoxTask(x.box, t, arr.indexOf(t), metaDone);
    } else {
      const ds = curDate;
      Object.assign(t, metaDone, { done: true, status: 'done' });
      x.save();
      renderAll();
      schedule();
      if (!(await saveNowConfirmed())) {
        toast('완료를 기기에 기록했습니다. 서버 확인 뒤 일정을 반영해 주세요.');
        return;
      }
      await clearCarriedCopies(t, x.c, ds);
      await reflectTaskCompletion(t, x.c);
    }
    schedule();
  }
  function binLabel(k) {
    if (curDate !== todayStr() && (k === 'must' || k === 'planned'))
      return curDate.slice(5) + (k === 'must' ? ' 마감' : ' 실행');
    return bins[k];
  }
  const awaitingCalendar = ({ box, t }) =>
    box && (t.gcalId || t.plus?.calAttempt?.id) && K.pastExecution(t, todayStr());
  function taskLineHtml(x, compact = false, groupKey = '') {
    const { t, id } = x,
      p = meta(t),
      due = t.deadline,
      st = p.route && p.route !== 'active' && !t.done ? routes[p.route] : statuses[t.status];
    const badge = [
      groupKey && !['timed', 'review', 'replan'].includes(groupKey) && binLabel(groupKey),
      x.life ? p.project : cname(x),
      t.google ? 'Google 계획' : st,
      awaitingCalendar(x)
        ? 'Google 일정 확인 대기'
        : t.time
          ? (t.due && t.due !== curDate ? t.due.slice(5) + ' ' : '') + t.time
          : groupKey === 'replan'
            ? '일정 재확인'
            : '',
      due && groupKey !== 'must' && '기한 ' + due.slice(5),
      p.review && '확인 ' + p.review.slice(5),
      p.urgent && '돌발',
      view === 'brief' && p.next,
    ]
      .filter(Boolean)
      .join(' · ');
    return `<div class="dx-row ${selected === id ? 'is-picked' : ''}"><button class="dx-title" data-act="select" data-val="${e(id)}"><strong>${groupKey ? '<span class="dx-dot" aria-hidden="true"></span>' : ''}${e(t.text)}</strong><small class="${groupKey === 'over' ? 'over' : ''}">${e(badge)}</small></button><div class="dx-actions">
  ${!compact && !t.done && on(3) && curDate === todayStr() ? btn('start', timerLabel(t), id) : ''}
  </div></div>`;
  }
  function buckets(rows) {
    const map = group(rows, (x) => K.bin(x.t, curDate, null, x.box));
    for (const [k, items] of map)
      items.sort((x, y) => {
        const rank = { over: 'deadline', timed: 'time', must: 'deadline', future: 'due' }[k];
        if (rank) return (x.t[rank] || '9999').localeCompare(y.t[rank] || '9999');
        return (meta(x.t).review || '9999').localeCompare(meta(y.t).review || '9999');
      });
    return map;
  }
  function capacityHtml(rows) {
    if (!on(6)) return '';
    const v = K.capacity(rows, cal, curDate, prefs);
    const status = v.left < 0 ? fmt(-v.left) + ' 초과' : fmt(v.left) + ' 여유';
    const unplanned = rows.filter(
      (x) => !x.t.done && !x.t.due && !x.t.time && x.t.deadline && x.t.deadline <= curDate,
    ).length;
    const text = [
      v.overlap ? '일정 겹침 ' + fmt(v.overlap) : '',
      v.outside ? '설정 시간 밖 ' + v.outside + '건' : '',
      unplanned ? '미배정 마감 ' + unplanned + '건 제외' : '',
      isFullVac(curDate) && !personal() ? '휴가일 · 기본 시간 기준' : '',
    ].filter(Boolean);
    return panel(
      status,
      `<div class="dx-meter"><i style="width:${Math.min(100, (100 * v.fixed) / v.total)}%"></i><i style="width:${Math.min(100, (100 * v.plan) / v.total)}%"></i></div>
  ${line('고정 일정', fmt(v.fixed))}${line('시간 미지정 계획', fmt(v.plan))}${line('식사와 예비시간', fmt(v.buffer))}
  ${text.length ? `<p class="dx-warn">${e(text.join(' · '))}</p>` : ''}
  ${v.left < 0 ? hint('기한이 여유로운 일을 다른 날로 옮겨 보세요.') : ''}
  ${hint(prefs.start + ' – ' + prefs.end + ' · ' + (calState || 'Diary 일정만 계산') + ' · 종일 일정 제외')}
  ${prefs.calendar ? btn('calendar', '일정 새로고침') : ''}`,
      v.left < 0 ? 'capacity warn' : 'capacity',
    );
  }
  function home(rows) {
    const b = buckets(rows),
      q = view === 'queue',
      getRows = (k) => b.get(k) || [];
    let ids = q
      ? ['review', 'park', 'future', 'closed']
      : ['over', 'must', 'timed', 'planned', 'review', 'replan', 'free'];
    const top = ids
      .flatMap(getRows)
      .filter((x) => !['park', 'hold', 'reply', 'snooze'].includes(K.route(x.t, curDate)))
      .slice(0, 3);
    const now = curDate === todayStr();
    const focus = now
      ? personal()
        ? '오늘의 작은 계획'
        : '오늘 할 일'
      : curDate < todayStr()
        ? '그날의 기록'
        : '미리 적어 둔 일';
    const mark = now ? '오늘' : curDate < todayStr() ? '지난 기록' : '다가올 날';
    const hero = q
      ? hint('확인일이 되면 오늘 화면으로 돌아옵니다. 항목을 눌러 상태를 바꿀 수 있습니다.')
      : `<div class="dx-hero"><div class="dx-kicker"><span>${mark}</span> ${+curDate.slice(5, 7)}월 ${+curDate.slice(-2)}일 ${DOW[new Date(curDate + 'T12:00:00').getDay()]}요일</div><div class="paper-illust" aria-hidden="true">${DayDecor.sticker(day.decor?.stamp) || window.PaperPick?.drawing(now) || ''}</div><h2>${esc(day.decor?.caption || focus)}</h2>
    ${
      top
        .map((x) =>
          taskLineHtml(
            x,
            false,
            ids.find((k) => getRows(k).includes(x)),
          ),
        )
        .join('') ||
      hint(
        !now
          ? '이날의 계획을 적어 둘 수 있어요.'
          : personal()
            ? '오늘은 어떤 하루를 보내고 싶으세요?'
            : '가장 먼저 하고 싶은 일부터 한 줄 적어 보세요.',
      )
    }
    <div class="dx-actions">${btn('add', personal() ? '+ 개인 용무' : '+ 업무', '', 'strong') + (!personal() ? btn('carry', '미완료 가져오기') : btn('diary', '일기와 컨디션'))}</div></div>`;
    let bodyHtml = ids
      .map((k) => {
        const xs = getRows(k).filter((x) => q || !top.includes(x));
        return xs.length
          ? panel(
              binLabel(k) + ' · ' + xs.length,
              xs.map((x) => taskLineHtml(x)).join(''),
              k === 'over' ? 'warn' : '',
            )
          : '';
      })
      .join('');
    const rest = ['park', 'future', 'closed'].reduce((s, k) => s + getRows(k).length, 0);
    if (!q && rest)
      bodyHtml += on(4)
        ? btn('view', '대기·예정·종료 ' + rest + '건 보기', 'queue')
        : panel(
            '기타',
            ['park', 'future', 'closed']
              .flatMap(getRows)
              .map((x) => taskLineHtml(x, true))
              .join(''),
          );
    if (!q && getRows('done').length)
      bodyHtml += `<details class="dx-panel"><summary>완료 · ${getRows('done').length}</summary>${getRows(
        'done',
      )
        .map((x) => taskLineHtml(x, true))
        .join('')}</details>`;
    let x = rows.find((r) => r.id === selected);
    const items = cal.filter(
      (ev) =>
        (!window.DiaryLinks || DiaryLinks.valid(ev)) &&
        !rows.some((x) => (x.t.gcalId || x.t.historyEventId) === ev.id),
    );
    let side = (x ? taskAside(x) : '') + (!q ? capacityHtml(rows) : '');
    if (!q && items.length)
      side += panel(
        calState,
        items.map((ev) => line(ev.title, ev.allDay ? '종일' : restClock(+new Date(ev.start)))).join(''),
      );
    if (!q && personal()) {
      const rs = day.rests || [];
      side += panel(
        '나를 위한 시간',
        line('기록한 휴식', fmt(sum(rs, (r) => (r.e - r.s) / 60000))) +
          hint('가족과의 시간, 개인 프로젝트, 오늘 기억하고 싶은 일을 남겨 보세요.') +
          btn('rest', '휴식 시작'),
        'dx-self',
      );
    }
    return `<div class="dx-layout"><div class="dx-stack">${hero}${bodyHtml || (q ? empty('대기 중인 항목이 없어요.') : '')}</div><aside class="dx-stack">${side}</aside></div>`;
  }
  function taskAside(x) {
    if (x.t.historical) return panel(x.t.text, '<pre>' + e(DiaryDays.details(x.t)) + '</pre>', 'dx-selected');
    const p = meta(x.t);
    const date = !awaitingCalendar(x) && (x.t.due || x.t.timeDay);
    const since = shift(curDate, -35);
    const pred = on(7) ? K.predict(x.t, historyRows(since, curDate), since, curDate) : null;
    return panel(
      x.t.text,
      `${hint([date && '실행 ' + date, '계획 ' + fmt(x.t.dur)].filter(Boolean).join(' · '))}
   ${line('누적 측정', fmt(K.logs([x], '0000-01-01', '9999-12-31').minutes))}
   ${p.next ? line('다음 행동', p.next) : ''}
   ${pred ? hint('최근 36일 유사 업무 ' + pred.n + '건의 측정 중앙값은 ' + fmt(pred.minutes) + '입니다.') : ''}
   ${x.t.note ? `<pre aria-label="퀵메모">${e(x.t.note)}</pre>` : ''}
   <div class="dx-actions">${btn('edit', '업무 상세 · 완료', x.id, 'strong')}${on(5) ? btn('project', '프로젝트', x.pid) : ''}</div>`,
      'dx-selected',
    );
  }

  const chooseCat = () =>
    `<label>프로젝트<select id="dx-cat">${
      opt('', '기타 업무함') +
      day.cats
        .filter((c) => !c.priv && !isDoneCat(c))
        .map((c) => opt(c.id, c.name || '이름 없음', K.project(c) === projectId))
        .join('') +
      opt('new', '새 프로젝트')
    }</select></label>${field('newcat', '새 프로젝트 이름 (새로 만들 때)')}`;
  function add(urgent = false, n = null, initial = '') {
    const life = !n && personal(),
      source = day,
      ds = curDate;
    show(
      n ? '회의에서 후속 업무 만들기' : urgent ? '돌발 업무 추가' : life ? '개인 용무 추가' : '업무 추가',
      `<form id="dx-new" class="dx-stack">
    ${n ? hint('출처 · ' + (n.title || '회의록') + ' / ' + ds) : ''}
    ${field('name', '할 일', initial, 'text', 'required maxlength="400"')}
    ${life ? field('project', '개인 프로젝트 (선택)', projectId.startsWith('life:') ? projectId.slice(5) : '') : chooseCat()}
    <div class="dx-grid">${field('due', '실행일', ds, 'date') + field('deadline', '기한', '', 'date') + field('time', '시작 시각', '', 'time') + field('dur', '계획 시간(분)', 30, 'number', 'min="1" max="1440" required')}</div>
    ${field('next', '다음 행동 (선택)')}
    <button type="submit" class="dx-btn strong">추가</button></form>`,
      'add',
    );
    $('dx-name').focus();
    $('dx-new').onsubmit = (ev) => {
      ev.preventDefault();
      if (!value('name') || source !== day || !dayReady || curDate !== ds)
        return toast('내용과 작성 날짜를 확인해 주세요.');
      if (value('time') && !value('due')) return toast('시각을 지정할 때는 실행일도 선택해 주세요.');
      const id = value('cat');
      if ((life && !privReady) || (!life && !id && !inboxReady))
        return toast('해당 보관함이 아직 준비되지 않았습니다. 연결을 확인해 주세요.');
      let cat = day.cats.find((c) => c.id === id);
      if (id === 'new') {
        if (!value('newcat')) return toast('프로젝트 이름을 입력해 주세요.');
        const cid = uid8();
        cat = {
          name: value('newcat'),
          id: cid,
          origin: cid,
          color: day.cats.length % PALETTE.length,
          tasks: [],
          note: '',
          files: [],
        };
        day.cats.push(cat);
      }
      const plus = { next: value('next'), urgent, project: value('project') };
      if (n) plus.meeting = { date: ds, id: n.id, title: n.title || '회의록' };
      if (urgent && timer) plus.interrupted = timer.key;
      const t = {
        ...newTask(),
        text: value('name'),
        due: value('due'),
        deadline: value('deadline'),
        time: value('time'),
        dur: +value('dur'),
        timeDay: value('time') ? value('due') : '',
        plus,
        goal: cat?.weekGoal || '',
      };
      if (life) {
        priv.push(t);
        privOpen = true;
        markPriv();
      } else if (cat) {
        cat.tasks.push(t);
        markDirty();
      } else {
        inbox.push(t);
        inboxOpen = true;
        markInbox();
      }
      close();
      renderAll();
      selected = key(t);
      if (urgent && curDate === todayStr() && on(3) && !restStart) start(current(selected));
      if (view !== 'list') go('home', true);
      toast(n ? '회의록에 후속 업무를 연결했어요.' : '추가했어요.');
    };
  }
  function follow(el, n) {
    if (!on(14)) return;
    const b = document.createElement('button');
    b.className = 'mini-btn';
    b.classList.add('bn-follow');
    b.textContent = '＋ 후속 업무';
    b.onclick = () => {
      const ta = el.querySelector('.bn-body');
      add(false, n, Meeting.selected(ta).trim().slice(0, 400));
    };
    el.querySelector('.bn-foot').append(b);
    const links = live(true).filter((x) => x.t.plus?.meeting?.id === n.id);
    for (const x of links) {
      const a = b.cloneNode();
      a.textContent = (x.t.done ? '✓ ' : '') + x.t.text;
      a.onclick = () => edit(x);
      a.classList.remove('bn-follow');
      el.querySelector('.bn-foot').before(a);
    }
  }
  function edit(x) {
    if (x?.t.historical) return toast(DiaryDays.details(x.t));
    if (!x) return toast('현재 목록에 없는 업무입니다.');
    return original(curDate, x.t.id);
  }
  function planCarry(sources) {
    if (!on(4)) return Promise.resolve(true);
    const already = new Set(day.cats.flatMap((c) => c.tasks.map((t) => meta(t).copiedFrom)).filter(Boolean));
    const all = unique(
      sources.flatMap((s) =>
        s.data.cats
          .filter((c) => !c.priv)
          .flatMap((c) =>
            c.tasks.filter(
              (t) => !t.done && t.text.trim() && meta(t).route !== 'closed' && !already.has(key(t)),
            ),
          ),
      ),
      key,
    );
    if (!all.length) return Promise.resolve(true);
    show(
      '미완료 업무 정리',
      hint('필요한 항목만 변경하세요. 이전 기록은 그대로 두고 새 목록에 분류를 적용합니다.') +
        `<form id="dx-carry" class="dx-stack">${all
          .map((t, i) => {
            const p = meta(t);
            return `<div><b>${e(t.text)}</b><div class="dx-grid"><select aria-label="이월 방법" id="dx-r${i}">${
              opt('keep', '기존 상태 유지', true) +
              Object.entries(routes)
                .map(([k, v]) => opt(k, k === 'active' ? '오늘 진행' : v))
                .join('')
            }</select>${field('d' + i, '확인일', p.review, 'date')}</div></div>`;
          })
          .join('')}<button type="submit" class="dx-btn strong">선택한 방식으로 가져오기</button></form>`,
      'carry',
    );
    return new Promise((resolve) => {
      carryResolve = resolve;
      $('dx-carry').onsubmit = (ev) => {
        ev.preventDefault();
        const choices = new Map();
        for (const [i, t] of all.entries()) {
          const route = value('r' + i),
            review = value('d' + i);
          if (['snooze', 'reply'].includes(route) && !review)
            return toast('회신 대기·다시 보기의 확인일을 입력해 주세요.');
          if (route !== 'keep') choices.set(key(t), { route, review: route === 'active' ? '' : review });
        }
        for (const s of sources)
          for (const c of s.data.cats)
            for (const t of c.tasks) {
              const q = choices.get(key(t));
              if (!q) continue;
              if (q.route === 'closed') t._closing = true;
              t.plus = { ...meta(t), ...q };
              t.status = q.route === 'active' ? 'wait' : 'hold';
              if (q.route === 'active' && !t.gcalId) {
                t.due = curDate;
                t.time = '';
                t.timeDay = '';
              }
            }
        carryResolve = null;
        close();
        resolve(true);
      };
    });
  }
  function manageGoals() {
    const rows = ['week', 'month', 'year'].flatMap((scope) =>
      Object.entries(goals[scope] || {}).flatMap(([k, v]) =>
        list(v)
          .filter((g) => !g.stopped && g.text)
          .map((g) => ({ scope, k, g })),
      ),
    );
    if (!goalsLoaded) return toast('목표를 불러온 뒤 다시 시도해 주세요.');
    show(
      '목표 정리',
      hint('보관하면 기본 목록에서 숨깁니다. 마감일을 연장해도 원래 목표 기간은 유지됩니다.') +
        `<form id="dx-goals" class="dx-stack">${
          rows
            .reverse()
            .map(
              ({ g, k }, i) =>
                `<div><b>${e(k + ' · ' + g.text)}</b><div class="dx-grid"><select aria-label="목표 상태" id="dx-g${i}">${[
                  ['active', '진행'],
                  ['done', '달성'],
                  ['ended', '종료'],
                  ['archive', '보관'],
                ]
                  .map(([v, l]) => opt(v, l, v === (g.archive || (g.done ? 'done' : 'active'))))
                  .join('')}</select>${field('gd' + i, '기한', g.due, 'date')}</div></div>`,
            )
            .join('') || empty()
        }
  <button type="submit" class="dx-btn strong">저장</button></form>`,
      'goals',
    );
    $('dx-goals').onsubmit = (ev) => {
      ev.preventDefault();
      rows.forEach(({ g }, i) => {
        const v = value('g' + i);
        g.due = value('gd' + i);
        if (['active', 'done'].includes(v)) g.done = v === 'done';
        g.archive = ['archive', 'ended'].includes(v) ? v : '';
      });
      markGoals();
      close();
      renderGoals();
    };
  }
  function linkProject(c) {
    const options = weekGoalsForDate(curDate);
    show(
      '프로젝트와 주간 목표 연결',
      hint('미완료 업무와 새 업무에 적용합니다. 이미 다른 목표가 있는 업무는 유지합니다.') +
        `<select id="dx-week">${opt('', '기본 연결 해제') + options.map((g) => opt(g.seed || g.id, g.text, (g.seed || g.id) === c.weekGoal)).join('')}</select>` +
        btn('setGoal', '적용', c.id, 'strong'),
      'link',
    );
  }
  function grouped(rows) {
    const groupedRows = group(rows, (x) => x.pid);
    return [...groupedRows]
      .map(([id, h]) => ({ id, name: cname(h.at(-1)), h, tasks: unique(h, (x) => x.id) }))
      .sort((a, b) => b.h.at(-1).ds.localeCompare(a.h.at(-1).ds));
  }
  function trail(h) {
    let prev = '',
      seen = new Set();
    return h
      .map((x) => {
        let note = [x.t.text, statuses[x.t.status], x.t.note, meta(x.t).next].filter(Boolean).join(' · ');
        const changed = note !== prev;
        prev = note;
        const records = K.activity(x.t)
          .filter(
            (z) =>
              z.note &&
              !seen.has(z.id) &&
              (view !== 'projects' || z.type === 'reference' || (z.date >= range[0] && z.date <= range[1])),
          )
          .map((z) => {
            seen.add(z.id);
            return line(z.note, z.type === 'reference' ? '이전 진척' : z.date);
          });
        return (changed ? line(note, x.ds) : '') + records.join('');
      })
      .join('');
  }
  function projects(rows) {
    const data = grouped(rows);
    if (!data.length) return empty('해당 기간에 기록된 프로젝트가 없습니다.');
    const pr = data.find((p) => p.id === projectId) || data[0],
      h = pr.h,
      ts = pr.tasks,
      links = group(h, (x) => x.id);
    const c = day.cats.find((c) => K.project(c) === pr.id);
    const notes = unique(
      h.filter((x) => x.c?.note),
      (x) => x.c.note,
    );
    const meetings = unique(h.map((x) => meta(x.t).meeting).filter(Boolean), (m) => m.id);
    const logs = K.logs(h, ...range);
    const waiting = ts.filter((x) => !x.t.done && K.route(x.t, curDate) !== 'active');
    const files = unique(
      h.flatMap((x) => [...list(x.c?.files), ...list(x.t.files)].map((f) => ({ x, f }))),
      (o) => o.f.id || o.f.name,
    );
    const tasks = ts
      .map(
        (x) => `<details><summary>${e((x.t.done ? '✓ ' : statuses[x.t.status] + ' · ') + x.t.text)}</summary>
   ${line('다음 행동', meta(x.t).next || '미입력') + line('실행 / 기한', (x.t.due || '미정') + ' / ' + (x.t.deadline || '미정'))}
   ${trail(links.get(x.id))}${btn('jump', '해당 일지 열기', x.ds + '|' + x.t.id)}
   ${current(x.id) ? btn('edit', '업무 상세', x.id) : ''}</details>`,
      )
      .join('');
    const listHtml = data
      .map((p) => btn('project', p.name + ' · ' + p.tasks.length, p.id, pr.id === p.id ? 'active' : ''))
      .join('');
    return `<div class="dx-project"><div class="dx-stack">${listHtml}</div><div class="dx-stack">
  ${panel(
    pr.name,
    `<div class="dx-stats">${summary('완료', ts.filter((x) => x.t.done).length + '/' + ts.length) + summary('대기·보류', waiting.length) + summary('기록 시간', fmt(logs.minutes))}</div>
  ${c && on(8) ? btn('linkGoal', '주간 목표 연결', c.id) : ''}${on(17) && !personal() ? btn('oneHand', '이 프로젝트 인수인계', pr.id) : ''}${tasks}`,
  )}
  ${panel('결정과 관련 회의', notes.map((x) => line(x.c.note, x.ds)).join('') + meetings.map((m) => btn('noteJump', m.title, m.date + '|' + m.id)).join('') || empty())}
  ${panel('장애 요인과 자료', logs.delays.map((r) => line((reasonLabel(r.reasonCode) || K.reason(r)) + ' · ' + (r.reasonDetail || r.x.t.text), r.date)).join('') + files.map(({ x, f }) => btn('jump', '첨부 · ' + (f.name || f.type), x.ds + '|' + x.t.id)).join('') || empty())}
  </div></div>`;
  }
  function findHtml(rows) {
    const match = (v) =>
      String(v || '')
        .toLowerCase()
        .includes(filterText.toLowerCase());
    const by = group(rows, (x) => x.id),
      found = [];
    if (!notesOnly)
      for (const h of by.values()) {
        if (
          !h.some((x) =>
            match(
              [
                x.t.text,
                x.t.note,
                cname(x),
                meta(x.t).next,
                ...list(meta(x.t).log).map((z) => z.note),
                ...list(x.t.delayHistory).map((z) => z.reasonDetail),
              ].join(' '),
            ),
          )
        )
          continue;
        const x = h.at(-1);
        found.push(
          `<details><summary>${e(x.t.text)} · ${h.length}회 기록</summary>${trail(h)}${btn('jump', '마지막 기록 열기', x.ds + '|' + x.t.id)}</details>`,
        );
      }
    const notes = [];
    const take = (k, s, d, act = '', v = '') => {
      if (s?.trim() && match(k + ' ' + s))
        notes.push(
          `<details><summary>${e([d, k, s.slice(0, 36)].join(' · '))}</summary><pre>${e(s)}</pre>${act ? btn(act, '열기', v) : ''}</details>`,
        );
    };
    if (!personal()) {
      for (const [d, j] of Object.entries(snapshot()).sort().reverse()) {
        if (d < range[0] || d > range[1]) continue;
        take('일반 메모', j.memo, d, 'jump', d);
        take('오늘 한 줄', j.note, d, 'jump', d);
        for (const n of j.notes)
          take(
            '회의록',
            [n.title, n.body, n.meta?.agenda, n.meta?.who].filter(Boolean).join('\n'),
            d,
            'noteJump',
            d + '|' + n.id,
          );
      }
      for (const m of bank) take('장기 메모', [m.title, m.body].join('\n'), '', 'bank', m.id);
      for (const s of stickies)
        take(
          '포스트잇',
          list(s.blocks)
            .map((b) => b.text || b.v || '')
            .join('\n') || s.text,
          '',
        );
      for (const x of unique(
        rows.filter((x) => x.c?.note),
        (x) => x.pid + x.c.note,
      ))
        take('프로젝트 메모', x.c.note, x.ds, 'jump', x.ds);
    }
    if (notesOnly)
      for (const x of unique(
        rows.filter((x) => x.t.note),
        (x) => x.id + x.t.note,
      ))
        take('퀵메모', x.t.note, x.ds, 'jump', x.ds + '|' + x.t.id);
    return panel(
      '업무와 메모',
      `<form class="dx-actions" id="dx-search">${field('query', '검색어', filterText, 'search')}<label class="dx-check"><input id="dx-notes" type="checkbox" ${notesOnly ? 'checked' : ''}>메모만</label><button class="dx-btn strong">찾기</button></form>
  ${hint('같은 업무는 한 번만 표시합니다. 개인 일기는 잠금 일기에서 별도로 확인하세요.')}${found.join('') + notes.join('') || empty('일치하는 항목이 없습니다.')}`,
    );
  }

  function why(r) {
    return (r.kind ? K.reason(r) + ' · ' : '') + (reasonLabel(r.reasonCode) || '사유 미입력');
  }
  function review(rows) {
    const [a, b] = range,
      r = K.report(rows, a, b),
      reasons = [...group(r.delays, why)].sort((x, y) => y[1].length - x[1].length);
    const listTasks = (xs) => xs.map((x) => line(x.t.text, meta(x.t).next || x.ds)).join('') || empty();
    const open = r.latest
      .filter((x) => !x.t.done && meta(x.t).route !== 'closed' && x.t.deadline)
      .sort((x, y) => x.t.deadline.localeCompare(y.t.deadline));
    const trend = reasons[0]?.[0];
    const tip = !trend
      ? '다음 기간에는 중요한 업무의 실제 시간을 남겨 보세요.'
      : /회신|자료|외부/.test(trend)
        ? '회신이 필요한 일에는 다시 확인할 날짜를 정해 두세요.'
        : /오래|초과/.test(trend)
          ? '반복되는 작업의 최근 소요시간을 확인한 뒤 검토 시간을 확보하세요.'
          : /컨디션|착수/.test(trend)
            ? '시작이 어려웠던 일은 다음 행동을 작게 적어 두세요.'
            : '일정을 바꾸게 만든 요인을 아래 메모에서 확인해 보세요.';
    const rests = Object.entries(snapshot())
      .filter(([d]) => d >= a && d <= b)
      .flatMap(([, j]) => list(j.rests));
    return `<div class="dx-stack">
    ${panel('이번 기간의 기록', `<div class="dx-stats">${summary('완료', r.done.length + '건') + summary('진척', r.progress.length + '건') + summary('계획', r.planned ? fmt(r.plan) : '미기록') + summary('기록한 시간', r.times.length ? fmt(r.minutes) : '미기록') + summary('업무 전환', r.switches + '회') + summary('돌발 업무', r.urgent.length + '건 · ' + fmt(r.urgentMin)) + summary('휴식', rests.length ? fmt(sum(rests, (v) => (v.e - v.s) / 60000)) : '미기록')}</div>` + hint('계획은 실행일별 예정 시간입니다. 실제 시간은 타이머와 추가 입력을 합산합니다. 같은 날 측정값이 있으면 기존 지연기록의 시간은 더하지 않습니다.'))}
    <div class="dx-grid">${panel('완료한 일', listTasks(r.done)) + panel('완료 전 진척', listTasks(r.progress))}</div>
    ${panel('예정과 달라진 이유 · ' + r.delays.length + '건', reasons.map(([label, v]) => `<details><summary>${e(label)} · ${v.length}건</summary>${v.map((d) => line(d.x.t.text + ' · ' + (d.reasonDetail || ''), d.date)).join('')}</details>`).join('') || empty())}
    ${panel(
      '다음 기간 준비',
      hint(tip) +
        open
          .slice(0, 5)
          .map((x) => line(x.t.text, '기한 ' + x.t.deadline))
          .join(''),
    )}
    ${diaryUnlocked ? panel('컨디션과 업무', condition(a, b, rows)) : btn('unlock', '잠금 해제 후 컨디션 보기')}
    </div>`;
  }
  function condition(a, b, rows) {
    if (!diaryUnlocked) return '';
    const days = Object.entries(snapshot()).filter(([ds, d]) => ds >= a && ds <= b && d.cond);
    if (!days.length) return empty('컨디션 점수가 있는 날이 없습니다.');
    return (
      [...group(days, ([, j]) => j.cond)]
        .sort(([x], [y]) => x - y)
        .map(([score, xs]) => {
          const stats = xs.map(([ds]) => K.report(rows, ds, ds));
          return line(
            '컨디션 ' + score + '점 · ' + xs.length + '일',
            '완료 ' +
              sum(stats, (r) => r.done.length) +
              '건 · 지연 ' +
              sum(stats, (r) => r.delays.length) +
              '건',
          );
        })
        .join('') + hint('점수를 남긴 날의 합계입니다. 원인이나 성과를 판정하지 않습니다.')
    );
  }
  function trends() {
    if (!diaryUnlocked)
      return panel(
        '생활 흐름',
        hint('최근 6개월의 컨디션과 업무·개인 활동, 휴식을 함께 비교합니다.') +
          btn('unlock', '일기 잠금 해제', '', 'strong'),
      );
    const [a, b] = range,
      ds = snapshot(),
      jobs = historyRows(a, b, false),
      life = historyRows(a, b, true);
    const avg = (xs, k) => {
      const v = xs.filter((d) => d[k] > 0);
      return v.length ? (sum(v, (d) => d[k]) / v.length).toFixed(1) + ' (' + v.length + '일)' : '—';
    };
    const months = K.months(a, b)
      .map((m) => {
        const days = Object.keys(ds)
          .filter((d) => d.startsWith(m) && d <= b)
          .map((d) => ds[d]);
        const w = K.report(jobs, m + '-01', m + '-31'),
          p = K.report(life, m + '-01', m + '-31'),
          rs = days.flatMap((d) => list(d.rests));
        return `<tr><th>${m}</th><td>${days.length ? w.done.length : '—'}</td><td>${w.times.length ? fmt(w.minutes) : '—'}</td><td>${days.length ? p.done.length : '—'}</td><td>${p.times.length ? fmt(p.minutes) : '—'}</td><td>${rs.length ? fmt(sum(rs, (r) => (r.e - r.s) / 60000)) : '—'}</td><td>${avg(days, 'mood')}</td><td>${avg(days, 'cond')}</td></tr>`;
      })
      .join('');
    const top = grouped(life)
      .map((g) =>
        line(g.name, g.tasks.filter((x) => x.t.done).length + '건 완료 · ' + fmt(K.logs(g.h, a, b).minutes)),
      )
      .join('');
    return (
      panel(
        '최근 6개월',
        `<div class="dx-scroll"><table><thead><tr><th>월</th><th>업무 완료</th><th>업무 시간</th><th>용무 완료</th><th>개인 시간</th><th>휴식</th><th>기분</th><th>컨디션</th></tr></thead><tbody>${months}</tbody></table></div>` +
          hint(
            '— 표시는 기록 부족입니다. 점수는 입력한 날짜만 평균에 포함하고 괄호 안에 일수를 표시합니다.',
          ) +
          btn('lock', '다시 잠그기'),
      ) +
      panel('개인 프로젝트', top || empty()) +
      panel('컨디션별 업무 기록', condition(a, b, jobs))
    );
  }
  function briefing() {
    const rows = live().filter(titled),
      b = buckets(rows),
      start = phase === 'start',
      r = K.report(rows, curDate, curDate);
    const pick = (keys) => keys.flatMap((k) => b.get(k) || []);
    const picks = pick(['over', 'review', 'must', 'timed', 'planned', 'replan', 'free'])
      .filter((x) => ['active', 'review'].includes(K.route(x.t, curDate)))
      .slice(0, 3);
    const later = pick(['review', 'park']).filter((x) => meta(x.t).review || meta(x.t).next);
    const hand = rows
      .filter(
        (x) =>
          !x.t.done &&
          meta(x.t).route !== 'closed' &&
          (meta(x.t).next || x.t.deadline || x.t.status === 'doing'),
      )
      .sort((x, y) => (x.t.deadline || '9999').localeCompare(y.t.deadline || '9999'));
    return `<div class="dx-stack"><div class="dx-actions">${btn('phase', '시작', 'start', start ? 'active' : '') + btn('phase', '마감', 'end', !start ? 'active' : '')}</div>
  ${
    start
      ? panel(
          '먼저 할 일',
          picks.map((x) => taskLineHtml(x)).join('') || empty('우선 처리할 항목이 없습니다.'),
        ) +
        capacityHtml(rows) +
        panel(
          '확인이 필요한 일',
          later.map((x) => line(x.t.text, meta(x.t).next || meta(x.t).review)).join('') ||
            empty('대기 중인 후속 조치가 없습니다.'),
        )
      : panel(
          '오늘의 진척',
          line(
            '완료 ' + r.done.length + '건 · 진행 ' + r.progress.length + '건',
            r.times.length ? fmt(r.minutes) : '시간 미기록',
          ) +
            [...r.done, ...r.progress].map((x) => line(x.t.text, x.t.done ? '완료' : '진행')).join('') +
            r.updates.map((u) => line(u.note || '진행', u.x.t.text)).join(''),
        ) +
        panel(
          '다음에 이어갈 일',
          hand
            .slice(0, 6)
            .map((x) => taskLineHtml(x, true))
            .join('') || empty('이어갈 항목이 없습니다.'),
        )
  }
    ${personal() ? btn('diary', '오늘을 일기에 남기기') : btn('view', '전체 목록', 'list')}</div>`;
  }
  function documentText(rows) {
    const annual = view === 'annual',
      [a, b] = range;
    const out = [(annual ? '연간 업무 성과' : '업무 인수인계') + '  |  ' + a + ' ~ ' + b];
    const groups = grouped(rows).filter((g) => !projectId || g.id === projectId);
    for (const g of groups) {
      const r = K.report(g.h, a, b),
        last = g.h.at(-1),
        open = g.tasks.filter((x) => !x.t.done && meta(x.t).route !== 'closed');
      if (annual && !r.done.length && !r.progress.length) continue;
      out.push(
        '',
        '■ ' + g.name,
        '완료 ' +
          r.done.length +
          '건 · 진행 기록 ' +
          r.progress.length +
          '건' +
          (r.times.length ? ' · 기록 시간 ' + fmt(r.minutes) : ''),
      );
      if (!annual && last.c?.note) out.push('주요 결정과 참고 사항\n' + last.c.note);
      for (const x of annual ? [...r.done, ...r.progress] : [...open, ...r.done]) {
        const t = x.t,
          p = meta(t);
        out.push(
          '',
          '• ' +
            t.text +
            '  [' +
            (t.done ? '완료 ' + (t.doneAt || x.ds) : routes[p.route] || statuses[t.status]) +
            ']',
        );
        if (t.note) out.push('  ' + t.note);
        for (const l of K.activity(t).filter((z) => z.note && z.date >= a && z.date <= b))
          out.push('  ' + l.date + '  ' + l.note);
        if (!annual) {
          if (t.deadline) out.push('  기한 ' + t.deadline);
          if (p.review) out.push('  확인일 ' + p.review);
          if (p.next) out.push('  다음 행동 · ' + p.next);
          if (p.meeting) out.push('  관련 회의 · ' + p.meeting.date + ' ' + p.meeting.title);
          const docs = unique([...list(x.c?.files), ...list(t.files)], (f) => f.id)
            .map((f) => f.name || f.type)
            .filter(Boolean);
          if (docs.length) out.push('  첨부 · ' + docs.join(', '));
        }
      }
    }
    if (out.length === 1) out.push('해당 기간에 정리할 업무가 없습니다.');
    return out.join('\n');
  }
  function documents(rows) {
    const str = documentText(rows);
    return panel(
      view === 'annual' ? '성과평가용 업무 정리' : '인수인계 초안',
      hint(
        '개인 일기·개인 용무·첨부 주소는 제외합니다. 업무 메모를 검토하고 아래에서 문구를 다듬은 뒤 저장하세요.',
      ) +
        `<textarea id="dx-doc" rows="18" aria-label="보고서 초안">${e(str)}</textarea><div class="dx-actions">${btn('download', '텍스트 저장', '', 'strong') + btn('copy', '복사') + btn('print', '인쇄 / PDF') + (projectId ? btn('allProjects', '전체 프로젝트') : '')}</div>`,
    );
  }
  function draw() {
    if (loading || !owner || prefs.classic || !dayReady || dayOwner !== curDate || view === 'list') return;
    const rows = live().filter(titled);
    if (view === 'home' || view === 'queue') {
      content.innerHTML = home(rows);
      return;
    }
    if (!range.length) return;
    const [a, b] = range,
      h = historyRows(a, b);
    const navLine =
      view === 'projects'
        ? projectNav()
        : view === 'brief'
          ? ''
          : `<div class="dx-actions">${view === 'review' ? ['week', 'month'].map((v, i) => btn('scope', i ? '월간' : '주간', v, periodKey === v ? 'active' : '')).join('') : ''}
  ${btn('prev', '이전 기간')}<b>${a} – ${b}</b>${btn('next', '다음 기간') + btn('refresh', '새로고침')}</div>`;
    const data = {
      projects,
      find: findHtml,
      review,
      trend: trends,
      brief: briefing,
      annual: documents,
      handover: documents,
    }[view];
    if (data) content.innerHTML = navLine + warning(a, b) + data(h);
    const search = $('dx-search');
    if (search)
      search.onsubmit = (ev) => {
        ev.preventDefault();
        filterText = value('query');
        notesOnly = $('dx-notes').checked;
        draw();
      };
  }
  async function original(ds, tid = '', nid = '') {
    close();
    switchTab('today');
    if (ds !== curDate) await loadDay(ds);
    if (ds !== curDate || !dayReady) return;
    go('list');
    prioMode = false;
    prioTodayOnly = false;
    const x = live(true).find((y) => y.t.id === tid);
    if (x) {
      x.t.open = true;
      if (x.box === 'inbox') inboxOpen = true;
      if (x.box === 'priv') privOpen = true;
    }
    renderAll();
    const el = nid
      ? [...document.querySelectorAll('.bignote')].find((v) => v.dataset.nid === nid)
      : [...document.querySelectorAll('#sheet .task')].find((v) => v.dataset.tid === tid) || $('sheet');
    el?.scrollIntoView({ block: 'center' });
    if (el && el !== $('sheet')) flashHit(el);
  }
  async function dispatch(a, v, node) {
    const x = current(v);
    if (x?.t.historical && ['start', 'edit', 'complete'].includes(a)) return;
    if (node.closest('#moreMenu') && (a === 'view' || a === 'mode')) window.scrollTo(0, 0);
    if (a === 'view') {
      if ($('todayView').classList.contains('hidden')) switchTab('today');
      return go(v);
    }
    if (a === 'mode') {
      const next = { ...prefs, mode: personal() ? 'work' : 'life' };
      if (!set('prefs', next)) return;
      if ($('todayView').classList.contains('hidden')) switchTab('today');
      prefs = next;
      stamp = '';
      activate();
      return;
    }
    if (a === 'add' || a === 'urgent') return add(a === 'urgent');
    if (a === 'carry') return $('carryBtn').click();
    if (a === 'rest') return $('fabRest').click();
    if (a === 'diary') return $('diaryBtn').click();
    if (a === 'calendar') {
      if (curDate < todayStr()) DiaryDays.load(curDate);
      await DiaryLinks.check(true);
      return calendar(true);
    }
    if (a === 'select') {
      if (on(7)) span(shift(curDate, -35), curDate).then(schedule);
      if (view === 'brief') return edit(x);
      selected = selected === v ? '' : v;
      draw();
      if (selected && innerWidth < 850)
        content.querySelector('.dx-selected')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (a === 'edit') return edit(x);
    if (a === 'start') return start(x);
    if (a === 'pause') {
      if (timer && timer.date !== curDate) {
        await loadDay(timer.date);
        return;
      }
      if (timer && !timerTarget()) {
        if (await askConfirm('측정하던 업무가 현재 목록에 없습니다. 타이머만 종료할까요?')) {
          timer = null;
          set('running', null);
          tick();
          schedule();
        }
        return;
      }
      return pause();
    }
    if (a === 'jump' || a === 'noteJump') {
      const [d, id] = v.split('|');
      return original(d, a === 'jump' ? id : '', a === 'noteJump' ? id : '');
    }
    if (a === 'bank') {
      $('memoBankBtn').click();
      openBankItem(v);
      return;
    }
    if (a === 'project' || a === 'oneHand' || a === 'allProjects') {
      switchTab(true);
      projectId = v;
      return go(a === 'project' ? 'projects' : 'handover', true);
    }
    if (a === 'linkGoal') {
      const c = day.cats.find((c) => c.id === v);
      if (c) linkProject(c);
      return;
    }
    if (a === 'setGoal') {
      const c = day.cats.find((c) => c.id === v);
      if (!c) return;
      const id = value('week');
      for (const t of c.tasks) if (!t.done && (!t.goal || t.goal === c.weekGoal)) t.goal = id;
      c.weekGoal = id;
      markDirty();
      close();
      renderAll();
      schedule();
      return;
    }
    if (a === 'projectPeriod') return chooseProjectPeriod();
    if (a === 'scope') {
      periodKey = v;
      return go('review', true);
    }
    if (a === 'phase') {
      phase = v;
      return draw();
    }
    if (a === 'prev' || a === 'next') {
      const dir = a === 'prev' ? -1 : 1;
      if (view === 'projects') {
        const next = K.moveProjectRange(range, projectScope, dir);
        const error = K.projectRangeError(...next);
        if (error) return toast(error);
        range = next;
        return go(view, true);
      }
      anchor =
        view === 'review'
          ? shift(range[dir < 0 ? 0 : 1], dir)
          : view === 'trend'
            ? K.date(new Date(+anchor.slice(0, 4), +anchor.slice(5, 7) - 1 + dir * 6, 1))
            : String(+anchor.slice(0, 4) + dir) + '-12-31';
      projectId = '';
      return go(view, true);
    }
    if (a === 'refresh') {
      for (const ym of K.months(...range)) delete yearCache[Number(ym.slice(0, 4))];
      cache = {};
      pending = new Map();
      return go(view, true);
    }
    if (a === 'unlock') {
      if (!diaryUnlocked && !(await askPin('컨디션과 생활 흐름'))) return;
      armLock();
      draw();
      return;
    }
    if (a === 'lock') {
      disarmLock();
      diaryUnlocked = false;
      arcDiary = false;
      draw();
      return;
    }
    if (['download', 'print', 'copy'].includes(a)) {
      const str = value('doc');
      if (a === 'download')
        downloadBlob(
          new Blob(['\ufeff' + str], { type: 'text/plain;charset=utf-8' }),
          (view === 'annual' ? '성과정리' : '인수인계') + '-' + anchor + '.txt',
        );
      if (a === 'copy') {
        await navigator.clipboard.writeText(str);
        toast('복사했습니다.');
      }
      if (a === 'print') {
        const pre = document.createElement('pre');
        pre.id = 'dx-paper';
        pre.textContent = str;
        document.body.appendChild(pre);
        document.body.classList.add('dx-print');
        try {
          window.print();
        } finally {
          pre.remove();
          document.body.classList.remove('dx-print');
        }
      }
    }
  }
  function action(ev) {
    const n = ev.target.closest('[data-act]');
    if (!n || !owner || !dayReady) return;
    dispatch(n.dataset.act, n.dataset.val, n).catch((err) => {
      console.error('화면 처리 실패', err);
      toast('작업을 완료하지 못했습니다. 저장 상태를 확인해 주세요.');
    });
  }
  [section, body, $('moreMenu')].forEach((node) => node.addEventListener('click', action));
  $('deskClose').onclick = close;
  $('deskSettings').onclick = settings;
  $('deskGoals').onclick = manageGoals;
  modal.onclick = (ev) => {
    if (ev.target === modal) close();
  };
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && topOverlay() === modal) close();
  });
  const timerNames = {
    pause: '일시정지',
    finish: '완료 시 측정',
    switch: '다른 업무로 전환',
    rest: '휴식 전 측정',
  };
  function timerLabel(t) {
    return timer?.key === key(t)
      ? '일시정지'
      : list(meta(t).log).some((z) => z.ms || timerNames[z.type])
        ? '재개'
        : '시작';
  }
  function paintTimer(b, t) {
    const label = timerLabel(t),
      active = timer?.key === key(t);
    b.title = label;
    b.setAttribute('aria-label', label);
    b.classList.toggle('is-running', active);
    if (b.classList.contains('task-play')) {
      const path = active
        ? 'M6 4h4v16H6zM14 4h4v16h-4z'
        : 'M6 4.7Q6 3 7.6 4L20 11.1q1.6.9 0 1.8L7.6 20Q6 21 6 19.3Z';
      b.innerHTML = `<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="${path}"/></svg>`;
    } else b.textContent = label;
  }
  function timerButton(t, icon) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = icon ? 'task-play' : 'mini-btn note-timer';
    b.dataset.timerTask = t.id;
    b.onclick = () => {
      const x = live(true).find((row) => row.t === t);
      if (x) start(x);
    };
    paintTimer(b, t);
    return b;
  }
  function paintTaskTimers() {
    const byId = new Map(live(true).map((x) => [x.t.id, x.t]));
    document.querySelectorAll('[data-timer-task]').forEach((b) => {
      const t = byId.get(b.dataset.timerTask);
      if (t) paintTimer(b, t);
    });
  }
  function recordLabel(z) {
    if (z.type === 'reference') return '이전 진척 · 복사본';
    const title =
      timerNames[z.type] ||
      (z.type === 'delay' ? '지연 기록' : z.type === 'normal' ? '지연 없음' : K.reason({ kind: z.type }));
    const time =
      z.source === 'log' && z.start && timerNames[z.type]
        ? new Date(z.start).toLocaleTimeString('ko-KR', {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        : z.record.actualStart;
    return [
      z.date,
      time,
      title,
      z.ms || timerNames[z.type] ? restHMS(z.ms || 0) : '',
      z.record.reasonCode && reasonLabel(z.record.reasonCode),
    ]
      .filter(Boolean)
      .join(' · ');
  }
  async function removeRecord(t, ctx, z) {
    const p = meta(t),
      ds = curDate,
      uid = owner;
    if (
      !(await askConfirm(
        recordLabel(z) +
          (z.note ? ' · ' + z.note.slice(0, 85) : '') +
          '\n이 기록만 삭제합니다. 업무와 Google 일정은 유지됩니다.',
        { title: '선택한 이력을 삭제할까요?', ok: '이력 삭제', danger: true },
      ))
    )
      return;
    if (
      !dayReady ||
      curDate !== ds ||
      uid !== owner ||
      !taskStillLive(t) ||
      window.Pocket?.busy ||
      !list(z.source === 'log' ? p.log : t.delayHistory).includes(z.record)
    )
      return toast('기록이 바뀌어 삭제하지 않았어요. 다시 열어 주세요.');
    const removed = new Set(list(p.removedRecords));
    function remove(source, target) {
      const container = source === 'log' ? p : t;
      container[source] = list(container[source]).filter((entry) => entry !== target);
      if (target.id) removed.add(source + '/' + target.id);
    }
    remove(z.source, z.record);
    if (z.mirror) remove('delayHistory', z.mirror);
    (t.plus ||= {}).removedRecords = [...removed];
    ctx.save();
    refreshHistory(t);
    paintTaskTimers();
    refreshDelayButtons();
    schedule();
    if (ctx.priv) {
      clearTimeout(privTimer);
      await savePriv();
    } else if (ctx.inbox) {
      clearTimeout(inboxTimer);
      await saveInbox();
    } else {
      clearTimeout(saveTimer);
      await saveNowConfirmed();
    }
  }
  function paintHistory(box, t, ctx) {
    const rows = K.activity(t).reverse();
    box.replaceChildren();
    const title = document.createElement('summary');
    title.textContent = '측정·진척 이력 ' + rows.length;
    box.appendChild(title);
    if (!rows.length) {
      box.insertAdjacentHTML('beforeend', hint('아직 기록이 없어요.'));
      return;
    }
    for (const z of rows) {
      const entry = document.createElement('div');
      entry.className = 'task-record';
      entry.innerHTML = `<div><b>${e(recordLabel(z))}</b>${z.note ? '<p>' + e(z.note) + '</p>' : ''}</div><button class="mini-btn remove-record" type="button" aria-label="${e(recordLabel(z))} 이력 삭제">삭제</button>`;
      entry.querySelector('button').onclick = () => removeRecord(t, ctx, z);
      box.appendChild(entry);
    }
  }
  function refreshHistory(t) {
    document.querySelectorAll('.task-history').forEach((box) => {
      if (box.dataset.task === t.id) box.refresh?.();
    });
  }
  const finishing = new Set();
  function toolsFor(row, t, ctx) {
    const canTime = !t.done && on(3) && curDate === todayStr();
    const chip = row.querySelector('.status-chip');
    if (canTime && chip) chip.after(timerButton(t, true));
    const panel = row.querySelector('.attach-panel');
    if (!panel) return;
    const actions = document.createElement('div');
    actions.className = 'note-actions';
    panel.prepend(actions);
    const button = (text, cl, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mini-btn ' + cl;
      b.textContent = text;
      b.onclick = fn;
      actions.appendChild(b);
      return b;
    };
    if (canTime) actions.appendChild(timerButton(t, false));
    if (!t.done || list(t.delayHistory).length)
      button('진척·지연 기록', 'note-progress', () => openDelayModal(t, ctx));
    if (meta(t).meeting) {
      const m = meta(t).meeting;
      button('회의록 열기', 'note-meeting', () => original(m.date, '', m.id));
    }
    button('보관', 'pocket-store', () => Pocket.move([t], 'saved'));
    const finish = button(t.done ? '완료 취소' : '업무 완료', 'note-finish', async () => {
      if (finishing.has(t.id) || !dayReady || !taskStillLive(t)) return;
      finishing.add(t.id);
      finish.disabled = true;
      try {
        if (t.done) await reopenTask(t, ctx);
        else await complete(live(true).find((x) => x.t === t));
      } finally {
        finishing.delete(t.id);
        finish.disabled = false;
      }
    });
    const more = document.createElement('div');
    more.className = 'note-progress-fields';
    const p = meta(t);
    const active = p.route || (t.status === 'hold' ? 'hold' : 'active');
    const isPersonal = ctx.priv || ctx.cat?.priv;
    more.innerHTML = `<div class="note-meta">
      ${
        !t.done && on(4)
          ? `<label>분류<select class="note-route">${Object.entries(routes)
              .map(([k, v]) => opt(k, v, k === active))
              .join('')}</select></label>
        <label>다시 확인할 날<input type="date" class="note-review" value="${e(p.review)}"></label>`
          : ''
      }
      ${isPersonal ? `<label>개인 프로젝트<input class="note-project" value="${e(p.project)}"></label>` : ''}
      <label>다음 행동<input class="note-next" value="${e(p.next)}" placeholder="다음에 할 일"></label>
    </div><details class="task-history"></details>`;
    panel.querySelector('.qnote').after(more);
    for (const name of ['next', 'project']) {
      const field = more.querySelector('.note-' + name);
      if (field)
        field.oninput = () => {
          (t.plus ||= {})[name] = field.value;
          ctx.save();
        };
    }
    const route = more.querySelector('.note-route'),
      review = more.querySelector('.note-review');
    if (route) {
      const requiresDate = (v) => ['reply', 'snooze'].includes(v);
      route.onchange = async () => {
        const value = route.value;
        let date = review.value;
        if (requiresDate(value) && !date) {
          date = await askInput({
            title: '다시 확인할 날',
            desc: '확인 날짜를 선택해 주세요.',
            type: 'date',
            value: shift(curDate, 1),
          });
          if (!date || !taskStillLive(t)) {
            route.value = active;
            return;
          }
        }
        const status = value === 'active' ? 'wait' : 'hold';
        if (!beforeStatus(t, status)) {
          route.value = active;
          return;
        }
        Object.assign((t.plus ||= {}), { route: value, review: value === 'active' ? '' : date });
        t.status = status;
        ctx.save();
        ctx.rerender();
      };
      review.onchange = () => {
        if (requiresDate(route.value) && !review.value) {
          review.value = meta(t).review || '';
          return toast('다시 확인할 날짜를 골라 주세요.');
        }
        (t.plus ||= {}).review = review.value;
        ctx.save();
      };
    }
    const history = more.querySelector('.task-history');
    history.dataset.task = t.id;
    history.refresh = () => paintHistory(history, t, ctx);
    history.refresh();
  }

  function archive() {
    const box = $('deskArchive');
    box.hidden = !on(11);
    $('arcDoneBtn').classList.toggle('hidden', on(11));
    if (box.hidden) return;
    box.innerHTML = ['날짜별', '완료 업무', '지연', '휴식']
      .map((l, i) =>
        btn(
          'arc',
          l,
          '' + i,
          !arcDiary && i === (arcDone ? 1 : arcDelay ? 2 : arcRest ? 3 : 0) ? 'active' : '',
        ),
      )
      .join('');
  }
  $('deskArchive').onclick = (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const n = +b.dataset.val;
    arcDone = n === 1;
    arcDelay = n === 2;
    arcRest = n === 3;
    if (arcDiary) {
      armLock();
      arcDiary = false;
      $('arcLockBtn').classList.add('hidden');
    }
    searchQ = '';
    $('searchIn').value = '';
    refreshArchive();
  };
  function goalProgress(id, k) {
    const { mon, sun } = weekRange(k),
      a = K.date(mon),
      b = K.date(sun);
    const days = snapshot();
    for (const [year, yd] of Object.entries(yearCache))
      for (const [mm, md] of Object.entries(yd))
        for (const [dd, j] of Object.entries(md)) days[year + '-' + mm + '-' + dd] ??= j;
    const rows = K.entries(days, a, '9999-12-31');
    return K.weekly(rows, id, a, b);
  }
  let goalFetching = '';
  function goalLoad() {
    $('deskGoals').hidden = !on(8);
    if (goalScope !== 'week' || !owner) return;
    const k = goalKey,
      { mon, sun } = weekRange(k),
      a = K.date(mon),
      b = K.date(sun);
    const end = b < todayStr() ? (shift(b, 366) < todayStr() ? shift(b, 366) : todayStr()) : b;
    if (goalFetching === k || K.months(a, end).every((m) => cache[m] || failed.has(m))) return;
    goalFetching = k;
    span(a, end).then(() => {
      goalFetching = '';
      if (owner && goalScope === 'week' && goalKey === k) renderGoals();
    });
  }
  function beforeStatus(t, next) {
    if (!dayReady || t.done || next === 'done') return false;
    if (window.DiaryLinks?.has(t) && !t.gcalId) {
      toast('Google 일정 등록 후 상태를 바꿔 주세요');
      return false;
    }
    if (next !== 'doing' && timer?.key === key(t) && !pause('pause')) return false;
    if (t.plus) {
      t.plus.route = next === 'hold' ? 'hold' : 'active';
      t.plus.review = '';
    }
    return true;
  }
  function classify(r) {
    const box = $('deskKind');
    box.hidden = !on(2);
    if (box.hidden) return;
    $('deskKindInput').value = r.kind || '';
  }
  $('deskKindInput').onchange = (ev) => {
    if (!delayCtx) return;
    const r = ensureDelayRec();
    r.kind = ev.target.value;
    markDelayOwnerDirty();
    queueDelaySave();
  };
  function copyCategory(c) {
    if (!dayReady || dayOwner !== curDate || !day.cats.includes(c) || Pocket.busy) return;
    const source = curDate,
      user = owner;
    const category = {
      name: catNameOf(c).replace(/\s*\(완료\)$/, '') || '이름 없는 카테고리',
      origin: K.project(c),
      color: c.color || 0,
    };
    const items = taskOrder(c.tasks)
      .map(({ t }) => t)
      .filter(
        (t) =>
          t.text.trim() || t.note.trim() || meta(t).next?.trim() || K.activity(t).some((z) => z.note?.trim()),
      );
    if (!items.length) return toast('복사할 업무를 먼저 적어 주세요.');
    show(
      '오늘로 복사',
      `<form id="dx-category-copy" class="dx-stack">
        <div><strong>${e(category.name)}</strong>
        ${hint(source + ' → 오늘 ' + todayStr())}</div>
        <div class="dx-copy-select">
          <label class="dx-check"><input type="checkbox" id="dx-copy-all" checked>전체 선택</label>
          <span id="dx-copy-count" aria-live="polite"></span>
        </div>
        <div class="dx-copy-list">${items
          .map(
            (t, i) =>
              `<label class="dx-check"><input type="checkbox" name="task" value="${i}" checked>
          <span>${e(t.text.trim() || t.note.trim().slice(0, 60) || meta(t).next || '제목 없는 업무')}</span>
          <small>${e(t.done ? '완료' : statuses[t.status])}</small></label>`,
          )
          .join('')}</div>
        ${hint('업무명과 퀵메모, 다음 행동, 진척 내용만 복사해요. 일정과 구글 연결은 비우고 대기 상태로 시작합니다.')}
        <button type="submit" class="dx-btn strong">선택한 업무 복사</button>
      </form>`,
      'copyCategory',
    );
    const form = $('dx-category-copy'),
      all = $('dx-copy-all'),
      boxes = [...form.querySelectorAll('input[name=task]')],
      submit = form.querySelector('button[type=submit]');
    function update() {
      const count = boxes.filter((b) => b.checked).length;
      all.checked = count === items.length;
      all.indeterminate = count > 0 && !all.checked;
      $('dx-copy-count').textContent = count + ' / ' + items.length + '건 선택';
      submit.disabled = !count;
    }
    all.onchange = () => {
      for (const b of boxes) b.checked = all.checked;
    };
    form.onchange = update;
    update();
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!form.isConnected || submit.disabled || Pocket.busy) return;
      if (owner !== user || !dayReady || curDate !== source || !day.cats.includes(c)) {
        close();
        return toast('목록이 바뀌었어요. 다시 선택해 주세요.');
      }
      const chosen = boxes.filter((b) => b.checked).map((b) => items[+b.value]);
      if (!chosen.length || chosen.some((t) => !c.tasks.includes(t))) return;
      submit.disabled = true;
      const copies = chosen.map((t) => K.copyTaskContent(t, newTask(), uid8));
      close();
      try {
        await Pocket.copyToToday(category, copies, source);
      } catch {
        toast('복사 결과를 확인하지 못했어요. 오늘 목록을 확인해 주세요.');
      }
    };
  }
  function catTools(el, c) {
    if (c.priv) return;
    const container = el.querySelector('.cn-bar');
    if (!isDoneCat(c) && on(8)) {
      const b = document.createElement('button');
      b.className = 'mini-btn';
      b.textContent = '목표 연결';
      b.onclick = () => linkProject(c);
      container.appendChild(b);
    }
    if (!isDoneCat(c) && on(5)) {
      const b = document.createElement('button');
      b.className = 'mini-btn';
      b.textContent = '진행 현황';
      b.onclick = () => {
        if (personal()) {
          prefs.mode = 'work';
          calendar();
        }
        projectId = K.project(c);
        go('projects', true);
        section.scrollIntoView({ block: 'start' });
      };
      container.appendChild(b);
    }
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'mini-btn cn-copy';
    copy.title = '업무를 골라 오늘로 복사';
    copy.textContent = '복사';
    copy.onclick = () => copyCategory(c);
    container.appendChild(copy);
  }
  function locked() {
    if (view === 'trend' || view === 'review') {
      content.replaceChildren();
      draw();
    }
  }
  function changeDay() {
    if (timer && timer.date === curDate) pause('pause');
    if (detail) close();
  }
  function showList() {
    if (owner) go('list');
  }
  function back() {
    if (owner && view !== 'list' && !$('todayView').classList.contains('hidden')) {
      go('list');
      return true;
    }
    return false;
  }
  function addButton() {
    if (!dayReady) return true;
    if (!prefs.classic && view !== 'list') {
      add();
      return true;
    }
    return false;
  }
  function scheduleStatus() {
    if (owner) schedule();
  }
  window.addEventListener('storage', (ev) => {
    if (owner && ev.key === 'daily2:' + owner + ':running') {
      timer = get('running', null);
      tick();
      paintTaskTimers();
      schedule();
    }
  });
  setInterval(tick, 1000);
  window.Desk = {
    syncTabs,
    idleHome: () =>
      view === 'home' && !timer && !prefs.classic && !loading && modal.classList.contains('hidden'),
    prepareMore,
    show,
    original,
    refreshCalendar: () => calendar(true),
    stopFor: (t) => !timer || timer.key !== key(t) || pause('pause'),
    unavailable,
    modeChanged,
    peekLoad,
    activate,
    reset,
    on,
    patch,
    settings,
    planCarry,
    toolsFor,
    refreshHistory,
    catTools,
    follow,
    beforeStatus,
    archive,
    goalProgress,
    goalLoad,
    classify,
    schedule: scheduleStatus,
    locked,
    changeDay,
    showList,
    back,
    addButton,
    close,
    pause,
    go,
    live,
    complete,
    edit,
    start,
    span,
    draw,
    add,
    projects,
  };
  if (USER && dayReady) {
    activate();
    renderAll();
  }
})();
