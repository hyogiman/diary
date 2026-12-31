/* Daily Log. Pure calendar, history and planning calculations. */
(function (host) {
  'use strict';
  const list = (a) => Object.values(a || {}).filter(Boolean);
  const key = (t) => String(t.origin || t.id);
  const project = (c) => (c.priv ? 'life' : c.origin || c.id);
  const meta = (t) => t.plus || {};
  const pad = (n) => String(n).padStart(2, '0');
  const date = (d) => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
  function shift(ds, n) {
    const d = new Date(ds + 'T12:00:00');
    d.setDate(d.getDate() + n);
    return date(d);
  }
  function period(ds, scope) {
    const d = new Date(ds + 'T12:00:00'),
      y = d.getFullYear(),
      m = d.getMonth();
    if (scope === 'week') {
      const a = shift(ds, -((d.getDay() + 6) % 7));
      return [a, shift(a, 6)];
    }
    if (scope === 'month') return [ds.slice(0, 7) + '-01', date(new Date(y, m + 1, 0))];
    if (scope === 'year') return [y + '-01-01', y + '-12-31'];
    return [date(new Date(y, m - 5, 1)), ds];
  }
  function months(a, b) {
    const out = [];
    for (let x = a.slice(0, 7); x <= b.slice(0, 7) && out.length < 120;) {
      out.push(x);
      let [y, m] = x.split('-').map(Number);
      x = date(new Date(y, m, 1)).slice(0, 7);
    }
    return out;
  }
  // The month loader reads up to 120 calendar months. Never show a larger interval as complete.
  function projectRangeError(from, to) {
    const valid = (s) => /^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) && shift(s, 0) === s;
    if (!valid(from) || !valid(to)) return '시작일과 종료일을 모두 선택해 주세요.';
    if (from > to) return '종료일을 시작일과 같거나 이후로 정해 주세요.';
    const monthNumber = (s) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7));
    if (monthNumber(to) - monthNumber(from) >= 120) return '한 번에 최대 120개월까지 조회할 수 있어요.';
    return '';
  }
  function projectRange(ds, scope) {
    if (scope === 'three') {
      const d = new Date(ds + 'T12:00:00');
      return [date(new Date(d.getFullYear(), d.getMonth() - 2, 1)), period(ds, 'month')[1]];
    }
    return period(ds, ['week', 'month', 'year'].includes(scope) ? scope : 'month');
  }
  function moveProjectRange([from, to], scope, dir) {
    if (scope === 'custom') {
      const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
      return [shift(from, dir * days), shift(to, dir * days)];
    }
    const adjacent = shift(dir < 0 ? from : to, dir);
    if (scope === 'three' && dir > 0) {
      const d = new Date(adjacent + 'T12:00:00');
      return projectRange(date(new Date(d.getFullYear(), d.getMonth() + 2, 1)), scope);
    }
    return projectRange(adjacent, scope);
  }
  function group(rows, id) {
    const map = new Map();
    for (const r of rows) {
      let k = id(r);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(r);
    }
    return map;
  }
  const sum = (xs, fn) => xs.reduce((a, x) => a + (+fn(x) || 0), 0);
  const unique = (xs, fn) => [...new Map(xs.map((x) => [fn(x), x])).values()];
  function delay(r) {
    if (!r) return false;
    if (r.kind) return ['late', 'overrun', 'external', 'missed'].includes(r.kind);
    if (!r.reasonCode) return false;
    return !(
      r.reasonCode === 'other' &&
      /지연\s*(아님|아니|안\s*됨|되지\s*않)|제\s*시간에\s*완료|완료\s*했는데,?\s*입력/.test(
        r.reasonDetail || '',
      )
    );
  }
  function reason(r) {
    return (
      {
        late: '착수 지연',
        overrun: '시간 초과',
        external: '외부 요인',
        missed: '미착수',
        normal: '정상 완료',
        partial: '분량 달성',
        change: '일정 변경',
        progress: '진행 기록',
        manual: '직접 입력한 시간',
      }[r.kind] || '기존 사유'
    );
  }
  function entries(days, from, to, life = false) {
    const out = [];
    for (const ds of Object.keys(days).sort()) {
      if (ds < from || ds > to) continue;
      for (const c of list(days[ds].cats)) {
        if (!!c.priv !== life) continue;
        for (const t of list(c.tasks)) {
          if (!(t.text || '').trim()) continue;
          out.push({
            ds,
            t,
            c,
            id: key(t),
            pid: life ? 'life:' + (meta(t).project || '개인 용무') : project(c),
          });
        }
      }
    }
    return out;
  }
  function weekly(rows, id, a, b) {
    let linked = new Map(),
      later = new Set(),
      names = [];
    for (const x of rows) {
      if (x.ds >= a && x.ds <= b && x.t.goal === id) linked.set(x.id, x);
      if (x.ds > b && x.t.done && linked.has(x.id) && !linked.get(x.id).t.done) later.add(x.id);
    }
    for (const x of linked.values()) if (x.t.done) names.push(x.ds.slice(5) + ' ' + x.t.text);
    return { all: linked.size, done: names.length, names, later: later.size };
  }
  function route(t, ds) {
    let p = meta(t);
    if (t.done) return 'done';
    if (p.route === 'closed') return 'closed';
    if (p.review && p.review <= ds) return 'review';
    if (p.route && p.route !== 'active') return p.route;
    return t.status === 'hold' ? 'hold' : 'active';
  }
  function blocked(t, index) {
    return list(meta(t).deps).filter((k) => !index.get(k)?.done);
  }
  function cycle(id, deps, index) {
    const seen = new Set(),
      q = [...deps];
    while (q.length) {
      const k = q.pop();
      if (k === id) return true;
      if (seen.has(k)) continue;
      seen.add(k);
      q.push(...list(meta(index.get(k) || {}).deps));
    }
    return false;
  }
  // The execution date can expire. A deadline and a review date are independent.
  function pastExecution(t, today, now = Date.now()) {
    if (!t || t.done || t.status === 'done' || meta(t).route === 'closed') return false;
    const date = t.due || t.timeDay;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date >= today) return false;
    // A plan starting late yesterday may still be in progress.
    if (t.time && date === shift(today, -1)) {
      const start = Date.parse(date + 'T' + t.time);
      if (start + (Number(t.dur) || 60) * 60000 > now) return false;
    }
    return true;
  }
  function bin(t, ds, index, box = false) {
    const r = route(t, ds);
    if (['closed', 'done'].includes(r)) return r;
    if (t.deadline && t.deadline < ds) return 'over';
    if (r === 'review') return 'review';
    if (r !== 'active') return 'park';
    const at = t.due || t.timeDay || (box ? '' : t.time ? ds : '');
    if (t.deadline === ds) return 'must';
    if (at === ds && t.time) return 'timed';
    if (at === ds) return 'planned';
    if (at && at < ds) return 'replan';
    if (at > ds) return 'future';
    return 'free';
  }
  const mins = (s) => (s ? Number(s.split(':')[0]) * 60 + Number(s.split(':')[1]) : 0);
  function capacity(rows, events, ds, options) {
    const a = mins(options.start),
      b = mins(options.end),
      intervals = [],
      floating = [];
    let outside = 0;
    const add = (x, y) => {
      const left = Math.max(a, x),
        right = Math.min(b, y);
      if (right > left) intervals.push([left, right]);
    };
    const linked = new Set();
    for (const { t, box } of rows) {
      const d = t.due || t.timeDay || (t.time && !box ? ds : '');
      if (d !== ds) continue;
      const duration = Number(t.dur) || 60;
      if (t.time) {
        if (t.gcalId || t.historyEventId) linked.add(t.gcalId || t.historyEventId);
        const x = mins(t.time);
        add(x, x + duration);
        if (x < a || x + duration > b) outside++;
      } else if (!t.historical && !t.done && ['active', 'review'].includes(route(t, ds)))
        floating.push(duration);
    }
    const dayStart = new Date(ds + 'T00:00:00').getTime();
    for (const e of events) {
      if (e.allDay || e.status === 'cancelled' || (e.id && linked.has(e.id))) continue;
      const x = (new Date(e.start) - dayStart) / 60000,
        y = (new Date(e.end) - dayStart) / 60000;
      if (y > x) add(x, y);
    }
    let end = a,
      fixed = 0,
      overlap = 0;
    for (const [x, y] of intervals.sort((u, v) => u[0] - v[0])) {
      overlap += Math.max(0, Math.min(end, y) - x);
      fixed += Math.max(0, y - Math.max(end, x));
      end = Math.max(end, y);
    }
    const plan = sum(floating, (x) => x),
      buffer = Number(options.buffer) || 0;
    return {
      fixed: Math.round(fixed),
      plan,
      buffer,
      outside,
      overlap: Math.round(overlap),
      left: Math.round(b - a - fixed - plan - buffer),
      total: b - a,
    };
  }
  // Carried snapshots can contain a copy of the same record. Suppress only the
  // selected record in aggregates without rewriting earlier diary pages.
  function visibleRows(rows) {
    const removed = new Map();
    for (const x of rows) {
      const ids = list(meta(x.t).removedRecords);
      if (!ids.length) continue;
      if (!removed.has(x.id)) removed.set(x.id, new Set());
      for (const id of ids) removed.get(x.id).add(id);
    }
    if (!removed.size) return rows;
    return rows.map((x) => {
      const ids = removed.get(x.id);
      if (!ids) return x;
      const log = list(meta(x.t).log).filter((z) => !ids.has('log/' + z.id));
      const delayHistory = list(x.t.delayHistory).filter((z) => !ids.has('delayHistory/' + z.id));
      return { ...x, t: { ...x.t, plus: { ...meta(x.t), log }, delayHistory } };
    });
  }
  function activity(t) {
    const logs = list(meta(t).log).map((z) => ({ ...z, record: z, source: 'log' }));
    for (const r of list(t.delayHistory)) {
      if (!(r.kind || r.reasonCode || r.reasonDetail || r.actualDuration || r.actualStart)) continue;
      // Older editors wrote a second copy to the daily reason record in the same save.
      const twin = logs.find(
        (z) =>
          z.source === 'log' &&
          z.type === r.kind &&
          z.date === r.date &&
          z.start &&
          z.start === r.updatedAt &&
          (z.note || '') === (r.reasonDetail || '') &&
          !r.actualDuration &&
          !r.actualStart &&
          (!r.reasonCode || r.reasonCode === r.kind),
      );
      if (twin) twin.mirror = r;
      else
        logs.push({
          id: r.id,
          date: r.date,
          type: r.kind || (r.reasonCode ? 'delay' : r.reasonDetail ? 'progress' : 'manual'),
          start: r.createdAt,
          ms: (r.actualDuration || 0) * 60000,
          note: r.reasonDetail,
          source: 'delayHistory',
          record: r,
        });
    }
    return logs.sort(
      (a, b) => String(a.date || '').localeCompare(String(b.date || '')) || (a.start || 0) - (b.start || 0),
    );
  }
  function logs(rows, a, b) {
    const events = [],
      manual = [],
      delays = [],
      updates = [];
    for (const x of visibleRows(rows)) {
      for (const e of activity(x.t)) {
        if (e.type === 'reference' || !e.date || e.date < a || e.date > b) continue;
        if (e.source === 'log' && e.ms > 0) events.push({ ...e, x });
        if (e.note || e.type === 'progress') updates.push({ ...e, x });
      }
      for (const r of list(x.t.delayHistory)) {
        if (r.date < a || r.date > b) continue;
        if (delay(r)) delays.push({ ...r, x });
        if (r.actualDuration > 0)
          manual.push({
            id: r.id,
            date: r.date,
            ms: r.actualDuration * 60000,
            x,
            legacy: true,
            extra: !!r.extra,
          });
      }
    }
    const k = (e) => e.x.id + '|' + e.date;
    const measured = new Set(events.map(k));
    const times = unique(events.concat(manual.filter((e) => e.extra || !measured.has(k(e)))), (e) => e.id);
    return {
      times,
      delays: unique(delays, (e) => e.id || k(e)),
      updates: unique(updates, (e) => e.id),
      minutes: Math.round(sum(times, (e) => e.ms) / 60000),
    };
  }
  // A copy starts as a blank task. Only the text of progress entries travels with it.
  function copyTaskContent(t, fresh, makeId) {
    const log = activity(t)
      .filter(
        (z) =>
          z.note?.trim() &&
          (z.source === 'log'
            ? !['late', 'missed', 'overrun', 'external', 'delay', 'change'].includes(z.type)
            : !delay(z.record) && z.type !== 'change'),
      )
      .map((z) => ({ id: makeId(), type: 'reference', note: z.note }));
    return {
      ...fresh,
      text: t.text || '',
      note: t.note || '',
      plus: { copiedFrom: key(t), next: meta(t).next || '', log },
    };
  }
  function report(rows, a, b) {
    const current = rows.filter((x) => x.ds >= a && x.ds <= b),
      latest = unique(current, (x) => x.id);
    const all = logs(rows, a, b),
      touched = new Set([...all.times, ...all.updates].map((e) => e.x.id));
    const prev = new Map();
    for (const x of rows) {
      const p = prev.get(x.id);
      if (
        x.ds >= a &&
        x.ds <= b &&
        ((p && p.t.note !== x.t.note && x.t.note) || (x.t.status === 'doing' && p?.t.status !== 'doing'))
      )
        touched.add(x.id);
      prev.set(x.id, x);
    }
    const plans = new Map();
    for (const x of current) {
      const when = x.t.due || x.t.timeDay || (x.t.time ? x.ds : '');
      if (when >= a && when <= b) plans.set(x.id + '|' + when, x.t.dur || 60);
    }
    return {
      ...all,
      latest,
      done: latest.filter((x) => x.t.done && (x.t.doneAt || x.ds) >= a && (x.t.doneAt || x.ds) <= b),
      progress: latest.filter((x) => !x.t.done && touched.has(x.id)),
      plan: sum([...plans.values()], (x) => x),
      planned: plans.size,
      switches: all.times.filter((e) => e.type === 'switch').length,
      urgent: latest.filter((x) => meta(x.t).urgent),
      urgentMin: Math.round(
        sum(
          all.times.filter((e) => meta(e.x.t).urgent),
          (e) => e.ms,
        ) / 60000,
      ),
    };
  }
  function predict(t, rows, a, b) {
    const words = (s) =>
      new Set(
        (s || '')
          .toLowerCase()
          .replace(/[0-9]/g, ' ')
          .match(/[a-z가-힣]{2,}/g) || [],
      );
    const ref = words(t.text);
    if (!ref.size) return null;
    const times = group(
      logs(rows, a, b).times.filter((e) => !e.legacy),
      (e) => e.x.id,
    );
    const sample = [];
    for (const x of unique(rows, (r) => r.id)) {
      if (!x.t.done || x.id === key(t) || !times.has(x.id) || meta(x.t).urgent) continue;
      const w = words(x.t.text),
        hits = [...w].filter((v) => ref.has(v)).length;
      if (hits / (ref.size + w.size - hits) < 0.45) continue;
      const m = Math.round(sum(times.get(x.id), (e) => e.ms) / 60000);
      if (m > 0) sample.push(m);
    }
    if (sample.length < 3) return null;
    sample.sort((x, y) => x - y);
    return {
      n: sample.length,
      minutes: Math.round(
        (sample[Math.floor((sample.length - 1) / 2)] + sample[Math.floor(sample.length / 2)]) / 2,
      ),
    };
  }
  const api = {
    list,
    key,
    project,
    meta,
    pad,
    date,
    shift,
    period,
    months,
    projectRangeError,
    projectRange,
    moveProjectRange,
    copyTaskContent,
    group,
    sum,
    unique,
    delay,
    reason,
    entries,
    weekly,
    route,
    blocked,
    cycle,
    bin,
    pastExecution,
    mins,
    capacity,
    activity,
    visibleRows,
    logs,
    report,
    predict,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else host.DiaryCore = api;
})(globalThis);
