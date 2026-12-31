/* Reconcile only explicit Calendar links. A missing item in a daily list is never a deletion. */
(() => {
  'use strict';
  const jobs = new Map(),
    verified = new Map(),
    removed = new Set();
  let checking,
    last = 0,
    epoch = 0;
  const all = () => [...day.cats.flatMap((c) => c.tasks), ...inbox, ...priv];
  const key = (t) => t.gcalCalendar || 'all';
  const path = (id, k) => '/api/events/' + encodeURIComponent(id) + '?calendar=' + encodeURIComponent(k);
  const get = (url) => withTimeout(calendarApiFetch(url, { method: 'GET' }), 11000);
  const norm = (s) =>
    String(s || '')
      .replace(/^✔\s*/, '')
      .trim();
  const start = (e) => e.start?.dateTime || e.start?.date || e.start;
  const end = (e) => e.end?.dateTime || e.end?.date || e.end;
  const dayOf = (v) => {
    const d = new Date(v);
    return /^\d{4}-\d\d-\d\d$/.test(v)
      ? v
      : !isNaN(d)
        ? [
            d.getFullYear(),
            String(d.getMonth() + 1).padStart(2, '0'),
            String(d.getDate()).padStart(2, '0'),
          ].join('-')
        : '';
  };
  const stamp = (t) => [t.due || t.timeDay || curDate, t.time || '', t.time ? +t.dur || 60 : 0].join('/');
  function timing(e) {
    const a = start(e),
      b = end(e),
      ds = dayOf(a);
    if (!ds) throw Error('date');
    const whole = e.allDay || e.all_day || String(a).length === 10;
    const duration = whole ? 0 : Math.round((+new Date(b) - new Date(a)) / 60000);
    if (!whole && !(duration > 0 && duration <= 1440)) throw Error('duration');
    const time = whole ? '' : hhmm(a);
    return { ds, time, duration, sig: [ds, time, duration].join('/') };
  }
  function localChanged(t) {
    if (t.plus?.calWhen) return t.plus.calWhen !== stamp(t);
    if (!t.gcalSig) return false;
    return t.gcalSig.split('|').slice(0, 3).join('|') !== calSig(t).split('|').slice(0, 3).join('|');
  }
  function changed(t) {
    if (priv.includes(t)) markPriv();
    else if (inbox.includes(t)) markInbox();
    else if (taskStillLive(t)) markDirty();
  }
  async function persist(t) {
    changed(t);
    if (!taskStillLive(t)) return false;
    if (priv.includes(t) || inbox.includes(t)) {
      const p = priv.includes(t);
      for (let i = 0; i < 100 && (p ? privWriteInFlight : inboxWriteInFlight); i++)
        await new Promise((r) => setTimeout(r, 65));
      if (p ? privWriteInFlight : inboxWriteInFlight) return false;
      return p ? savePriv() : saveInbox();
    }
    return saveNowConfirmed();
  }
  function paint() {
    if (!isEditing()) {
      renderCats();
      renderInbox();
      renderPriv();
    } else
      document.querySelectorAll('.task[data-tid]').forEach((row) => {
        const t = all().find((v) => v.id === row.dataset.tid);
        if (t)
          refreshTaskMeta(row, t, {
            cat: day.cats.find((c) => c.tasks.includes(t)),
            inbox: !day.cats.some((c) => c.tasks.includes(t)),
            rerender: renderAll,
          });
      });
    refreshScheduleDrawer();
    window.Desk?.refreshCalendar?.();
  }
  async function listed(k, ds) {
    const j = await get('/api/events?date=' + ds + '&calendar=' + encodeURIComponent(k)),
      keys = k === 'all' ? ['work', 'family'] : [k];
    return keys.flatMap((a) => {
      const b = j?.calendars?.[a];
      if (!Array.isArray(b?.events) || b.error) throw Error('list');
      return b.events.filter((e) => e?.id && e.status !== 'cancelled');
    });
  }
  async function direct(id, k, ds) {
    let j;
    try {
      j = await get(path(id, k));
    } catch (e) {
      if (e.status === 410) return null;
      if (e.status !== 404) throw e;
      // Distinguish an inaccessible calendar, an outdated list or a missing route from a deleted item.
      if ((await listed(k, ds)).some((e) => e.id === id)) throw Error('inconsistent');
      if (k !== 'all') {
        try {
          j = await get(path(id, 'all'));
        } catch (ex) {
          if ([404, 410].includes(ex.status)) return null;
          throw ex;
        }
      } else return null;
    }
    const ev = j?.event;
    if (ev?.id === id && ev.status === 'cancelled') return null;
    if (!ev || ev.id !== id) throw Error('unverified');
    return { ev, k: j.calendar || k, ...timing(ev) };
  }
  function detach(t, clear = true) {
    const id = t.gcalId;
    cancelCalendarSync(id);
    clearSchedulePending(t);
    t.gcalId = t.gcalCalendar = t.gcalSig = '';
    const p = (t.plus ||= {});
    delete p.calWhen;
    delete p.calAttempt;
    p.calRevision = uid8() + uid8();
    if (clear) t.due = t.timeDay = t.time = '';
  }
  function gone(id, k) {
    removed.add(id);
    markCalendarTombstone(id, k);
    for (const t of all().filter((t) => t.gcalId === id)) {
      const keep = localChanged(t);
      detach(t, !keep);
      changed(t);
    }
  }
  function apply(t, remote) {
    const before = calSig(t) === t.gcalSig;
    t.due = remote.ds;
    t.time = remote.time;
    t.timeDay = t.time ? t.due : '';
    if (remote.time) t.dur = remote.duration;
    (t.plus ||= {}).calWhen = stamp(t);
    t.gcalCalendar = remote.k;
    t.gcalSig = before ? calSig(t) : '';
    cancelCalendarSync(t.gcalId);
    changed(t);
  }
  // Only the two floating lists roll over. Never modify the original Google event.
  const expiredBox = (t) => (priv.includes(t) || inbox.includes(t)) && DiaryCore.pastExecution(t, todayStr());
  const linkedId = (t) => t.gcalId || (expiredBox(t) && t.plus?.calAttempt?.id);
  async function check(manual = false, expiredOnly = false) {
    if (!USER || !dayReady || window.Pocket?.busy) return;
    const ds = curDate,
      user = USER,
      gen = epoch;
    if (checking?.ds === ds) return checking.promise;
    if (
      !manual &&
      !expiredOnly &&
      Date.now() - last < 45000 &&
      checking?.date === ds &&
      ![...inbox, ...priv].some((t) => linkedId(t) && expiredBox(t))
    )
      return;
    const targets = all().filter((t) => {
      if (expiredBox(t)) return !!linkedId(t);
      if (!t.gcalId || expiredOnly) return false;
      const date = t.due || t.timeDay || ds;
      if (manual) return (!inbox.includes(t) && !priv.includes(t)) || date === ds;
      return date >= todayStr() && (date === ds || (ds === todayStr() && !t.done));
    });
    const groups = [...new Set(targets.map(linkedId))];
    const ok = () => USER === user && ds === curDate && gen === epoch && dayReady && !window.Pocket?.busy;
    if (!groups.length) {
      if (manual) toast('이 페이지에 연결된 Google 일정이 없어요');
      return;
    }
    const run = async () => {
      let skipped = 0,
        cleared = 0,
        expired = 0,
        moved = 0,
        n = 0,
        conflict = 0;
      const work = async () => {
        while (n < groups.length && ok()) {
          const id = groups[n++],
            ts = targets.filter((t) => linkedId(t) === id),
            t = ts[0],
            k = t?.gcalId ? key(t) : t?.plus?.calAttempt?.key || 'all';
          if (
            !t ||
            jobs.has(taskLine(t)) ||
            calSyncQueue.has(id) ||
            (!manual && !expiredBox(t) && Date.now() - (verified.get(id) || 0) < 60000)
          ) {
            skipped++;
            continue;
          }
          const prev = new Map(ts.map((x) => [x, calSig(x)])),
            ticket = verified.get(id);
          try {
            const r = await direct(id, k, t.due || t.timeDay || ds);
            if (
              !ok() ||
              !taskStillLive(t) ||
              linkedId(t) !== id ||
              prev.get(t) !== calSig(t) ||
              ticket !== verified.get(id) ||
              jobs.has(taskLine(t)) ||
              calSyncQueue.has(id) ||
              isEditing()
            ) {
              skipped++;
              continue;
            }
            verified.set(id, Date.now());
            // A missing response or network failure never reaches this branch.
            // Check the event ID first in case the user moved it forward in Google.
            const pastEvent =
              r && DiaryCore.pastExecution({ due: r.ds, time: r.time, dur: r.duration }, todayStr());
            for (const x of ts) {
              if (
                !taskStillLive(x) ||
                linkedId(x) !== id ||
                prev.get(x) !== calSig(x) ||
                jobs.has(taskLine(x))
              )
                continue;
              if (expiredBox(x) && (pastEvent || !r)) {
                if (r || !x.gcalId) DiaryDays.remember(x, r);
                else DiaryDays.captureActivity(x);
                detach(x);
                delete x.plus.unpacked;
                changed(x);
                expired++;
                continue;
              }
              if (!r) {
                gone(id, k);
                cleared++;
                break;
              }
              if (stamp(x) === r.sig) continue;
              if (localChanged(x)) {
                conflict++;
                continue;
              }
              if (!x.gcalId) {
                x.gcalId = id;
                delete x.plus.calAttempt;
              }
              apply(x, r);
              moved++;
            }
          } catch {
            skipped++;
          }
        }
      };
      await Promise.all([work(), work(), work()]);
      if (!ok()) return;
      let saved = true;
      if (cleared || moved || expired) {
        paint();
        saved = (await Promise.all([saveNowConfirmed(), saveInbox(), savePriv()])).every(Boolean);
      }
      if (!ok()) return;
      let msg = [
        !saved ? '저장 확인 필요' : '',
        '연결 ' + groups.length + '건',
        expired ? '지난 실행일 정리 ' + expired + '건' : '',
        cleared ? '삭제 반영 ' + cleared + '건' : '',
        moved ? '시간 변경 ' + moved + '건' : '',
        conflict ? '수정 대기 ' + conflict + '건' : '',
        skipped ? '확인 보류 ' + skipped + '건' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      if (manual || cleared || moved || expired) toast(msg);
      if (!$('schedDrawer').classList.contains('hidden')) $('schedState').textContent = msg;
    };
    const rec = (checking = { ds, promise: run() });
    try {
      await rec.promise;
    } finally {
      if (checking === rec) {
        if (!expiredOnly) last = Date.now();
        checking = { date: ds };
      }
    }
  }
  function queue(t, fn, coalesce = false) {
    const id = taskLine(t),
      u = USER,
      prior = jobs.get(id);
    if (prior && coalesce) return prior;
    const job = Promise.resolve(prior)
      .catch(() => {})
      .then(() => (USER === u ? fn() : false))
      .finally(() => {
        if (jobs.get(id) === job) jobs.delete(id);
      });
    jobs.set(id, job);
    return job;
  }
  async function eventId(t) {
    const seed = ['daily-log', USER.uid, taskLine(t), t.plus?.calRevision || '0'].join('/');
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
    return (
      'da' +
      Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 40)
    );
  }
  function same(e, body) {
    try {
      return timing(e).sig === timing(body).sig && norm(e.title || e.summary) === norm(body.summary);
    } catch {
      return false;
    }
  }
  // Reserve a new Calendar insertion across tabs and devices. No title or note in the lock.
  async function reserve(id) {
    const ref = db.ref('diaries/' + USER.uid + '/calendarRequests/' + id);
    const token = uid8() + uid8();
    const s = await withTimeout(
      ref.transaction(
        (old) => {
          if (old && Date.now() - old.at < 90000) return;
          return { at: Date.now(), token };
        },
        undefined,
        false,
      ),
      10000,
    );
    if (!s.committed || s.snapshot.val()?.token !== token) return null;
    return () =>
      ref
        .transaction((old) => (old == null || old.token === token ? null : undefined), undefined, false)
        .catch(() => {});
  }
  async function write(t, cat, rerender, explicit) {
    if (!t.text.trim() || (!t.due && !t.time && !t.gcalId)) {
      if (explicit) toast('내용과 실행일 또는 시간을 입력해 주세요');
      return false;
    }
    const uid = USER,
      ds = curDate,
      id = t.gcalId;
    if (!id && !explicit) return false;
    const sig = calSig(t),
      p = (t.plus ||= {}),
      k = t.gcalCalendar || p.calAttempt?.key || calendarKeyFromTarget(),
      body = calBody(t, cat),
      when = stamp(t);
    const valid = () =>
      USER === uid &&
      ds === curDate &&
      t.gcalId === id &&
      taskStillLive(t) &&
      dayOwner === ds &&
      !window.Pocket?.busy;
    if (!valid()) return false;
    cancelCalendarSync(id);
    let sent = false,
      unlock;
    try {
      let j,
        method = id ? 'PATCH' : 'POST',
        url = id ? path(id, k) : '/api/events?calendar=' + k;
      if (id) {
        const r = await direct(id, k, t.due || t.timeDay || ds);
        if (!valid()) return false;
        if (!r) {
          gone(id, k);
          paint();
          toast('Google에서 삭제된 일정이에요. 업무와 메모는 남겼어요.');
          return false;
        }
        if (r.sig !== when) {
          if (!explicit) {
            if (!localChanged(t)) {
              apply(t, r);
              paint();
              toast('Google에서 바뀐 시간을 반영했어요. 수정할 내용은 다시 확인해 주세요.');
            } else toast('시간 변경은 캘린더 수정으로 확인해 주세요');
            return false;
          }
          if (
            !(await askConfirm(
              '현재 Google 일정은 ' +
                r.ds +
                ' ' +
                (r.time || '종일') +
                '입니다. Diary의 실행 일정으로 바꿀까요?',
              { title: '시간 변경 확인', ok: '변경하기' },
            ))
          )
            return false;
        }
      } else {
        const suggested = p.calAttempt?.id || (await eventId(t));
        const run = p.calAttempt?.ds || dayOf(start(body));
        if (p.calAttempt) {
          try {
            const prev = await get(path(suggested, k));
            if (prev?.event?.id === suggested && prev.event.status !== 'cancelled') j = prev;
          } catch (ex) {
            if (![404, 410].includes(ex.status)) throw ex;
          }
        }
        if (!j) {
          if (!valid()) return false;
          unlock = await reserve(suggested);
          if (!unlock) {
            toast('다른 화면에서 등록하고 있어요. 잠시 후 다시 확인해 주세요.');
            return false;
          }
          let choices = await listed(k, run);
          if (run !== dayOf(start(body)))
            choices = [
              ...new Map(choices.concat(await listed(k, dayOf(start(body)))).map((e) => [e.id, e])).values(),
            ];
          const owned = choices.filter(
            (e) =>
              e.id === suggested ||
              e.extendedProperties?.private?.diaryTaskId === t.id ||
              e.diaryTaskId === t.id,
          );
          const exact = choices.filter((e) => same(e, body));
          if (owned.length > 1 || (!owned.length && exact.length > 1)) {
            toast('같은 일정이 여러 건 있어 등록을 멈췄어요. 기존 일정을 확인해 주세요.');
            return false;
          }
          if (owned.length) {
            const r = await direct(owned[0].id, k, run);
            if (!r) throw Error('deleted');
            j = { event: r.ev, calendar: r.k };
          } else if (exact.length) {
            const e = exact[0];
            if (all().some((x) => x.gcalId === e.id)) {
              toast('같은 일정이 다른 업무에 연결되어 있어요');
              return false;
            }
            if (
              !(await askConfirm(
                '같은 제목과 시간의 일정이 있어요. 이 일정에 연결하면 이후 수정과 삭제도 함께 반영됩니다.',
                { title: '기존 일정에 연결할까요?', ok: '연결', cancel: '등록 취소' },
              ))
            )
              return false;
            const r = await direct(e.id, k, run);
            if (!r || !same(r.ev, body)) throw Error('changed');
            j = { event: r.ev, calendar: r.k };
          } else if (
            p.calAttempt &&
            !(await askConfirm(
              '이전 요청의 응답을 받지 못했어요. 기존 일정이 있는지 확인한 뒤 다시 시도해 주세요.',
              { title: '다시 등록할까요?', ok: '재시도', cancel: '취소' },
            ))
          )
            return false;
        }
        if (!j) {
          if (!valid() || sig !== calSig(t)) return false;
          body.id = suggested;
          p.calAttempt = { id: suggested, key: k, ds: dayOf(start(body)) };
          if (!(await persist(t))) {
            toast('Diary 저장이 확인되면 다시 등록해 주세요');
            return false;
          }
        }
      }
      if (!valid() || sig !== calSig(t)) {
        toast('일정이 변경되었어요. 다시 확인해 주세요');
        return false;
      }
      if (!id && j?.event?.id && all().some((x) => x !== t && x.gcalId === j.event.id)) {
        toast('이미 다른 업무에 연결된 일정이에요');
        return false;
      }
      const reused = !!j;
      if (!j) {
        markSchedulePending(t, cat);
        toast('Google Calendar에 반영하고 있어요');
        sent = true;
        try {
          j = await withTimeout(calendarApiFetch(url, { method, body: JSON.stringify(body) }), 18000);
        } catch (e) {
          if (!id && e.status === 409) {
            j = await get(path(body.id, k));
            if (j?.event?.id !== body.id || j.event.status === 'cancelled') throw e;
          } else throw e;
        }
      }
      const linked = j?.event?.id || id;
      if (!linked || !valid() || (id && linked !== id) || j?.event?.status === 'cancelled')
        throw Error('link');
      t.gcalId = linked;
      t.gcalCalendar = j.calendar || k;
      t.gcalSig = reused || (!id && j.event?.start && !same(j.event, body)) ? '' : sig;
      p.calWhen = when;
      delete p.calAttempt;
      verified.set(linked, Date.now());
      removed.delete(linked);
      const saved = await persist(t);
      if (USER !== uid || curDate !== ds) return false;
      if (rerender && !isEditing()) rerender();
      paint();
      toast(
        saved
          ? reused
            ? '기존 일정에 연결했어요. 상세 내용은 수정 버튼으로 반영하세요.'
            : 'Google Calendar에 ' + (id ? '수정' : '등록') + '했어요'
          : 'Google 반영 완료 · Diary 저장 확인 필요',
      );
      return true;
    } catch (e) {
      if (id && valid()) {
        t.gcalSig = '';
        changed(t);
        if (!isEditing()) paint();
      }
      toast(
        sent && !id
          ? '등록 결과를 확인하지 못했어요. 다시 누르면 기존 일정부터 확인해요.'
          : 'Google 일정을 확인할 수 없어 변경을 보류했어요',
      );
      return false;
    } finally {
      clearSchedulePending(t);
      if (unlock) unlock();
    }
  }
  async function erase(t) {
    const id = t.gcalId,
      k = key(t);
    if (!id) return true;
    cancelCalendarSync(id);
    clearSchedulePending(t);
    try {
      try {
        await withTimeout(calendarApiFetch(path(id, k), { method: 'DELETE' }), 14000);
      } catch (e) {
        if (e.status !== 410 && (e.status !== 404 || (await direct(id, k, t.due || t.timeDay || curDate))))
          throw e;
      }
      removed.add(id);
      markCalendarTombstone(id, k);
      verified.delete(id);
      detach(t, false);
      return true;
    } catch {
      return false;
    }
  }
  $('linkCheck').onclick = () => {
    $('settingsMenu').classList.add('hidden');
    check(true);
  };
  $('schedCheck').onclick = () => check(true);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check();
  });
  window.addEventListener('online', () => check());
  window.DiaryLinks = {
    reset() {
      epoch++;
      checking = null;
      verified.clear();
      removed.clear();
      jobs.clear();
    },
    check,
    same,
    detach,
    listed,
    timing,
    has: (t) => jobs.has(taskLine(t)),
    valid: (e) => !removed.has(e.id) && e.status !== 'cancelled',
    send: (t, c, fn, explicit = false) => queue(t, () => write(t, c, fn, explicit), explicit && !t.gcalId),
    erase: (t) => queue(t, () => erase(t)),
    async settle() {
      await Promise.allSettled([...jobs.values()]);
    },
  };
  if (USER && dayReady) check();
})();
