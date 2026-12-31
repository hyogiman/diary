// The two shared boxes contain current work. A past page only gets dated, read-only rows.
window.DiaryDays = (() => {
  'use strict';
  let owner = '',
    queued = {},
    page = {},
    events = [],
    sequence = 0;
  const boxes = (k) => (k === 'priv' ? priv : inbox);
  const key = (k, id) => k + '-' + encodeURIComponent(id).replace(/\./g, '%2E');
  const prefix = (ds) => 'boxDays/' + ds + '/';
  function account() {
    if (owner !== USER?.uid) {
      owner = USER?.uid;
      queued = {};
      page = {};
      events = [];
      sequence++;
    }
  }
  function extract(t, k, ds, slot) {
    const log = Object.values(t.plus?.log || {}).filter((r) => r?.date === ds && r.type !== 'reference');
    const delays = (t.delayHistory || []).filter((r) => r.date === ds);
    if (!slot && !log.length && !delays.length) return null;
    const saved = delays.find((r) => r.plannedStart);
    const time = slot ? slot.time : saved?.plannedStart;
    return {
      box: k,
      id: t.id,
      origin: t.origin || '',
      text: t.text,
      due: ds,
      time: time || '',
      dur: slot?.dur || saved?.plannedDuration || 0,
      place: slot?.place || '',
      status: slot?.status || '',
      eventId: slot?.gcalId || slot?.plus?.calAttempt?.id || '',
      plus: { project: t.plus?.project || '', log },
      delayHistory: delays,
    };
  }
  function remember(t, remote) {
    const k = priv.includes(t) ? 'priv' : inbox.includes(t) ? 'inbox' : '';
    if (!k || !USER || !t.text.trim()) return;
    account();
    const ds = remote?.ds || t.due || t.timeDay;
    if (!/^\d{4}-\d\d-\d\d$/.test(ds) || ds >= todayStr()) return;
    const record = extract(t, k, ds, remote ? { ...t, time: remote.time, dur: remote.duration } : t);
    const id = key(k, t.id);
    queued[prefix(ds) + id] = record;
    if (curDate === ds) page[id] = record;
  }
  // An unscheduled timer can run past midnight, or the task may leave its box on completion.
  // Save only dated activity, never overwrite a stored plan with an empty time.
  function captureActivity(t, only) {
    const k = priv.includes(t) ? 'priv' : inbox.includes(t) ? 'inbox' : '';
    if (!k || !USER) return;
    account();
    const dates = only ? [only] : new Set(DiaryCore.activity(t).map((r) => r.date));
    for (const ds of dates) {
      if (!/^\d{4}-\d\d-\d\d$/.test(ds) || ds >= todayStr()) continue;
      const r = extract(t, k, ds, null);
      if (!r) continue;
      r.activityOnly = true;
      const id = 'activity-' + key(k, t.id);
      queued[prefix(ds) + id] = r;
      if (curDate === ds) page[id] = r;
    }
  }
  function pending(k) {
    account();
    return Object.fromEntries(Object.entries(queued).filter(([, r]) => r.box === k));
  }
  function restore(slots) {
    account();
    for (const [path, r] of Object.entries(slots || {})) {
      if (
        /^boxDays\/\d{4}-\d\d-\d\d\/(?:activity-)?(priv|inbox)-[^/]+$/.test(path) &&
        path === prefix(r.due) + (r.activityOnly ? 'activity-' : '') + key(r.box, r.id)
      )
        queued[path] ??= r;
    }
  }
  async function write(k, slots, data, ts) {
    const user = USER;
    const batch = { ...slots };
    if (data !== undefined) {
      batch[k] = data?.length ? data : null;
      batch[k + 'Ts'] = ts;
    }
    await db.ref('diaries/' + user.uid).update(batch);
    if (USER !== user) return;
    for (const [p, r] of Object.entries(slots)) if (queued[p] === r) delete queued[p];
  }
  function load(ds) {
    account();
    const seq = ++sequence,
      uid = owner;
    page = {};
    events = [];
    if (ds >= todayStr() || !uid) return;
    const active = () => sequence === seq && uid === USER?.uid && ds === curDate;
    function redraw() {
      if (!dayReady || dayOwner !== ds) return;
      renderInbox();
      renderPriv();
      refreshScheduleDrawer();
      window.Desk?.schedule();
    }
    withTimeout(db.ref('diaries/' + uid + '/boxDays/' + ds).get(), 6000)
      .then((s) => {
        if (!active()) return;
        page = { ...s.val(), ...page };
        redraw();
      })
      .catch(() => {
        if (active()) toast('이 날짜의 보관 일정을 불러오지 못했습니다.');
      });
    // Older releases discarded the slot. Recover only explicitly labeled Google plans, never write them back.
    if (navigator.onLine && window.DiaryLinks)
      DiaryLinks.listed('all', ds)
        .then((list) => {
          if (!active()) return;
          events = list.flatMap((e) => {
            const title = e.title || e.summary || '';
            const match = title.match(/^(?:✔\s*)?\[(개인용무|기타업무)\]\s*(.+)$/);
            if (!match || !DiaryLinks.valid(e)) return [];
            try {
              const slot = DiaryLinks.timing(e);
              if (slot.ds !== ds) return [];
              return [
                {
                  box: match[1] === '개인용무' ? 'priv' : 'inbox',
                  text: match[2].trim(),
                  due: ds,
                  time: slot.time,
                  dur: slot.duration,
                  eventId: e.id,
                  google: true,
                  sourceId: e.extendedProperties?.private?.diaryTaskId || '',
                  done: title.startsWith('✔'),
                },
              ];
            } catch {
              return [];
            }
          });
          redraw();
        })
        .catch(() => {});
  }
  function items(k) {
    const ds = curDate,
      raw = boxes(k);
    if (!ds || ds === todayStr()) return raw;
    if (ds > todayStr()) return raw.filter((t) => (t.due || t.timeDay) === ds);
    account();
    const daily = day.cats.flatMap((c) => c.tasks);
    const rows = new Map();
    function add(r) {
      if (!r || r.box !== k || r.due !== ds || !r.text || daily.some((t) => taskLine(t) === taskLine(r)))
        return;
      rows.set(r.id, r);
    }
    for (const t of raw) add(extract(t, k, ds, (t.due || t.timeDay) === ds ? t : null));
    const records = [...Object.values(page), ...Object.values(queued)];
    records.filter((r) => !r.activityOnly).forEach(add);
    for (const r of records) {
      if (!r.activityOnly || r.box !== k || r.due !== ds) continue;
      const old = rows.get(r.id);
      add(old ? { ...old, plus: { ...old.plus, log: r.plus?.log || [] }, delayHistory: r.delayHistory } : r);
    }
    const seen = new Set(daily.map((t) => t.gcalId));
    for (const e of events) {
      if (e.box !== k || seen.has(e.eventId)) continue;
      seen.add(e.eventId);
      const matches = (t) => (e.sourceId ? t.id === e.sourceId : t.text.trim() === e.text);
      if (daily.some((t) => matches(t) && (t.from === k || t.time === e.time))) continue;
      const saved = [...rows.values()];
      if (saved.some((t) => t.eventId === e.eventId || (matches(t) && t.time === e.time))) continue;
      const candidates = raw.filter(matches);
      const sameTitle = events.filter((x) => x.box === k && x.text === e.text);
      const t = candidates.length === 1 && sameTitle.length === 1 ? candidates[0] : null;
      const old = t && rows.get(t.id);
      if (old?.time || old?.eventId) continue;
      const id = t ? t.id : 'calendar-' + e.eventId;
      rows.set(id, { ...old, ...e, id });
    }
    return [...rows.values()]
      .map((r) => ({
        ...normTask(r),
        historical: true,
        google: !!r.google,
        historyEventId: r.eventId || '',
        status: r.status || '',
        dur: r.dur || 0,
      }))
      .sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  }
  function label(t) {
    if (!t.time) return t.google ? 'Google 종일 일정' : t.dur ? '계획 · 시간 미정' : '';
    const [h, m] = t.time.split(':').map(Number),
      end = h * 60 + m + Number(t.dur);
    const pad = (v) => String(v).padStart(2, '0');
    return (
      (t.google ? 'Google 계획 ' : '계획 ') +
      t.time +
      (t.dur ? '–' + pad(Math.floor(end / 60) % 24) + ':' + pad(end % 60) : '')
    );
  }
  function details(t) {
    const lines = [label(t), t.place];
    for (const a of DiaryCore.activity(t)) {
      const mins = a.ms > 0 ? Math.round(a.ms / 60000) + '분' : '';
      const actual = a.record?.actualStart;
      const at =
        actual ||
        (a.source === 'log' && a.start && a.ms > 0
          ? new Date(a.start).toLocaleTimeString('ko-KR', {
              hour12: false,
              hour: '2-digit',
              minute: '2-digit',
            })
          : '');
      lines.push([mins || actual ? '실제' : '기록', at, mins, a.note].filter(Boolean).join(' '));
    }
    return lines.filter(Boolean).join('\n');
  }
  function render(k, open) {
    const past = curDate < todayStr();
    $(k + 'AddBtn').classList.toggle('hidden', past);
    $(k + 'Wrap')
      .querySelector('.inbox-hint')
      .classList.toggle('hidden', past);
    if (!past) return false;
    const list = items(k);
    $(k + 'Head').classList.toggle('hidden', !list.length);
    $(k + 'Wrap').classList.toggle('hidden', !open || !list.length);
    $(k + 'Arrow').classList.remove('hidden');
    $(k + 'Arrow').classList.toggle('closed', !open);
    $(k + 'Arrow').textContent = open ? '－' : '＋';
    $(k + 'Note').textContent = '이날의 기록 · ' + list.length + '건';
    $(k + 'List').innerHTML = list
      .map(
        (t) =>
          '<div class="slot-entry" data-tid="' +
          esc(t.id) +
          '"><strong>' +
          esc(t.text) +
          '</strong><div>' +
          esc(details(t)) +
          '</div></div>',
      )
      .join('');
    return true;
  }
  return { remember, captureActivity, pending, restore, write, load, items, details, render };
})();
