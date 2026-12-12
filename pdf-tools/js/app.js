// PDF Tools by Delf Studio. Everything runs in the browser; files are never uploaded.
import { PDFDocument, StandardFonts, rgb, degrees, PDFTextField, PDFCheckBox, PDFDropdown, PDFOptionList, PDFRadioGroup } from '../vendor/pdf-lib.mjs';
import * as pdfjs from '../vendor/pdf.mjs';
import Sortable from '../vendor/sortable.mjs';
import { zipSync } from '../vendor/fflate.mjs';
import { openEditor, baseDims, toView, drawItems, itemPng, setPdfjs } from './editor.js';

setPdfjs(pdfjs);
pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.mjs', import.meta.url).href;

const $ = (id) => document.getElementById(id);
const PAGE_SIZES = { a4: [595.28, 841.89], letter: [612, 792] };
const IMAGE_LONG_SIDE = 842; // photos become pages with the long side of an A4 sheet
const MAX_PIXELS = 16e6;    // keeps canvases inside the limit of phone browsers

const sources = new Map();   // id -> source
let pages = [];              // { uid, src, idx, rot }
const selected = new Set();
const history = [];
let uidSeq = 0, srcSeq = 0, mode = 'pdf', busy = false, lastClicked = null;
const cards = new Map();     // uid -> element

const grid = $('grid');

/* ---------- adding files ---------- */

function notice(msg) { $('notice').textContent = msg || ''; }

async function addFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  notice('');
  const problems = [];
  const before = pages.length;
  if (before) snapshot();
  for (const f of files) {
    try {
      if (isPdf(f)) await addPdf(f);
      else if (isImage(f)) await addImage(f);
      else problems.push(`${f.name} is not a PDF or a photo.`);
    } catch (e) {
      problems.push(e.userMessage || `${f.name} could not be opened. It may be damaged.`);
      console.error(e);
    }
  }
  if (before && pages.length === before) history.pop();
  notice(problems.join(' '));
  if (pages.length) {
    $('drop').hidden = true;
    $('work').hidden = false;
    if (!$('name').value) $('name').value = baseName(files.find((f) => isPdf(f) || isImage(f))?.name || 'document') + '-edited';
  }
  render();
}

const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const isImage = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(f.name);
const baseName = (n) => n.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'document';

async function addPdf(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let view;
  try {
    view = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw Object.assign(new Error(), { userMessage: `${file.name} is password protected. Save a copy without the password and add that instead.` });
    throw e;
  }
  let lib;
  try {
    lib = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (/encrypt/i.test(e.message || '')) throw Object.assign(new Error(), { userMessage: `${file.name} is locked against changes. Save an unlocked copy in your PDF reader and add that instead.` });
    throw e;
  }
  const id = ++srcSeq;
  const sizes = [];
  for (let i = 1; i <= view.numPages; i++) {
    const p = await view.getPage(i);
    const [x0, y0, x1, y1] = p.view;
    sizes.push({ w: x1 - x0, h: y1 - y0, rot0: ((p.rotate % 360) + 360) % 360 });
  }
  sources.set(id, { id, kind: 'pdf', name: file.name, bytes, view, lib, sizes, thumbs: new Map() });
  for (let i = 0; i < view.numPages; i++) pages.push({ uid: ++uidSeq, src: id, idx: i, rot: 0, items: [] });
}

async function addImage(file) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bmp = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(Object.assign(new Error(), { userMessage: `${file.name} could not be opened in this browser.` }));
      img.src = URL.createObjectURL(file);
    });
  }
  const w = bmp.width || bmp.naturalWidth, h = bmp.height || bmp.naturalHeight;
  const id = ++srcSeq;
  sources.set(id, { id, kind: 'img', name: file.name, bmp, png: /png|gif|webp/i.test(file.type), sizes: [{ w, h, rot0: 0 }], thumbs: new Map() });
  pages.push({ uid: ++uidSeq, src: id, idx: 0, rot: 0, items: [] });
}

/* ---------- page grid ---------- */

const ICONS = {
  l: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>',
  r: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg>',
  e: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M14 6l4 4"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

function makeCard(p) {
  const el = document.createElement('div');
  el.className = 'page';
  el.dataset.uid = p.uid;
  const s = sources.get(p.src);
  const label = s.kind === 'pdf' ? `${s.name}, page ${p.idx + 1}` : s.name;
  el.innerHTML = `<button type="button" class="thumb" aria-pressed="false"><span class="wait">Loading</span><span class="tick" aria-hidden="true">✓</span><span class="num"></span><span class="badge-ed" hidden></span></button>
    <div class="page-foot"><span class="src"></span><span class="acts">
      <button type="button" class="ic" data-a="e" aria-label="Sign or fill in">${ICONS.e}</button>
      <button type="button" class="ic" data-a="l" aria-label="Rotate left">${ICONS.l}</button>
      <button type="button" class="ic" data-a="r" aria-label="Rotate right">${ICONS.r}</button>
      <button type="button" class="ic del" data-a="x" aria-label="Delete page">${ICONS.x}</button></span></div>`;
  el.querySelector('.src').textContent = s.kind === 'pdf' ? `${shortName(s.name)} · p${p.idx + 1}` : shortName(s.name);
  el.querySelector('.src').title = label;
  el.querySelector('.thumb').setAttribute('aria-label', `Select ${label}`);
  observer.observe(el);
  return el;
}

const shortName = (n) => n;

function render() {
  const keep = new Set(pages.map((p) => p.uid));
  for (const [uid, el] of cards) if (!keep.has(uid)) { observer.unobserve(el); el.remove(); cards.delete(uid); }
  for (const uid of [...selected]) if (!keep.has(uid)) selected.delete(uid);
  pages.forEach((p, i) => {
    let el = cards.get(p.uid);
    if (!el) { el = makeCard(p); cards.set(p.uid, el); }
    if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] || null);
    el.querySelector('.num').textContent = i + 1;
    const sel = selected.has(p.uid);
    el.classList.toggle('is-sel', sel);
    el.querySelector('.thumb').setAttribute('aria-pressed', sel);
    const b = el.querySelector('.badge-ed');
    b.hidden = !p.items.length;
    b.textContent = p.items.length ? `✎ ${p.items.length}` : '';
    const vis = el.querySelector('.thumb canvas');
    if (vis) vis.style.transform = p.rot ? `rotate(${p.rot}deg)` : '';
  });
  updateStatus();
}

function updateStatus() {
  const nFiles = new Set(pages.map((p) => p.src)).size;
  $('count').innerHTML = `<b>${pages.length}</b> page${pages.length === 1 ? '' : 's'} from ${nFiles} file${nFiles === 1 ? '' : 's'}`;
  $('target').textContent = selected.size ? `${selected.size} selected` : 'No pages selected, tools change every page';
  $('delSel').disabled = !selected.size;
  $('selNone').disabled = !selected.size;
  $('undo').disabled = !history.length;
  $('whichSel').disabled = !selected.size;
  if (!selected.size && document.querySelector('input[name=which]:checked').value === 'sel') document.querySelector('input[name=which][value=all]').checked = true;
  updateGo();
}

grid.addEventListener('click', (e) => {
  const card = e.target.closest('.page');
  if (!card) return;
  const uid = +card.dataset.uid;
  const act = e.target.closest('[data-a]');
  if (act && act.dataset.a === 'e') { editPage(uid); return; }
  if (act) {
    snapshot();
    const p = pages.find((q) => q.uid === uid);
    if (act.dataset.a === 'l') p.rot = (p.rot + 270) % 360;
    else if (act.dataset.a === 'r') p.rot = (p.rot + 90) % 360;
    else pages = pages.filter((q) => q.uid !== uid);
    afterChange();
    return;
  }
  if (!e.target.closest('.thumb')) return;
  if (e.shiftKey && lastClicked != null) {
    const a = pages.findIndex((q) => q.uid === lastClicked), b = pages.findIndex((q) => q.uid === uid);
    if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) selected.add(pages[i].uid);
  } else if (selected.has(uid)) selected.delete(uid);
  else selected.add(uid);
  lastClicked = uid;
  render();
});

let orderBefore = null;
Sortable.create(grid, {
  animation: 150,
  delay: 180,
  delayOnTouchOnly: true,
  filter: '.ic',
  preventOnFilter: false,
  onStart() { orderBefore = pages.map((p) => ({ ...p, items: [...p.items] })); },
  onEnd(ev) {
    if (ev.oldIndex === ev.newIndex) return;
    history.push(orderBefore);
    if (history.length > 40) history.shift();
    const byUid = new Map(pages.map((p) => [p.uid, p]));
    pages = [...grid.children].map((el) => byUid.get(+el.dataset.uid)).filter(Boolean);
    render();
  },
});

/* ---------- thumbnails ---------- */

const observer = new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) { observer.unobserve(en.target); queueThumb(+en.target.dataset.uid); }
}, { rootMargin: '400px' });

const thumbQueue = [];
let thumbRunning = 0;
function queueThumb(uid) { thumbQueue.push(uid); pumpThumbs(); }
async function pumpThumbs() {
  while (thumbRunning < 2 && thumbQueue.length) {
    const uid = thumbQueue.shift();
    const p = pages.find((q) => q.uid === uid);
    const el = cards.get(uid);
    if (!p || !el) continue;
    thumbRunning++;
    drawThumb(p, el).catch((e) => { console.error(e); el.querySelector('.wait').textContent = 'No preview'; }).finally(() => { thumbRunning--; pumpThumbs(); });
  }
}

async function drawThumb(p, el) {
  const s = sources.get(p.src);
  const box = 300; // canvas pixels; sharp enough for retina thumbnails
  let c;
  const cached = s.thumbs.get(p.idx);
  if (cached) {
    c = document.createElement('canvas');
    c.width = cached.width; c.height = cached.height;
    c.getContext('2d').drawImage(cached, 0, 0);
  } else if (s.kind === 'pdf') {
    const page = await s.view.getPage(p.idx + 1);
    const v1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: box / Math.max(v1.width, v1.height) });
    c = document.createElement('canvas');
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  } else {
    const { w, h } = s.sizes[0];
    const k = box / Math.max(w, h);
    c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(s.bmp, 0, 0, c.width, c.height);
  }
  if (!cached) { const keep = document.createElement('canvas'); keep.width = c.width; keep.height = c.height; keep.getContext('2d').drawImage(c, 0, 0); s.thumbs.set(p.idx, keep); }
  const cur0 = pages.find((q) => q.uid === p.uid);
  if (cur0 && cur0.items.length) {
    const { W0, H0 } = baseDims(s, p.idx);
    drawItems(c.getContext('2d'), cur0.items, 0, c.width, c.height, W0, H0);
  }
  c.setAttribute('aria-hidden', 'true');
  const cur = pages.find((q) => q.uid === p.uid);
  if (cur && cur.rot) c.style.transform = `rotate(${cur.rot}deg)`;
  el.querySelector('.wait')?.remove();
  el.querySelector('.thumb canvas')?.remove();
  el.querySelector('.thumb').prepend(c);
}

/* ---------- sign and fill in ---------- */

function editPage(uid) {
  openEditor({
    sources, pages, startUid: uid,
    onChange() { dirty = true; },
    onClose() {
      for (const p of pages) { const el = cards.get(p.uid); if (el && el.querySelector('.thumb canvas')) queueThumb(p.uid); }
      render();
    },
  });
}
let dirty = false;

// A copy of a source with its form boxes filled in and fixed in place, made only when needed.
async function filled(src, needView) {
  if (src.kind !== 'pdf' || !src.fieldValues || !src.fieldValues.size) return { lib: src.lib, view: src.view };
  if (!src.filled || src.filled.ver !== src.fieldsVer) {
    const lib = await PDFDocument.load(src.bytes, { updateMetadata: false });
    const form = lib.getForm();
    for (const [name, val] of src.fieldValues) {
      try {
        const f = form.getField(name);
        if (f instanceof PDFTextField) f.setText(String(val ?? ''));
        else if (f instanceof PDFCheckBox) (val ? f.check() : f.uncheck());
        else if (f instanceof PDFRadioGroup) { if (val) f.select(val); }
        else if (f instanceof PDFDropdown || f instanceof PDFOptionList) { if (val) f.select(val); else f.clear(); }
      } catch (e) { console.warn('Could not fill', name, e); }
    }
    try {
      form.flatten();
      // Flattening can leave the page pointing at boxes that no longer exist; tidy those links away.
      for (const pg of lib.getPages()) {
        const arr = pg.node.Annots();
        if (!arr) continue;
        for (let i = arr.size() - 1; i >= 0; i--) if (!lib.context.lookup(arr.get(i))) arr.remove(i);
      }
    } catch (e) {
      // Text the standard font cannot show (for example Arabic) stops flattening; keep the boxes fillable instead.
      console.warn(e);
      try { form.updateFieldAppearances(); } catch {}
    }
    src.filled = { ver: src.fieldsVer, lib, view: null };
  }
  if (needView && !src.filled.view) {
    const bytes = await src.filled.lib.save();
    src.filled.view = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
  }
  return src.filled;
}

/* ---------- page tools ---------- */

function snapshot() {
  history.push(pages.map((p) => ({ ...p, items: [...p.items] })));
  if (history.length > 40) history.shift();
}
function afterChange() { render(); if (!pages.length) $('result').textContent = ''; }
const targets = () => (selected.size ? pages.filter((p) => selected.has(p.uid)) : pages);

function shownLandscape(p) {
  const { w, h, rot0 } = sources.get(p.src).sizes[p.idx];
  return (rot0 + p.rot) % 180 === 0 ? w > h : h > w;
}

$('rotL').onclick = () => { snapshot(); targets().forEach((p) => (p.rot = (p.rot + 270) % 360)); afterChange(); };
$('rotR').onclick = () => { snapshot(); targets().forEach((p) => (p.rot = (p.rot + 90) % 360)); afterChange(); };
$('toLand').onclick = () => {
  const list = targets().filter((p) => !shownLandscape(p));
  if (!list.length) return flash('These pages are already landscape.');
  snapshot(); list.forEach((p) => (p.rot = (p.rot + 90) % 360)); afterChange();
};
$('toPort').onclick = () => {
  const list = targets().filter((p) => shownLandscape(p));
  if (!list.length) return flash('These pages are already portrait.');
  snapshot(); list.forEach((p) => (p.rot = (p.rot + 270) % 360)); afterChange();
};
$('selAll').onclick = () => { pages.forEach((p) => selected.add(p.uid)); render(); };
$('selNone').onclick = () => { selected.clear(); render(); };
$('reverse').onclick = () => {
  if (selected.size > 1) {
    snapshot();
    const slots = pages.map((p, i) => (selected.has(p.uid) ? i : -1)).filter((i) => i >= 0);
    const picked = slots.map((i) => pages[i]).reverse();
    slots.forEach((i, k) => (pages[i] = picked[k]));
  } else { snapshot(); pages.reverse(); }
  afterChange();
};
$('delSel').onclick = () => {
  if (!selected.size) return;
  snapshot(); pages = pages.filter((p) => !selected.has(p.uid)); selected.clear(); afterChange();
};
$('undo').onclick = () => {
  const prev = history.pop();
  if (!prev) return;
  pages = prev;
  if (!pages.length) return resetAll();
  $('drop').hidden = true; $('work').hidden = false;
  render();
};
$('reset').onclick = () => { if (confirmLeave()) resetAll(); };

function confirmLeave() { return pages.length < 2 || window.confirm('Remove all pages and start over?'); }
function resetAll() {
  pages = []; selected.clear(); history.length = 0;
  for (const s of sources.values()) s.view?.destroy?.();
  sources.clear();
  render();
  $('work').hidden = true; $('drop').hidden = false; $('name').value = ''; $('result').textContent = ''; notice('');
}

function flash(msg) { const r = $('result'); r.className = 'result'; r.textContent = msg; }

/* ---------- panel ---------- */

document.querySelectorAll('.tabs [role=tab]').forEach((t) => {
  t.onclick = () => {
    mode = t.id.slice(4);
    document.querySelectorAll('.tabs [role=tab]').forEach((b) => b.setAttribute('aria-selected', b === t));
    for (const m of ['pdf', 'split', 'img']) $('pane-' + m).hidden = m !== mode;
    $('result').textContent = '';
    updateGo();
  };
});
$('numbers').onchange = () => { $('numFormat').hidden = !$('numbers').value; };
$('every').oninput = updateGo;
document.querySelectorAll('input[name=which]').forEach((r) => (r.onchange = updateGo));

const chosen = () => (document.querySelector('input[name=which]:checked').value === 'sel' ? pages.filter((p) => selected.has(p.uid)) : pages);

function updateGo() {
  const n = chosen().length;
  const go = $('go');
  go.disabled = busy || !n;
  if (mode === 'pdf') go.textContent = 'Download PDF';
  else if (mode === 'img') go.textContent = n > 1 ? `Download ${n} images (ZIP)` : 'Download image';
  else {
    const every = Math.max(1, Math.floor(+$('every').value || 1));
    const files = Math.ceil(n / every);
    go.textContent = files > 1 ? `Download ${files} PDFs (ZIP)` : 'Download PDF';
    $('splitHint').textContent = n ? `${n} page${n === 1 ? '' : 's'} make ${files} file${files === 1 ? '' : 's'}.` : '';
  }
}

$('go').onclick = async () => {
  const list = chosen();
  if (!list.length || busy) return;
  busy = true; updateGo();
  const r = $('result');
  r.className = 'result';
  r.innerHTML = '<span class="spin" aria-hidden="true"></span>Working on it';
  const name = baseName($('name').value || 'document');
  try {
    if (mode === 'pdf') {
      const bytes = await buildPdf(list, pdfOptions());
      download(new Blob([bytes], { type: 'application/pdf' }), name + '.pdf');
      done(`Saved ${name}.pdf, ${list.length} page${list.length === 1 ? '' : 's'}, ${fmtSize(bytes.length)}.`);
    } else if (mode === 'split') {
      const every = Math.max(1, Math.floor(+$('every').value || 1));
      const parts = [];
      for (let i = 0; i < list.length; i += every) parts.push(list.slice(i, i + every));
      if (parts.length === 1) {
        const bytes = await buildPdf(parts[0], { size: 'keep' });
        download(new Blob([bytes], { type: 'application/pdf' }), name + '.pdf');
        done(`Saved ${name}.pdf.`);
      } else {
        const files = {};
        const pad = String(parts.length).length;
        let at = 1;
        for (let k = 0; k < parts.length; k++) {
          r.innerHTML = `<span class="spin" aria-hidden="true"></span>Making file ${k + 1} of ${parts.length}`;
          const a = at, b = at + parts[k].length - 1;
          files[`${name}-${String(k + 1).padStart(pad, '0')}-${a === b ? 'page-' + a : 'pages-' + a + '-' + b}.pdf`] = [await buildPdf(parts[k], { size: 'keep' }), { level: 0 }];
          at = b + 1;
        }
        const zip = zipSync(files);
        download(new Blob([zip], { type: 'application/zip' }), name + '-split.zip');
        done(`Saved ${parts.length} PDFs in ${name}-split.zip, ${fmtSize(zip.length)}.`);
      }
    } else {
      const fmt = document.querySelector('input[name=fmt]:checked').value;
      const dpi = +$('dpi').value;
      const ext = fmt === 'png' ? 'png' : 'jpg';
      if (list.length === 1) {
        const blob = await pageImage(list[0], fmt, dpi);
        download(blob, `${name}.${ext}`);
        done(`Saved ${name}.${ext}, ${fmtSize(blob.size)}.`);
      } else {
        const files = {};
        const pad = Math.max(2, String(list.length).length);
        for (let i = 0; i < list.length; i++) {
          r.innerHTML = `<span class="spin" aria-hidden="true"></span>Making image ${i + 1} of ${list.length}`;
          const blob = await pageImage(list[i], fmt, dpi);
          files[`${name}-page-${String(i + 1).padStart(pad, '0')}.${ext}`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
        }
        const zip = zipSync(files);
        download(new Blob([zip], { type: 'application/zip' }), name + '-images.zip');
        done(`Saved ${list.length} images in ${name}-images.zip, ${fmtSize(zip.length)}.`);
      }
    }
  } catch (e) {
    console.error(e);
    r.className = 'result bad';
    r.textContent = 'Something went wrong while saving. If the file is very large, try fewer pages at a time.';
  } finally {
    busy = false; updateGo();
  }
};

function pdfOptions() {
  return { size: $('size').value, numbers: $('numbers').value, numFormat: $('numFormat').value, watermark: $('wm').value.trim() };
}
function done(msg) { const r = $('result'); r.className = 'result ok'; r.textContent = msg; }
function fmtSize(b) { return b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1) + ' MB'; }
function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

/* ---------- building the PDF ---------- */

async function buildPdf(list, opts) {
  const out = await PDFDocument.create();
  const redraw = opts.size !== 'keep' || !!opts.numbers || !!opts.watermark;
  const font = (opts.numbers || opts.watermark) ? await out.embedFont(StandardFonts.Helvetica) : null;
  const fontB = opts.watermark ? await out.embedFont(StandardFonts.HelveticaBold) : null;

  // Copy or embed each source once, so shared fonts and images are not repeated in the file.
  const prepared = new Map();
  const embedded = new Map();
  for (const s of new Set(list.map((p) => p.src))) {
    const src = sources.get(s);
    const lib = (await filled(src)).lib;
    const idxs = [...new Set(list.filter((p) => p.src === s).map((p) => p.idx))];
    const m = new Map();
    if (src.kind === 'pdf') {
      if (redraw) {
        const srcPages = lib.getPages();
        const emb = await out.embedPages(idxs.map((i) => srcPages[i]), idxs.map((i) => boxOf(srcPages[i])));
        idxs.forEach((i, k) => m.set(i, { emb: emb[k] }));
      } else {
        const copies = await out.copyPages(lib, idxs);
        m.lib = lib;
        idxs.forEach((i, k) => m.set(i, { copy: copies[k], used: false }));
      }
    } else {
      m.set(0, { img: await embedImage(out, src) });
    }
    prepared.set(s, m);
  }

  const total = list.length;
  for (let n = 0; n < total; n++) {
    const p = list[n];
    const src = sources.get(p.src);
    const prep = prepared.get(p.src).get(p.idx);
    const { w, h, rot0 } = src.sizes[p.idx];
    const r = (rot0 + p.rot) % 360;
    let page, W, H, raw = null, box;

    if (prep.copy && !prep.used) {
      // Fast path: keep the original page with links and form fields, only change its rotation.
      prep.used = true;
      page = out.addPage(prep.copy);
      page.setRotation(degrees(r));
      const cb = page.getCropBox();
      raw = { x: cb.x, y: cb.y, w: cb.width, h: cb.height, r };
      W = r % 180 ? cb.height : cb.width; H = r % 180 ? cb.width : cb.height;
      box = { ox: 0, oy: 0, cw: W, ch: H, s: 1 };
    } else {
      if (prep.copy) {
        // The same page used twice: copy it again.
        const [again] = await out.copyPages(prepared.get(p.src).lib, [p.idx]);
        page = out.addPage(again);
        page.setRotation(degrees(r));
        const cb = page.getCropBox();
        raw = { x: cb.x, y: cb.y, w: cb.width, h: cb.height, r };
        W = r % 180 ? cb.height : cb.width; H = r % 180 ? cb.width : cb.height;
        box = { ox: 0, oy: 0, cw: W, ch: H, s: 1 };
      } else {
        let iw, ih; // natural size of the thing we draw, before rotation
        if (prep.emb) { iw = prep.emb.width; ih = prep.emb.height; }
        else { const k = IMAGE_LONG_SIDE / Math.max(w, h); iw = w * k; ih = h * k; }
        const dw = r % 180 ? ih : iw, dh = r % 180 ? iw : ih; // size once turned
        if (opts.size === 'keep') { W = dw; H = dh; }
        else {
          const [a, b] = PAGE_SIZES[opts.size];
          if (dw > dh) { W = b; H = a; } else { W = a; H = b; }
        }
        page = out.addPage([W, H]);
        const sc = Math.min(W / dw, H / dh);
        const ox = (W - dw * sc) / 2, oy = (H - dh * sc) / 2;
        box = { ox, oy, cw: dw * sc, ch: dh * sc, s: sc };
        // Anchor so the turned drawing lands exactly in the box (ox, oy, dw*sc, dh*sc).
        const anchor = {
          0: [ox, oy],
          90: [ox, oy + iw * sc],
          180: [ox + iw * sc, oy + ih * sc],
          270: [ox + ih * sc, oy],
        }[r];
        const o = { x: anchor[0], y: anchor[1], rotate: degrees(-r) };
        if (prep.emb) page.drawPage(prep.emb, { ...o, xScale: sc, yScale: sc });
        else page.drawImage(prep.img, { ...o, width: iw * sc, height: ih * sc });
      }
    }

    for (const it of p.items) {
      let emb = embedded.get(it.key);
      if (!emb) { emb = await out.embedPng(await itemPng(it)); embedded.set(it.key, emb); }
      const [uu, vv] = toView(it.u, it.v, p.rot);
      const X = box.ox + uu * box.cw, Y = box.oy + (1 - vv) * box.ch;
      const iw = it.w * box.s, ih = it.h * box.s;
      const th = (-(it.a + p.rot) * Math.PI) / 180; // counter-clockwise, as PDF expects
      const ax = X - (iw / 2 * Math.cos(th) - ih / 2 * Math.sin(th));
      const ay = Y - (iw / 2 * Math.sin(th) + ih / 2 * Math.cos(th));
      const m = mapPt(raw, ax, ay, (th * 180) / Math.PI);
      page.drawImage(emb, { x: m.x, y: m.y, width: iw, height: ih, rotate: degrees(m.a) });
    }

    if (opts.watermark) {
      const size = Math.min(W, H) / Math.max(4, opts.watermark.length * 0.62);
      const fs = Math.max(14, Math.min(size, 120));
      const tw = fontB.widthOfTextAtSize(opts.watermark, fs);
      const ang = Math.atan2(H, W);
      const cos = Math.cos(ang), sin = Math.sin(ang);
      const cx = W / 2, cy = H / 2;
      const X = cx - (tw / 2) * cos + (fs * 0.35) * sin;
      const Y = cy - (tw / 2) * sin - (fs * 0.35) * cos;
      drawText(page, raw, opts.watermark, X, Y, ang * 180 / Math.PI, { font: fontB, size: fs, color: rgb(0.55, 0.55, 0.55), opacity: 0.22 });
    }
    if (opts.numbers) {
      const label = opts.numFormat === 'pn' ? `Page ${n + 1} of ${total}` : opts.numFormat === 'slash' ? `${n + 1} / ${total}` : String(n + 1);
      const fs = Math.max(8, Math.min(11, Math.min(W, H) / 55));
      const tw = font.widthOfTextAtSize(label, fs);
      const m = Math.max(18, Math.min(W, H) * 0.045);
      let X, Y;
      if (opts.numbers === 'bc') { X = (W - tw) / 2; Y = m; }
      else if (opts.numbers === 'br') { X = W - m - tw; Y = m; }
      else { X = W - m - tw; Y = H - m - fs; }
      drawText(page, raw, label, X, Y, 0, { font, size: fs, color: rgb(0.25, 0.25, 0.25), opacity: 1 });
    }
  }
  out.setProducer('PDF Tools by Delf Studio');
  out.setCreator('PDF Tools by Delf Studio');
  return out.save();
}

// Draws text given in upright (as shown) coordinates, mapping them onto a page that may carry a /Rotate value.
function drawText(page, raw, text, X, Y, ang, o) {
  const m = mapPt(raw, X, Y, ang);
  page.drawText(text, { x: m.x, y: m.y, size: o.size, font: o.font, color: o.color, opacity: o.opacity, rotate: degrees(m.a) });
}
function mapPt(raw, X, Y, ang) {
  let x = X, y = Y, a = ang;
  if (raw && raw.r) {
    const { w, h, r } = raw;
    if (r === 90) { x = w - Y; y = X; a = ang + 90; }
    else if (r === 180) { x = w - X; y = h - Y; a = ang + 180; }
    else if (r === 270) { x = Y; y = h - X; a = ang + 270; }
  }
  if (raw) { x += raw.x; y += raw.y; }
  return { x, y, a };
}

function boxOf(pg) {
  const b = pg.getCropBox();
  return { left: b.x, bottom: b.y, right: b.x + b.width, top: b.y + b.height };
}

async function embedImage(out, src) {
  const { w, h } = src.sizes[0];
  const k = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const ctx = c.getContext('2d');
  if (!src.png) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
  ctx.drawImage(src.bmp, 0, 0, c.width, c.height);
  const type = src.png ? 'image/png' : 'image/jpeg';
  const blob = await new Promise((res) => c.toBlob(res, type, 0.9));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return src.png ? out.embedPng(bytes) : out.embedJpg(bytes);
}

/* ---------- pages as images ---------- */

async function pageImage(p, fmt, dpi) {
  const s = sources.get(p.src);
  const type = fmt === 'png' ? 'image/png' : 'image/jpeg';
  let c;
  if (s.kind === 'pdf') {
    const page = await (await filled(s, true)).view.getPage(p.idx + 1);
    const rotation = (page.rotate + p.rot) % 360;
    const v1 = page.getViewport({ scale: 1, rotation });
    const scale = Math.min(dpi / 72, Math.sqrt(MAX_PIXELS / (v1.width * v1.height)));
    const vp = page.getViewport({ scale, rotation });
    c = document.createElement('canvas');
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
  } else {
    const { w, h } = s.sizes[0];
    const k = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
    const iw = Math.round(w * k), ih = Math.round(h * k);
    c = document.createElement('canvas');
    const turned = p.rot % 180 !== 0;
    c.width = turned ? ih : iw; c.height = turned ? iw : ih;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((p.rot * Math.PI) / 180);
    ctx.drawImage(s.bmp, -iw / 2, -ih / 2, iw, ih);
  }
  if (p.items.length) {
    const { W0, H0 } = baseDims(s, p.idx);
    const ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawItems(ctx, p.items, p.rot, c.width, c.height, W0, H0);
  }
  const blob = await new Promise((res) => c.toBlob(res, type, 0.9));
  c.width = c.height = 0;
  return blob;
}

/* ---------- file input and drag and drop ---------- */

$('file').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
$('more').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };

const drop = $('drop');
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth++;
  if (!drop.hidden) drop.classList.add('is-over'); else $('veil').hidden = false;
});
window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  if (--dragDepth <= 0) { dragDepth = 0; drop.classList.remove('is-over'); $('veil').hidden = true; }
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0;
  drop.classList.remove('is-over'); $('veil').hidden = true;
  addFiles(e.dataTransfer.files);
});

window.addEventListener('beforeunload', (e) => { if (pages.length && (history.length || dirty)) { e.preventDefault(); e.returnValue = ''; } });

render();
