// Persist text + allowed inline ranges, never arbitrary editor HTML.
window.Meeting = (() => {
  'use strict';
  const ranges = new WeakMap(),
    circ = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮';
  const sizes = ['', '10px', '13px', '16px', '18px', '24px', '32px', '48px'];
  const fonts = ['#3F3649', '#B64250', '#B46120', '#247254', '#2665B3', '#7853AA'];
  const shades = ['#FFF0A6', '#FFD5DE', '#D4EFDC', '#CDE9FE', '#EADCFB', 'transparent'];
  const color = (s) => (/^(#[a-f\d]{3,8}|rgb\(\d{1,3}, ?\d{1,3}, ?\d{1,3}\))$/i.test(s || '') ? s : '');
  function html(n) {
    const body = String(n.body || '');
    let pos = 0,
      out = '';
    for (const r of Object.values(n.marks || {})) {
      if (
        !r ||
        !Number.isInteger(r.a) ||
        !Number.isInteger(r.end) ||
        r.a < pos ||
        r.end <= r.a ||
        r.end > body.length
      )
        continue;
      const css = [
        color(r.fg) && 'color:' + r.fg,
        color(r.bg) && 'background-color:' + r.bg,
        sizes.includes(r.sz) && r.sz && 'font-size:' + r.sz,
      ]
        .filter(Boolean)
        .join(';');
      let chunk = esc(body.slice(r.a, r.end));
      for (const tag of ['b', 'i', 'u', 's']) if (r[tag]) chunk = '<' + tag + '>' + chunk + '</' + tag + '>';
      out += esc(body.slice(pos, r.a)) + (css ? '<span style="' + css + '">' + chunk + '</span>' : chunk);
      pos = r.end;
    }
    return out + esc(body.slice(pos));
  }
  function read(root) {
    let body = '';
    const marks = [];
    function walk(node, style) {
      if (node.nodeType === 3) {
        const a = body.length;
        body += node.data;
        if (a < body.length && Object.keys(style).length) marks.push({ a, end: body.length, ...style });
        return;
      }
      const tag = node.nodeName;
      if (tag === 'BR') {
        if (node.nextSibling) body += '\n';
        return;
      }
      if (node.nodeType !== 1 && node !== root) return;
      const s = { ...style },
        css = node.style;
      if (node !== root) {
        if (['B', 'STRONG'].includes(tag) || css.fontWeight === 'bold' || +css.fontWeight >= 600) s.b = true;
        if (css.fontWeight === 'normal') delete s.b;
        if (['I', 'EM'].includes(tag) || css.fontStyle === 'italic') s.i = true;
        if (css.fontStyle === 'normal') delete s.i;
        if (tag === 'U' || css.textDecoration.includes('underline')) s.u = true;
        if (['S', 'STRIKE'].includes(tag) || css.textDecoration.includes('line-through')) s.s = true;
        const fg = color(css.color || node.color),
          bg = color(css.backgroundColor),
          sz = css.fontSize || sizes[+node.size];
        if (fg) s.fg = fg;
        if (bg) s.bg = bg;
        if (sz && sizes.includes(sz)) s.sz = sz;
      }
      let block = false;
      for (const c of node.childNodes) {
        const next = ['DIV', 'P', 'LI'].includes(c.nodeName);
        if (c.previousSibling && (next || block)) body += '\n';
        walk(c, s);
        block = next;
      }
    }
    walk(root, {});
    return { body, marks };
  }
  function remember(el) {
    const sel = getSelection();
    if (sel.rangeCount && el.contains(sel.getRangeAt(0).commonAncestorContainer))
      ranges.set(el, sel.getRangeAt(0).cloneRange());
  }
  function restore(el) {
    remember(el);
    const r = ranges.get(el) || document.createRange();
    if (!el.contains(r.commonAncestorContainer)) {
      r.selectNodeContents(el);
      r.collapse(false);
    }
    el.focus({ preventScroll: true });
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    return r;
  }
  function selected(el) {
    remember(el);
    return ranges.get(el)?.toString() || '';
  }
  function before(el) {
    const r = restore(el).cloneRange();
    r.collapse(true);
    r.setStart(el, 0);
    return read(r.cloneContents()).body;
  }
  function insert(el, text) {
    const r = restore(el);
    if (document.execCommand) {
      text.split('\n').forEach((part, i) => {
        if (i) document.execCommand('insertLineBreak');
        if (part) document.execCommand('insertText', false, part);
      });
    } else {
      r.deleteContents();
      const node = document.createTextNode(text);
      r.insertNode(node);
      r.setStartAfter(node);
      r.collapse(true);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    remember(el);
  }
  function stamp(el, text) {
    const prev = before(el);
    insert(el, (prev && !prev.endsWith('\n') ? '\n' : '') + text + '\n');
    return true;
  }
  function outline(el, kind) {
    const prev = before(el),
      lines = prev.split('\n'),
      line = lines.pop();
    const m = lines.reverse().find((l) => (kind === 'num' ? /^\s*\d+\.\s/.test(l) : /^\s*[①-⑮]\s/.test(l)));
    const prefix = {
      num: (m && kind === 'num' ? parseInt(m) + 1 : 1) + '. ',
      circ: (circ[m ? circ.indexOf(m.trim()[0]) + 1 : 0] || '⑮') + ' ',
      dot: '• ',
      ind: '　- ',
    }[kind];
    const sel = getSelection();
    sel.collapseToStart();
    if (line && sel.modify) sel.modify('move', 'backward', 'paragraphboundary');
    insert(el, prefix);
    if (line && sel.modify) sel.modify('move', 'forward', 'paragraphboundary');
    remember(el);
  }
  function enter(el, e) {
    if (e.isComposing || e.shiftKey) return;
    const line = before(el).split('\n').pop(),
      m = line.match(/^(\s*)(?:(\d+)\.|([①-⑮])|([•-]))\s/);
    e.preventDefault();
    if (!m) return insert(el, '\n');
    if (!line.slice(m[0].length).trim()) {
      const sel = getSelection();
      if (sel.modify) {
        sel.modify('extend', 'backward', 'paragraphboundary');
        document.execCommand('delete');
      }
      return;
    }
    const next = m[2] ? +m[2] + 1 + '.' : m[3] ? circ[circ.indexOf(m[3]) + 1] || '⑮' : m[4];
    insert(el, '\n' + m[1] + next + ' ');
  }
  function mount(card, n) {
    const el = card.querySelector('.bn-body'),
      tools = card.querySelector('.bn-tools');
    el.innerHTML = html(n);
    el.oninput = () => {
      const next = read(el);
      n.body = next.body;
      if (next.marks.length) n.marks = next.marks;
      else delete n.marks;
      markDirty();
      remember(el);
    };
    el.onkeydown = (e) => {
      if (e.key === 'Enter' && e.keyCode !== 229) enter(el, e);
    };
    el.onbeforeinput = (e) => {
      if (e.inputType === 'insertParagraph' && e.cancelable) enter(el, e);
    };
    el.onpaste = (e) => {
      e.preventDefault();
      insert(el, e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n'));
    };
    el.ondrop = (e) => e.preventDefault();
    for (const type of ['keyup', 'pointerup', 'blur', 'focus']) el.addEventListener(type, () => remember(el));
    function button(cmd, label, title, parent = tools, value = '') {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mini-btn';
      b.dataset.cmd = cmd;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.textContent = label;
      parent.append(b);
      b.onclick = () => {
        restore(el);
        document.execCommand?.(cmd, false, value);
        remember(el);
        state();
        const menu = b.closest('details');
        if (menu) menu.open = false;
      };
      return b;
    }
    const toggles = [
      ['bold', 'B', '굵게'],
      ['italic', 'I', '기울임'],
      ['underline', 'U', '밑줄'],
      ['strikeThrough', 'S', '취소선'],
    ].map((a) => button(...a));
    function state() {
      for (const b of toggles)
        b.setAttribute('aria-pressed', String(!!document.queryCommandState?.(b.dataset.cmd)));
    }
    for (const type of ['pointerup', 'keyup', 'focus', 'input']) el.addEventListener(type, state);
    function menu(title, label) {
      const d = document.createElement('details');
      d.innerHTML = '<summary class="mini-btn" title="' + title + '">' + label + ' ▾</summary><div></div>';
      d.ontoggle = () => {
        if (d.open)
          for (const other of tools.querySelectorAll('details[open]')) if (other !== d) other.open = false;
      };
      tools.append(d);
      return d.lastChild;
    }
    const size = menu('글자 크기', '크기');
    for (const [v, l] of [
      [2, '작게'],
      [3, '보통'],
      [4, '크게'],
      [5, '제목'],
    ])
      button('fontSize', l, l, size, v);
    for (const [cmd, title, colors] of [
      ['foreColor', '글자색', fonts],
      ['hiliteColor', '형광펜', shades],
    ]) {
      const panel = menu(title, title);
      const names =
        colors === fonts
          ? ['먹색', '빨강', '주황', '초록', '파랑', '보라']
          : ['노랑', '분홍', '연두', '하늘', '보라', '지우기'];
      colors.forEach((v, i) => {
        const b = button(cmd, v === 'transparent' ? '×' : '', title + ' ' + names[i], panel, v);
        b.style.background = v;
      });
    }
    button('removeFormat', '지우개', '선택 서식 지우기');
    button('undo', '↶', '실행 취소');
    button('redo', '↷', '다시 실행');
    tools.onmousedown = (e) => {
      remember(el);
      e.preventDefault();
    };
    tools.onpointerdown = () => remember(el);
    for (const b of tools.querySelectorAll('.bn-t')) b.onclick = () => outline(el, b.dataset.k);
    const f = card.querySelector('.bn-follow');
    if (f) f.onmousedown = (e) => e.preventDefault();
  }
  document.addEventListener('selectionchange', () => {
    const el = document.activeElement;
    if (el?.matches('.bn-body')) remember(el);
  });
  document.addEventListener('pointerdown', (e) => {
    for (const menu of document.querySelectorAll('.bn-tools details[open]'))
      if (!menu.contains(e.target)) menu.open = false;
  });
  return { mount, selected, stamp, html };
})();
