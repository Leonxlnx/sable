/**
 * The scripts Sable runs inside a page of the Browser tab, for the agent's tools (browser-agent.ts)
 * and for the person's (pick an element). Each is one expression that returns plain data. They read
 * the document and act on its elements; none of them touches cookies, storage or credentials, and
 * none reports the value of a password field.
 */

const j = (v: unknown) => JSON.stringify(v ?? null);

/**
 * Shared by every script: references that stay with their element for the document's lifetime
 * (the same element gets the same reference in every outline), a role and a name per element in
 * the words a person would use, and one way to find what a tool was pointed at. The page's own
 * frames count as the page where they are the same site: their elements are found and get
 * references too, and every box is given in the top page's viewport (a frame's offset added).
 */
const PRELUDE = `
const REFS = (() => {
  let r = window.__sableRefs;
  if (!r) {
    r = { n: 0, byId: new Map(), ids: new WeakMap() };
    Object.defineProperty(window, '__sableRefs', { value: r, enumerable: false, configurable: true });
  }
  return r;
})();
const refOf = (el) => {
  let id = REFS.ids.get(el);
  if (!id) { id = 'e' + (++REFS.n); REFS.ids.set(el, id); REFS.byId.set(id, new WeakRef(el)); }
  return id;
};
const winOf = (el) => (el.ownerDocument && el.ownerDocument.defaultView) || window;
const byRef = (id) => { const w = REFS.byId.get(id); const el = w && w.deref(); return el && el.isConnected && el.ownerDocument && el.ownerDocument.defaultView ? el : null; };
const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const shown = (el) => {
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  const s = winOf(el).getComputedStyle(el);
  return s.visibility !== 'hidden' && s.display !== 'none';
};
const secret = (el) => {
  if (!el || el.tagName !== 'INPUT') return false;
  const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
  return el.type === 'password' || /password|one-time-code|cc-(number|csc|exp)/.test(ac);
};
const roleOf = (el) => {
  const explicit = el.getAttribute && el.getAttribute('role');
  if (explicit) return explicit;
  const t = el.tagName;
  if (t === 'A') return el.hasAttribute('href') ? 'link' : 'anchor';
  if (t === 'BUTTON' || t === 'SUMMARY') return 'button';
  if (t === 'SELECT') return 'combobox';
  if (t === 'TEXTAREA') return 'textbox';
  if (t === 'IMG') return 'image';
  if (t === 'IFRAME' || t === 'FRAME') return 'frame';
  if (/^H[1-6]$/.test(t)) return 'heading';
  if (t === 'INPUT') {
    const k = (el.type || 'text').toLowerCase();
    if (k === 'checkbox' || k === 'radio') return k;
    if (k === 'button' || k === 'submit' || k === 'reset' || k === 'image') return 'button';
    if (k === 'range') return 'slider';
    if (k === 'search') return 'searchbox';
    if (k === 'password') return 'password field';
    return 'textbox';
  }
  if (el.isContentEditable) return 'textbox';
  return t.toLowerCase();
};
// A label's own words: the text of a control it wraps (a select's options, a button) is not its name.
const labelText = (l) => {
  let s = '';
  const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) s += c.nodeValue; else if (c.nodeType === 1 && !/^(SELECT|TEXTAREA|INPUT|BUTTON|OPTION|SCRIPT|STYLE)$/.test(c.tagName)) walk(c); } };
  walk(l);
  return s;
};
const nameOf = (el) => {
  const al = el.getAttribute('aria-label');
  if (al) return clip(al, 80);
  const lb = el.getAttribute('aria-labelledby');
  if (lb) {
    const t = lb.split(/\\s+/).map((id) => { const n = el.ownerDocument.getElementById(id); return n ? n.textContent : ''; }).join(' ');
    if (t.trim()) return clip(t, 80);
  }
  const t = el.tagName;
  if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA') {
    if (t === 'INPUT' && /^(button|submit|reset)$/.test(el.type) && el.value) return clip(el.value, 80);
    const l = el.labels && el.labels[0];
    if (l && labelText(l).trim()) return clip(labelText(l), 80);
    return clip(el.getAttribute('placeholder') || el.getAttribute('name') || el.getAttribute('title') || '', 80);
  }
  if (t === 'IMG') return clip(el.getAttribute('alt') || '', 80);
  if (t === 'IFRAME' || t === 'FRAME') return clip(el.getAttribute('title') || el.getAttribute('name') || el.id || '', 80);
  return clip(el.innerText || el.textContent || el.getAttribute('title') || '', 80);
};
const describe = (el) => { const n = nameOf(el); return roleOf(el) + (n ? ' "' + n + '"' : ''); };
// How a person would write the element down: the tag with its id, else its first class.
const cssOf = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : el.classList && el.classList[0] ? '.' + el.classList[0] : '');
const boxOf = (el) => {
  const r = el.getBoundingClientRect();
  let x = r.left, y = r.top;
  try {
    for (let w = winOf(el); w !== window && w.frameElement; w = w.parent) { const f = w.frameElement.getBoundingClientRect(); x += f.left + w.frameElement.clientLeft; y += f.top + w.frameElement.clientTop; }
  } catch (e) {}
  return { left: x, top: y, right: x + r.width, bottom: y + r.height, width: r.width, height: r.height };
};
const inView = (el) => { const r = boxOf(el); return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; };
const rectOf = (el) => { const r = boxOf(el); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
// The page's documents: its own, then those of its frames that are the same site (a few levels, a bounded number).
const docsOf = () => {
  const out = [document];
  const walk = (doc, depth) => {
    for (const f of doc.querySelectorAll('iframe,frame')) {
      if (out.length >= 12) return;
      let d = null;
      try { d = f.contentDocument; } catch (e) {}
      if (d && d.documentElement) { out.push(d); if (depth < 3) walk(d, depth + 1); }
    }
  };
  walk(document, 1);
  return out;
};
const USABLE = 'a[href],button,input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="radio"],[role="switch"],[role="option"],[role="combobox"],[role="textbox"],[contenteditable=""],[contenteditable="true"],[onclick]';
// What is there instead, for a selector that matched nothing: elements whose id, class, name or test id holds its last word.
const near = (sel) => {
  const words = String(sel).match(/[A-Za-z][\\w-]{2,}/g);
  const word = words && words[words.length - 1];
  const out = [];
  if (word) {
    const w = word.replace(/["\\\\]/g, '');
    for (const doc of docsOf()) {
      let list = [];
      try { list = doc.querySelectorAll('[id*="' + w + '" i],[class*="' + w + '" i],[name*="' + w + '" i],[data-testid*="' + w + '" i]'); } catch (e) {}
      for (const el of list) { if (out.length >= 5) break; out.push(cssOf(el) + (el.getAttribute('name') ? '[name="' + clip(el.getAttribute('name'), 30) + '"]' : '')); }
    }
  }
  return out.length ? ' Close to it: ' + [...new Set(out)].join(', ') + '.' : ' browser_snapshot lists what is there.';
};
const find = (q) => {
  if (q.ref) {
    const el = byRef(q.ref);
    return el ? { el, count: 1 } : { error: 'No element has the reference ' + q.ref + ' any more: the page changed or loaded again since that outline. Take a new browser_snapshot.' };
  }
  if (q.selector) {
    let all = [];
    for (const doc of docsOf()) {
      try { all = [...doc.querySelectorAll(q.selector)]; } catch (e) { return { error: '"' + q.selector + '" is not a valid CSS selector.' }; }
      if (all.length) break;
    }
    if (!all.length) return { error: 'Nothing on the page matches "' + q.selector + '".' + near(q.selector) };
    const el = all.find(shown);
    return el ? { el, count: all.length } : { el: all[0], count: all.length, hidden: true };
  }
  if (q.text) {
    const want = q.text.replace(/\\s+/g, ' ').trim().toLowerCase();
    const exact = [], part = [], names = [];
    let n = 0;
    for (const doc of docsOf()) {
      for (const el of doc.querySelectorAll(USABLE)) {
        if (++n > 4000) break;
        if (!shown(el)) continue;
        const name = nameOf(el);
        if (!name) continue;
        const low = name.toLowerCase();
        if (low === want) exact.push(el);
        else if (low.includes(want)) part.push(el);
        if (names.length < 8) names.push(describe(el));
      }
    }
    const hits = exact.length ? exact : part;
    if (hits.length) return { el: hits[0], count: hits.length };
    return { error: 'Nothing to click on the page is called "' + q.text + '".' + (names.length ? ' There is: ' + names.join(', ') + (n > names.length ? ', and more (browser_snapshot lists everything).' : '.') : ' The page has nothing to click.') };
  }
  return { none: true };
};
// "3 elements match": said when a tool was pointed at more than one thing.
const several = (f) => (f.count > 1 ? f.count + ' elements match; this is the first one that shows. Pass a \`ref\` from browser_snapshot for another.' : '');
// A move this far is not animated: a smooth scroll over a long page does not arrive in time.
const FAR = () => innerHeight * 2 + 400;
`;

/**
 * The outline: what can be used, and the headings, in page order, one line each with its reference.
 * `values` false (while a field holds a password Sable filled): no field's value is listed at all, so a
 * page that shows the password as text (a "show password" switch) cannot pass it on. `selector`
 * outlines one part of the page. A frame is a line of its own; one of the same site has its elements
 * listed under it (never a password field: those have a reference only in the page itself).
 */
export function snapshotScript(max: number, values = true, selector?: string): string {
  return `(() => {${PRELUDE}
  const sel = ${j(selector ?? '')};
  let root = document;
  if (sel) {
    try { root = document.querySelector(sel); } catch (e) { return { error: '"' + sel + '" is not a valid CSS selector.' }; }
    if (!root) return { error: 'Nothing on the page matches "' + sel + '".' + near(sel) };
  }
  const lines = [];
  let size = 0, count = 0, total = 0, left = 0, cut = false;
  const here = (u, doc) => { try { const x = new URL(u, doc.location.href); return x.protocol !== 'http:' && x.protocol !== 'https:' ? x.href : x.origin === location.origin ? x.pathname : x.origin + x.pathname; } catch (e) { return ''; } };
  const outline = (from, pad, inFrame) => {
    const doc = from.ownerDocument || from;
    const all = from.querySelectorAll(USABLE + ',h1,h2,h3,h4,iframe,frame');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (cut) { left++; continue; }
      if (++total > 6000) { cut = true; left += all.length - i; return; }
      if (!shown(el)) continue;
      const role = roleOf(el);
      const name = nameOf(el);
      if (!name && (role === 'link' || role === 'heading' || role === 'anchor')) continue;
      if (inFrame && secret(el)) continue;
      let line = pad + '[' + refOf(el) + '] ' + role + (role === 'heading' ? ' ' + el.tagName.slice(1) : '') + (name ? ' "' + name + '"' : '');
      let inner = null;
      if (role === 'link') { const h = here(el.getAttribute('href'), doc); if (h) line += ' -> ' + clip(h, 80); }
      if (role === 'frame') {
        try { inner = el.contentDocument; } catch (e) {}
        const h = here(el.getAttribute('src') || '', doc);
        if (h) line += ' -> ' + clip(h, 80);
        if (!inner || !inner.documentElement) { inner = null; line += ' (another site: its content is not listed)'; }
      }
      if (${values ? 'true' : 'false'} && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) {
        if (el.type === 'checkbox' || el.type === 'radio') line += el.checked ? ' (checked)' : '';
        else if (secret(el)) line += el.value ? ' (filled)' : '';
        else if (el.tagName === 'SELECT') line += ' = "' + clip(el.selectedOptions[0] ? el.selectedOptions[0].textContent : '', 40) + '"';
        else if (el.value) line += ' = "' + clip(el.value, 60) + '"';
      }
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') line += ' (disabled)';
      if (size + line.length + 1 > ${max}) { cut = true; left++; continue; }
      lines.push(line);
      size += line.length + 1;
      count++;
      if (inner && pad.length < 6) outline(inner, pad + '  ', true);
    }
  };
  outline(root, '', false);
  return { title: String(document.title || ''), text: lines.join('\\n'), count, truncated: cut, left };
})()`;
}

/** One click, as a pointer would make it: the element scrolled into view, pressed, released, activated. */
export function clickScript(q: { ref?: string; selector?: string; text?: string }): string {
  return `(() => {${PRELUDE}
  const f = find(${j(q)});
  if (f.error) return { error: f.error };
  if (f.none) return { error: 'Say what to click.' };
  const el = f.el;
  if (f.hidden) return { error: describe(el) + ' (' + cssOf(el) + ') is on the page but does not show (no size, or hidden by its styles), so it cannot be clicked.' + (f.count > 1 ? ' So are the other ' + (f.count - 1) + ' that match.' : '') };
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { error: describe(el) + ' is disabled.' };
  // Already brought into view by locateScript while the pointer travelled: the page does not jump again.
  if (!inView(el)) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const W = winOf(el);
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  // What a person's pointer would meet there: something else lying over the element is worth saying.
  let over = '';
  const top = el.ownerDocument.elementFromPoint(cx, cy);
  if (top && top !== el && !el.contains(top) && !top.contains(el) && !(el.labels && [...el.labels].some((l) => l.contains(top)))) over = nameOf(top) ? describe(top) + ' (' + cssOf(top) + ')' : cssOf(top);
  const o = { bubbles: true, cancelable: true, composed: true, view: W, clientX: cx, clientY: cy, button: 0 };
  const p = { ...o, pointerId: 1, pointerType: 'mouse', isPrimary: true };
  const target = describe(el);
  el.dispatchEvent(new W.PointerEvent('pointerdown', { ...p, buttons: 1 }));
  el.dispatchEvent(new W.MouseEvent('mousedown', { ...o, buttons: 1 }));
  if (typeof el.focus === 'function') el.focus({ preventScroll: true });
  el.dispatchEvent(new W.PointerEvent('pointerup', p));
  el.dispatchEvent(new W.MouseEvent('mouseup', o));
  el.click();
  return { target, several: several(f), over };
})()`;
}

/** Fills a field the way typing does (the events frameworks listen for), replacing what it holds. */
export function typeScript(q: { ref?: string; selector?: string }, text: string, submit: boolean): string {
  return `(() => {${PRELUDE}
  const f = find(${j(q)});
  if (f.error) return { error: f.error };
  let el = f.none ? document.activeElement : f.el;
  // Focus inside a frame of the same site: the field there.
  try { while (f.none && el && (el.tagName === 'IFRAME' || el.tagName === 'FRAME') && el.contentDocument && el.contentDocument.activeElement) el = el.contentDocument.activeElement; } catch (e) {}
  const text = ${j(text)};
  if (!el || el.tagName === 'BODY') return { error: 'No field has focus. Pass a ref from browser_snapshot or a selector.' };
  if (f.hidden) return { error: describe(el) + ' (' + cssOf(el) + ') is on the page but does not show, so nothing can be typed into it.' };
  if (secret(el)) return { error: 'Sable does not type into password or payment fields. Ask the user to fill this one in the Browser tab.' };
  if (el.disabled || el.readOnly) return { error: describe(el) + ' cannot be edited.' };
  const W = winOf(el);
  const target = describe(el);
  const fire = (type, init) => el.dispatchEvent(new (init ? W.InputEvent : W.Event)(type, { bubbles: true, cancelable: type === 'beforeinput', ...(init || {}) }));
  let now = '';
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
    if (/^(checkbox|radio|file|button|submit|reset|range|color|image)$/.test(el.type)) return { error: target + ' is not a text field. Use browser_click.' };
    el.focus({ preventScroll: true });
    const proto = el.tagName === 'INPUT' ? W.HTMLInputElement.prototype : W.HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
    fire('input', { inputType: 'insertText', data: text });
    fire('change');
    // What the field holds afterwards: a date or number field, or the page's own handler, may have refused or changed it.
    if (el.value !== text) now = el.value;
    else now = null;
  } else if (el.tagName === 'SELECT') {
    const want = text.trim().toLowerCase();
    const opt = [...el.options].find((o) => o.value.toLowerCase() === want || o.textContent.trim().toLowerCase() === want);
    if (!opt) return { error: target + ' has no option "' + clip(text, 60) + '". Its options: ' + [...el.options].slice(0, 20).map((o) => '"' + clip(o.textContent, 40) + '"').join(', ') + '.' };
    el.value = opt.value;
    fire('input');
    fire('change');
    now = null;
  } else if (el.isContentEditable) {
    el.focus({ preventScroll: true });
    const sel = W.getSelection();
    sel.selectAllChildren(el);
    el.ownerDocument.execCommand('insertText', false, text);
    now = null;
  } else return { error: target + ' is not a field.' + (f.none ? ' Pass a ref from browser_snapshot or a selector for the field.' : '') };
  let submitted = false;
  if (${submit ? 'true' : 'false'}) {
    const k = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
    const go = el.dispatchEvent(new W.KeyboardEvent('keydown', k));
    if (go && el.form && el.tagName !== 'TEXTAREA') {
      if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit();
      submitted = true;
    }
    el.dispatchEvent(new W.KeyboardEvent('keyup', k));
  }
  return { target, submitted, several: several(f), holds: now === null ? undefined : clip(now, 80) };
})()`;
}

const KEY_CODES: Record<string, number> = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, Space: 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34 };

/** "Control+K" → the key and its modifiers. */
export function parseKey(combo: string): { key: string; mods: ('control' | 'shift' | 'alt' | 'meta')[] } {
  const parts = combo.split('+');
  // A lone "+" is the key itself.
  let key = combo === '+' || combo.endsWith('++') ? '+' : parts[parts.length - 1];
  const mods = (combo === '+' ? [] : parts.slice(0, -1))
    .filter(Boolean)
    .map((m) => m.toLowerCase())
    .map((m) => (m === 'ctrl' || m === 'control' ? 'control' : m === 'cmd' || m === 'meta' ? 'meta' : m === 'alt' ? 'alt' : 'shift') as 'control' | 'shift' | 'alt' | 'meta');
  if (key === 'Esc') key = 'Escape';
  if (key === 'Return') key = 'Enter';
  return { key, mods };
}

/** Notes whether a real key press reached the page (the shell's input event), so a press is never reported that did not happen. */
export const keyProbeScript = `(() => { window.__sableKey = 0; if (window.__sableUser) window.__sableUser.ownUntil = performance.now() + 400; window.addEventListener('keydown', () => { window.__sableKey = 1; }, { capture: true, once: true }); return true; })()`;
export const keyProbeRead = `(() => { const v = window.__sableKey === 1; try { delete window.__sableKey; } catch (e) {} return v; })()`;

/** The press as events on whatever has focus, with Enter submitting a field's form: the fallback when the shell's input did not arrive. */
export function pressScript(combo: string): string {
  const { key, mods } = parseKey(combo);
  const named = key === 'Space' ? ' ' : key;
  const init = { key: named, code: key.length === 1 ? (/[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : '') : key, keyCode: KEY_CODES[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0), ctrlKey: mods.includes('control'), shiftKey: mods.includes('shift'), altKey: mods.includes('alt'), metaKey: mods.includes('meta') };
  return `(() => {${PRELUDE}
  const el = document.activeElement || document.body;
  const k = { ...${j(init)}, which: ${init.keyCode}, bubbles: true, cancelable: true, composed: true };
  const go = el.dispatchEvent(new KeyboardEvent('keydown', k));
  if (go && k.key === 'Enter' && !k.ctrlKey && !k.altKey && !k.metaKey) {
    if (el.tagName === 'INPUT' && el.form) { if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit(); }
    else if (el !== document.body && (el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'button')) el.click();
  }
  el.dispatchEvent(new KeyboardEvent('keyup', k));
  return { target: el === document.body ? '' : describe(el) };
})()`;
}

/** What has focus, in the page's words (inside a frame of the same site: the element there). */
export const focusedScript = `(() => {${PRELUDE}
  let el = document.activeElement;
  try { while (el && (el.tagName === 'IFRAME' || el.tagName === 'FRAME') && el.contentDocument && el.contentDocument.activeElement) el = el.contentDocument.activeElement; } catch (e) {}
  return { target: !el || el.tagName === 'BODY' ? '' : describe(el), secret: secret(el) };
})()`;

/**
 * Scrolls the page. `smooth` (the person is watching the agent work): the page glides there and the
 * script answers once it stopped (or after `SCROLL_SETTLE_MS`), so the answer reads the final place.
 * A long way is never animated (it would not arrive in time), and whatever a glide left undone is
 * finished at once, so the answer is where the page was asked to go. A page that does not scroll
 * itself but has one scrolling area (an app shell) is scrolled there, and the answer says so.
 */
export function scrollScript(q: { ref?: string; selector?: string }, to: string | undefined, by: number | undefined, smooth = false): string {
  return `new Promise((resolve) => {${PRELUDE}
  const f = find(${j(q)});
  if (f.error) return resolve({ error: f.error });
  let target = '';
  const to = ${j(to)}, by = ${Number(by) || 0};
  let root = document.scrollingElement || document.documentElement;
  let inner = '';
  if (f.none && root.scrollHeight - root.clientHeight <= 1) {
    // The page itself does not scroll: the largest area in it that does.
    let best = null, area = 0, n = 0;
    for (const el of document.querySelectorAll('main,section,div,ul,ol,nav,aside,article,table,tbody,pre')) {
      if (++n > 4000) break;
      if (el.scrollHeight - el.clientHeight <= 4 || el.clientHeight < 40) continue;
      const oy = getComputedStyle(el).overflowY;
      if (oy !== 'auto' && oy !== 'scroll') continue;
      const a = el.clientWidth * el.clientHeight;
      if (a > area) { area = a; best = el; }
    }
    if (best) { root = best; inner = cssOf(best); }
  }
  const view = root === (document.scrollingElement || document.documentElement) ? innerHeight : root.clientHeight;
  const max = () => Math.max(0, root.scrollHeight - view);
  let go;
  let far = false;
  if (!f.none) {
    const b = boxOf(f.el);
    far = Math.abs(b.top - innerHeight / 2) > FAR();
    target = describe(f.el);
    go = (behavior) => f.el.scrollIntoView({ block: 'center', behavior });
  } else {
    const dest = to === 'top' ? 0 : to === 'bottom' ? max() : Math.max(0, Math.min(max(), root.scrollTop + by));
    far = Math.abs(dest - root.scrollTop) > FAR();
    go = (behavior) => root.scrollTo({ top: to === 'bottom' ? max() : dest, behavior });
  }
  const answer = () => {
    const m = max();
    resolve({ target, text: Math.round(root.scrollTop) + ' of ' + Math.round(m) + ' px' + (m <= 0 ? ' (the page does not scroll)' : root.scrollTop >= m - 1 ? ' (at the bottom)' : root.scrollTop <= 0 ? ' (at the top)' : '') + (inner ? ', in ' + inner + ' (the page itself does not scroll)' : '') });
  };
  if (${smooth ? 'false' : 'true'} || far) { go('instant'); return answer(); }
  go('smooth');
  const finish = () => { go('instant'); answer(); };
  ${settleJs('finish')}
})`;
}

/** How long a smooth scroll is given before the script reads where the page is. */
export const SCROLL_SETTLE_MS = 700;

/** Waits for a smooth scroll to end (scrollend, or the position holding still), then calls `done`. */
const settleJs = (done: string) => `{
    let last = -1, still = 0, over = false;
    const end = () => { if (over) return; over = true; removeEventListener('scrollend', end, true); ${done}(); };
    addEventListener('scrollend', end, true);
    setTimeout(end, ${SCROLL_SETTLE_MS});
    const poll = () => { if (over) return; const y = (document.scrollingElement || document.documentElement).scrollTop; still = y === last ? still + 1 : 0; last = y; if (still >= 3) return end(); requestAnimationFrame(poll); };
    requestAnimationFrame(poll);
  }`;

/**
 * Finds the element a click or a typing is about to land on and brings it into view (smoothly when
 * it is a short way out of view, at once when it is far), then answers where it stands: its box in
 * the page's own CSS pixels and the page's viewport, from which the tab places its pointer over the
 * view (zoom and a device size included: the view's box divided by the viewport).
 */
export function locateScript(q: { ref?: string; selector?: string; text?: string }): string {
  return `new Promise((resolve) => {${PRELUDE}
  const f = find(${j(q)});
  if (f.error) return resolve({ error: f.error });
  if (f.none || f.hidden) return resolve({ none: true });
  const el = f.el;
  const answer = () => resolve({ rect: rectOf(el), vw: innerWidth, vh: innerHeight, target: describe(el) });
  if (inView(el)) return answer();
  if (Math.abs(boxOf(el).top - innerHeight / 2) > FAR()) { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); return answer(); }
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  ${settleJs('answer')}
})`;
}

/**
 * The person's own hand: the time since their last real input in the page (a trusted pointer
 * move, press, wheel or key), so the agent's next action waits while they are using it. The
 * listeners go in once per document; a key Sable itself sends through the shell is not counted
 * (`keyProbeScript` marks it). -1 before the first input.
 */
export const userIdleScript = `(() => {
  let s = window.__sableUser;
  if (!s) {
    s = { at: -1, ownUntil: 0 };
    Object.defineProperty(window, '__sableUser', { value: s, enumerable: false, configurable: true });
    const mark = (e) => { if (e.isTrusted && performance.now() > s.ownUntil) s.at = performance.now(); };
    for (const t of ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart']) addEventListener(t, mark, { capture: true, passive: true });
  }
  return s.at < 0 ? -1 : Math.round(performance.now() - s.at);
})()`;

const evalBody = (source: string) => {
  const src = source.trim().replace(/;+\s*$/, '');
  return !/\breturn\b/.test(src) && !/[;\n]/.test(src) ? `return (${src}\n);` : `${source}\n`;
};
const evalNames = (guard: boolean) => (guard ? 'localStorage, sessionStorage, indexedDB, cookieStore, caches' : '');

/**
 * Whether the agent's script parses, asked before it runs: a script that does not parse never starts,
 * and the shell then reports only that something failed. Here the page's own parser says what and
 * where. A page whose policy forbids building functions from text answers nothing (`ok`).
 */
export function evalCheckScript(source: string, guard: boolean): string {
  return `(() => {
  try { new (async () => {}).constructor(${j(evalNames(guard))}, ${j(evalBody(source))}); return { ok: true }; }
  catch (e) { return e instanceof SyntaxError ? { syntax: String(e.message).slice(0, 300) } : { ok: true }; }
})()`;
}

/**
 * The agent's own script, as the body of an async function, stopped after `ms`. A one-line
 * expression gets its `return`. On a page that is not local the usual names for cookies and
 * storage are shadowed: a guard against reading them by accident, not a wall.
 */
export function evalScript(source: string, max: number, ms: number, guard: boolean): string {
  const body = evalBody(source);
  const names = evalNames(guard);
  return `(async () => {
  const run = async (${names}) => {
${body}
  };
  try {
    const v = await Promise.race([run(), new Promise((_, no) => setTimeout(() => no(new Error('The script did not finish in ${Math.round(ms / 1000)} seconds.')), ${ms}))]);
    let text;
    const seen = new WeakSet();
    try {
      text = JSON.stringify(v, (k, x) => {
        if (typeof x === 'bigint') return String(x);
        if (typeof x === 'function') return '[function]';
        if (x instanceof Node) return '[' + (x.nodeName || 'node').toLowerCase() + ']';
        if (x && typeof x === 'object') { if (seen.has(x)) return '[circular]'; seen.add(x); }
        return x;
      }, 1);
    } catch (e) { text = String(v); }
    if (text === undefined) text = 'undefined';
    return { text: text.slice(0, ${max + 1}), length: text.length };
  } catch (e) {
    return { error: 'The script threw: ' + String((e && (e.name && e.message ? e.name + ': ' + e.message : e.message)) || e).slice(0, 400) };
  }
})()`;
}

/**
 * Waits for a selector to show (in the page or a frame of the same site), or for the page's requests
 * to stop for half a second. When the time runs out it says what it found instead: nothing, or an
 * element that is there and does not show.
 */
export function waitScript(selector: string | undefined, ms: number): string {
  return `new Promise((resolve) => {${PRELUDE}
  const sel = ${j(selector ?? '')};
  const t0 = performance.now();
  if (sel) { try { document.querySelector(sel); } catch (e) { return resolve({ error: '"' + sel + '" is not a valid CSS selector.' }); } }
  let seen = performance.getEntriesByType('resource').length, quietSince = performance.now(), hidden = false;
  const there = () => {
    if (sel) {
      hidden = false;
      for (const doc of docsOf()) { const all = doc.querySelectorAll(sel); if (!all.length) continue; if ([...all].some(shown)) return true; hidden = true; }
      return false;
    }
    const n = performance.getEntriesByType('resource').length;
    if (n !== seen) { seen = n; quietSince = performance.now(); }
    return document.readyState === 'complete' && performance.now() - quietSince >= 500;
  };
  const tick = () => {
    const waited = Math.round(performance.now() - t0);
    if (there()) return resolve({ count: waited, title: String(document.title || '') });
    if (waited >= ${ms}) return resolve({ count: waited, timedOut: true, title: String(document.title || ''), text: sel ? (hidden ? 'It is on the page but does not show (no size, or hidden by its styles).' : 'Nothing on the page matches it.' + near(sel)) : '' });
    setTimeout(tick, 100);
  };
  tick();
})`;
}

/** The page's requests since it loaded, from its own timing entries: address without query, kind, status, time. */
export function requestsScript(max: number): string {
  return `(() => {
  const bare = (u) => { u = String(u); return u.startsWith('data:') ? 'data:' : u.split(/[?#]/)[0].slice(0, 300); };
  const all = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')];
  return { total: all.length, requests: all.slice(-${max}).map((e) => ({ url: bare(e.name), kind: e.entryType === 'navigation' ? 'document' : String(e.initiatorType || ''), status: Number(e.responseStatus) || 0, ms: Math.round(e.duration) })) };
})()`;
}

/**
 * The page's readable text (or of `selector`), cut at `max` characters, then the text of its frames:
 * a frame of the same site under a line that names it, another site's frame as that one line.
 * Only reads text, never storage or cookies.
 */
export function readScript(selector: string | undefined, max: number): string {
  return `(() => {
  const sel = ${j(selector ?? '')};
  let root = document.body;
  if (sel) {
    try { root = document.querySelector(sel); } catch (e) { return { badSelector: true, title: document.title, text: '', length: 0 }; }
    if (!root) {
      let hint = '';
      try {
        const words = sel.match(/[A-Za-z][\\w-]{2,}/g);
        const w = words && words[words.length - 1].replace(/["\\\\]/g, '');
        if (w) hint = [...document.querySelectorAll('[id*="' + w + '" i],[class*="' + w + '" i],[name*="' + w + '" i],[data-testid*="' + w + '" i]')].slice(0, 5).map((el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : el.classList[0] ? '.' + el.classList[0] : '')).join(', ');
      } catch (e) {}
      return { missing: true, title: document.title, text: '', length: 0, hint: hint.slice(0, 300) };
    }
  }
  let t = root ? String(root.innerText || root.textContent || '') : '';
  if (root && root.tagName && /^(INPUT|TEXTAREA|SELECT)$/.test(root.tagName) && root.type !== 'password' && !/password|one-time-code|cc-(number|csc|exp)/.test(String(root.getAttribute('autocomplete') || '').toLowerCase())) t = root.tagName === 'SELECT' ? String(root.selectedOptions[0] ? root.selectedOptions[0].textContent : '') : String(root.value || '');
  let n = 0;
  for (const f of root ? root.querySelectorAll('iframe,frame') : []) {
    if (++n > 8) break;
    let d = null;
    try { d = f.contentDocument; } catch (e) {}
    let where = '';
    try { const u = new URL(f.getAttribute('src') || '', location.href); where = u.origin === location.origin ? u.pathname : u.origin + u.pathname; } catch (e) {}
    if (d && d.body) { const inner = String(d.body.innerText || '').trim(); if (inner) t += '\\n\\n[frame ' + where.slice(0, 120) + ']\\n' + inner; }
    else t += '\\n\\n[frame ' + where.slice(0, 120) + ': another site, its text is not read here]';
  }
  return { title: String(document.title || ''), text: t.slice(0, ${max + 1}), length: t.length };
})()`;
}

/* ── for the person: pick an element ── */

export interface Picked {
  selector: string;
  /** 'button "Sign in"'. */
  what: string;
  tag: string;
  text: string;
  rect: { x: number; y: number; w: number; h: number };
  vw: number;
  vh: number;
}

/**
 * Pick mode: the element under the pointer is outlined with its tag and size; a click resolves
 * with a reference to it (and never reaches the page), Escape or `window.__sablePick()` ends it
 * with null. The outline is one fixed box that ignores the pointer, removed before this resolves.
 */
export const pickScript = `new Promise((resolve) => {${PRELUDE}
  if (window.__sablePick) window.__sablePick();
  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&'));
  const one = (sel) => { try { return document.querySelectorAll(sel).length === 1; } catch (e) { return false; } };
  const path = (el) => {
    if (el.id && one('#' + esc(el.id))) return '#' + esc(el.id);
    const tid = el.getAttribute('data-testid');
    if (tid && one('[data-testid="' + tid.replace(/"/g, '\\\\"') + '"]')) return '[data-testid="' + tid.replace(/"/g, '\\\\"') + '"]';
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      let part = node.tagName.toLowerCase();
      if (node.id && one('#' + esc(node.id))) { parts.unshift('#' + esc(node.id)); break; }
      const name = node.getAttribute('name');
      const cls = [...node.classList].filter((c) => /^[a-zA-Z_-][\\w-]*$/.test(c) && c.length < 32).slice(0, 2);
      if (name && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(node.tagName)) part += '[name="' + name.replace(/"/g, '\\\\"') + '"]';
      else if (cls.length) part += '.' + cls.map(esc).join('.');
      const sibs = node.parentElement ? [...node.parentElement.children].filter((s) => s.tagName === node.tagName) : [];
      if (sibs.length > 1 && !(node.parentElement && node.parentElement.querySelectorAll(':scope > ' + part).length === 1)) part += ':nth-of-type(' + (sibs.indexOf(node) + 1) + ')';
      parts.unshift(part);
      if (one(parts.join(' > '))) break;
      node = node.parentElement;
    }
    return parts.join(' > ');
  };
  const box = document.createElement('div');
  const tag = document.createElement('div');
  box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border:1.5px solid #f4f1ea;outline:1px solid rgba(0,0,0,.55);background:rgba(244,241,234,.1);border-radius:3px;left:0;top:0;width:0;height:0;display:none';
  tag.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;font:500 11.5px/1 Inter,system-ui,sans-serif;letter-spacing:0;color:#f4f1ea;background:#141414;border:1px solid rgba(244,241,234,.18);border-radius:6px;padding:5px 7px;white-space:nowrap;display:none;max-width:320px;overflow:hidden;text-overflow:ellipsis';
  document.documentElement.append(box, tag);
  const prevCursor = document.documentElement.style.cursor;
  document.documentElement.style.cursor = 'crosshair';
  let cur = null;
  const place = () => {
    if (!cur || !cur.isConnected) { box.style.display = tag.style.display = 'none'; return; }
    const r = cur.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = r.left + 'px'; box.style.top = r.top + 'px'; box.style.width = r.width + 'px'; box.style.height = r.height + 'px';
    const cls = [...cur.classList].slice(0, 2).map((c) => '.' + c).join('');
    tag.textContent = cur.tagName.toLowerCase() + (cur.id ? '#' + cur.id : cls) + '  ' + Math.round(r.width) + ' × ' + Math.round(r.height);
    tag.style.display = 'block';
    const th = 24;
    tag.style.left = Math.max(4, Math.min(innerWidth - tag.offsetWidth - 4, r.left)) + 'px';
    tag.style.top = (r.top - th - 4 >= 4 ? r.top - th - 4 : Math.min(innerHeight - th - 4, r.bottom + 4)) + 'px';
  };
  const move = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === box || el === tag || el === cur) return;
    cur = el;
    place();
  };
  const block = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
  const BLOCKED = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'contextmenu', 'auxclick'];
  const done = (v) => {
    window.removeEventListener('mousemove', move, true);
    window.removeEventListener('click', click, true);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('scroll', place, true);
    for (const t of BLOCKED) window.removeEventListener(t, block, true);
    box.remove(); tag.remove();
    document.documentElement.style.cursor = prevCursor;
    try { delete window.__sablePick; } catch (e) {}
    // Two frames, so the outline is gone from the picture taken next.
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(v)));
  };
  const click = (e) => {
    block(e);
    const el = cur || e.target;
    if (!el || el.nodeType !== 1) return done(null);
    const r = el.getBoundingClientRect();
    done({
      selector: path(el),
      what: describe(el),
      tag: el.tagName.toLowerCase(),
      text: secret(el) ? '' : clip(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? el.value : el.innerText || el.textContent || '', 240),
      rect: { x: r.left, y: r.top, w: r.width, h: r.height },
      vw: innerWidth, vh: innerHeight,
    });
  };
  const key = (e) => { if (e.key === 'Escape') { block(e); done(null); } };
  Object.defineProperty(window, '__sablePick', { value: () => done(null), configurable: true, enumerable: false });
  window.addEventListener('mousemove', move, true);
  window.addEventListener('click', click, true);
  window.addEventListener('keydown', key, true);
  window.addEventListener('scroll', place, true);
  for (const t of BLOCKED) window.addEventListener(t, block, true);
})`;

export const pickCancelScript = `(() => { if (window.__sablePick) window.__sablePick(); return true; })()`;

/* ── sign-ins: Sable fills a form the agent named, the agent never sees a value ── */

/**
 * Not the tab's own page: a frame inside it. In the desktop app the page is the top document of its
 * view; in the dev build's frame (dev-frame.ts) it sits one level under the app, so its parent is the top.
 */
const topJs = (inDevFrame: boolean) => (inDevFrame ? 'window.parent !== window.top || window === window.top' : 'window.top !== window');

/** The fields of a sign-in, by their snapshot references. */
export interface SignInRefs {
  userRef: string;
  passRef: string;
  submitRef?: string;
}

/**
 * Checks the fields the agent named before anything is shown or filled: the page is the top page
 * (never a frame), each reference is an element of this document (a frame's element, of whatever
 * origin, never is), the user name is a text field, the password a password field, both in the same
 * form when they are in one, the submit control (if named) in that form or a button. Answers where
 * they stand for the pointer, never a value.
 */
export function signInProbeScript(r: SignInRefs, inDevFrame = false): string {
  return `(() => {${PRELUDE}
  if (${topJs(inDevFrame)}) return { error: 'Sable signs in only on the page itself, never inside a frame.' };
  const q = ${j(r)};
  const user = byRef(q.userRef), pass = byRef(q.passRef), sub = q.submitRef ? byRef(q.submitRef) : null;
  if (!user || !pass || (q.submitRef && !sub)) return { error: 'A reference no longer points at an element. Take a new browser_snapshot.' };
  for (const el of [user, pass, sub]) if (el && el.ownerDocument !== document) return { error: 'Sable signs in only on the page itself, never inside a frame.' };
  if (pass.tagName !== 'INPUT' || pass.type !== 'password') return { error: q.passRef + ' is not a password field.' };
  if (user.tagName !== 'INPUT' || !/^(text|email|tel|search|)$/.test(user.type || '') ) return { error: q.userRef + ' is not a user name field.' };
  if (user === pass) return { error: 'The user name and the password must be two fields.' };
  if (user.disabled || user.readOnly || pass.disabled || pass.readOnly) return { error: 'The sign-in form cannot be filled right now.' };
  if (!shown(user) || !shown(pass)) return { error: 'The sign-in form is not visible on the page.' };
  if (user.form && pass.form && user.form !== pass.form) return { error: 'The two fields belong to different forms.' };
  if (sub && !(sub.form && sub.form === pass.form) && roleOf(sub) !== 'button') return { error: q.submitRef + ' is not a button of the sign-in form.' };
  return { origin: location.origin, user: rectOf(user), pass: rectOf(pass), submit: sub ? rectOf(sub) : null, vw: innerWidth, vh: innerHeight };
})()`;
}
