const { test } = require('node:test');
const assert = require('node:assert/strict');
const K = require('./diary-core.js');
const ds = '2026-12-30';
const task = (id, p = {}) => ({ id, text: '자료 검토', status: 'doing', ...p });
const row = (t, d = ds) => ({ ds: d, t, id: K.key(t), c: { id: 'c', name: '검토' }, pid: 'c' });
test('date boundaries and leap months', () => {
  assert.deepEqual(K.period(ds, 'week'), ['2026-12-28', '2027-01-03']);
  assert.deepEqual(K.period('2028-02-01', 'month'), ['2028-02-01', '2028-02-29']);
  assert.deepEqual(K.months(ds, '2027-02-01'), ['2026-12', '2027-01', '2027-02']);
});
test('one weekly task, six daily appearances and a subsequent completion', () => {
  const rows = Array.from({ length: 6 }, (_, i) =>
    row(task('s' + i, { origin: 'a', goal: 'g' }), K.shift('2026-08-10', i)),
  );
  rows.push(row(task('last', { origin: 'a', done: true }), '2026-09-03'));
  const r = K.weekly(rows, 'g', '2026-08-10', '2026-08-16');
  assert.deepEqual([r.all, r.done, r.later], [1, 0, 1]);
});
test('normal and partial completion stay out of delay counts', () => {
  for (const r of [
    { actualDuration: 30 },
    { kind: 'normal', reasonCode: 'other' },
    { kind: 'partial', reasonCode: 'other' },
    { reasonCode: 'other', reasonDetail: '지연 아님. 회의 완료함.' },
    { reasonCode: 'other', reasonDetail: '제시간에 완료함.' },
    { kind: 'change', reasonCode: 'overrun' },
  ])
    assert.equal(K.delay(r), false);
  for (const r of [{ kind: 'late' }, { reasonCode: 'urgent' }, { kind: 'missed' }, { kind: 'external' }])
    assert.equal(K.delay(r), true);
});
test('overdue and follow-up dates remain visible', () => {
  const idx = new Map();
  assert.equal(K.bin(task('a', { deadline: '2026-12-01' }), ds, idx), 'over');
  assert.equal(K.bin(task('b', { plus: { route: 'reply', review: ds } }), ds, idx), 'review');
  assert.equal(K.bin(task('c', { plus: { route: 'snooze', review: '2027-01-04' } }), ds, idx), 'park');
  assert.equal(K.bin(task('d', { status: 'hold' }), ds, idx), 'park');
});
test('cycle detection and dependency completion', () => {
  const t = task('b', { plus: { deps: ['a'] } }),
    idx = new Map([
      ['b', t],
      ['a', task('a')],
    ]);
  assert(K.cycle('a', ['b'], idx));
  assert(!K.cycle('c', ['b'], idx));
  assert.deepEqual(K.blocked(t, idx), ['a']);
  idx.get('a').done = true;
  assert.deepEqual(K.blocked(t, idx), []);
});
test('calendar union avoids double charging linked and overlapping time', () => {
  const tasks = [
    row(task('a', { due: ds, time: '09:00', dur: 90, gcalId: 'same' })),
    row(task('b', { due: ds, dur: 40 })),
  ];
  const events = [
    { id: 'same', start: ds + 'T09:00', end: ds + 'T10:30' },
    { id: 'x', start: ds + 'T10:00', end: ds + 'T11:00' },
    { id: 'all', allDay: true, start: ds + 'T09:00', end: ds + 'T17:00' },
  ];
  const c = K.capacity(tasks, events, ds, { start: '09:00', end: '12:00', buffer: 30 });
  assert.deepEqual([c.fixed, c.plan, c.overlap, c.left], [120, 40, 30, -10]);
});
test('timer, legacy duration and carried snapshots count once', () => {
  const t = task('a', {
    plus: { urgent: true, log: [{ id: 'l', ms: 600000, date: ds, type: 'switch' }] },
    delayHistory: [{ id: 'o', date: ds, actualDuration: 60, reasonCode: 'urgent' }],
  });
  const r = K.report(
    [row(t), row({ ...t, id: 's', origin: 'a', done: true }, '2026-12-31')],
    ds,
    '2026-12-31',
  );
  assert.deepEqual([r.done.length, r.minutes, r.urgentMin, r.switches, r.delays.length], [1, 10, 10, 1, 1]);
});
test('estimates wait for 3 distinct measured tasks and use the median', () => {
  const history = [20, 60, 30].map((n, i) =>
    row(task('job' + i, { plus: { log: [{ id: 'l' + i, date: ds, ms: n * 60000 }] }, done: true })),
  );
  assert.equal(K.predict(task('new'), history.slice(0, 2), ds, ds), null);
  assert.deepEqual(K.predict(task('new'), history, ds, ds), { n: 3, minutes: 30 });
});
test('privacy boundary and multi-year project association', () => {
  const d = {
    '2026-12-30': {
      cats: [
        { id: 'c', tasks: [task('x')] },
        { id: 'p', priv: true, tasks: [task('p')] },
      ],
    },
    '2027-01-05': {
      cats: [{ id: 'new', origin: 'c', tasks: [task('next', { origin: 'x', done: true })] }],
    },
  };
  const r = K.entries(d, ds, '2027-01-31');
  assert.equal(r.length, 2);
  assert.equal(K.group(r, (x) => x.id).size, 1);
  assert.equal(K.group(r, (x) => x.pid).size, 1);
  assert.equal(K.entries(d, ds, '2027-01-31', true).length, 1);
});

test('deleted history stays out of carried totals without deleting old source pages', () => {
  const old = task('a', {
    plus: {
      log: [
        { id: 'timer', date: ds, ms: 600000 },
        { id: 'timer2', date: ds, ms: 60000 },
      ],
    },
    delayHistory: [{ id: 'record', date: ds, kind: 'late', reasonDetail: 'test' }],
  });
  const next = task('b', { origin: 'a', plus: { removedRecords: ['log/timer', 'delayHistory/record'] } });
  const rows = [row(old), row(next, K.shift(ds, 1))];
  const report = K.logs(rows, ds, K.shift(ds, 1));
  assert.equal(report.minutes, 1);
  assert.equal(report.delays.length, 0);
  assert.equal(report.updates.length, 0);
  assert.equal(old.plus.log.length, 2);
  assert.equal(K.bin(task('c', { plus: { deps: ['other'] } }), ds, new Map()), 'free');
});
test('manual minutes only add to measured time when selected, legacy mirrored notes show once', () => {
  const t = task('a', {
    plus: {
      log: [
        { id: '1', date: ds, ms: 120000 },
        { id: '2', type: 'partial', note: 'test', date: ds, start: 1000 },
      ],
    },
    delayHistory: [
      { id: 'p', date: ds, kind: 'partial', reasonDetail: 'test', updatedAt: 1000 },
      { id: 'm', date: ds, actualDuration: 15, extra: true },
    ],
  });
  assert.equal(K.activity(t).length, 3);
  assert.equal(K.logs([row(t)], ds, ds).minutes, 17);
  assert.equal(K.logs([row(t)], ds, ds).updates.length, 1);
});
test('project navigation has no skipped or overlapping dates, including leap years', () => {
  assert.deepEqual(K.projectRange('2028-02-29', 'three'), ['2027-12-01', '2028-02-29']);
  for (const scope of ['week', 'month', 'three', 'year', 'custom']) {
    const span = scope === 'custom' ? ['2028-02-28', '2028-03-09'] : K.projectRange('2028-02-29', scope);
    const prev = K.moveProjectRange(span, scope, -1),
      next = K.moveProjectRange(span, scope, 1);
    assert.equal(K.shift(span[0], -1), prev[1]);
    assert.equal(K.shift(span[1], 1), next[0]);
    assert.deepEqual(K.moveProjectRange(prev, scope, 1), span);
    assert.deepEqual(K.moveProjectRange(next, scope, -1), span);
  }
  assert.equal(K.projectRangeError(ds, ds), '');
  assert.equal(K.projectRangeError('2020-01-01', '2029-12-31'), '');
  for (const span of [
    ['', ''],
    ['2026-02-30', ds],
    [ds, '2026-12-29'],
    ['2020-01-31', '2030-01-01'],
  ])
    assert(K.projectRangeError(...span));
});
test('category copies preserve text without copying work, scheduling or calendar state', () => {
  const t = task('source', {
    origin: 'first',
    done: true,
    note: '기존 메모',
    gcalId: 'remote',
    due: ds,
    files: [{ id: 'no' }],
    plus: {
      next: '검토',
      meeting: { id: 1 },
      route: 'hold',
      calAttempt: 'remote',
      log: [
        { id: 'm', type: 'pause', date: ds, ms: 90000 },
        { id: 'p', type: 'progress', note: '한 줄', date: ds, start: 5 },
      ],
    },
    delayHistory: [
      { id: 'mirror', kind: 'progress', date: ds, updatedAt: 5, reasonDetail: '한 줄' },
      { id: 'partial', kind: 'partial', date: ds, createdAt: 6, actualDuration: 60, reasonDetail: '두 줄' },
      { id: 'delay', kind: 'late', date: ds, reasonDetail: '지연 사유' },
    ],
  });
  const original = structuredClone(t);
  let i = 0;
  const copy = K.copyTaskContent(t, { id: 'new', done: false, status: 'wait' }, () => String(++i));
  assert.deepEqual(t, original);
  assert.deepEqual(copy, {
    id: 'new',
    text: t.text,
    note: t.note,
    done: false,
    status: 'wait',
    plus: {
      copiedFrom: 'first',
      next: '검토',
      log: [
        { id: '1', type: 'reference', note: '한 줄' },
        { id: '2', type: 'reference', note: '두 줄' },
      ],
    },
  });
  const r = K.report([row(copy)], ds, ds);
  assert.deepEqual(
    [r.minutes, r.progress.length, r.done.length, r.delays.length, r.updates.length],
    [0, 0, 0, 0, 0],
  );
});

test('execution expiry is independent of deadlines, review dates, and overnight work', () => {
  const today = '2027-01-01',
    before = '2026-12-31',
    now = Date.parse(today + 'T00:15:00');
  const t = task('a', { due: before, time: '23:30', dur: 60 });
  assert.equal(K.pastExecution(t, today, now), false);
  assert.equal(K.pastExecution(t, today, now + 16 * 60000), true);
  assert.equal(K.pastExecution({ ...t, done: true }, today, now + 3600000), false);
  assert.equal(K.pastExecution(task('b', { deadline: before, plus: { review: before } }), today, now), false);
  assert.equal(K.bin(task('c', { deadline: today }), today), 'must');
  assert.equal(K.bin(task('c', { due: today }), today), 'planned');
  assert.equal(K.bin(task('c', { due: before }), today), 'replan');
  assert.equal(K.bin(task('c', { due: today, time: '12:00' }), today), 'timed');
});
