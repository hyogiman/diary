const { JSDOM, VirtualConsole } = require('jsdom'),
  fs = require('node:fs'),
  assert = require('node:assert/strict');
const source = fs
  .readFileSync('diary.html', 'utf8')
  .replace(/<script src="([^"]+)"><\/script>/g, (_, p) =>
    p.startsWith('./diary-') ? '<script>' + fs.readFileSync(p.split('?')[0], 'utf8') + '</script>' : '',
  );
const wait = (n = 120) => new Promise((r) => setTimeout(r, n));
const errors = [],
  calls = [],
  vc = new VirtualConsole();
vc.on('jsdomError', (err) => {
  errors.push(err);
  console.error(err.stack, err.detail?.stack);
});
vc.on('error', (...m) => {
  errors.push(m);
  console.error(...m);
});
const data = {},
  auth = {},
  db = {
    ref(path) {
      return {
        get: async () => {
          calls.push('get ' + path);
          const v = /boxDays\/[^/]+$|taskDrawers\/(trash|saved)$|\/undo(?:Idx)?\/[^/]+$/.test(path)
            ? Object.fromEntries(
                Object.entries(data)
                  .filter(([k, x]) => k.startsWith(path + '/') && x)
                  .map(([k, x]) => [k.slice(path.length + 1), x]),
              )
            : data[path];
          return { exists: () => v != null, val: () => structuredClone(v ?? null) };
        },
        set: async (v) => {
          calls.push('set ' + path);
          if (path === fail) throw Error('offline');
          data[path] = JSON.parse(JSON.stringify(v));
        },
        remove: async () => {
          delete data[path];
        },
        on() {},
        off() {},
        child(k) {
          return db.ref(path + '/' + k);
        },
        update: async (batch) => {
          if (path === fail) throw Error('offline');
          for (const [p, v] of Object.entries(batch)) {
            if (v === null) delete data[path + '/' + p];
            else data[path + '/' + p] = JSON.parse(JSON.stringify(v));
          }
        },
        transaction: async (fn) => {
          const next = fn(structuredClone(data[path] ?? null));
          if (next === undefined) return { committed: false };
          data[path] = JSON.parse(JSON.stringify(next));
          return { committed: true, snapshot: { val: () => structuredClone(next) } };
        },
        push() {
          return db.ref(path + '/child');
        },
      };
    },
  };
let fail = '';
const dom = new JSDOM(source, {
  url: 'https://example.invalid/diary/diary.html',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
  beforeParse(w) {
    w.matchMedia = () => ({ matches: false });
    w.scrollTo = w.HTMLElement.prototype.scrollIntoView = () => {};
    w.fetch = async (url) => {
      if (!url.includes('/api/events?') && !url.includes('/api/holidays'))
        throw new Error('unexpected external request');
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ calendars: { work: { events: [] }, family: { events: [] } } }),
      };
    };
    w.firebase = {
      initializeApp() {},
      database: () => db,
      auth: () => ({
        onAuthStateChanged(cb) {
          auth.cb = cb;
        },
      }),
      storage: () => ({}),
    };
  },
});
const w = dom.window,
  d = w.document,
  run = (s) => w.eval(s),
  el = (id) => {
    const n = d.getElementById(id);
    assert(n, 'Missing ' + id);
    return n;
  },
  click = (s) => {
    let n = d.querySelector(s);
    assert(n, 'Missing ' + s);
    n.click();
  },
  text = () => el('deskMain').textContent;
function submit(id) {
  el(id).dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
}
async function view(v) {
  await w.Desk.go(v);
  assert(text().length || v === 'list', 'empty ' + v);
  console.log('OK', v);
}
(async () => {
  assert(w.Desk, 'module loaded');
  assert(auth.cb);
  const ds = run('todayStr()'),
    prior = run('DiaryCore.shift(todayStr(),-1)'),
    root = 'diaries/test/',
    path = root + ds.replaceAll('-', '/');
  const cat = {
    id: 'c',
    origin: 'c',
    name: '업무그룹',
    note: '참고',
    tasks: [
      { id: 't1', text: '검토', due: ds, status: 'wait', dur: 30 },
      { id: 't2', text: '초안', deadline: prior, status: 'wait', dur: 60 },
      { id: 't3', text: '다음 단계', plus: { deps: ['t2'] }, status: 'wait' },
    ],
  };
  const val = {
    cats: [cat],
    notes: [{ id: 'n1', body: '신청 내용', title: '회의1' }],
    mood: 4,
    cond: 3,
    diary: [{ t: 'text', v: 'HIDDEN' }],
  };
  data[root + 'settings/name'] = 'Test';
  data[path] = val;
  data[root + ds.slice(0, 4)] = { [ds.slice(5, 7)]: { [ds.slice(-2)]: val } };
  data[root + 'priv'] = [{ id: 'p1', text: 'PRIVATE', status: 'wait' }];
  data[root + 'goals'] = { week: { [run('weekKey(todayStr())')]: [{ id: 'g', text: '목표테스트' }] } };
  await auth.cb({ uid: 'test', getIdToken: async () => 'stub' });
  await wait();
  assert(!el('desk').hidden);
  assert(!text().includes('PRIVATE'));
  assert(text().includes('기한 초과'));
  assert(text().includes('검토'));
  const hidden = (id) => el(id).classList.contains('hidden') || el(id).hidden;
  const selected = (id) => assert.equal(d.querySelector('#deskBar [aria-current=page]')?.id, id);
  const more = (s) => {
    click('#moreBtn');
    assert(!hidden('moreMenu'));
    assert(!d.querySelector('#moreMenu ' + s).hidden);
    click('#moreMenu ' + s);
    assert(hidden('moreMenu'));
  };
  assert.deepEqual(
    [...d.querySelectorAll('#deskBar button')].map((b) => b.id),
    ['tabToday', 'tabList', 'moreBtn'],
  );
  assert.deepEqual(
    [...d.querySelectorAll('#topbar .icon-btn')].map((b) => b.id),
    ['diaryBtn', 'stickyBtn', 'memoBankBtn', 'noteTopBtn', 'openPocket', 'settingsBtn'],
  );
  selected('tabToday');
  click('#tabList');
  selected('tabList');
  assert.equal(el('desk').dataset.page, 'list');
  more('#tabGoal');
  assert(!hidden('goalView'));
  selected('moreBtn');
  more('#tabArchive');
  assert(!hidden('archiveView'));
  more('[data-val=queue]');
  assert(!hidden('todayView'));
  assert.equal(el('desk').dataset.page, 'queue');
  selected('moreBtn');
  click('#tabToday');
  selected('tabToday');
  more('#tabGoal');
  click('#goalPeek');
  assert(!hidden('goalPeekWrap'));
  click('#foldPeek');
  assert(hidden('goalPeekWrap'));
  click('#fabRest');
  assert(d.body.classList.contains('resting'));
  click('#fabRest');
  assert(!d.body.classList.contains('resting'));
  click('#schedOpen');
  assert(!hidden('schedDrawer'));
  click('#schedClose');
  await wait(310);
  assert(hidden('schedDrawer'));
  click('#settingsBtn');
  assert.equal(d.querySelectorAll('#settingsMenu details').length, 5);
  assert.equal(d.querySelectorAll('#settingsMenu details[open]').length, 1);
  click('#settingsMenu details:nth-child(3) summary');
  assert.equal(d.querySelectorAll('#settingsMenu details[open]').length, 2);
  el('setClose').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert(hidden('settingsMenu'));
  assert.equal(d.activeElement.id, 'settingsBtn');
  click('#settingsBtn');
  assert.equal(d.querySelectorAll('#settingsMenu details[open]').length, 1);
  click('#settingsMenu #deskSettings');
  assert(hidden('settingsMenu'));
  assert.equal(d.querySelectorAll('#dx-pref input[name=features]').length, 16);
  d.querySelector('#dx-pref input[value="5"]').checked = false;
  submit('dx-pref');
  click('#moreBtn');
  assert(d.querySelector('#moreMenu [data-val=projects]').hidden);
  run('closeOneOverlay()');
  assert(hidden('moreMenu'));
  click('#settingsBtn');
  click('#deskSettings');
  d.querySelector('#dx-pref input[value="5"]').checked = true;
  submit('dx-pref');
  more('[data-val=projects]');
  assert.equal(el('desk').dataset.page, 'projects');
  click('#tabToday');
  console.log('OK primary navigation, grouped menus, disabled features, closing and restoring focus');
  for (const v of ['queue', 'projects', 'find', 'brief', 'review', 'annual', 'handover', 'trend', 'home']) {
    await view(v);
    assert(!text().includes('HIDDEN'));
    assert(!text().includes('PRIVATE'));
  }
  assert.equal(w.Desk.live().length, 3);
  const row = (id) => w.Desk.live(true).find((x) => x.id === id);
  w.Desk.start(row('t3'));
  assert(el('deskTimer').textContent.includes('다음 단계'), 'legacy dependency must not block the timer');
  w.Desk.pause();
  w.Desk.start(row('t1'));
  assert(el('deskTimer').textContent.includes('검토'));
  await wait(10);
  w.Desk.start(row('t2'));
  await wait(10);
  w.Desk.pause();
  assert(row('t1').t.plus.log[0].ms > 0);
  assert.equal(row('t1').t.plus.log[0].type, 'switch');
  await w.Desk.edit(row('t2'));
  const finish2 = '#catList [data-tid="t2"] ';
  click(finish2 + '.note-finish');
  await wait();
  assert(d.querySelector(finish2 + '.status-chip').disabled);
  click(finish2 + '.status-chip');
  assert(row('t2').t.done);
  click(finish2 + '.note-finish');
  await wait();
  assert(!row('t2').t.done);
  click(finish2 + '.note-finish');
  await wait();
  assert(row('t2').t.done);
  w.Desk.start(row('t3'));
  assert(el('deskTimer').textContent.includes('다음 단계'));
  w.Desk.pause();
  await w.Desk.edit(row('t1'));
  const item1 = '#catList [data-tid="t1"] ';
  const task = row('t1').t;
  assert(!d.querySelector(item1 + '.dx-mini'));
  assert(!d.querySelector(item1 + '.dx-done'));
  assert(!d.querySelector('[name=deps]'));
  assert.equal(d.querySelector(item1 + '.task-play').title, '재개');
  assert(d.querySelector(item1 + '.task-right .ctl:last-child .del:last-child'));
  const input = (id, v, ev = 'input') => {
    el(id).value = v;
    el(id).dispatchEvent(new w.Event(ev, { bubbles: true }));
  };
  click(item1 + '.note-progress');
  input('deskKindInput', 'partial', 'change');
  input('delayDetail', '중간 작업');
  input('delayDurIn', '10');
  click('#delayExtra');
  click('#delayClose');
  await wait();
  assert(!task.done);
  assert(w.DiaryCore.activity(task).some((x) => x.note === '중간 작업'));
  assert.equal(w.DiaryCore.logs([row('t1')], ds, ds).minutes, 10);
  assert.equal(d.querySelectorAll(item1 + '.remove-record').length, 2);
  click(item1 + '.remove-record');
  run('finishChoice(false)');
  await wait();
  assert.equal(task.plus.log.length, 1);
  assert.equal(task.delayHistory.length, 1);
  click(item1 + '.remove-record');
  run('finishChoice(true)');
  await wait();
  assert.equal(task.plus.log.length, 1);
  assert.equal(task.delayHistory.length, 0);
  click(item1 + '.remove-record');
  run('finishChoice(true)');
  await wait();
  assert.equal(task.plus.log.length, 0);
  assert.equal(task.delayHistory.length, 0);
  assert.equal(w.DiaryCore.logs([row('t1')], ds, ds).minutes, 0);
  click(item1 + '.task-play');
  assert.equal(d.querySelector(item1 + '.task-play').title, '일시정지');
  await wait(20);
  click(item1 + '.note-timer');
  assert.equal(d.querySelector(item1 + '.task-play').title, '재개');
  click(item1 + '.note-progress');
  input('deskKindInput', 'progress', 'change');
  input('delayDetail', '두 번째 작업');
  click('#delayDoing');
  assert(!task.done);
  console.log('OK inline timer, progress, cancel and individual log deletion');
  assert.equal(run('validDelays(day.cats[0].tasks[0]).length'), 0);
  await view('list');
  click('#bigNotes .bignote .bn-body + .ap-head .bn-t, #bigNotes .bignote .bn-t');
  const newItem = [...d.querySelectorAll('#bigNotes button')].find((n) =>
    n.textContent.includes('후속 업무'),
  );
  assert(newItem.closest('.bn-foot'));
  assert(d.querySelector('.bn-tools [data-cmd=bold]'));
  newItem.click();
  el('dx-name').value = '후속';
  el('dx-cat').value = 'c';
  submit('dx-new');
  assert(row('t3'));
  assert(w.Desk.live().find((r) => r.t.text === '후속').t.plus.meeting.id === 'n1');
  await view('projects');
  click('[data-act="linkGoal"]');
  el('dx-week').value = 'g';
  click('[data-act="setGoal"]');
  assert.equal(row('t1').t.goal, 'g');
  run("switchTab('goal');goalScope='week';goalKey=weekKey(curDate);renderGoals()");
  await wait();
  assert(el('goalList').textContent.includes('연결된 업무'));
  el('deskGoals').click();
  el('dx-g0').value = 'archive';
  submit('dx-goals');
  assert(!el('goalList').textContent.includes('연결된 업무'));
  run("switchTab('archive')");
  await wait();
  click('#deskArchive [data-val="1"]');
  await wait();
  assert(el('dayList').textContent.includes('초안'));
  run("switchTab('today')");
  await view('home');
  click('#moreBtn');
  click('#moreMenu [data-act=mode]');
  await wait();
  assert(text().includes('PRIVATE'));
  const daily = run('priv[0]');
  Object.assign(daily, {
    status: 'doing',
    note: '나의 퀵메모',
    plus: {
      review: ds,
      next: '나의 다음 행동',
      log: [{ type: 'progress', note: '진척 원문', date: prior, id: 'log-1' }],
    },
  });
  w.Desk.draw();
  click('#deskMain .dx-title');
  assert(!d.querySelector('#deskMain .dx-hero').textContent.includes('나의 다음 행동'));
  assert(!text().includes('우선 처리'));
  assert.equal(text().split('나의 다음 행동').length, 2);
  assert(d.querySelector('.dx-selected').textContent.includes('나의 퀵메모'));
  assert(!d.querySelector('.dx-selected').textContent.includes('진척 원문'));
  assert.equal(daily.plus.log[0].note, '진척 원문');
  console.log('OK next action and memo shown once, history preserved in task only');

  assert.equal(el('tabToday').textContent, '오늘의 생활');
  click('#moreBtn');
  assert(d.querySelector('#moreMenu [data-val=annual]').hidden);
  assert(d.querySelector('#moreMenu [data-act=urgent]').hidden);
  click('#moreClose');
  click('#deskMain [data-act=add]');
  el('dx-name').value = '개인2';
  el('dx-project').value = '취미';
  submit('dx-new');
  assert(w.Desk.live().some((x) => x.t.text === '개인2'));
  click('#moreBtn');
  click('#moreMenu [data-act=mode]');
  await wait();
  w.Desk.settings();
  el('dx-classic').checked = true;
  submit('dx-pref');
  assert(el('desk').hidden);
  assert(hidden('tabToday'));
  selected('tabList');
  click('#moreBtn');
  assert(hidden('switchMode'));
  assert(d.querySelector('#moreMenu [data-val=queue]').hidden);
  assert(!hidden('tabArchive'));
  click('#moreClose');
  click('#settingsBtn');
  click('#deskSettings');
  el('dx-classic').checked = false;
  submit('dx-pref');
  assert(!el('desk').hidden);
  await run('flushSave()');
  assert(w.DiaryCore.activity(data[path].cats[0].tasks[0]).length >= 2);
  await run('loadDay(curDate)');
  assert(w.DiaryCore.activity(row('t1').t).length >= 2);
  const prev = {
    date: prior,
    label: '전날',
    data: {
      cats: [
        {
          id: 'ep',
          origin: 'c',
          name: '업무그룹',
          tasks: [
            { id: 'other', text: '검토', done: false },
            { id: 'new', origin: 't1', text: '다른 이름', done: false },
          ],
        },
      ],
    },
  };
  w.prev = prev;
  run("findPrevWorkDay=async()=>prev;leaveMode={start:'2020-01-01',end:'2020-01-10',restored:false}");
  fail = path;
  el('carryBtn').click();
  await wait();
  el('dx-r0').value = 'reply';
  el('dx-d0').value = ds;
  submit('dx-carry');
  await wait();
  assert(!run('leaveMode.restored'));
  assert(row('other'));
  assert.equal(row('other').t.plus.route, 'reply');
  assert.equal(w.Desk.live().filter((x) => x.id === 't1').length, 1);
  fail = '';
  await run('markDirty();saveNowConfirmed()');
  el('carryBtn').click();
  await wait();
  submit('dx-carry');
  await wait();
  assert(run('leaveMode.restored'));
  run('diaryUnlocked=true');
  await view('trend');
  assert(text().includes('컨디션별'));
  run('lockDiaryNow()');
  await wait();
  assert(!text().includes('컨디션별'));
  // Synthetic Calendar server. Every action below is confined to the in-memory fixture.
  await view('list');
  run("askConfirm=async()=>true; askChoice=async()=> 'keep';");
  const events = new Map(),
    posts = [],
    changes = [];
  let mode = 'ok';
  w.fetch = async (url, opts = {}) => {
    assert(url.includes('/api/events'), 'No outside requests');
    const u = new URL(url),
      id = u.pathname.split('/events/')[1],
      method = opts.method || 'GET';
    const reply = (json, status = 200) => ({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => 'application/json' },
      json: async () => json,
    });
    const calendar = u.searchParams.get('calendar');
    if (method === 'GET' && id) {
      if (mode === 'fail') return reply({ error: 'denied' }, 403);
      if (mode === 'empty') return reply({});
      if (mode === 'gone') return reply({ error: 'gone' }, 410);
      if (!events.has(id)) return reply({ error: 'not found' }, 404);
      return reply({ event: events.get(id), calendar });
    }
    if (method === 'GET')
      return reply({ calendars: { work: { events: [...events.values()] }, family: { events: [] } } });
    if (method === 'DELETE') {
      events.delete(id);
      return reply({ ok: true });
    }
    const body = JSON.parse(opts.body);
    const e = {
      id: id || body.id,
      title: body.summary,
      start: body.start.dateTime || body.start.date,
      end: body.end.dateTime || body.end.date,
      allDay: !!body.start.date,
    };
    events.set(e.id, e);
    if (method === 'POST') {
      posts.push(e);
      if (mode === 'lost') throw Error('response lost');
    } else changes.push(e);
    await wait(10);
    return reply({ event: e, calendar });
  };
  w.TextEncoder = TextEncoder;
  Object.defineProperty(w.crypto, 'subtle', { value: require('node:crypto').webcrypto.subtle });
  const addFixture = (box, id) =>
    run(
      "(()=>{const t=Object.assign(newTask(),{id:'" +
        id +
        "',text:'" +
        id +
        "',time:'12:15',timeDay:curDate,due:curDate,deadline:DiaryCore.shift(curDate,2),place:'desk',note:'memo',dur:45,alarm:30,files:[{name:'sample.txt'}]});" +
        box +
        '.push(t);return t})()',
    );
  const t = addFixture('priv', 'pp');
  await Promise.all([w.openCalendar(t, null), w.openCalendar(t, null)]);
  assert.equal(posts.length, 1, el('toast').textContent);
  assert.equal(data[root + 'priv'].find((t) => t.id === 'pp').gcalId, t.gcalId);
  assert.match(t.gcalId, /^[0-9a-v]{5,1024}$/);
  t.text = 'changed';
  assert(await w.openCalendar(t, null));
  assert.equal(changes.length, 1);
  const gid = t.gcalId;
  await w.Desk.edit(row('pp'));
  const cycleStatus = (selector) => {
    for (const state of ['doing', 'hold', 'wait', 'doing', 'hold', 'wait']) {
      click(selector + ' [data-tid="pp"] .status-chip');
      assert.equal(t.status, state);
      assert.equal(t.done, false);
      assert(!t.completedAt);
      assert.equal(t.gcalId, gid);
    }
  };
  cycleStatus('#privList');
  click('#prioBtn');
  cycleStatus('#prioList');
  assert(d.querySelector('#prioList [data-tid="pp"] .task-play'));
  assert(d.querySelector('#prioList [data-tid="pp"] .pr-ctl .del:last-child'));
  click('#prioBtn');
  await run('flushSave()');
  assert.equal(changes.length, 1);
  assert.equal(posts.length, 1);
  console.log('OK two full status cycles on a linked task in both views, no Calendar writes');
  for (mode of ['fail', 'empty']) {
    await w.DiaryLinks.check(true);
    assert.equal(t.gcalId, gid);
    assert.equal(t.time, '12:15');
  }
  mode = 'ok';
  const event = events.get(gid);
  event.start = ds + 'T13:30:00';
  event.end = ds + 'T14:15:00';
  await w.DiaryLinks.check(true);
  assert.equal(t.time, '13:30');
  events.delete(gid);
  await w.DiaryLinks.check(true);
  assert.equal(t.gcalId, '');
  assert.equal(t.due, '');
  assert.equal(t.time, '');
  assert(t.deadline && t.place && t.note && t.files.length);
  assert.equal(data[root + 'priv'].find((t) => t.id === 'pp').gcalId, '');
  const ib = addFixture('inbox', 'ib');
  mode = 'lost';
  assert.equal(await w.openCalendar(ib, null), false);
  assert(!ib.gcalId);
  mode = 'ok';
  await w.openCalendar(ib, null);
  assert(ib.gcalId);
  assert.equal(posts.length, 2);
  assert.equal(data[root + 'inbox'][0].gcalId, ib.gcalId);
  const ghost = ib.gcalId;
  mode = 'gone';
  await w.DiaryLinks.check(true);
  assert(!ib.gcalId);
  mode = 'ok';
  events.delete(ghost);
  console.log(
    'OK event ID checks, simultaneous clicks, PATCH, 403/404/410, moved events, lost response and both boxes',
  );
  const example = addFixture('day.cats[0].tasks', 'drawer');
  example.plus = { next: 'next', log: [{ id: 'abc', ms: 2000 }], review: ds };
  example.goal = 'test';
  run('markDirty()');
  await run('saveNowConfirmed()');
  const tray = (k) =>
    Object.entries(data).filter(([path, v]) => path.startsWith(root + 'taskDrawers/' + k + '/') && v);
  fail = 'diaries/test';
  assert.equal(await w.Pocket.move([example], 'saved'), false);
  assert(row('drawer'));
  fail = '';
  assert.equal(await w.Pocket.move([example], 'saved'), true, el('toast').textContent);
  assert(!row('drawer'));
  const [storePath, entry] = tray('saved')[0];
  assert(entry.task.files.length && entry.task.deadline);
  await w.Pocket.open('saved');
  assert(el('pocketRows').textContent.includes('drawer'));
  assert(!d.querySelector('#pocketRows input[type=date]'));
  await run('loadDay(DiaryCore.shift(todayStr(),1))');
  await w.Pocket.open('saved');
  await w.Pocket.restore('saved', storePath.split('/').at(-1));
  assert.equal(run('curDate'), ds);
  assert(row('drawer'), el('toast').textContent);
  const item = row('drawer').t;
  assert.equal(item.due, ds);
  assert.equal(item.timeDay, ds);
  assert.equal(item.deadline, '');
  assert.equal(item.time, '12:15');
  assert.equal(item.files[0].name, 'sample.txt');
  assert.equal(item.place, 'desk');
  assert.equal(item.plus.log[0].ms, 2000);
  assert.equal(item.plus.next, 'next');
  assert.equal(item.goal, 'test');
  assert.equal(item.alarm, 30);
  assert.equal(item.dur, 45);
  assert.equal(item.plus.review, '');
  assert.equal(tray('saved').length, 0);
  assert(await w.Pocket.move([item], 'trash'), el('toast').textContent);
  assert(!row('drawer'));
  let [trashPath, deleted] = tray('trash')[0];
  assert(!w.Pocket.expired(deleted, deleted.at + 30 * 86400000 - 1));
  assert(w.Pocket.expired(deleted, deleted.at + 30 * 86400000));
  await w.Pocket.open('trash');
  const blankId = 'deleteOne';
  const blankPath = root + 'taskDrawers/trash/' + blankId;
  data[blankPath] = {
    ...structuredClone(deleted),
    task: { id: 'blank', text: '', gcalId: 'keep' },
    at: Date.now(),
  };
  await w.Pocket.open('trash');
  const purge = '[data-pid="deleteOne"] [data-pocket=purge]';
  run('askConfirm=async()=>false');
  click(purge);
  await wait();
  assert(data[blankPath]);
  run('askConfirm=async()=>true');
  data[blankPath].claim = { at: Date.now(), token: 'restore' };
  click(purge);
  await wait();
  assert(data[blankPath]);
  delete data[blankPath].claim;
  const requestsBefore = changes.length;
  click(purge);
  await wait();
  assert(!data[blankPath]);
  assert.equal(changes.length, requestsBefore);
  assert(!d.querySelector(purge));
  assert.equal(tray('trash').length, 1);
  assert(data[trashPath]);
  await w.Pocket.restore('trash', trashPath.split('/').at(-1));
  assert(row('drawer'));
  assert.equal(tray('trash').length, 0);
  assert(await w.Pocket.move([row('pp').t], 'trash'), el('toast').textContent);
  assert(!row('pp'));
  const expired = tray('trash')[0];
  expired[1].at -= 31 * 86400000;
  await w.Pocket.sweep();
  assert.equal(tray('trash').length, 0);
  assert(await w.Pocket.move([row('ib').t], 'saved'), el('toast').textContent);
  assert(!row('ib'));
  assert.equal(tray('saved').length, 1);
  const activeCat = row('drawer').c,
    countBeforeDelete = activeCat.tasks.length;
  assert(await w.Pocket.move(activeCat.tasks, 'trash', activeCat), el('toast').textContent);
  assert(!row('drawer'));
  assert.equal(tray('trash').length, countBeforeDelete);
  assert.equal(posts.length, 2);
  const duplicate = addFixture('inbox', 'same');
  const payload = w.calBody(duplicate, null);
  const old = { id: 'old', start: payload.start.dateTime, end: payload.end.dateTime, title: payload.summary };
  events.set('old', old);
  events.set('old2', { ...old, id: 'old2' });
  assert.equal(await w.openCalendar(duplicate, null), false);
  events.delete('old2');
  assert(await w.openCalendar(duplicate, null));
  assert.equal(duplicate.gcalId, 'old');
  assert.equal(posts.length, 2);
  duplicate.time = '16:00';
  run('markInbox()');
  await w.DiaryLinks.check(true);
  assert.equal(duplicate.time, '16:00');
  run("askChoice=async()=> 'remove'");
  assert(await w.Pocket.move([duplicate], 'trash'), el('toast').textContent);
  assert(!events.has('old'));
  assert(!row('same'));
  assert.equal(tray('trash').find(([, v]) => v.task.id === 'same')[1].task.gcalId, '');
  const checkTask = addFixture('inbox', 'finish-check');
  assert(await w.openCalendar(checkTask, null));
  const before = changes.length,
    registered = posts.length,
    eid = checkTask.gcalId;
  for (const [selector, done] of [
    ['#inboxList', true],
    ['#catList', false],
  ]) {
    const current = row('finish-check');
    await w.Desk.edit(current);
    click(selector + ' [data-tid="' + current.t.id + '"] .note-finish');
    await wait(150);
    await run('flushSave()');
    assert.equal(row('finish-check').t.done, done);
    assert.equal(changes.length, before + (done ? 1 : 2));
    assert.equal(changes.at(-1).id, eid);
    assert.equal(posts.length, registered);
  }
  assert.notEqual(changes.at(-1).title, changes.at(-2).title);
  assert.equal(changes.at(-1).title, posts.at(-1).title);
  console.log('OK explicit note completion and undo patch the same Calendar event once each');
  console.log('OK matching event confirmation, multiple matches, local edit and linked deletion');
  console.log(
    'OK rollback on rejected write, move and restore across dates, details, 30-day expiry, bulk deletion',
  );
  w.Desk.settings();
  click('#dx-mode');
  click('[data-p=o2]');
  assert.equal(el('dx-mode').value, 'work');
  click('#deskClose');
  click('#datePick');
  click('[data-p=months]');
  click('[data-p="year+"]');
  click('[data-p=m1]');
  click('[data-p=close]');
  assert.equal(run('curDate'), ds);
  console.log('OK date and select controls');

  // Selected project period, including the two endpoints and excluding old carried entries.
  const sampleMonth = root + '2024/02';
  data[sampleMonth] = Object.fromEntries(
    ['12', '13', '14', '15'].map((dd) => [
      dd,
      {
        cats: [
          {
            id: 'old-' + dd,
            origin: 'project-A',
            name: '과거 프로젝트',
            tasks: [
              {
                id: 'old-task-' + dd,
                text: '범위 확인 ' + dd,
                plus: { log: [{ id: 'ref', date: '2024-01-01', note: '기간 밖 기록' }] },
              },
            ],
          },
        ],
      },
    ]),
  );
  await view('projects');
  const periodText = () => d.querySelector('.project-period b').textContent;
  assert.equal(periodText(), w.DiaryCore.period(ds, 'month').join(' – '));
  click('.project-period');
  click('[data-scope=week]');
  assert.equal(el('dx-projectFrom').value, w.DiaryCore.period(ds, 'week')[0]);
  input('dx-projectFrom', '2024-02-13');
  input('dx-projectTo', '2024-02-12');
  submit('dx-project-period');
  assert(!el('dx-period-error').hidden);
  input('dx-projectTo', '2024-02-14');
  submit('dx-project-period');
  await wait();
  assert.equal(periodText(), '2024-02-13 – 2024-02-14');
  assert(text().includes('범위 확인 13') && text().includes('범위 확인 14'));
  assert(
    !text().includes('범위 확인 12') && !text().includes('범위 확인 15') && !text().includes('기간 밖 기록'),
  );
  click('.project-nav [data-act=prev]');
  await wait();
  assert.equal(periodText(), '2024-02-11 – 2024-02-12');
  click('.project-nav [data-act=next]');
  await wait();
  click('[data-act=project]');
  await wait();
  assert.equal(periodText(), '2024-02-13 – 2024-02-14');
  await view('home');
  await view('projects');
  assert.equal(periodText(), '2024-02-13 – 2024-02-14');
  console.log('OK project window, boundary filtering, period navigation and preference');

  await run('flushSave()');
  const oldPath = root + prior.replaceAll('-', '/');
  const oldDay = {
    cats: [
      {
        id: 'cat-before',
        origin: 'template',
        name: '복사 테스트',
        note: '카테고리 원본',
        weekGoal: 'oldGoal',
        color: 3,
        tasks: [
          {
            id: 'oldA',
            text: '완료 업무',
            note: '퀵메모',
            done: true,
            status: 'done',
            completedAt: 123,
            doneAt: prior,
            due: prior,
            timeDay: prior,
            time: '08:15',
            dur: 120,
            alarm: 60,
            goal: 'oldGoal',
            deadline: prior,
            gcalId: 'only-existing',
            gcalSig: 'before',
            gcalCalendar: 'work',
            files: [{ name: 'no' }],
            plus: {
              route: 'closed',
              review: ds,
              next: '다음 행동',
              calAttempt: 'retry',
              meeting: { id: 'meeting' },
            },
            delayHistory: [
              { id: 'r1', date: prior, kind: 'progress', actualDuration: 40, reasonDetail: '진척 내용' },
            ],
          },
          { id: 'oldB', text: '미완료 업무', note: '나중에 선택', status: 'doing' },
          { id: 'blank', text: '' },
        ],
      },
    ],
  };
  data[oldPath] = structuredClone(oldDay);
  const beforeCopies = structuredClone(data[path]),
    calendarCounts = [posts.length, changes.length];
  const sourceList = async () => {
    await run('loadDay(DiaryCore.shift(todayStr(),-1))');
    await w.Desk.go('list');
    click('#catList .cat-note-btn');
    assert.equal(d.querySelector('#catList .cn-bar button:last-child').textContent, '복사');
    click('#catList .cn-copy');
    assert.equal(d.querySelectorAll('#dx-category-copy [name=task]:checked').length, 2);
  };
  await sourceList();
  click('#deskClose');
  assert.equal(run('curDate'), prior);
  assert.deepEqual(data[path], beforeCopies);
  click('#catList .cn-copy');
  click('#dx-copy-all');
  assert(d.querySelector('#dx-category-copy button[type=submit]').disabled);
  click('#dx-category-copy input[value="0"]');
  assert(el('dx-copy-all').indeterminate);
  submit('dx-category-copy');
  await wait(350);
  assert.equal(run('curDate'), ds);
  assert.equal(el('desk').dataset.page, 'list', el('toast').textContent);
  const copiedCat = () => data[path].cats.find((c) => c.origin === 'template');
  assert(copiedCat(), el('toast').textContent);
  assert.equal(copiedCat().name, '복사 테스트');
  assert.equal(copiedCat().color, 3);
  assert(!copiedCat().weekGoal && !copiedCat().note);
  assert.equal(copiedCat().tasks.length, 1);
  const copied = copiedCat().tasks[0];
  assert.equal(copied.note, '퀵메모');
  assert.equal(copied.plus.next, '다음 행동');
  assert.equal(copied.plus.log[0].note, '진척 내용');
  assert.equal(copied.status, 'wait');
  assert(copied.id !== 'oldA');
  for (const k of [
    'done',
    'doneAt',
    'completedAt',
    'origin',
    'gcalId',
    'gcalCalendar',
    'gcalSig',
    'deadline',
    'timeDay',
    'due',
    'time',
    'goal',
  ])
    assert(!copied[k], k);
  assert(!copied.plus.review && !copied.plus.meeting && !copied.plus.calAttempt && !copied.plus.route);
  assert(!copied.files.length && !copied.delayHistory.length);
  assert.equal(copied.dur, 60);
  assert.equal(copied.alarm, 10);
  await w.Desk.edit(row(copied.id));
  assert(d.querySelector('[data-tid="' + copied.id + '"] .task-history').textContent.includes('진척 내용'));
  assert.equal(w.DiaryCore.logs([row(copied.id)], ds, ds).minutes, 0);
  await sourceList();
  submit('dx-category-copy');
  await wait(350);
  assert.equal(copiedCat().tasks.length, 2);
  assert.equal(copiedCat().tasks[1].text, '미완료 업무');
  assert.equal(copiedCat().tasks[1].status, 'wait');
  assert.equal(data[path].cats.filter((c) => c.origin === 'template').length, 1);
  assert.deepEqual(data[oldPath], oldDay);
  assert.deepEqual([posts.length, changes.length], calendarCounts);
  assert.deepEqual(data[path].cats.slice(0, -1), beforeCopies.cats);
  w.carryFromWorkDay({ data: w.normalize(oldDay) }, { moved: 0, skipped: 0, carriedNotes: 0 });
  assert.equal(w.Desk.live(true).filter((x) => x.c?.origin === 'template').length, 2);
  const progressBtn = [...d.querySelectorAll('[data-cid="' + copiedCat().id + '"] .cn-bar button')].find(
    (b) => b.textContent === '진행 현황',
  );
  progressBtn.click();
  await wait();
  assert.equal(periodText(), w.DiaryCore.period(ds, 'month').join(' – '));
  assert(text().includes('복사 테스트'));
  console.log('OK selective copy to today, independent progress, original, merge and carry deduplication');
  // In-memory day and local version store. No contact with user accounts.
  Object.assign(w, {
    indexedDB: require('fake-indexeddb').indexedDB,
    IDBKeyRange: require('fake-indexeddb').IDBKeyRange,
  });
  const originalDay = {
    updatedAt: 1234,
    note: '기록 전',
    memo: '이전 메모',
    dnote: '비공개 일기 메모',
    diary: [{ t: 'text', v: '일기 원본' }],
    cond: 4,
    mood: 3,
    cats: [
      {
        id: 'original',
        name: '테스트',
        note: '카테고리 원본',
        tasks: [
          {
            id: 'gone-task',
            text: '되살릴 업무',
            note: '삭제 전 퀵메모',
            status: 'doing',
            due: ds,
            time: '08:00',
            timeDay: ds,
            deadline: ds,
            files: [{ id: 'f', name: 'test-file' }],
            plus: { next: '다음 행동', log: [{ id: 'log', type: 'progress', date: ds, note: '진척 1' }] },
          },
        ],
      },
    ],
    notes: [{ id: 'meeting', title: '회의 제목', body: '회의 원문' }],
    rests: [{ s: Date.now() - 60000, e: Date.now() }],
    prioOrder: ['gone-task'],
  };
  data[path] = structuredClone(originalDay);
  await run('loadDay(curDate)');
  await view('list');
  const snapshots = (date) =>
    Object.entries(data)
      .filter(([k, v]) => v && k.startsWith(root + 'undo/' + date + '/'))
      .map(([, v]) => v);
  const openUndo = async () => {
    click('#undoBtn');
    await wait(90);
    assert(!hidden('undoModal'));
  };
  async function restoreFirst() {
    click('#undoList details[open] .undo-prev button');
    await wait(250);
    assert(hidden('undoModal'), el('toast').textContent);
  }
  run('askConfirm=async()=>true');
  const taskToDelete = row('gone-task').t;
  const counts = [posts.length, changes.length];
  assert(await w.Pocket.move([taskToDelete], 'trash'));
  assert(!row('gone-task'));
  assert(
    snapshots(ds).some(
      (r) => r.why === '업무 삭제 직전' && r.data?.cats?.[0]?.tasks?.[0]?.note === '삭제 전 퀵메모',
    ),
  );
  await openUndo();
  assert(el('undoList').textContent.includes('삭제 전 퀵메모'));
  assert(el('undoList').textContent.includes('진척 1'));
  assert(!el('undoList').textContent.includes('일기 원본'));
  run('askConfirm=async()=>false');
  click('#undoList details[open] .undo-prev button');
  await wait(60);
  assert(!hidden('undoModal') && !row('gone-task'));
  run('askConfirm=async()=>true');
  fail = root.slice(0, -1);
  click('#undoList details[open] .undo-prev button');
  await wait(80);
  assert(!row('gone-task') && !hidden('undoModal'));
  fail = '';
  await restoreFirst();
  assert.equal(el('desk').dataset.page, 'list');
  assert.equal(row('gone-task').t.note, '삭제 전 퀵메모');
  assert(data[path].updatedAt > originalDay.updatedAt);
  assert.equal(w.undoSignature(data[path]), w.undoSignature(originalDay));
  await run('loadDay(curDate)');
  assert.equal(row('gone-task').t.files[0].name, 'test-file');
  const carrySource = { date: ds, data: w.normalize(data[path]) };
  await w.Pocket.omit([carrySource]);
  assert.equal(carrySource.data.cats[0].tasks.length, 1);
  assert.deepEqual([posts.length, changes.length], counts);
  await openUndo();
  assert(d.querySelector('#undoList details[open] strong').textContent.includes('되돌리기 직전'));
  await restoreFirst();
  assert(!row('gone-task'));
  await openUndo();
  await restoreFirst();
  assert(row('gone-task'));
  console.log('OK deleted task, cancel, backup failure, exact date restore, reload, carry and redo');
  await w.Desk.edit(row('gone-task'));
  const qm = d.querySelector('#catList .qnote');
  qm.value = '새로 입력한 메모';
  qm.dispatchEvent(new w.Event('input', { bubbles: true }));
  await openUndo();
  assert(el('undoList').textContent.includes('삭제 전 퀵메모'));
  assert.equal(data[path].cats[0].tasks[0].note, '새로 입력한 메모');
  await restoreFirst();
  assert.equal(row('gone-task').t.note, '삭제 전 퀵메모');
  const catToDelete = row('gone-task').c;
  assert(await w.Pocket.move(catToDelete.tasks, 'trash', catToDelete));
  await openUndo();
  assert(el('undoList').textContent.includes('카테고리 삭제 직전'));
  await restoreFirst();
  assert.equal(row('gone-task').c.note, '카테고리 원본');
  assert(await w.Pocket.move([row('gone-task').t], 'trash', null, true));
  assert(!data[path]);
  await openUndo();
  assert(el('undoList').textContent.includes('전체 삭제 직전'));
  await restoreFirst();
  assert.equal(w.undoSignature(data[path]), w.undoSignature(originalDay));
  assert.equal(el('memoText').value, '이전 메모');
  await openUndo();
  assert(d.querySelector('#undoList details[open] .undo-prev button').textContent.includes('빈 상태'));
  await restoreFirst();
  assert(!data[path]);
  await openUndo();
  await restoreFirst();
  assert.equal(w.undoSignature(data[path]), w.undoSignature(originalDay));
  console.log('OK quick memo edits, category and full deletion, empty snapshot and second restore');
  const another = run('DiaryCore.shift(todayStr(),-3)');
  const anotherPath = root + another.replaceAll('-', '/');
  const saved = { note: '과거 일지', memo: '다른 날짜 메모', updatedAt: 31 };
  data[root + 'undo/' + another + '/123456789'] = { why: '이전 기록', data: saved };
  const untouched = structuredClone(data[path]);
  await openUndo();
  click('#undoPrev');
  click('#undoPrev');
  click('#undoPrev');
  await wait();
  assert(el('undoList').textContent.includes('다른 날짜 메모'));
  await restoreFirst();
  assert.equal(run('curDate'), another);
  assert.equal(data[anotherPath].memo, saved.memo);
  assert.deepEqual(data[path], untouched);
  assert.equal(el('memoText').value, saved.memo);
  console.log('OK rapid date changes and correct destination for a legacy snapshot');
  const conflict = structuredClone(data[anotherPath]);
  data[anotherPath] = { ...conflict, updatedAt: conflict.updatedAt + 1, memo: '동시 수정' };
  assert.equal(await w.replaceDayIfUnchanged(db.ref(anotherPath), conflict, originalDay, () => true), false);
  assert.equal(data[anotherPath].memo, '동시 수정');
  assert(w.sameUndoValue({ note: 'a', memo: 'b' }, { memo: 'b', note: 'a' }));
  await run('loadDay(todayStr())');
  await openUndo();
  click('#undoTrash');
  await wait();
  assert(el('pocketRows').textContent.includes('되살릴 업무'));
  assert(!hidden('deskModal'));
  click('#deskClose');
  const hist = await w.getLocalVers(ds);
  assert(hist.some((x) => x.data?.cats?.[0]?.tasks?.[0]?.note === '삭제 전 퀵메모'));
  assert(w.thinHist(hist, Date.now() + 31 * 86400000).length === 0);
  console.log('OK concurrent write guard, date-filtered trash and local version retention');
  const now = Date.now();
  const rows = Array.from({ length: 34 }, (_, i) => ({
    ts: now - i * 2000,
    data: { memo: '수정 ' + i },
    why: i === 33 ? '업무 삭제 직전' : i % 2 ? '자동 저장' : '내용 삭제·수정 직전',
  }));
  const todayRows = w.thinHist(rows, now, ds);
  assert.equal(todayRows.length, 20);
  assert(todayRows.some((v) => v.why === '업무 삭제 직전'));
  assert.equal(w.thinHist(rows, now + 86400000, ds).length, 0);
  assert(w.thinHist(rows, now, prior).length <= 4);
  const reasons = Object.fromEntries(rows.map((r) => [r.ts, r.why]));
  const keep = w.thinUndoKeys(
    rows.map((r) => r.ts),
    reasons,
    prior,
  );
  assert.equal(keep.length, 4);
  assert(keep.includes(rows[33].ts));
  assert.equal(
    w.thinUndoKeys(
      rows.map((r) => r.ts),
      reasons,
      ds,
    ).length,
    11,
  );
  assert.equal(w.thinUndoKeys([now - 31 * 86400000], {}, prior).length, 0);
  const limited = w.boundedHist(rows, 300);
  assert.equal(limited.bytes, Buffer.byteLength(JSON.stringify(limited.records)));
  assert(limited.bytes <= 300 && limited.records.length > 0);
  await w.idbSet('hist:test:' + prior, rows);
  await w.idbSet('hist:other:' + prior, rows);
  await w.idbSet('draft:test:' + prior, rows);
  await w.sweepLocalVers();
  assert.equal((await w.idbGet('hist:test:' + prior)).length, 4);
  assert.equal((await w.idbGet('hist:other:' + prior)).length, 34);
  assert.equal((await w.idbGet('draft:test:' + prior)).length, 34);
  data[root + 'undoIdx'] = { [prior]: reasons, goals: reasons };
  data[root + 'undo/' + prior + '/' + rows[30].ts] = { data: { memo: '정리 대상' } };
  data[root + 'undo/goals/' + rows[0].ts] = { data: { memo: '유지' } };
  await w.sweepServerVers();
  assert(data[root + 'undo/goals/' + rows[0].ts]);
  assert.equal(data[root + 'undo/' + prior + '/' + rows[30].ts], undefined);
  console.log('OK scoped local and server history, age, size and important changes');
  // Day decoration shares the day record and can be removed without affecting other fields.
  await w.Desk.go('home');
  const beforeDecor = structuredClone(data[path]);
  click('#dayDecor');
  click('#decForm [data-value="kitty"]');
  click('#deskClose');
  assert(!data[path].decor);
  click('#dayDecor');
  click('#decForm [data-value="bloom"]');
  click('#decForm [data-value="dots"]');
  click('#decForm [data-value="mint"]');
  el('decCaption').value = '기억할 하루 <b>테스트</b>';
  submit('decForm');
  await wait();
  assert.equal(data[path].decor.stamp, 'bloom');
  assert.equal(el('todayView').dataset.paper, 'dots');
  assert.equal(el('todayView').dataset.tape, 'mint');
  assert(!d.querySelector('.dx-hero h2 b'));
  assert.equal(d.querySelector('.dx-hero h2').textContent, '기억할 하루 <b>테스트</b>');
  assert.equal(data[path].cats[0].tasks[0].note, beforeDecor.cats[0].tasks[0].note);
  await run('loadDay(curDate)');
  assert(el('sheetDecor').querySelector('.dec-stamp'));
  assert.equal(w.undoEmpty({ decor: { stamp: 'sunny' } }), false);
  assert.equal(w.DayDecor.clean({ stamp: 'bad', paper: 'bad', tape: 'bad' }), null);
  click('#dayDecor');
  click('#decForm [type=reset]');
  submit('decForm');
  await wait();
  assert(!data[path].decor);
  assert.equal(w.undoSignature(data[path]), w.undoSignature(beforeDecor));
  assert((await w.getLocalVers(ds)).some((v) => v.data?.decor?.stamp === 'bloom'));
  click('#setFontBtn');
  assert.equal(d.querySelectorAll('.font-opt').length, 13);
  click('#fontClose');
  click('#setThemeBtn');
  assert.equal(d.querySelectorAll('.th-opt').length, 15);
  click('#themeClose');
  const other = ds.slice(0, 8) + (ds.endsWith('01') ? '02' : '01');
  const otherKey = root + other.replaceAll('-', '/');
  data[otherKey] = { memo: '유지', decor: { stamp: 'cloud' }, unknownField: 'preserve' };
  w.DayDecor.open(other, data[otherKey]);
  click('#decForm [data-value="cup"]');
  submit('decForm');
  await wait();
  assert.equal(data[otherKey].memo, '유지');
  assert.equal(data[otherKey].decor.stamp, 'cup');
  assert.equal(data[otherKey].unknownField, 'preserve');
  w.DayDecor.open(other, data[otherKey]);
  click('#decForm [data-value="heart"]');
  data[otherKey].decor.stamp = 'stars';
  submit('decForm');
  await wait();
  assert.equal(data[otherKey].decor.stamp, 'stars');
  click('#deskClose');
  console.log('OK stationery, safe caption, undo, clear, theme choices, concurrent calendar edits');
  // Rollover leaves the old date and Google event intact, and resets the execution slot only.
  const tomorrow = w.DiaryCore.shift(ds, 1);
  const pastPlan = {
    id: 'past-box',
    text: '연습',
    due: prior,
    timeDay: prior,
    time: '12:15',
    dur: 45,
    status: 'doing',
    deadline: prior,
    note: '유지',
    plus: { unpacked: true, review: ds, next: '계속' },
  };
  const vals = [
    w.normTask(pastPlan),
    w.normTask({ ...pastPlan, time: '' }),
    w.normTask({ ...pastPlan, due: '' }),
    w.normTask({ ...pastPlan, done: true }),
    w.normTask({ ...pastPlan, due: tomorrow }),
    w.normTask({ ...pastPlan, due: ds }),
    w.normTask({ ...pastPlan, plus: { route: 'closed' } }),
  ];
  w.clearStaleTimes(vals);
  for (const x of vals.slice(0, 3)) {
    assert.equal(x.due + x.time + x.timeDay, '');
    assert.equal(x.note, '유지');
    assert.equal(x.status, 'doing');
    assert.equal(x.deadline, prior);
    assert.equal(x.plus.next, '계속');
    assert.equal(x.plus.review, ds);
  }
  assert.equal(vals[3].due, prior);
  assert.equal(vals[4].timeDay, tomorrow);
  assert.equal(vals[5].time, pastPlan.time);
  assert.equal(vals[6].due, prior);
  assert.equal(w.clearStaleTimes(vals), 0);
  const priorCopy = {
    date: prior,
    data: w.normalize({
      cats: [
        {
          id: 'carry-source',
          name: '이월 연습',
          tasks: [
            { ...pastPlan, id: 'stale', gcalId: 'past-event' },
            { ...pastPlan, id: 'later', due: tomorrow, gcalId: 'future-event' },
            { ...pastPlan, id: 'no-time', time: '' },
            { ...pastPlan, id: 'today-only', due: ds, time: '' },
          ],
        },
      ],
    }),
  };
  const rawBefore = JSON.stringify(priorCopy);
  w.carryFromWorkDay(priorCopy, { moved: 0, skipped: 0, carriedNotes: 0 });
  assert.equal(JSON.stringify(priorCopy), rawBefore);
  assert.equal(row('stale').t.due + row('stale').t.time + row('stale').t.gcalId, '');
  assert.equal(row('stale').t.deadline, prior);
  assert.equal(row('later').t.gcalId, 'future-event');
  assert.equal(row('later').t.timeDay, tomorrow);
  assert.equal(row('no-time').t.due, '');
  assert.equal(row('today-only').t.due, ds);
  const pastLinked = Object.assign(addFixture('priv', 'prior-linked'), {
    due: prior,
    timeDay: prior,
    gcalId: 'yesterday',
  });
  const forward = Object.assign(addFixture('inbox', 'moved-on-google'), {
    due: prior,
    timeDay: prior,
    gcalId: 'moved',
  });
  const unknown = Object.assign(addFixture('priv', 'lost-id'), {
    due: prior,
    timeDay: prior,
    plus: { calAttempt: { id: 'retry', key: 'family', ds: prior } },
  });
  events.set('yesterday', { id: 'yesterday', start: prior + 'T12:15:00', end: prior + 'T13:00:00' });
  events.set('moved', { id: 'moved', start: tomorrow + 'T11:00:00', end: tomorrow + 'T11:45:00' });
  const eventState = JSON.stringify([...events]),
    oldWrites = [posts.length, changes.length];
  mode = 'fail';
  await w.DiaryLinks.check(false, true);
  assert.equal(pastLinked.gcalId, 'yesterday');
  assert.equal(unknown.plus.calAttempt.id, 'retry');
  mode = 'ok';
  await w.DiaryLinks.check(false, true);
  assert.equal(pastLinked.due + pastLinked.time + pastLinked.timeDay + pastLinked.gcalId, '');
  assert.equal(data[root + 'priv'].find((x) => x.id === 'prior-linked').due, '');
  assert.equal(pastLinked.note, 'memo');
  assert.equal(forward.due, tomorrow);
  assert.equal(forward.time, '11:00');
  assert.equal(forward.gcalId, 'moved');
  assert.equal(unknown.time + unknown.due, '');
  assert(!unknown.plus.calAttempt);
  assert.equal(JSON.stringify([...events]), eventState);
  assert.deepEqual([posts.length, changes.length], oldWrites);
  console.log(
    'OK past slots, date-only tasks, carry copies, no Google writes, future moves and offline retries',
  );
  {
    const path = root + 'boxDays/' + prior + '/';
    assert.equal(data[path + 'priv-prior-linked'].time, '12:15');
    assert.equal(data[path + 'priv-prior-linked'].eventId, 'yesterday');
    assert(!data[path + 'inbox-moved-on-google']);
    const unlinked = Object.assign(addFixture('inbox', 'prior-local'), {
      due: prior,
      timeDay: prior,
      time: '08:35',
      plus: {
        log: [
          { date: prior, id: 'a', ms: 1800000, type: 'pause' },
          { date: ds, id: 'b', ms: 1000, type: 'pause' },
        ],
      },
    });
    run('clearStaleTimes(inbox); markInbox()');
    assert.equal(unlinked.time, '');
    fail = root.slice(0, -1);
    assert.equal(await w.saveInbox(), false);
    assert(!data[path + 'inbox-prior-local']);
    assert(Object.keys(w.DiaryDays.pending('inbox')).length);
    fail = '';
    run('markInbox()');
    assert(await w.saveInbox());
    assert.equal(Object.keys(w.DiaryDays.pending('inbox')).length, 0);
    assert.equal(data[path + 'inbox-prior-local'].time, '08:35');
    assert.equal(data[path + 'inbox-prior-local'].plus.log.length, 1);
    assert(!data[path + 'inbox-prior-local'].files);
    unlinked.due = ds;
    unlinked.time = '12:55';
    unlinked.timeDay = ds;
    unlinked.text = '다시 예약';
    run('markInbox()');
    const legacy = Object.assign(addFixture('priv', 'old-calendar'), { due: '', timeDay: '', time: '' });
    events.set('legacy', {
      id: 'legacy',
      title: '[개인용무] old-calendar',
      start: prior + 'T13:20:00',
      end: prior + 'T14:10:00',
    });
    events.set('cancelled', {
      id: 'cancelled',
      title: '[개인용무] cancelled',
      status: 'cancelled',
      start: prior + 'T12:00:00',
      end: prior + 'T12:15:00',
    });
    await w.loadDay(prior);
    await wait();
    const past = w.DiaryDays.items('priv'),
      item = w.DiaryDays.items('inbox').find((x) => x.id === unlinked.id);
    assert.equal(item.time, '08:35');
    assert.equal(item.text, 'prior-local');
    assert.match(w.DiaryDays.details(item), /30분/);
    assert.equal(past.find((x) => x.id === pastLinked.id).time, '12:15');
    assert(past.every((t) => !t.gcalId && t.historical));
    assert.equal(past.find((x) => x.id === legacy.id).time, '13:20');
    assert(!past.some((t) => t.text === 'cancelled'));
    assert.equal(legacy.time, '');
    assert(!el('privList').querySelector('input'));
    run('schedDate=curDate');
    assert(w.diaryScheduleRows().some((x) => x.ref.id === legacy.id && x.dur === 50));
    await w.loadDay(w.DiaryCore.shift(prior, -1));
    await wait();
    assert(!w.Desk.live(true).some((x) => [legacy.id, pastLinked.id, unlinked.id].includes(x.t.id)));
    assert(!el('privList').textContent.includes('prior-linked'));
    await w.loadDay(ds);
    assert.equal(unlinked.time, '12:55');
    assert.deepEqual([posts.length, changes.length], oldWrites);
    const note = w.normalize({
      notes: [{ body: '<태그> 선택', marks: [{ a: 5, end: 7, b: true, fg: '#b64250', bg: 'url(evil)' }] }],
    }).notes[0];
    assert.equal(w.Meeting.html(note), '&lt;태그&gt; <span style="color:#b64250"><b>선택</b></span>');
    console.log(
      'OK dated boxes, independent plans, legacy Google fallback, history isolation and safe note marks',
    );
  }
  await auth.cb(null);
  assert(el('desk').hidden);
  assert.equal(errors.length, 0);
  console.log('ALL OK', calls.length);
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => w.close());
