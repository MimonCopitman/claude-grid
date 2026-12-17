'use strict';
/* Claude Grid — ☑ todos ("so I don't forget"): the list itself, with no I/O.
 *
 * A todo is a line of text, optionally attached to a session. Each machine keeps its own list
 * (~/.claude-grid/todos.json, see server.js); the hub shows every machine's list and, for a Mac that is
 * offline, keeps the changes until it is back. Both sides change a list only through apply(), and every
 * change can be applied twice without harm (the hub sends one again when it got no answer).
 *
 * The text is typed into a terminal later ("use as the next prompt"), so it never holds control
 * characters: only printable text, tabs and line breaks.
 */
const crypto = require('crypto');

const MAX_TODOS = 500;   // per machine
const MAX_TEXT = 2000;
const ID_RE = /^[a-z0-9]{6,24}$/;
const SESSION_RE = /^[\w-]{1,40}$/;

const LINE_SEPS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`, 'g'); // Unicode's own line breaks
const newId = () => crypto.randomBytes(6).toString('hex');
const str = (v, n) => (typeof v === 'string' ? v : '').slice(0, n);
const cleanText = (v) => str(v, MAX_TEXT * 4)
  .replace(/\r\n?/g, '\n')
  .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
  .replace(LINE_SEPS, '\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim()
  .slice(0, MAX_TEXT);
// a tag, as on sessions (server.js cleanTag): one short line; '' = no tag
const cleanTag = (v) => String(typeof v === 'string' ? v : '').replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
const cleanSession = (v) => (typeof v === 'string' && SESSION_RE.test(v) ? v : null);
// where a todo came from: the session's name and folder (kept after that session is closed)
function cleanFrom(v) {
  if (!v || typeof v !== 'object') return null;
  const name = cleanText(str(v.name, 60)).replace(/\n/g, ' '), cwd = cleanText(str(v.cwd, 300)).replace(/\n/g, ' ');
  if (!name && !cwd) return null;
  const closed = Number(v.closed) || 0;
  return closed > 0 ? { name, cwd, closed } : { name, cwd };
}
function cleanTodo(x) {
  if (!x || typeof x !== 'object' || !ID_RE.test(String(x.id || ''))) return null;
  const text = cleanText(x.text);
  if (!text) return null;
  const done = !!x.done;
  return {
    id: x.id, text, done,
    created: Number(x.created) || Date.now(),
    doneAt: done ? Number(x.doneAt) || Date.now() : 0,
    sessionId: cleanSession(x.sessionId),
    from: cleanFrom(x.from),
    tag: cleanTag(x.tag),
  };
}
function cleanList(list) {
  const out = [], seen = new Set();
  for (const x of Array.isArray(list) ? list : []) {
    const t = cleanTodo(x);
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
    if (out.length >= MAX_TODOS) break;
  }
  return out;
}

// One change to a list (changed in place). Returns '' when done (also when there was nothing to do),
// or a message for the user when it can't be done.
//   { op:'add', id, text, sessionId?, from?, done?, created?, tag? }
//   { op:'set', id, text?, done?, sessionId? (null = no session), from?, tag? ('' = no tag) }
// A todo's tag never changes by itself (not when it moves to another session).
//   { op:'del', ids:[…] }
function apply(list, op, now = Date.now()) {
  if (!op || typeof op !== 'object') return '';
  if (op.op === 'add') {
    const t = cleanTodo({ id: op.id, text: op.text, done: op.done, doneAt: now, created: Number(op.created) || now, sessionId: op.sessionId, from: op.from, tag: op.tag });
    if (!t) return cleanText(op.text) ? '' : 'A todo needs some text';
    if (list.some((x) => x.id === t.id)) return '';
    if (list.length >= MAX_TODOS) { // make room: the oldest finished one goes first
      const old = list.filter((x) => x.done).sort((a, b) => a.doneAt - b.doneAt)[0];
      if (!old) return `That is the limit of ${MAX_TODOS} todos: finish or delete some first`;
      list.splice(list.indexOf(old), 1);
    }
    list.push(t);
    return '';
  }
  if (op.op === 'set') {
    const t = list.find((x) => x.id === op.id);
    if (!t) return '';
    if (typeof op.text === 'string') { const text = cleanText(op.text); if (text) t.text = text; }
    if (typeof op.done === 'boolean' && op.done !== t.done) { t.done = op.done; t.doneAt = op.done ? now : 0; }
    if ('sessionId' in op) { t.sessionId = cleanSession(op.sessionId); t.from = cleanFrom(op.from); }
    if (typeof op.tag === 'string') t.tag = cleanTag(op.tag);
    return '';
  }
  if (op.op === 'del') {
    const ids = new Set((Array.isArray(op.ids) ? op.ids : []).slice(0, MAX_TODOS * 2).map(String));
    for (let i = list.length - 1; i >= 0; i--) if (ids.has(list[i].id)) list.splice(i, 1);
    return '';
  }
  return '';
}

// what a change may contain when it comes from outside (a page, or the hub): nothing else gets through
function cleanOp(m) {
  if (!m || typeof m !== 'object') return null;
  if (m.op === 'add') {
    const op = { op: 'add', id: ID_RE.test(String(m.id || '')) ? m.id : newId(), text: cleanText(m.text), sessionId: cleanSession(m.sessionId), from: cleanFrom(m.from) };
    if (m.done === true) op.done = true;
    if (Number(m.created) > 0) op.created = Number(m.created);
    if (typeof m.tag === 'string' && cleanTag(m.tag)) op.tag = cleanTag(m.tag);
    return op;
  }
  if (m.op === 'set' && ID_RE.test(String(m.id || ''))) {
    const op = { op: 'set', id: m.id };
    if (typeof m.text === 'string') op.text = cleanText(m.text);
    if (typeof m.done === 'boolean') op.done = m.done;
    if ('sessionId' in m) { op.sessionId = cleanSession(m.sessionId); op.from = cleanFrom(m.from); }
    if (typeof m.tag === 'string') op.tag = cleanTag(m.tag);
    return op;
  }
  if (m.op === 'del') return { op: 'del', ids: (Array.isArray(m.ids) ? m.ids : []).filter((x) => ID_RE.test(String(x))).slice(0, MAX_TODOS * 2) };
  return null;
}

module.exports = { MAX_TODOS, MAX_TEXT, newId, cleanText, cleanTag, cleanFrom, cleanList, cleanOp, apply };
