/* Keep original form controls and their input/change handlers, including dynamic task forms. */
(() => {
  'use strict';
  const popup = document.createElement('div');
  popup.id = 'paperPick';
  popup.className = 'hidden';
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-modal', 'true');
  popup.setAttribute('aria-labelledby', 'ppTitle');
  popup.innerHTML =
    '<section><header><h3 id="ppTitle"></h3><button type="button" data-p="close" aria-label="닫기">✕</button></header><div id="ppBody"></div></section>';
  document.body.appendChild(popup);
  let input, year, month, hh, mm, ss, exact, anchor;
  const body = $('ppBody'),
    pad = (x) => String(x).padStart(2, '0');
  const choice = (p, text, on = false, extra = '') =>
    '<button type="button" data-p="' +
    p +
    '" class="' +
    (on ? 'picked' : '') +
    '" ' +
    extra +
    '>' +
    esc(String(text)) +
    '</button>';
  function close() {
    const el = input;
    input = null;
    popup.classList.add('hidden');
    body.replaceChildren();
    document.body.classList.remove('picking');
    if (el?.isConnected) el.focus({ preventScroll: true });
  }
  function commit(v) {
    const el = input;
    if (!el || !el.isConnected) return close();
    const old = el.value;
    if (el.tagName === 'SELECT') el.selectedIndex = Number(v);
    else el.value = v;
    close();
    if (el.value !== old) {
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  const allow = (d) => (!input.min || d >= input.min) && (!input.max || d <= input.max);
  function dateGrid() {
    const first = new Date(year, month - 1, 1).getDay(),
      last = new Date(year, month, 0).getDate();
    let html =
      '<div class="pp-head">' +
      choice('prev', '‹', false, 'aria-label="이전 달"') +
      choice('months', year + '년 ' + month + '월') +
      choice('next', '›', false, 'aria-label="다음 달"') +
      '</div><div class="pp-days">' +
      DOW.map((x) => '<span>' + x + '</span>').join('') +
      '<i></i>'.repeat(first);
    for (let d = 1; d <= last; d++) {
      const val = [year, pad(month), pad(d)].join('-');
      html += choice(
        'day-' + val,
        d,
        input.value === val,
        'aria-label="' +
          val +
          '" ' +
          (allow(val) ? '' : 'disabled') +
          (val === todayStr() ? ' aria-current="date"' : ''),
      );
    }
    body.innerHTML =
      html +
      '</div><footer>' +
      (input.id !== 'datePick' && !input.required ? choice('clear', '비우기') : '') +
      choice('today', '오늘', true, allow(todayStr()) ? '' : 'disabled') +
      '</footer>';
  }
  function months() {
    body.innerHTML =
      '<div class="pp-head">' +
      choice('year-', '‹', false, 'aria-label="이전 해"') +
      choice('back', year + '년') +
      choice('year+', '›', false, 'aria-label="다음 해"') +
      '</div><div class="pp-months">' +
      Array.from({ length: 12 }, (_, i) => choice('m' + (i + 1), i + 1 + '월', i + 1 === month)).join('') +
      '</div>';
  }
  function timePanel() {
    const unit = (id, v, label, max) =>
      '<label><input type="number" inputmode="numeric" required id="' +
      id +
      '" min="0" max="' +
      max +
      '" value="' +
      pad(v) +
      '">' +
      label +
      '</label>';
    body.innerHTML =
      '<div class="pp-time">' +
      unit('ppH', hh, '시', 23) +
      unit('ppM', mm, '분', 59) +
      (exact ? unit('ppS', ss, '초', 59) : '') +
      '</div><div class="pp-min">' +
      [0, 10, 15, 20, 30, 40, 45, 50].map((n) => choice('min' + n, pad(n) + '분', n === mm)).join('') +
      '</div><footer>' +
      (!input.required ? choice('clear', '비우기') : '') +
      choice('now', '지금') +
      choice('ok', '적용', true) +
      '</footer>';
    body.querySelectorAll('input').forEach((el) => (el.onfocus = () => el.select()));
  }
  function timeDone() {
    const fields = [...body.querySelectorAll('input')];
    for (const f of fields)
      if (!f.checkValidity()) {
        f.focus();
        toast('시간을 다시 확인해 주세요.');
        return;
      }
    const value = fields.map((f) => pad(Number(f.value))).join(':');
    if (!allow(value)) return toast('입력 가능한 시간 범위를 확인해 주세요.');
    commit(value);
  }
  function open(el) {
    if (input || el.disabled || el.readOnly || !el.isConnected) return;
    input = el;
    popup.classList.remove('hidden');
    document.body.classList.add('picking');
    const label = el.labels?.[0]?.firstChild;
    $('ppTitle').textContent =
      el.getAttribute('aria-label') ||
      el.title ||
      (label?.nodeType === 3 ? label.textContent.trim() : '') ||
      (el.tagName === 'SELECT' ? '하나를 골라 주세요' : el.type === 'date' ? '날짜 선택' : '시간 선택');
    if (el.tagName === 'SELECT') {
      body.innerHTML =
        '<div class="pp-options">' +
        [...el.options]
          .map((op, i) =>
            choice('o' + i, op.label || '선택 안 함', op.selected, op.matches(':disabled') ? 'disabled' : ''),
          )
          .join('') +
        '</div>';
    } else if (el.type === 'date') {
      const d = (el.value || curDate || todayStr()).split('-').map(Number);
      year = d[0];
      month = d[1];
      dateGrid();
    } else {
      const now = new Date();
      [hh, mm, ss = 0] = el.value
        ? el.value.split(':').map(Number)
        : [now.getHours(), now.getMinutes(), now.getSeconds()];
      exact = el.step === '1';
      timePanel();
    }
    const first =
      body.querySelector('.pp-options .picked,.pp-days .picked,.pp-days [aria-current],.pp-time input') ||
      body.querySelector('button:not(:disabled)');
    if (first) {
      first.focus({ preventScroll: true });
      first.scrollIntoView?.({ block: 'nearest' });
    }
  }
  popup.onclick = (e) => {
    if (e.target === popup) return close();
    const button = e.target.closest('[data-p]');
    if (!button || button.disabled || !input) return;
    const p = button.dataset.p;
    if (p === 'close') return close();
    if (p === 'clear') return commit('');
    if (p === 'today') return commit(todayStr());
    if (p === 'months') return months();
    if (p === 'back') return dateGrid();
    if (p === 'year-' || p === 'year+') {
      year = Math.min(9999, Math.max(1000, year + (p === 'year-' ? -1 : 1)));
      months();
      return;
    }
    if (p === 'prev' || p === 'next') {
      const d = new Date(year, month - 1 + (p === 'prev' ? -1 : 1), 1);
      if (d.getFullYear() < 1000 || d.getFullYear() > 9999) return;
      year = d.getFullYear();
      month = d.getMonth() + 1;
      dateGrid();
      body.querySelector('[data-p="' + p + '"]').focus();
      return;
    }
    if (/^m\d+$/.test(p)) {
      month = +p.slice(1);
      dateGrid();
      return;
    }
    if (p.startsWith('day-')) return commit(p.slice(4));
    if (p === 'ok') return timeDone();
    if (p === 'now') {
      const d = new Date();
      hh = d.getHours();
      mm = d.getMinutes();
      ss = d.getSeconds();
      return timePanel();
    }
    if (p.startsWith('min')) {
      $('ppM').value = p.slice(3).padStart(2, '0');
      body.querySelectorAll('.pp-min button').forEach((b) => b.classList.toggle('picked', b === button));
      return;
    }
    if (/^o\d+$/.test(p)) return commit(p.slice(1));
  };
  const eligible = (el) =>
    el?.matches?.(
      'input[type=date]:enabled:not([readonly]),input[type=time]:enabled:not([readonly]),select:enabled:not([multiple]):not([size])',
    );
  document.addEventListener(
    'mousedown',
    (e) => {
      if (eligible(e.target) && e.button === 0) e.preventDefault();
    },
    true,
  );
  document.addEventListener(
    'click',
    (e) => {
      if (!eligible(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      open(e.target);
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (!input) {
        if (
          eligible(e.target) &&
          (['Enter', ' ', 'F4'].includes(e.key) || (e.altKey && e.key === 'ArrowDown'))
        ) {
          e.preventDefault();
          e.stopImmediatePropagation();
          open(e.target);
        }
        return;
      }
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        return close();
      }
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
        e.preventDefault();
        return timeDone();
      }
      const buttons = [...popup.querySelectorAll('button:not(:disabled),input')],
        active = buttons.indexOf(document.activeElement);
      if (e.key === 'Tab') {
        e.preventDefault();
        buttons[(active + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      }
      if (e.key.startsWith('Arrow') && e.target.tagName !== 'INPUT') {
        const jump = e.target.closest('.pp-days') ? 7 : 1;
        const delta = { ArrowUp: -jump, ArrowDown: jump, ArrowLeft: -1, ArrowRight: 1 }[e.key];
        e.preventDefault();
        buttons[active + delta]?.focus();
      }
    },
    true,
  );
  function drawing(now) {
    return `<svg viewBox="0 0 184 134" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
 <ellipse cx="93" cy="114" rx="75" ry="8" fill="var(--ink)" opacity=".09"/>
 <g stroke="#815440" stroke-width="2.6">
 <path d="M42 75l80-5 21 28-76 13-29-24z" fill="#a0c7b3"/>
 <path d="M42 69l80-4 17 27-72 12-25-21z" fill="#fff8d9"/>
 <path d="M38 66l77-7 24 26-75 13z" fill="#f5bc88"/>
 <path d="M50 83l12 14c4 2-3 12 6 14M71 101l24-4M118 97l7 10 2-6 8 1-6-8" fill="#df7760"/>
 <path d="M92 57c-11-9-31-7-28 10 1 9 11 14 21 14l2-10c-16 2-17-13-1-8" fill="#fff9ea"/>
 <path d="M81 50q-2 38 26 38 28 0 27-38" fill="#fff7df"/>
 <ellipse cx="107.5" cy="50" rx="26.5" ry="8" fill="#fff8ee"/>
 <path d="M86 54c9-8 35-8 43 0-9 5-33 6-43 0" fill="#c7804a" stroke="none"/>
 <path d="M99 66v2m16-2v2m-11 4q3 5 7 0"/>
 <path d="M94 71h3m21 0h3" stroke="#efad96" stroke-width="4"/>
 <path d="M99 38q-12-8-2-16m16 14q-8-6-2-12t-2-13" stroke="var(--ink-soft)" opacity=".7"/>
 <path d="M47 57q6-17-6-31M48 46Q25 39 30 27q15-1 18 19M49 51q-3-18 17-21-1 15-17 21" fill="#9ac39b"/>
 <path d="M38 19c-6-13-17 0-6 5-2 10 13 9 11 0 12-2 2-15-5-5" fill="#f7bcb2"/>
 <circle cx="38" cy="22" r="2" fill="#ffe590" stroke="none"/>
 <path d="M151 21l3 10 9 3-9 3-3 10-3-10-9-3 9-3zM24 70l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill="${now ? '#ffda76' : '#b4cfd6'}" stroke-width="1.7"/>
 </g></svg>`;
  }
  document.body.classList.add('paper-ready');
  window.PaperPick = { close, open, drawing };
})();
