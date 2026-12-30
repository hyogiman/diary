/* The active list and the drawer change in a single multi-location database update. */
(() => {
  'use strict';
  const DAY = 86400000,
    TTL = 30 * DAY;
  let busy = false,
    seq = 0,
    cache = {};
  const copy = (v) => JSON.parse(JSON.stringify(v, (k, x) => (k === 'open' || k === '_ov' ? undefined : x)));
  const root = () => db.ref('diaries/' + USER.uid);
  const line = (t) => String(t.origin || t.id);
  const valid = (r) => r && r.task?.id && r.at > 0;
  const expired = (r, at = Date.now()) => r.kind === 'trash' && at >= Number(r.at) + TTL;
  const crumb = (r) =>
    r.box === 'priv' ? '개인 용무함' : r.box === 'inbox' ? '기타 업무함' : r.cat?.name || '이름 없는 묶음';
  const locationOf = (t) => (priv.includes(t) ? 'priv' : inbox.includes(t) ? 'inbox' : 'day');
  const list = (box) => (box === 'priv' ? priv : box === 'inbox' ? inbox : day.cats.flatMap((c) => c.tasks));
  const fail = (msg) => {
    throw Object.assign(new Error(msg), { notice: msg });
  };
  const path = (kind, id) => 'taskDrawers/' + kind + '/' + id;
  async function read(kind) {
    const user = USER;
    const ref = root().child('taskDrawers/' + kind);
    const snap = await withTimeout(ref.get(), 10000);
    if (USER !== user) throw Error('account');
    const out = {},
      del = {};
    for (const [id, r] of Object.entries(snap.val() || {})) {
      if (!valid(r)) continue;
      r.kind = kind;
      r.id = id;
      if (expired(r)) {
        if (!r.claim || Date.now() - r.claim.at > 120000) del[id] = null;
      } else out[id] = r;
    }
    if (Object.keys(del).length) await ref.update(del);
    if (USER !== user) throw Error('account');
    cache[kind] = out;
    return out;
  }
  function reset() {
    cache = {};
    seq++;
  }
  async function sweep() {
    if (!USER || busy) return;
    try {
      await read('trash');
    } catch {}
  }
  async function omit(sources) {
    try {
      const sets = await Promise.all(['saved', 'trash'].map(read));
      const lines = new Map();
      for (const rec of sets.flatMap((o) => Object.values(o))) {
        const k = line(rec.task),
          prev = lines.get(k);
        if (!prev || rec.date > prev.date || (rec.date === prev.date && rec.at > prev.at)) lines.set(k, rec);
      }
      for (const s of sources)
        for (const c of s.data.cats)
          c.tasks = c.tasks.filter((t) => {
            const removed = lines.get(line(t));
            return (
              !removed || removed.date < s.date || (removed.date === s.date && removed.at < s.data.restoredAt)
            );
          });
    } catch {
      toast('보관함을 확인하지 못했어요. 이월할 항목을 확인해 주세요.');
    }
  }
  async function guard(fn) {
    if (busy || !dayReady || !USER) return false;
    busy = true;
    const u = USER;
    const blocks = ['appView', 'deskModal', 'settingsMenu'].map($);
    blocks.forEach((b) => {
      b.inert = true;
    });
    try {
      if (navigator.onLine === false) fail('인터넷에 연결한 뒤 다시 시도해 주세요.');
      return await fn(() => {
        if (USER !== u || !dayReady || dayOwner !== curDate) fail('페이지가 바뀌어 작업을 중단했어요.');
      });
    } catch (e) {
      toast(e.notice || '저장소에 연결할 수 없어요. 연결과 저장 상태를 확인해 주세요.');
      return false;
    } finally {
      busy = false;
      blocks.forEach((b) => {
        b.inert = false;
      });
    }
  }
  async function prepare(box, check) {
    if ((box === 'priv' && !privReady) || (box === 'inbox' && !inboxReady))
      fail('목록을 불러온 뒤 다시 시도해 주세요.');
    await DiaryLinks.settle();
    await flushSave();
    const pending = await getPending();
    if (
      saveInFlight ||
      inboxWriteInFlight ||
      privWriteInFlight ||
      dirty ||
      inboxDirty ||
      privDirty ||
      pending.includes(box === 'day' ? 'day:' + curDate : box)
    )
      fail('기존 변경을 서버에 저장한 뒤 다시 시도해 주세요.');
    check();
    const ref = box === 'day' ? dayRef(curDate) : root().child(box);
    const raw = (await withTimeout(ref.get(), 7000)).val();
    check();
    if (box === 'day') {
      if ((raw?.updatedAt || 0) !== curTs || pendingRemote) fail('다른 기기의 변경을 먼저 불러와 주세요.');
    } else {
      const rows = Object.values(raw || {}).map(normTask);
      // Realtime Database omits empty children and may change object key order.
      const canonical = (x) => {
        if (x == null) return undefined;
        if (typeof x !== 'object') return x;
        const pairs = Object.keys(x)
          .sort()
          .filter((k) => k !== 'open')
          .map((k) => [k, canonical(x[k])])
          .filter(([, v]) => v !== undefined);
        return pairs.length ? Object.fromEntries(pairs) : undefined;
      };
      const simplified = (items) => JSON.stringify(canonical(items.map((t) => normTask(t))));
      if (simplified(rows) !== simplified(list(box)))
        fail('다른 기기의 목록이 달라요. 새로고침 후 다시 시도해 주세요.');
    }
  }
  async function commit(box, next, updates, check, why = '내용이 바뀌기 직전') {
    check();
    const ds = curDate,
      stamp = Math.max(Date.now(), curTs + 1),
      old = lastSelfTs;
    let clean = copy(next),
      undo;
    if (box === 'day') {
      clean.diary = packDiary(clean.diary);
      if (!clean.cats.length) clean.prioOrder = [];
      if (isDayEmpty(clean)) clean = null;
      else clean.updatedAt = stamp;
      updates[ds.replaceAll('-', '/')] = clean;
      undo = stageUndo(updates, ds, dayBase || {}, why);
      lastSelfTs = clean ? stamp : 0;
    } else {
      updates[box] = clean.length ? clean : null;
      updates[box + 'Ts'] = stamp;
    }
    try {
      await root().update(updates);
    } catch (err) {
      lastSelfTs = old;
      throw err;
    }
    check();
    if (box === 'day') {
      if (ds !== curDate) return;
      if (undo.user === USER) {
        finishUndo(undo).catch(() => {});
        pushLocalVer(ds, dayBase || {}, why);
      }
      dayBase = clean;
      curTs = lastSelfTs;
      day = normalize(clean || {});
      pendingRemote = null;
      patchYearCache(ds, clean);
      dropDraft(ds);
      $('saveState').textContent = '✓ 저장됨';
    } else if (box === 'priv') priv = next.map(normTask);
    else inbox = next.map(normTask);
    renderSheet();
    refreshScheduleDrawer();
    Desk.schedule();
    Desk.refreshCalendar();
  }
  function capture(t, kind, kill) {
    const box = locationOf(t),
      cat = day.cats.find((c) => c.tasks.includes(t));
    const task = normTask(t);
    if (kill || kind === 'saved') {
      task.gcalId = task.gcalCalendar = task.gcalSig = '';
      delete task.plus.calWhen;
      delete task.plus.calAttempt;
      task.plus.calRevision = uid8() + uid8();
    }
    return copy({
      task,
      kind,
      box,
      at: Date.now(),
      date: curDate,
      idx: (cat?.tasks || list(box)).indexOf(t),
      cat: cat
        ? {
            id: cat.id,
            name: cat.name || '',
            origin: cat.origin || cat.id,
            priv: !!cat.priv,
            color: cat.color || 0,
            weekGoal: cat.weekGoal || '',
          }
        : null,
    });
  }
  async function move(tasks, kind = 'trash', cat = null, whole = false) {
    if (busy || !USER || !dayReady) return false;
    if (
      tasks.some((t) => t.plus?.calAttempt && !t.gcalId) &&
      !(await askConfirm(
        '응답을 받지 못한 Google 등록 요청이 있어요. Google에 일정이 남아 있을 수 있습니다. 그래도 옮길까요?',
        { title: 'Google 일정 확인 필요', ok: '옮기기' },
      ))
    )
      return;
    const archive = kind === 'saved',
      box = whole || cat ? 'day' : locationOf(tasks[0]);
    const ds = curDate,
      targets = tasks.slice();
    if (targets.some((t) => DiaryLinks.has(t))) return toast('캘린더 반영이 끝난 뒤 다시 시도해 주세요');
    const linked = targets.filter((t) => t.gcalId);
    const name = whole
      ? '이 날짜 전체 삭제'
      : cat
        ? '카테고리 삭제'
        : archive
          ? '보관함으로 옮길까요?'
          : '휴지통으로 옮길까요?';
    const desc =
      (whole
        ? ds + '의 전체 내용은 ‘이 날짜 되돌리기’에 보관해요. '
        : cat
          ? '카테고리와 메모는 ‘이 날짜 되돌리기’에 보관해요. '
          : '') +
      (archive
        ? '세부 내용과 시각은 유지하고, 꺼낼 때 오늘 날짜로 옮겨요. 기존 기한은 비워요.'
        : '업무 ' + targets.length + '건은 30일 동안 복원할 수 있어요.') +
      (linked.length
        ? '\n연결된 Google 일정 ' + linked.length + '건도 지울까요? 복원 시 자동 등록되지 않아요.'
        : '');
    const action = linked.length
      ? await askChoice({
          title: name,
          desc,
          options: [
            { value: 'keep', label: 'Google 일정은 유지', kind: 'primary' },
            { value: 'remove', label: '일정도 삭제', kind: 'danger' },
            { value: null, label: '취소', kind: 'cancel' },
          ],
        })
      : (await askConfirm(desc, {
            title: name,
            ok: whole || cat ? '삭제' : archive ? '보관' : '휴지통으로',
            danger: !archive,
          }))
        ? 'keep'
        : null;
    if (
      !action ||
      ds !== curDate ||
      targets.some((t) => !taskStillLive(t)) ||
      (cat && !day.cats.includes(cat))
    )
      return false;
    return guard(async (check) => {
      for (const t of targets) {
        if (!Desk.stopFor(t)) return false;
        cancelCalendarSync(t.gcalId);
      }
      await prepare(box, check);
      if (targets.some((t) => !taskStillLive(t)) || (cat && !day.cats.includes(cat)))
        fail('목록이 바뀌었어요. 다시 선택해 주세요.');
      const changes = {},
        ids = new Set(targets.map((t) => t.id)),
        records = {};
      for (const t of targets) {
        const row = capture(t, kind, action === 'remove'),
          key = uid8() + uid8() + uid8();
        changes[path(kind, key)] = row;
        records[key] = row;
      }
      const next = whole
        ? emptyDay()
        : box === 'day'
          ? copy(day)
          : copy(list(box)).filter((t) => !ids.has(t.id));
      if (box === 'day' && !whole) {
        if (cat) next.cats = next.cats.filter((c) => c.id !== cat.id);
        for (const c of next.cats) c.tasks = c.tasks.filter((t) => !ids.has(t.id));
        next.cats = next.cats.filter((c) => c.tasks.length || !autoDoneBoxOf(c));
        next.prioOrder = (next.prioOrder || []).filter((x) => !ids.has(x));
      }
      const why = whole
        ? '전체 삭제 직전'
        : cat
          ? '카테고리 삭제 직전'
          : archive
            ? '업무 보관 직전'
            : '업무 삭제 직전';
      await commit(box, next, changes, check, why);
      Object.assign((cache[kind] ||= {}), records);
      Desk.close();
      $('settingsMenu').classList.add('hidden');
      let missed = 0;
      if (action === 'remove') {
        for (const item of linked) {
          if (!(await DiaryLinks.erase(item))) missed++;
        }
      }
      toast(
        missed
          ? '업무 이동 완료 · Google 일정 ' + missed + '건은 삭제 확인이 필요해요'
          : archive
            ? '보관함에 넣었어요'
            : '업무를 휴지통으로 옮겼어요 · 30일 이내 복원 가능',
      );
      return true;
    });
  }
  function putBack(rec, ds) {
    const t = normTask(rec.task);
    if (t.time) t.plus.unpacked = true;
    if (rec.kind === 'saved') {
      t.due = ds;
      t.deadline = '';
      t.timeDay = t.time ? t.due : '';
      t.plus.review = '';
      t.plus.unpacked = true;
      t.gcalId = t.gcalSig = t.gcalCalendar = '';
      delete t.plus.calAttempt;
      delete t.plus.calWhen;
      t.plus.calRevision = uid8() + uid8();
    }
    return t;
  }
  // A cache-cold RTDB transaction may first receive null. In that case retry against
  // the server's current value, and always verify the returned claim before using it.
  async function claim(ref, token) {
    const result = await ref.transaction(
      (r) => {
        if (r == null) return null;
        if (!valid(r) || expired(r) || (r.claim && Date.now() - r.claim.at < 120000)) return;
        return { ...r, claim: { at: Date.now(), token } };
      },
      undefined,
      false,
    );
    if (!result.committed || result.snapshot.val()?.claim?.token !== token)
      fail('이미 옮겼거나 복원 기간이 지난 업무예요. 목록을 다시 열어 주세요.');
    return result;
  }
  async function release(ref, token) {
    await ref
      .transaction(
        (r) => (r == null ? null : r.claim?.token === token ? { ...r, claim: null } : undefined),
        undefined,
        false,
      )
      .catch(() => {});
  }
  async function restore(kind, id) {
    if (!USER || busy || !cache[kind]?.[id]) return;
    const rec = cache[kind][id],
      user = USER,
      box = rec.box;
    const target = kind === 'trash' ? rec.date : todayStr();
    if ((box === 'day' || kind === 'saved') && target !== curDate) {
      await loadDay(target);
      if (!dayReady || curDate !== target) return toast('해당 날짜를 불러오지 못했어요');
    }
    if (user !== USER || !cache[kind]?.[id]) return;
    const success = await guard(async (check) => {
      await prepare(box, check);
      if (box === 'day' && curDate !== target) fail('날짜가 바뀌었어요. 다시 선택해 주세요.');
      const ref = root().child(path(kind, id)),
        token = uid8() + uid8();
      const result = await claim(ref, token);
      try {
        check();
        const fresh = result.snapshot.val(),
          t = putBack(fresh, target);
        if ([...list('day'), ...priv, ...inbox].some((x) => x.id === t.id || line(x) === line(t)))
          fail('이 업무가 이미 목록에 있어 중복으로 꺼내지 않았어요.');
        const next = copy(box === 'day' ? day : list(box));
        let arr = next;
        if (box === 'day') {
          const c0 = fresh.cat;
          let c = next.cats.find((c) => c.id === c0.id || (c.origin || c.id) === (c0.origin || c0.id));
          if (!c) {
            c = { ...c0, id: target === fresh.date ? c0.id : uid8(), note: '', files: [], tasks: [] };
            next.cats.push(c);
          }
          arr = c.tasks;
        }
        arr.splice(Math.max(0, fresh.idx ?? arr.length), 0, t);
        await commit(box, next, { [path(kind, id)]: null }, check);
        if (cache[kind]) delete cache[kind][id];
        return true;
      } finally {
        if (cache[kind]?.[id]) await release(ref, token);
      }
    });
    if (success) {
      await Desk.original(curDate, rec.task.id);
      toast(
        kind === 'saved'
          ? '오늘 날짜로 꺼냈어요. 상세에서 일정을 조정할 수 있어요.'
          : '원래 목록에 복원했어요',
      );
      DiaryLinks.check();
    }
  }
  // Read and confirm today's existing sheet before appending. Nothing is moved out of the source.
  async function copyToToday(category, tasks, sourceDate) {
    if (busy || !USER || !dayReady || curDate !== sourceDate || !tasks.length) return;
    const target = todayStr(),
      user = USER;
    if (sourceDate !== target) {
      await loadDay(target);
      if (user !== USER || !dayReady || curDate !== target)
        return toast('오늘 일지를 열지 못해 복사하지 않았어요.');
    }
    const result = await guard(async (check) => {
      await prepare('day', check);
      if (curDate !== target || target !== todayStr()) fail('날짜가 바뀌었어요. 다시 선택해 주세요.');
      const next = copy(day);
      const seen = new Set();
      for (const t of list('day')) {
        if (sourceDate !== target) seen.add(line(t));
        if (t.plus?.copiedFrom) seen.add(t.plus.copiedFrom);
      }
      const additions = tasks.filter((t) => {
        if (seen.has(t.plus.copiedFrom)) return false;
        seen.add(t.plus.copiedFrom);
        return true;
      });
      if (!additions.length) fail('선택한 업무가 이미 오늘 목록에 있어요.');
      let dest = next.cats.find((c) => !c.priv && !isDoneCat(c) && (c.origin || c.id) === category.origin);
      if (!dest) {
        dest = { ...category, id: uid8(), note: '', files: [], tasks: [] };
        next.cats.push(dest);
      }
      dest.tasks.push(...additions);
      await commit('day', next, {}, check);
      return { cid: dest.id, count: additions.length };
    });
    if (!result || user !== USER || curDate !== target) return;
    await Desk.original(target);
    const el = Array.from($('catList').children).find((c) => c.dataset.cid === result.cid);
    el?.scrollIntoView({ block: 'center' });
    if (el) flashHit(el);
    const skipped = tasks.length - result.count;
    toast(
      '오늘로 ' +
        result.count +
        '건 복사했어요' +
        (skipped ? ' · 이미 있는 업무 ' + skipped + '건 제외' : ''),
    );
  }
  async function toTrash(id) {
    if (
      !(await askConfirm('30일 동안 원래 일정의 세부 내용을 복원할 수 있어요.', {
        title: '보관함에서 삭제할까요?',
        ok: '휴지통으로',
      }))
    )
      return;
    if (
      await guard(async (check) => {
        const ref = root().child(path('saved', id)),
          token = uid8() + uid8();
        const result = await claim(ref, token);
        try {
          check();
          const r = result.snapshot.val();
          delete r.claim;
          await root().update({
            [path('saved', id)]: null,
            [path('trash', uid8() + uid8())]: { ...r, at: Date.now(), kind: 'trash' },
          });
          delete cache.saved[id];
        } catch (err) {
          await release(ref, token);
          throw err;
        }
        return true;
      })
    )
      open('trash');
  }
  // Delete only the selected trash record. Never remove Google events or shared files here.
  async function purge(id) {
    const rec = cache.trash?.[id],
      user = USER;
    if (!user || !rec || busy) return false;
    if (
      !(await askConfirm(
        '「' +
          (rec.task.text?.trim() || '제목 없는 업무') +
          '」을 휴지통에서 영구 삭제합니다. 다시 복원할 수 없어요. 기존 Google 일정은 변경하지 않아요.',
        { title: '이 업무를 영구 삭제할까요?', ok: '영구 삭제', danger: true },
      ))
    )
      return false;
    if (USER !== user) return false;
    return guard(async (check) => {
      const ref = root().child(path('trash', id));
      check();
      const result = await ref.transaction(
        (r) => {
          // A cold RTDB transaction can initially see null and will retry with server data.
          if (r == null) return null;
          if (
            r.kind !== 'trash' ||
            r.task?.id !== rec.task.id ||
            r.at !== rec.at ||
            (r.claim && Date.now() - r.claim.at < 120000)
          )
            return;
          return null;
        },
        undefined,
        false,
      );
      check();
      if (!result.committed || result.snapshot.val() !== null)
        fail('다른 기기에서 이 업무를 처리하고 있어요. 휴지통을 다시 확인해 주세요.');
      if (cache.trash) delete cache.trash[id];
      toast('휴지통에서 이 업무를 영구 삭제했어요.');
      return true;
    });
  }
  async function open(kind = 'saved', forDay = '') {
    if (!USER || !dayReady || busy) return;
    const n = ++seq;
    $('settingsMenu').classList.add('hidden');
    const trash = kind === 'trash';
    const title = trash ? '휴지통' : '보관함';
    Desk.show(title, '<p>기록을 꺼내고 있어요…</p>', 'pocket');
    let rows;
    try {
      rows = Object.entries(await read(kind))
        .filter(([, r]) => !forDay || r.date === forDay)
        .sort((a, b) => b[1].at - a[1].at);
    } catch {
      if (n === seq)
        $('deskBody').textContent = '목록을 불러오지 못했어요. 연결을 확인하고 다시 열어 주세요.';
      return;
    }
    if (n !== seq || $('deskModal').classList.contains('hidden') || $('deskTitle').textContent !== title)
      return;
    const el = $('deskBody');
    const button = (act, l, cl = '') =>
      '<button type="button" class="dx-btn ' + cl + '" data-pocket="' + act + '">' + l + '</button>';
    el.innerHTML =
      '<div class="dx-actions pocket-tabs">' +
      button('saved', '보관함', trash ? '' : 'active') +
      button('trash', '휴지통', trash ? 'active' : '') +
      '</div><p class="dx-tip">' +
      (trash
        ? forDay
          ? forDay + ' 일지에서 삭제한 업무만 표시해요. 위의 휴지통을 누르면 전체를 볼 수 있어요.'
          : '삭제한 시각부터 30일 동안 원래 목록으로 복원할 수 있어요.'
        : '오늘 날짜로 꺼냅니다. 시각과 메모, 첨부는 유지하고 이전 기한은 비워요.') +
      '</p><input id="pocketSearch" placeholder="제목, 메모, 카테고리 검색" aria-label="업무 검색"><div id="pocketRows" class="' +
      kind +
      '"></div>';
    function draw() {
      const q = $('pocketSearch').value.trim().toLowerCase(),
        items = rows.filter(
          ([, r]) => !expired(r) && [r.task.text, r.task.note, crumb(r)].join(' ').toLowerCase().includes(q),
        );
      $('pocketRows').innerHTML =
        items
          .map(([id, r]) => {
            const t = r.task,
              until = +r.at + TTL;
            const info = [
              crumb(r),
              r.date,
              t.due ? '실행 ' + t.due : '',
              t.time,
              t.dur ? t.dur + '분' : '',
              t.deadline ? '기한 ' + t.deadline : '',
              t.place,
              t.files ? '첨부 ' + Object.keys(t.files).length + '개' : '',
            ].filter(Boolean);
            return (
              '<article class="pocket-row" data-pid="' +
              esc(id) +
              '"><strong>' +
              esc(t.text?.trim() || '제목 없는 업무') +
              '</strong><small>' +
              esc(info.join(' · ')) +
              '</small>' +
              (t.note ? '<details><summary>메모 보기</summary><p>' + esc(t.note) + '</p></details>' : '') +
              (trash
                ? '<p class="dx-tip">' +
                  Math.ceil((until - Date.now()) / DAY) +
                  '일 이내 · ' +
                  new Date(until).toLocaleString('ko-KR') +
                  '까지</p>'
                : '') +
              '<div class="dx-actions">' +
              button('restore', trash ? '원래 자리로 복원' : '오늘로 꺼내기', 'strong') +
              (trash ? button('purge', '영구 삭제', 'pocket-danger') : button('discard', '휴지통으로')) +
              '</div></article>'
            );
          })
          .join('') ||
        '<div class="pocket-empty">' + (q ? '일치하는 기록이 없어요.' : title + '이 비어 있어요.') + '</div>';
    }
    $('pocketSearch').oninput = draw;
    draw();
    el.querySelector('.dx-actions').onclick = (e) => {
      const a = e.target.dataset.pocket;
      if (a) open(a);
    };
    $('pocketRows').onclick = async (e) => {
      const a = e.target.dataset.pocket;
      if (!a) return;
      const row = e.target.closest('article'),
        id = row.dataset.pid;
      if (a === 'discard') return toTrash(id);
      if (a === 'restore') return restore(kind, id);
      if (trash && a === 'purge' && (await purge(id)) && n === seq && row.isConnected) {
        rows = rows.filter(([key]) => key !== id);
        draw();
      }
    };
  }
  $('openPocket').onclick = () => open();
  setInterval(sweep, 3600000);
  if (USER && dayReady) sweep();
  window.Pocket = {
    get busy() {
      return busy;
    },
    reset,
    open,
    move,
    copyToToday,
    restore,
    sweep,
    omit,
    expired,
    putBack,
  };
})();
