/* Store only a stamp name, stationery choices and an optional short heading in the day. */
window.DayDecor = (() => {
  const drawings = {
    bloom: [
      '봄꽃',
      '<path fill="#91c393" d="M38 36Q34 55 42 66M37 58Q19 60 17 44Q33 42 37 58M38 57Q43 41 60 46Q53 61 38 57Z"/><path fill="#ffa4b4" d="M24 18C20 1 40 0 41 17C54 4 67 23 49 29C66 38 47 54 39 39C35 57 13 49 23 34C3 36 6 15 24 18Z"/><circle fill="#ffe292" cx="33" cy="27" r="9"/>',
    ],
    kitty: [
      '고양이',
      '<path fill="#ffdf9d" d="M12 29L14 9Q15 6 29 20Q36 18 44 20L59 9L60 30Q73 62 36 62Q-1 62 12 29Z"/><path d="M22 36v4m27-4v4m-18 5q2 5 5 0q3 5 5 0M7 42l9 1m-10 7 10-2m40-5 9-1m-9 6 10 2M31 21l2 7m7-7-1 6"/><path stroke="#eb9274" stroke-width="5" d="M21 46h3m24 0h3"/>',
    ],
    stars: [
      '별똥별',
      '<path stroke="#ec9a77" stroke-width="5" d="M8 53Q12 34 30 21M15 59Q21 40 36 35M25 64L41 48"/><path fill="#ffdb72" d="M44 6Q47 3 51 22L65 28Q71 31 54 40L53 56Q52 60 39 48L24 52Q20 52 27 35L18 23Q16 19 35 19Z"/><path d="M37 29v3m10-2v3m-8 4q3 4 6 0"/>',
    ],
    cup: [
      '커피 한 잔',
      '<path stroke="#b18e7d" d="M25 19Q32 15 27 10M37 18Q44 13 38 6"/><path fill="#fff4da" d="M50 30Q72 23 65 42Q62 48 49 48Z"/><path fill="#98cfc7" d="M11 26Q11 61 28 61H39Q52 59 54 26Z"/><ellipse fill="#985733" cx="32" cy="26" rx="21" ry="5"/><path fill="#fff2e2" d="M32 50C17 39 29 35 32 41C39 34 46 42 32 50Z"/>',
    ],
    cherry: [
      '체리',
      '<path d="M18 45Q41 32 39 9Q41 18 52 39"/><path fill="#95c98b" d="M40 10Q52 3 63 17Q45 23 40 10Z"/><g fill="#f37d85"><circle cx="20" cy="49" r="14"/><circle cx="51" cy="48" r="14"/></g><path stroke="#fff" stroke-width="4" d="M13 46l3-3m28 2 3-3"/>',
    ],
    leaf: [
      '새싹',
      '<path fill="#8abc78" d="M36 40Q4 40 6 13Q34 10 36 40ZM36 43Q35 12 64 9Q70 38 36 43Z"/><path d="M19 24Q36 36 36 55M52 24L37 41"/><path fill="#e7b28b" d="M11 62Q34 36 61 62Z"/>',
    ],
    cloud: [
      '구름',
      '<path fill="#b4dfff" d="M18 52C-1 52 2 28 18 29C20 4 51 5 52 28C70 23 74 52 55 52Z"/><path d="M26 32v3m19-3v3m-13 4q4 6 8 0"/><path stroke="#839bd2" stroke-width="4" d="M23 58l-3 5m17-5-3 6m17-6-3 5"/>',
    ],
    heart: [
      '하트',
      '<path fill="#f99da3" d="M38 63C-22 26 17-5 34 23C54-8 91 24 38 63Z"/><path stroke="#fff4ed" stroke-width="5" d="M17 29q0-6 5-7"/><path d="M54 8l2-4m6 10 5-2"/>',
    ],
    book: [
      '독서',
      '<path fill="#9bbace" d="M6 17H65V60H6Z"/><path fill="#fff3d3" d="M36 57Q26 48 10 53V12Q25 8 36 16Q47 9 62 12V53Q45 49 36 57ZM36 16V57"/><path fill="#ed8985" d="M47 12V36L51 31L55 35V11Z"/><path d="M17 24l12 2m-12 7 12 2m-12 7 10 2"/>',
    ],
    sunny: [
      '햇살',
      '<circle fill="#ffd578" cx="36" cy="36" r="21"/><path d="M36 4v6m0 52v6M4 36h6m52 0h6M13 13l5 5m36 36 5 5m0-46-5 5M18 54l-5 5M28 31v4m16-4v4m-13 6q5 7 10 0"/>',
    ],
    moon: [
      '초승달',
      '<path fill="#ffe195" d="M44 6C-7 11 8 83 62 55C42 53 27 29 44 6Z"/><path fill="#d3b8f6" d="M54 14Q56 25 66 26Q56 29 55 38Q53 29 44 27Q53 25 54 14Z"/><path d="M22 35q4 6 8 0"/>',
    ],
  };
  const stamps = { '': '없음', ...Object.fromEntries(Object.entries(drawings).map(([k, v]) => [k, v[0]])) };
  const patterns = { '': '기본', dots: '도트', grid: '모눈', lines: '줄노트' };
  const tapes = { '': '기본', peach: '살구', sky: '하늘', mint: '민트', violet: '보라', gold: '노랑' };
  function clean(v) {
    if (!v || typeof v !== 'object') return null;
    const valid = (list, key) => (typeof key === 'string' && Object.hasOwn(list, key) ? key : '');
    const stamp = valid(stamps, v.stamp),
      paper = valid(patterns, v.paper),
      tape = valid(tapes, v.tape);
    const caption =
      typeof v.caption === 'string'
        ? Array.from(v.caption.replace(/\s+/g, ' ').trim()).slice(0, 24).join('')
        : '';
    return stamp || paper || tape || caption ? { stamp, paper, tape, caption } : null;
  }
  function sticker(k) {
    if (typeof k !== 'string' || !Object.hasOwn(drawings, k)) return '';
    return `<svg class="dec-stamp" role="img" aria-label="${stamps[k]}" viewBox="-4 -4 80 80" stroke="#604a40" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none">${drawings[k][1]}</svg>`;
  }
  function describe(v) {
    return [
      v.stamp && stamps[v.stamp],
      v.paper && patterns[v.paper],
      v.tape && tapes[v.tape] + ' 테이프',
      v.caption,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  function style(node, v) {
    node.dataset.paper = v?.paper || '';
    node.dataset.tape = v?.tape || '';
  }
  function render() {
    const v = clean(day.decor),
      box = $('sheetDecor');
    style($('todayView'), v);
    box.hidden = !v;
    box.innerHTML = v ? sticker(v.stamp) + `<span>${esc(v.caption)}</span>` : '';
    $('dayDecor').classList.toggle('decorated', !!v);
  }
  function cell(raw) {
    const v = clean(raw);
    return v
      ? `<span class="dec-cell" data-tape="${v.tape}" data-paper="${v.paper}">${sticker(v.stamp)}</span>`
      : '';
  }
  let painting = false;
  function toggle(value = !painting) {
    painting = value;
    $('calendarDecor').setAttribute('aria-pressed', String(value));
    $('calendarDecor').textContent = value ? '꾸미기 종료' : '달력 꾸미기';
    $('monthGrid').classList.toggle('painting', value);
    $('evtHint').textContent = value
      ? '꾸밀 날짜를 누르세요.'
      : (arcDiary ? '날짜 숫자는 일기 열기' : '날짜 숫자는 일지 열기') + ' · 빈 곳은 이벤트 입력';
    $('calGrid')
      .querySelectorAll('.cal-cell:not(.pad)')
      .forEach((c) => {
        for (const b of c.querySelectorAll('button')) {
          b.dataset.original ||= b.getAttribute('aria-label');
          b.setAttribute(
            'aria-label',
            value ? b.dataset.original.slice(0, 10) + ' 꾸미기' : b.dataset.original,
          );
        }
      });
  }
  function month(md) {
    const days = Object.values(md).filter(Boolean);
    $('decorMonthStats').textContent =
      `기록 ${days.length}일  ·  꾸민 날 ${days.filter((x) => clean(x.decor)).length}일`;
    toggle(painting);
  }
  function options(key, choices, draw) {
    return Object.entries(choices)
      .map(
        ([k, name]) =>
          `<button type="button" title="${name}" aria-label="${name}" data-choice="${key}" data-value="${k}" data-tape="${key === 'tape' ? k : ''}">${draw?.(k) || name}</button>`,
      )
      .join('');
  }
  async function saveElsewhere(ds, user, v, base) {
    if ((await getPending()).includes('day:' + ds) || user !== USER || (await idbGet(draftKey(ds))))
      throw Error();
    if (user !== USER) throw Error();
    const raw = (await withTimeout(dayRef(ds).get(), 6000)).val();
    if (user !== USER || !sameUndoValue(clean(raw?.decor), base)) throw Error();
    const next = { ...raw, updatedAt: Date.now() };
    if (v) next.decor = v;
    else delete next.decor;
    const known = new Set([...Object.keys(emptyDay()), 'updatedAt', 'restoredAt']);
    const empty = Object.keys(next).every((k) => known.has(k)) && !next.wx && undoEmpty(next);
    if (!(await saveOtherDayWithUndo(ds, raw, empty ? null : next, '다꾸 변경 직전'))) throw Error();
  }
  function open(ds = curDate, raw = null) {
    const user = USER,
      here = ds === curDate;
    if (!user || undoWriting || window.Pocket?.busy || (here && (!dayReady || dayOwner !== ds)))
      return toast('일지를 불러온 뒤 다시 눌러 주세요.');
    const base = clean(here ? day.decor : raw?.decor);
    let draft = { ...base };
    const date = +ds.slice(5, 7) + '월 ' + +ds.slice(8) + '일';
    Desk.show(
      date + ' 꾸미기',
      `<form id="decForm">
      <div id="decSample"><span></span><strong></strong></div>
      <label for="decCaption">한 줄 제목 <small>오늘의 생활과 전체목록에 보여요</small></label>
      <input id="decCaption" maxlength="24" autocomplete="off" placeholder="예쁜 순간을 모으는 날">
      <fieldset><legend>스티커</legend><div class="dec-stamps">${options('stamp', stamps, sticker)}</div></fieldset>
      <fieldset><legend>속지</legend><div class="dec-patterns">${options('paper', patterns)}</div></fieldset>
      <fieldset><legend>마스킹 테이프</legend><div class="dec-tapes">${options('tape', tapes, (k) => (k ? '<i></i>' : ''))}</div></fieldset>
      <div class="dec-save"><button class="dx-btn" type="reset">꾸미기 지우기</button><button class="dx-btn strong" type="submit">이 날짜에 저장</button></div></form>`,
      'decor',
    );
    const form = $('decForm'),
      sample = $('decSample'),
      input = $('decCaption');
    input.value = draft.caption || '';
    function preview() {
      style(sample, draft);
      sample.querySelector('span').innerHTML = sticker(draft.stamp);
      sample.querySelector('strong').textContent = input.value.trim() || date;
      form
        .querySelectorAll('[data-choice]')
        .forEach((b) =>
          b.setAttribute('aria-pressed', String((draft[b.dataset.choice] || '') === b.dataset.value)),
        );
    }
    form.onclick = (ev) => {
      const b = ev.target.closest('[data-choice]');
      if (!b) return;
      draft[b.dataset.choice] = b.dataset.value;
      preview();
    };
    form.onreset = (ev) => {
      ev.preventDefault();
      draft = {};
      input.value = '';
      preview();
    };
    input.oninput = preview;
    preview();
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      if (user !== USER || undoWriting || window.Pocket?.busy || form.ariaBusy === 'true') return;
      const v = clean({ ...draft, caption: input.value });
      if (sameUndoValue(base, v)) return Desk.close();
      form.ariaBusy = 'true';
      try {
        if (here) {
          if (!dayReady || ds !== dayOwner || ds !== curDate || !sameUndoValue(clean(day.decor), base))
            throw Error();
          if (v) day.decor = v;
          else delete day.decor;
          render();
          Desk.draw();
          markDirty();
          Desk.close();
          if (!(await saveNowConfirmed())) {
            if (user === USER) toast('다꾸를 적용했어요. 서버 저장을 기다리고 있어요.');
            return;
          }
        } else await saveElsewhere(ds, user, v, base);
        if (user !== USER) return;
        if (form.isConnected) Desk.close();
        if (!$('archiveView').classList.contains('hidden')) {
          toggle(false);
          refreshArchive();
        }
        toast(date + (v ? '에 저장했어요.' : ' 꾸미기를 지웠어요.'));
      } catch {
        if (user === USER) toast('저장하지 못했어요. 해당 날짜의 일지와 연결 상태를 확인해 주세요.');
      } finally {
        form.ariaBusy = 'false';
      }
    };
  }
  return { clean, sticker, render, cell, month, toggle, editing: () => painting, open, describe };
})();
