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
          const v = data[path];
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
        update: async () => {},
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
        text: async () =>
          JSON.stringify({ calendars: { work: { events: [] }, family: { events: [] } } }),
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
  for (const v of [
    'queue',
    'projects',
    'find',
    'brief',
    'review',
    'annual',
    'handover',
    'trend',
    'home',
  ]) {
    await view(v);
    assert(!text().includes('HIDDEN'));
    assert(!text().includes('PRIVATE'));
  }
  assert.equal(w.Desk.live().length, 3);
  const row = (id) => w.Desk.live(true).find((x) => x.id === id);
  w.Desk.start(row('t3'));
  assert(!el('deskTimer').textContent);
  w.Desk.start(row('t1'));
  assert(el('deskTimer').textContent.includes('검토'));
  await wait(10);
  w.Desk.start(row('t2'));
  await wait(10);
  w.Desk.pause();
  assert(row('t1').t.plus.log[0].ms > 0);
  assert.equal(row('t1').t.plus.log[0].type, 'switch');
  await w.Desk.complete(row('t2'));
  assert(row('t2').t.done);
  w.Desk.start(row('t3'));
  assert(el('deskTimer').textContent.includes('다음 단계'));
  w.Desk.pause();
  w.Desk.edit(row('t1'));
  el('dx-kind').value = 'partial';
  el('dx-note').value = '중간 작업';
  el('dx-manual').value = 10;
  submit('dx-editor');
  await wait();
  assert(row('t1').t.plus.log.some((x) => x.note === '중간 작업'));
  assert.equal(run('validDelays(day.cats[0].tasks[0]).length'), 0);
  await view('list');
  click('#bigNotes .bignote .bn-body + .ap-head .bn-t, #bigNotes .bignote .bn-t');
  const newItem = [...d.querySelectorAll('#bigNotes button')].find((n) =>
    n.textContent.includes('후속 업무'),
  );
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
  click('#deskBar [data-act=mode]');
  await wait();
  assert(text().includes('PRIVATE'));
  click('#deskMain [data-act=add]');
  el('dx-name').value = '개인2';
  el('dx-project').value = '취미';
  submit('dx-new');
  assert(w.Desk.live().some((x) => x.t.text === '개인2'));
  click('#deskBar [data-act=mode]');
  await wait();
  w.Desk.settings();
  el('dx-classic').checked = true;
  submit('dx-pref');
  assert(el('desk').hidden);
  el('deskSettings').click();
  el('dx-classic').checked = false;
  submit('dx-pref');
  assert(!el('desk').hidden);
  await run('flushSave()');
  assert(data[path].cats[0].tasks[0].plus.log.length >= 2);
  await run('loadDay(curDate)');
  assert(row('t1').t.plus.log.length >= 2);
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
