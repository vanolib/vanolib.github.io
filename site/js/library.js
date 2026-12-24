/* Library: reads the static files written by scripts/build_site.py, searches them in the browser,
   and keeps personal data (To Read, progress, highlights, settings) in localStorage. */
const ST = {
  get(k, d) { try { const v = localStorage.getItem('vanolib:' + k); return v ? JSON.parse(v) : d } catch (e) { return d } },
  set(k, v) { try { localStorage.setItem('vanolib:' + k, JSON.stringify(v)) } catch (e) {} }
};
const DEF_SETTINGS = { concept: 'A', dark_a: false, pinned: ['math.SG', 'math.AG', 'math.DG', 'math-ph', 'quant-ph', 'hep-th', 'cs.LG'], reader_theme: { A: 'day', B: 'night', C: 'day' } };
const baseId = id => String(id || '').replace(/v\d+$/, '');

/* ── files ── */
let META = null, metaP = null;
const cache = new Map();
async function unzip(r) { return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json() }
function file(name) {                               // compressed file, versioned by build so that browsers can cache it
  if (!cache.has(name)) cache.set(name, fetch(`data/${name}.json.gz?v=${encodeURIComponent(META.generated)}`)
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status + ' on ' + name); return unzip(r) })
    .catch(e => { cache.delete(name); throw e }));
  return cache.get(name);
}
const CATS = {};                                     // code -> {name, count, group}
function boot() {
  return metaP || (metaP = fetch('data/meta.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json() }).then(m => {
    META = m; META.keyList = Object.keys(m.keys);
    for (const [g, gn, gc, archives] of m.groups) {
      CATS['g-' + g] = { name: gn, count: gc, group: g };
      for (const [a, an, ac, cats] of archives) {
        CATS['a-' + a] = { name: an, count: ac, group: g };
        for (const [c, cn, cc] of cats) CATS[c] = { name: cn, count: cc, group: g };
      }
    }
    return m;
  }).catch(e => { metaP = null; throw e }));
}
const catName = c => (CATS[c] || {}).name || c;
const catCode = c => c.replace(/^[ag]-/, '');

/* ── search ── */
const STOPW = new Set('the of and in on for to an with by from at its is are as or via into de la le et des du en les un une'.split(' '));
const words = t => String(t || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 2 && !STOPW.has(w));
const PREFIX_LIMIT = 6e6;                            // bytes a single word may download before only exact matches are used
function mark(str, bits) { let p = 0; for (const x of str.split(',')) { p += parseInt(x, 36); bits[p] = 1 } }
async function wordBits(t) {
  const bits = new Uint8Array(META.n);
  let keys = META.keyList.filter(k => k.endsWith('_') ? k.slice(0, -1).startsWith(t) : k.startsWith(t) || t.startsWith(k));
  const size = keys.reduce((s, k) => s + META.keys[k], 0), exact = size > PREFIX_LIMIT;
  if (exact) keys = keys.filter(k => k === t + '_' || (!k.endsWith('_') && t.startsWith(k)));
  for (const S of await Promise.all(keys.map(k => file('idx/' + k)))) for (const w in S) if (exact ? w === t : w.startsWith(t)) mark(S[w], bits);
  return bits;
}
async function catBits(c) { const bits = new Uint8Array(META.n); if (CATS[c] && CATS[c].count) mark(await file('cat/' + c), bits); return bits }
const ID_RE = /^(?:arxiv:|https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf|html)\/)?((?:[a-z-]+(?:\.[a-z]{2})?\/\d{7})|\d{4}\.\d{1,5})(?:v\d+)?(?:\.pdf)?$/i;
/* → paper numbers, newest first, or null when there is nothing to filter on */
async function search(q, cat) {
  q = String(q || '').trim();
  const id = q.match(ID_RE);
  if (id) {
    const i = id[1].toLowerCase(), m = i.match(/(?:\/)?(\d{4})/)[1];
    try { const D = await file('ids/' + m); return Object.keys(D).filter(x => x.toLowerCase().startsWith(i)).map(x => D[x]).sort((a, b) => b - a) } catch (e) { return [] }
  }
  const sets = [];
  q = q.replace(/\S+/g, w => { const c = Object.keys(CATS).find(c => c.includes('.') && c.toLowerCase() === w.toLowerCase()); if (c) { sets.push(catBits(c)); return ' ' } return w });
  for (const t of new Set(words(q))) sets.push(wordBits(t));
  if (cat) sets.push(catBits(cat));
  if (!sets.length) return q ? [] : null;
  const B = await Promise.all(sets), acc = B[0], n = META.n;
  for (let j = 1; j < B.length; j++) { const b = B[j]; for (let i = 0; i < n; i++) acc[i] &= b[i] }
  const out = []; for (let i = n - 1; i >= 0; i--) if (acc[i]) out.push(i);
  return out;
}
const ROWS = new Map();                              // arXiv id -> row (with its number in .n)
async function rows(numbers) {
  const C = META.chunk, need = [...new Set(numbers.map(i => Math.floor(i / C)))], got = {};
  await Promise.all(need.map(async c => { got[c] = await file('docs/' + c).catch(() => []) }));
  return numbers.map(i => { const r = got[Math.floor(i / C)][i % C]; if (r) { r.n = i; ROWS.set(r[0], r) } return r }).filter(Boolean);
}

function toArt(r) {
  const id = baseId(r[0]), st = ST.get('state', {})[id], cats = String(r[3] || '').split(' ').filter(Boolean), date = r[4] || '';
  const names = String(r[2] || '').split(';').map(s => s.trim()).filter(Boolean), more = r[5] ? r[5] - names.length : 0;
  return { uid: id, ext_id: id, n: r.n, title: r[1] || 'Untitled', names, more, authors: names.join(', ') + (more > 0 ? ` and ${more} others` : ''), category: cats[0] || '', cats,
    published: date, year: /^\d{4}\./.test(id) ? '20' + id.slice(0, 2) : date.slice(0, 4), abstract: ABS[id] || '', link: 'https://arxiv.org/abs/' + id,
    to_read: !!ST.get('toread', {})[id], progress: st ? Math.round(100 * (st.ratio || 0)) : 0, page: st && st.page, pages: st && st.pages };
}
const plainRow = r => r.slice(0, 6);
const ABS = {};
const inProgress = () => Object.entries(ST.get('state', {})).filter(([k, s]) => s.ratio > 0 && s.ratio < .97 && !k.startsWith('file:'));
const memo = { key: null, list: null };

const WEB = {
  async overview() {
    await boot();
    return { years: Object.entries(META.years).filter(([y]) => y >= '1986').map(([y, r]) => [y, r[1] - r[0]]).sort((a, b) => b[0].localeCompare(a[0])),
      total: META.n, to_read: Object.keys(ST.get('toread', {})).length, in_progress: inProgress().length,
      generated: META.generated, progress: META.progress, settings: WEB.settings() };
  },
  async articles({ filter = 'all', cat = '', q = '', sort = 'new', offset = 0, limit = 40, year = '' }) {
    await boot();
    q = q.trim(); const key = [filter, cat, q.toLowerCase(), sort, year].join('|');
    if (filter !== 'all') {
      let L = filter === 'read'
        ? Object.values(ST.get('toread', {})).sort((a, b) => (b.added || 0) - (a.added || 0)).map(x => x.row)
        : inProgress().sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0)).map(([, s]) => s.row).filter(Boolean);
      const ts = words(q);
      if (ts.length) L = L.filter(r => { const w = words(r.slice(0, 4).join(' ')); return ts.every(t => w.some(x => x.startsWith(t))) });
      return { items: L.slice(offset, offset + limit).map(toArt), total: L.length, offset };
    }
    const n = META.n, R = year && META.years[year], lo = R ? R[0] : 0, hi = R ? R[1] : n;
    let ids;
    if (memo.key === key) ids = memo.list;
    else {
      ids = await search(q, cat);
      if (ids && R) ids = ids.filter(i => i >= lo && i < hi);
      if (ids && sort === 'old') ids.reverse();
      if (ids && sort === 'az' && ids.length <= 4000) { const T = await rows(ids); T.sort((a, b) => a[1].localeCompare(b[1], 'en', { sensitivity: 'base' })); ids = T.map(r => r.n) }
      memo.key = key; memo.list = ids;
    }
    const page = [];
    if (ids) page.push(...ids.slice(offset, offset + limit));
    else if (sort === 'old') for (let i = lo + offset; i < Math.min(hi, lo + offset + limit); i++) page.push(i);
    else for (let i = hi - 1 - offset; i >= Math.max(lo, hi - offset - limit); i--) page.push(i);
    return { items: (await rows(page)).map(toArt), total: ids ? ids.length : hi - lo, offset };
  },
  async article({ uid }) {
    const id = baseId(uid), r = ROWS.get(id) || (ST.get('toread', {})[id] || {}).row || (ST.get('state', {})[id] || {}).row;
    return r ? toArt(r) : null;
  },
  async desk() {
    await boot();
    const tr = ST.get('toread', {}), log = ST.get('log', {}), iso = d => d.toISOString().slice(0, 10), pin = WEB.settings().pinned || [];
    const cont = inProgress().sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0)).slice(0, 8).filter(([, s]) => s.row).map(([, s]) => toArt(s.row));
    const queue = Object.values(tr).sort((a, b) => (b.added || 0) - (a.added || 0)).slice(0, 12).map(x => toArt(x.row));
    const picked = new Set();
    for (const c of pin) if (CATS[c] && CATS[c].count) { let p = 0; const L = (await file('cat/' + c)).split(',').map(x => p += parseInt(x, 36)); L.slice(-40).forEach(i => picked.add(i)) }
    const feed = (await rows([...picked].sort((a, b) => b - a).slice(0, 40))).map(toArt);
    const week = [...Array(7)].map((_, i) => new Date(Date.now() - (6 - i) * 864e5)), from = iso(week[0]);
    return { continue: cont, queue, feed, new_week: Object.entries(META.days).reduce((s, [d, c]) => s + (d >= from ? c : 0), 0),
      week: week.map(d => ({ d: d.toLocaleDateString('en-US', { weekday: 'short' })[0], pages: log[iso(d)] || 0 })), pages_week: week.reduce((s, d) => s + (log[iso(d)] || 0), 0) };
  },
  async toggle_read({ uid }) {
    const id = baseId(uid), tr = ST.get('toread', {}); let v = false;
    if (tr[id]) delete tr[id];
    else { const r = ROWS.get(id) || (ST.get('state', {})[id] || {}).row; tr[id] = { row: r ? plainRow(r) : [id, id, '', '', ''], added: Date.now() }; v = true }
    ST.set('toread', tr); return { to_read: v };
  },
  async bibtex({ uid }) {
    const a = await WEB.article({ uid }); if (!a) return { bibtex: '' };
    const last = ((a.names[0] || 'anon').split(/\s+/).pop() || 'anon').normalize('NFKD').replace(/[^A-Za-z]/g, '');
    return { bibtex: `@misc{${last}${a.year},\n  title = {${a.title}},\n  author = {${a.names.join(' and ')}${a.more > 0 ? ' and others' : ''}},\n  year = {${a.year}},\n  eprint = {${a.uid}},\n  archivePrefix = {arXiv},\n  primaryClass = {${a.category}}\n}` };
  },
  async abstract({ uid }) {
    await boot(); const id = baseId(uid); if (ABS[id]) return { abstract: ABS[id] };
    let r = ROWS.get(id); if (!r) { const ns = await search(id); r = (await rows(ns.slice(0, 1)))[0] }
    if (r) { const c = Math.floor(r.n / META.chunk); if (c >= META.first_abs) { try { const t = (await file('abs/' + c))[r.n % META.chunk]; if (t) return { abstract: ABS[id] = t } } catch (e) {} } }
    try {                                            // older papers: OpenAlex, which other websites may query
      const x = await fetch('https://api.openalex.org/works/doi:10.48550/arXiv.' + encodeURIComponent(id) + '?select=abstract_inverted_index').then(r => r.json()), out = [];
      for (const [w, ps] of Object.entries(x.abstract_inverted_index || {})) for (const p of ps) out[p] = w;
      if (out.length) return { abstract: ABS[id] = out.join(' ').replace(/^Abstract:?\s+/i, '') };
    } catch (e) {}
    return { abstract: '' };
  },
  get_reader({ uid }) { const id = baseId(uid); return { state: ST.get('state', {})[id] || null, highlights: ST.get('hl', {})[id] || [] } },
  async save_state({ uid, ...s }) {
    const id = baseId(uid), S = ST.get('state', {}), o = S[id] || {}, page = +s.page || 0, prev = o.maxpage || 0;
    if (page > prev) { const log = ST.get('log', {}), d = new Date().toISOString().slice(0, 10); log[d] = (log[d] || 0) + (prev ? page - prev : 1); ST.set('log', log) }
    if (!o.row) { const r = ROWS.get(id) || (ST.get('toread', {})[id] || {}).row; if (r) o.row = plainRow(r) }
    S[id] = { ...o, page: s.page, pages: s.pages, ratio: s.ratio, scale: s.scale, fit: s.fit, spread: s.spread, maxpage: Math.max(prev, page), updated: Date.now() };
    ST.set('state', S); return { ok: true };
  },
  save_highlights({ uid, highlights }) { const H = ST.get('hl', {}), id = baseId(uid); if (highlights && highlights.length) H[id] = highlights; else delete H[id]; ST.set('hl', H); return { ok: true } },
  settings(p) { const s = { ...DEF_SETTINGS, ...ST.get('settings', {}) }; if (p && Object.keys(p).length) { Object.assign(s, p); ST.set('settings', s) } return s },
  open_url({ url }) { if (/^https?:/.test(url)) window.open(url, '_blank', 'noopener'); return { ok: true } },
  fullscreen() { return { ok: false } },
  export_data() { const out = { app: 'VanoLib', exported: new Date().toISOString() }; for (const k of ['toread', 'state', 'hl', 'log', 'settings']) out[k] = ST.get(k, {}); return out },
  import_data(d) {
    if (!d || d.app !== 'VanoLib') throw new Error('This file is not a VanoLib backup.');
    for (const k of ['toread', 'state', 'hl', 'log', 'settings']) if (d[k] && typeof d[k] === 'object') {
      const o = {}; for (const [i, v] of Object.entries(d[k])) o[k === 'log' || k === 'settings' ? i : baseId(i)] = v; ST.set(k, { ...ST.get(k, {}), ...o });
    }
    return { ok: true };
  }
};
const api = (n, p = {}) => WEB[n] ? Promise.resolve().then(() => WEB[n](p)).catch(e => ({ error: String(e && e.message || e) })) : Promise.resolve({ error: 'unknown api ' + n });
