// Page editor for PDF Tools: signatures, text, dates, ticks and fillable form fields.
//
// Items are stored in the page's "base frame": the page as it first appeared (with any
// rotation already saved in the file), before the user turned it here. Positions are
// fractions of that frame (u from the left, v from the top), sizes are in PDF points and
// the angle is clockwise degrees. Rotating a page later turns its items with it, the same
// way a stamp on paper turns with the sheet.

const S = 4; // pixels per point for item pictures, sharp enough for print

let itemSeq = 0;
let lastSignature = null; // kept for this visit only, never stored

export function baseDims(src, idx) {
  const { w, h, rot0 } = src.sizes[idx];
  if (src.kind === 'img') { const k = 842 / Math.max(w, h); return { W0: w * k, H0: h * k }; }
  return rot0 % 180 ? { W0: h, H0: w } : { W0: w, H0: h };
}

// base fractions -> fractions of the view after turning clockwise by rot
export function toView(u, v, rot) {
  if (rot === 90) return [1 - v, u];
  if (rot === 180) return [1 - u, 1 - v];
  if (rot === 270) return [v, 1 - u];
  return [u, v];
}
function fromView(x, y, rot) {
  if (rot === 90) return [y, 1 - x];
  if (rot === 180) return [1 - x, 1 - y];
  if (rot === 270) return [1 - y, x];
  return [x, y];
}

// Draws items onto a canvas showing the page turned by rot from its base frame.
export function drawItems(ctx, items, rot, cw, ch, W0, H0) {
  if (!items || !items.length) return;
  const ppt = cw / (rot % 180 ? H0 : W0);
  for (const it of items) {
    const [x, y] = toView(it.u, it.v, rot);
    ctx.save();
    ctx.translate(x * cw, y * ch);
    ctx.rotate(((it.a + rot) * Math.PI) / 180);
    ctx.drawImage(it.canvas, (-it.w / 2) * ppt, (-it.h / 2) * ppt, it.w * ppt, it.h * ppt);
    ctx.restore();
  }
}

export async function itemPng(it) {
  if (!it._png || it._pngKey !== it.key) {
    const blob = await new Promise((r) => it.canvas.toBlob(r, 'image/png'));
    it._png = new Uint8Array(await blob.arrayBuffer());
    it._pngKey = it.key;
  }
  return it._png;
}

/* ---------- item pictures ---------- */

function trim(c) {
  const ctx = c.getContext('2d');
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const pad = 4;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
  const o = document.createElement('canvas');
  o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
  o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
  return o;
}

function textCanvas(text, sizePt, color) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const font = `${sizePt * S}px Arial, Helvetica, sans-serif`;
  ctx.font = font;
  const w = Math.max(1, Math.ceil(ctx.measureText(text || ' ').width + 2 * S));
  c.width = w; c.height = Math.ceil(sizePt * 1.3 * S);
  ctx.font = font; ctx.fillStyle = color; ctx.textBaseline = 'middle';
  ctx.fillText(text, S, c.height / 2);
  return c;
}

function tickCanvas(color) {
  const c = document.createElement('canvas');
  c.width = c.height = 24 * S;
  const ctx = c.getContext('2d');
  ctx.strokeStyle = color; ctx.lineWidth = 3.2 * S; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(4 * S, 13 * S); ctx.lineTo(9.5 * S, 18.5 * S); ctx.lineTo(20 * S, 5.5 * S); ctx.stroke();
  return c;
}

function setPicture(it, canvas) {
  it.canvas = canvas;
  it.url = canvas.toDataURL('image/png');
  it.key = ++itemSeq;
}

function makeTextItem(kind, text, sizePt, color) {
  const it = { id: ++itemSeq, kind, text, size: sizePt, color, a: 0 };
  setPicture(it, textCanvas(text, sizePt, color));
  it.h = it.canvas.height / S; it.w = it.canvas.width / S;
  return it;
}
function retext(it) {
  setPicture(it, textCanvas(it.text, it.size, it.color));
  it.h = it.canvas.height / S; it.w = it.canvas.width / S;
}

const COLOURS = { black: '#111111', blue: '#1F3C88' };
const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/* ---------- signature pad ---------- */

function signaturePad() {
  return new Promise((resolve) => {
    const dlg = document.createElement('div');
    dlg.className = 'sig';
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-label', 'Your signature');
    dlg.innerHTML = `<div class="sig-box">
      <h2>Your signature</h2>
      <p class="hint" style="margin-top:-8px">Draw it, type your name, or upload a picture of it. Then press Use signature.</p>
      <div class="sig-last" hidden><button type="button" class="btn" data-k="last">Use the same signature</button><img alt="Your last signature"></div>
      <div class="tabs sig-tabs" role="tablist">
        <button type="button" role="tab" data-t="draw" aria-selected="true">Draw</button>
        <button type="button" role="tab" data-t="type" aria-selected="false">Type</button>
        <button type="button" role="tab" data-t="up" aria-selected="false">Upload</button>
      </div>
      <div data-p="draw"><canvas class="sig-pad" aria-label="Draw your signature here"></canvas><p class="hint">Sign with your finger, a pen or the mouse.</p></div>
      <div data-p="type" hidden><input type="text" class="sig-in" maxlength="60" placeholder="Type your name" autocomplete="name"><canvas class="sig-prev" aria-hidden="true"></canvas></div>
      <div data-p="up" hidden><label class="btn file">Choose a picture<input type="file" accept="image/*"></label>
        <label class="sig-check"><input type="checkbox" checked> Remove the white background</label><canvas class="sig-prev2" aria-hidden="true"></canvas>
        <p class="hint">A photo of your signature on white paper works best.</p></div>
      <div class="chips sig-col">
        <label class="chip"><input type="radio" name="sigc" value="black" checked><span>Black ink</span></label>
        <label class="chip"><input type="radio" name="sigc" value="blue"><span>Blue ink</span></label>
      </div>
      <div class="sig-acts"><button type="button" class="btn ghost" data-k="clear">Clear</button><span></span>
        <button type="button" class="btn" data-k="cancel">Cancel</button><button type="button" class="btn primary" data-k="ok">Use signature</button></div>
    </div>`;
    document.body.append(dlg);
    const q = (s) => dlg.querySelector(s);
    let tab = 'draw';
    const colour = () => COLOURS[dlg.querySelector('input[name=sigc]:checked').value];

    if (lastSignature) { q('.sig-last').hidden = false; q('.sig-last img').src = lastSignature.toDataURL('image/png'); }

    // draw
    const pad = q('.sig-pad');
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    let strokes = [];
    function sizePad() {
      const r = pad.getBoundingClientRect();
      pad.width = Math.round(r.width * dpr); pad.height = Math.round(r.height * dpr);
      redrawPad();
    }
    function redrawPad() {
      const ctx = pad.getContext('2d');
      ctx.clearRect(0, 0, pad.width, pad.height);
      ctx.strokeStyle = colour(); ctx.lineWidth = 2.6 * dpr; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const s of strokes) {
        ctx.beginPath();
        ctx.moveTo(s[0][0] * pad.width, s[0][1] * pad.height);
        if (s.length === 1) ctx.lineTo(s[0][0] * pad.width + 0.1, s[0][1] * pad.height);
        for (let i = 1; i < s.length - 1; i++) {
          const mx = (s[i][0] + s[i + 1][0]) / 2, my = (s[i][1] + s[i + 1][1]) / 2;
          ctx.quadraticCurveTo(s[i][0] * pad.width, s[i][1] * pad.height, mx * pad.width, my * pad.height);
        }
        if (s.length > 1) ctx.lineTo(s[s.length - 1][0] * pad.width, s[s.length - 1][1] * pad.height);
        ctx.stroke();
      }
    }
    const pt = (e) => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
    pad.addEventListener('pointerdown', (e) => { pad.setPointerCapture(e.pointerId); strokes.push([pt(e)]); redrawPad(); });
    pad.addEventListener('pointermove', (e) => { if (!pad.hasPointerCapture(e.pointerId)) return; strokes[strokes.length - 1].push(pt(e)); redrawPad(); });
    requestAnimationFrame(sizePad);

    // type
    const typeIn = q('.sig-in'), prev = q('.sig-prev');
    function typedCanvas() {
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d');
      const font = `500 ${40 * S}px Caveat, "Segoe Script", "Brush Script MT", cursive`;
      ctx.font = font;
      const text = typeIn.value.trim();
      c.width = Math.max(1, Math.ceil(ctx.measureText(text).width + 20 * S)); c.height = 64 * S;
      ctx.font = font; ctx.fillStyle = colour(); ctx.textBaseline = 'middle';
      ctx.fillText(text, 10 * S, c.height / 2);
      return c;
    }
    function showTyped() {
      const c = typedCanvas();
      prev.width = c.width; prev.height = c.height;
      prev.getContext('2d').drawImage(c, 0, 0);
    }
    typeIn.addEventListener('input', showTyped);
    document.fonts?.load(`500 40px Caveat`).then(showTyped).catch(() => {});

    // upload
    let upImg = null;
    const prev2 = q('.sig-prev2');
    function uploadCanvas() {
      if (!upImg) return null;
      const k = Math.min(1, 1600 / Math.max(upImg.width, upImg.height));
      const c = document.createElement('canvas');
      c.width = Math.round(upImg.width * k); c.height = Math.round(upImg.height * k);
      const ctx = c.getContext('2d');
      ctx.drawImage(upImg, 0, 0, c.width, c.height);
      if (q('.sig-check input').checked) {
        const d = ctx.getImageData(0, 0, c.width, c.height);
        const a = d.data;
        for (let i = 0; i < a.length; i += 4) {
          const lum = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
          // Light paper fades out, ink keeps its colour.
          a[i + 3] = lum > 200 ? 0 : lum > 140 ? Math.round(((200 - lum) / 60) * 255) : 255;
        }
        ctx.putImageData(d, 0, 0);
      }
      return c;
    }
    function showUpload() {
      const c = uploadCanvas();
      if (!c) return;
      prev2.width = c.width; prev2.height = c.height;
      prev2.getContext('2d').drawImage(c, 0, 0);
    }
    q('[data-p=up] input[type=file]').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try { upImg = await createImageBitmap(f, { imageOrientation: 'from-image' }); } catch { upImg = null; }
      showUpload();
    });
    q('.sig-check input').addEventListener('change', showUpload);

    dlg.querySelectorAll('input[name=sigc]').forEach((r) => r.addEventListener('change', () => { redrawPad(); showTyped(); }));
    dlg.querySelectorAll('.sig-tabs [role=tab]').forEach((b) => b.addEventListener('click', () => {
      tab = b.dataset.t;
      dlg.querySelectorAll('.sig-tabs [role=tab]').forEach((x) => x.setAttribute('aria-selected', x === b));
      dlg.querySelectorAll('[data-p]').forEach((p) => (p.hidden = p.dataset.p !== tab));
      q('.sig-col').hidden = tab === 'up';
      q('[data-k=clear]').hidden = tab !== 'draw';
      if (tab === 'draw') sizePad();
      if (tab === 'type') typeIn.focus();
    }));

    function finish(c) {
      dlg.remove();
      document.removeEventListener('keydown', onKey, true);
      if (c) lastSignature = c;
      resolve(c);
    }
    function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } }
    document.addEventListener('keydown', onKey, true);
    q('[data-k=clear]').onclick = () => { strokes = []; redrawPad(); };
    q('[data-k=cancel]').onclick = () => finish(null);
    q('[data-k=last]').onclick = () => finish(lastSignature);
    q('[data-k=ok]').onclick = () => {
      let c = null;
      if (tab === 'draw') {
        if (!strokes.length) return;
        // Redraw at a higher resolution for a crisp result.
        const big = document.createElement('canvas');
        big.width = 1800; big.height = Math.round(1800 * pad.height / pad.width);
        const ctx = big.getContext('2d');
        ctx.strokeStyle = colour(); ctx.lineWidth = big.width / pad.width * 2.6 * dpr; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        for (const s of strokes) {
          ctx.beginPath(); ctx.moveTo(s[0][0] * big.width, s[0][1] * big.height);
          if (s.length === 1) ctx.lineTo(s[0][0] * big.width + 0.5, s[0][1] * big.height);
          for (let i = 1; i < s.length - 1; i++) {
            const mx = (s[i][0] + s[i + 1][0]) / 2, my = (s[i][1] + s[i + 1][1]) / 2;
            ctx.quadraticCurveTo(s[i][0] * big.width, s[i][1] * big.height, mx * big.width, my * big.height);
          }
          if (s.length > 1) ctx.lineTo(s[s.length - 1][0] * big.width, s[s.length - 1][1] * big.height);
          ctx.stroke();
        }
        c = trim(big);
      } else if (tab === 'type') {
        if (!typeIn.value.trim()) { typeIn.focus(); return; }
        c = trim(typedCanvas());
      } else {
        c = uploadCanvas() && trim(uploadCanvas());
        if (!c) return;
      }
      finish(c);
    };
    (q('.sig-last:not([hidden]) button') || q('.sig-tabs [aria-selected=true]')).focus();
  });
}

/* ---------- the editor ---------- */

let pdfjsLib = null;
export function setPdfjs(lib) { pdfjsLib = lib; }

export function openEditor({ sources, pages, startUid, task, onChange, onClose }) {
  let hasFields = false;
  let pos = Math.max(0, pages.findIndex((p) => p.uid === startUid));
  let sel = null;   // selected item
  let geom = null;  // { cw, ch, rot, W0, H0 }
  let renderTask = null;
  const returnFocus = document.activeElement;

  const ed = document.createElement('div');
  ed.className = 'ed';
  ed.setAttribute('role', 'dialog');
  ed.setAttribute('aria-modal', 'true');
  ed.setAttribute('aria-label', 'Sign and fill in');
  ed.innerHTML = `<div class="ed-top">
      <button type="button" class="btn" data-k="prev" aria-label="Previous page">‹</button>
      <span class="ed-title" aria-live="polite"></span>
      <button type="button" class="btn" data-k="next" aria-label="Next page">›</button>
      <span class="ed-gap"></span>
      <button type="button" class="btn primary" data-k="done">Done</button>
    </div>
    <div class="ed-tools">
      <div class="ed-add">
        <button type="button" class="btn" data-k="sig">Signature</button>
        <button type="button" class="btn" data-k="text">Text</button>
        <button type="button" class="btn" data-k="date">Date</button>
        <button type="button" class="btn" data-k="tick">Tick ✓</button>
      </div>
      <div class="ed-sel" hidden>
        <input type="text" class="ed-text" maxlength="200" aria-label="Text">
        <button type="button" class="btn" data-k="smaller" aria-label="Smaller">A−</button>
        <button type="button" class="btn" data-k="bigger" aria-label="Bigger">A+</button>
        <label class="chip ed-ink"><input type="radio" name="edc" value="black" checked><span>Black</span></label>
        <label class="chip ed-ink"><input type="radio" name="edc" value="blue"><span>Blue</span></label>
        <button type="button" class="btn" data-k="del">Delete</button>
      </div>
    </div>
    <p class="ed-hint" aria-live="polite"></p>
    <div class="ed-stage"><div class="ed-paper"><canvas aria-hidden="true"></canvas><div class="ed-fields"></div><div class="ed-layer"></div></div><p class="ed-msg">Opening the page</p></div>`;
  document.body.append(ed);
  document.body.classList.add('ed-open');
  const q = (s) => ed.querySelector(s);
  const paper = q('.ed-paper'), cv = q('canvas'), layer = q('.ed-layer'), fieldsEl = q('.ed-fields');

  const page = () => pages[pos];
  const src = () => sources.get(page().src);

  async function show() {
    sel = null; updateSel();
    const p = page(), s = src();
    q('.ed-title').textContent = `Page ${pos + 1} of ${pages.length}`;
    q('[data-k=prev]').disabled = pos === 0;
    q('[data-k=next]').disabled = pos === pages.length - 1;
    const { W0, H0 } = baseDims(s, p.idx);
    const rot = p.rot;
    const vw = rot % 180 ? H0 : W0, vh = rot % 180 ? W0 : H0;
    const stage = q('.ed-stage');
    const maxW = stage.clientWidth - 24, maxH = stage.clientHeight - 24;
    const k = Math.min(maxW / vw, maxH / vh);
    const cw = Math.floor(vw * k), ch = Math.floor(vh * k);
    geom = { cw, ch, rot, W0, H0 };
    paper.style.width = cw + 'px'; paper.style.height = ch + 'px';
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    fieldsEl.innerHTML = ''; layer.innerHTML = '';
    q('.ed-msg').hidden = false;
    hasFields = false;
    q('.ed-hint').textContent = 'Opening the page';
    if (s.kind === 'pdf') {
      const pg = await s.view.getPage(p.idx + 1);
      if (page() !== p) return;
      const vp = pg.getViewport({ scale: (cw * dpr) / vw, rotation: (pg.rotate + rot) % 360 });
      renderTask?.cancel?.();
      // Fill-in boxes are drawn as live inputs on top, so their printed look is left out here.
      renderTask = pg.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjsLib ? pdfjsLib.AnnotationMode.ENABLE_FORMS : 1 });
      try { await renderTask.promise; } catch (e) { if (e?.name === 'RenderingCancelledException') return; throw e; }
      if (page() !== p) return;
      await showFields(pg, vp, dpr);
    } else {
      ctx.save();
      ctx.translate(cv.width / 2, cv.height / 2);
      ctx.rotate((rot * Math.PI) / 180);
      const iw = rot % 180 ? cv.height : cv.width, ih = rot % 180 ? cv.width : cv.height;
      ctx.drawImage(s.bmp, -iw / 2, -ih / 2, iw, ih);
      ctx.restore();
    }
    q('.ed-msg').hidden = true;
    drawLayer();
    hint();
  }

  // Tells the person what to do next, and points at the button for it.
  function hint() {
    ed.querySelectorAll('.hl').forEach((el) => el.classList.remove('hl'));
    const h = q('.ed-hint');
    const items = page().items;
    let msg, point;
    if (sel && (sel.kind === 'text' || sel.kind === 'date')) {
      msg = 'Type your words in the box above. Drag the text into place and pull the round dot to make it bigger. Press Done when you are finished.';
      point = '[data-k=done]';
    } else if (sel) {
      msg = 'Drag it into place. Pull the round dot to resize it, or tap × to remove it. Press Done when you are finished.';
      point = '[data-k=done]';
    } else if (items.length) {
      msg = 'Tap anything you added to move or change it. Add more if you need, or press Done when you are finished.';
      point = '[data-k=done]';
    } else if (hasFields) {
      msg = task === 'sign'
        ? 'Tap Signature to sign this page. This form also has blue boxes you can type into.'
        : 'Tap a blue box and type your answer. For lines without a box, tap Text, Date or Tick. Your answers are fixed in place when you save.';
      point = task === 'sign' ? '[data-k=sig]' : null;
    } else if (task === 'fill') {
      msg = 'This page has no fill-in boxes. Tap Text, Date or Tick, then drag it onto the right line.';
      point = '[data-k=text]';
    } else {
      msg = 'Tap Signature to sign this page. Use Text, Date or Tick to add anything else.';
      point = '[data-k=sig]';
    }
    if (pages.length > 1 && !sel && items.length) msg += ' Use the arrows at the top to go to another page.';
    h.textContent = msg;
    if (point) q(point)?.classList.add('hl');
  }

  /* fillable fields */
  async function showFields(pg, vp, dpr) {
    const s = src();
    let annots = [];
    try { annots = await pg.getAnnotations({ intent: 'display' }); } catch { annots = []; }
    const widgets = annots.filter((a) => a.subtype === 'Widget' && a.fieldName && !a.readOnly && !a.hidden);
    if (!widgets.length) return;
    hasFields = true;
    s.fieldValues ||= new Map();
    for (const a of widgets) {
      const [x1, y1, x2, y2] = vp.convertToViewportRectangle(a.rect);
      const L = Math.min(x1, x2) / dpr, T = Math.min(y1, y2) / dpr, Wd = Math.abs(x2 - x1) / dpr, Ht = Math.abs(y2 - y1) / dpr;
      const name = a.fieldName;
      const has = s.fieldValues.has(name);
      const val = has ? s.fieldValues.get(name) : a.fieldValue;
      let el;
      const set = (v) => { s.fieldValues.set(name, v); s.fieldsVer = (s.fieldsVer || 0) + 1; onChange(); };
      if (a.fieldType === 'Tx') {
        el = document.createElement(a.multiLine ? 'textarea' : 'input');
        if (!a.multiLine) el.type = 'text';
        el.value = typeof val === 'string' ? val : '';
        if (a.maxLen) el.maxLength = a.maxLen;
        el.style.fontSize = Math.max(9, Math.min(16, Ht * (a.multiLine ? 0.28 : 0.68))) + 'px';
        el.addEventListener('input', () => set(el.value));
      } else if (a.fieldType === 'Btn' && a.checkBox) {
        el = document.createElement('input'); el.type = 'checkbox';
        el.checked = has ? !!val : (val && val !== 'Off');
        el.addEventListener('change', () => set(el.checked));
      } else if (a.fieldType === 'Btn' && a.radioButton) {
        el = document.createElement('input'); el.type = 'radio';
        el.name = 'f_' + name; el.value = a.buttonValue;
        el.checked = (has ? val : a.fieldValue) === a.buttonValue;
        el.addEventListener('change', () => { if (el.checked) set(a.buttonValue); });
      } else if (a.fieldType === 'Ch') {
        el = document.createElement('select');
        el.append(new Option('', ''));
        for (const o of a.options || []) el.append(new Option(o.displayValue ?? o.exportValue, o.exportValue));
        const cur = Array.isArray(val) ? val[0] : val;
        el.value = cur ?? '';
        el.style.fontSize = Math.max(9, Math.min(16, Ht * 0.6)) + 'px';
        el.addEventListener('change', () => set(el.value));
      } else if (a.fieldType === 'Sig') {
        el = document.createElement('button'); el.type = 'button'; el.className = 'ed-sigfield';
        el.textContent = 'Sign here';
        el.addEventListener('click', () => addSignature({ L, T, W: Wd, H: Ht }));
      } else continue;
      el.classList.add('ed-f');
      el.setAttribute('aria-label', a.alternativeText || a.fieldName);
      Object.assign(el.style, { left: L + 'px', top: T + 'px', width: Wd + 'px', height: Ht + 'px' });
      fieldsEl.append(el);
    }
  }

  /* items */
  function drawLayer() {
    layer.innerHTML = '';
    const p = page();
    const { cw, ch, rot, W0, H0 } = geom;
    const ppt = cw / (rot % 180 ? H0 : W0);
    for (const it of p.items) {
      const [x, y] = toView(it.u, it.v, rot);
      const el = document.createElement('div');
      el.className = 'it' + (it === sel ? ' is-sel' : '');
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', it.kind === 'sig' ? 'Signature' : it.kind === 'tick' ? 'Tick' : 'Text: ' + it.text);
      const w = it.w * ppt, h = it.h * ppt;
      Object.assign(el.style, { left: x * cw - w / 2 + 'px', top: y * ch - h / 2 + 'px', width: w + 'px', height: h + 'px', transform: `rotate(${it.a + rot}deg)` });
      el.innerHTML = `<img alt="" draggable="false" src="${it.url}"><span class="it-x" aria-hidden="true">×</span><span class="it-h" aria-hidden="true"></span>`;
      el._it = it;
      layer.append(el);
    }
    if (q('.ed-msg').hidden) hint();
  }

  function place(it, cx, cy) {
    // cx, cy: centre in view pixels
    const [u, v] = fromView(cx / geom.cw, cy / geom.ch, geom.rot);
    it.u = clamp(u); it.v = clamp(v); it.a = (360 - geom.rot) % 360;
    page().items.push(it);
    sel = it; updateSel(); drawLayer(); onChange();
  }
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const viewPpt = () => geom.cw / (geom.rot % 180 ? geom.H0 : geom.W0);

  async function addSignature(box) {
    const c = await signaturePad();
    if (!c) return;
    const it = { id: ++itemSeq, kind: 'sig', a: 0 };
    setPicture(it, c);
    const ppt = viewPpt();
    const ratio = c.height / c.width;
    let wPx;
    if (box) wPx = Math.min(box.W, box.H / ratio) * 0.95;
    else wPx = Math.min(geom.cw * 0.38, 170 * ppt);
    it.w = wPx / ppt; it.h = (wPx * ratio) / ppt;
    if (box) place(it, box.L + box.W / 2, box.T + box.H / 2);
    else place(it, geom.cw * 0.62, geom.ch * 0.8);
  }

  function addText(kind) {
    const color = COLOURS[ed.querySelector('input[name=edc]:checked').value];
    const size = Math.max(9, Math.round(Math.min(geom.W0, geom.H0) / 50));
    const it = kind === 'tick'
      ? Object.assign({ id: ++itemSeq, kind: 'tick', color, a: 0 })
      : makeTextItem(kind, kind === 'date' ? today() : 'Type here', size, color);
    if (kind === 'tick') { setPicture(it, tickCanvas(color)); it.w = it.h = size * 2.2; }
    place(it, geom.cw / 2, geom.ch / 2);
    if (kind === 'text') { const t = q('.ed-text'); t.focus(); t.select(); }
  }

  function updateSel() {
    if (geom) queueMicrotask(hint);
    q('.ed-add').hidden = !!sel;
    q('.ed-sel').hidden = !sel;
    if (!sel) return;
    const isText = sel.kind === 'text' || sel.kind === 'date';
    q('.ed-text').hidden = !isText;
    q('[data-k=smaller]').hidden = !isText; q('[data-k=bigger]').hidden = !isText;
    ed.querySelectorAll('.ed-ink').forEach((l) => (l.hidden = sel.kind === 'sig'));
    if (isText) q('.ed-text').value = sel.text;
    if (sel.color) ed.querySelector(`input[name=edc][value=${sel.color === COLOURS.blue ? 'blue' : 'black'}]`).checked = true;
  }

  function reshape(fn) {
    // Keep the start of the text where it is while it grows or shrinks.
    const it = sel;
    const w0 = it.w;
    fn(it);
    const dw = it.w - w0;
    const A = ((it.a + geom.rot) * Math.PI) / 180;
    const ppt = viewPpt();
    const [x, y] = toView(it.u, it.v, geom.rot);
    const nx = x + (Math.cos(A) * dw / 2 * ppt) / geom.cw, ny = y + (Math.sin(A) * dw / 2 * ppt) / geom.ch;
    const [u, v] = fromView(nx, ny, geom.rot);
    it.u = clamp(u); it.v = clamp(v);
    drawLayer(); onChange();
  }

  q('.ed-text').addEventListener('input', (e) => { if (!sel) return; reshape((it) => { it.text = e.target.value; retext(it); }); });
  q('[data-k=smaller]').onclick = () => sel && reshape((it) => { it.size = Math.max(5, it.size * 0.85); retext(it); });
  q('[data-k=bigger]').onclick = () => sel && reshape((it) => { it.size = Math.min(96, it.size * 1.18); retext(it); });
  ed.querySelectorAll('input[name=edc]').forEach((r) => r.addEventListener('change', () => {
    if (!sel || sel.kind === 'sig') return;
    sel.color = COLOURS[r.value];
    if (sel.kind === 'tick') setPicture(sel, tickCanvas(sel.color)); else retext(sel);
    drawLayer(); onChange();
  }));
  q('[data-k=del]').onclick = () => removeSel();
  function removeSel() {
    if (!sel) return;
    const items = page().items;
    items.splice(items.indexOf(sel), 1);
    sel = null; updateSel(); drawLayer(); onChange();
  }
  q('[data-k=sig]').onclick = () => addSignature();
  q('[data-k=text]').onclick = () => addText('text');
  q('[data-k=date]').onclick = () => addText('date');
  q('[data-k=tick]').onclick = () => addText('tick');

  // drag, resize and delete
  let drag = null;
  layer.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.it');
    if (!el) return;
    e.preventDefault();
    const it = el._it;
    if (e.target.classList.contains('it-x')) { sel = it; removeSel(); return; }
    if (sel !== it) { sel = it; updateSel(); ed.querySelectorAll('.it').forEach((x) => x.classList.toggle('is-sel', x === el)); }
    el.setPointerCapture(e.pointerId);
    const [x, y] = toView(it.u, it.v, geom.rot);
    const r = paper.getBoundingClientRect();
    const cx = r.left + x * geom.cw, cy = r.top + y * geom.ch;
    drag = { el, it, sx: e.clientX, sy: e.clientY, x, y, resize: e.target.classList.contains('it-h'), d0: Math.hypot(e.clientX - cx, e.clientY - cy) || 1, w: it.w, h: it.h, moved: false };
  });
  layer.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { it } = drag;
    drag.moved = true;
    if (drag.resize) {
      const r = paper.getBoundingClientRect();
      const cx = r.left + drag.x * geom.cw, cy = r.top + drag.y * geom.ch;
      const f = Math.max(0.15, Math.hypot(e.clientX - cx, e.clientY - cy) / drag.d0);
      if (it.kind === 'text' || it.kind === 'date') { it.size = Math.max(5, Math.min(96, (drag.h * f) / 1.3)); it.w = drag.w * f; it.h = drag.h * f; it._dirty = true; }
      else { it.w = Math.max(6, drag.w * f); it.h = Math.max(6, drag.h * f); }
    } else {
      const nx = clamp(drag.x + (e.clientX - drag.sx) / geom.cw), ny = clamp(drag.y + (e.clientY - drag.sy) / geom.ch);
      const [u, v] = fromView(nx, ny, geom.rot);
      it.u = u; it.v = v;
    }
    const ppt = viewPpt();
    const [x, y] = toView(it.u, it.v, geom.rot);
    const w = it.w * ppt, h = it.h * ppt;
    Object.assign(drag.el.style, { left: x * geom.cw - w / 2 + 'px', top: y * geom.ch - h / 2 + 'px', width: w + 'px', height: h + 'px' });
  });
  const endDrag = () => {
    if (!drag) return;
    if (drag.it._dirty) { delete drag.it._dirty; retext(drag.it); drawLayer(); }
    if (drag.moved) onChange();
    drag = null;
  };
  layer.addEventListener('pointerup', endDrag);
  layer.addEventListener('pointercancel', endDrag);
  paper.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.it') || e.target.closest('.ed-f')) return;
    if (sel) { sel = null; updateSel(); drawLayer(); }
  });

  function onKey(e) {
    if (e.key === 'Escape') { close(); return; }
    if (!sel || e.target.matches('input, textarea, select')) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSel(); return; }
    const step = e.shiftKey ? 0.02 : 0.004;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    const [x, y] = toView(sel.u, sel.v, geom.rot);
    const [u, v] = fromView(clamp(x + d[0]), clamp(y + d[1]), geom.rot);
    sel.u = u; sel.v = v; drawLayer(); onChange();
    ed.querySelector('.it.is-sel')?.focus();
  }
  document.addEventListener('keydown', onKey);
  layer.addEventListener('focusin', (e) => { const el = e.target.closest('.it'); if (el && sel !== el._it) { sel = el._it; updateSel(); ed.querySelectorAll('.it').forEach((x) => x.classList.toggle('is-sel', x === el)); } });

  q('[data-k=prev]').onclick = () => { if (pos > 0) { pos--; show(); } };
  q('[data-k=next]').onclick = () => { if (pos < pages.length - 1) { pos++; show(); } };
  q('[data-k=done]').onclick = close;
  let resizeT;
  const onResize = () => { clearTimeout(resizeT); resizeT = setTimeout(show, 150); };
  window.addEventListener('resize', onResize);

  function close() {
    renderTask?.cancel?.();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
    ed.remove();
    document.body.classList.remove('ed-open');
    onClose();
    returnFocus?.focus?.();
  }

  show().catch((e) => { console.error(e); q('.ed-msg').textContent = 'This page could not be opened.'; });
  q('[data-k=done]').focus();
}
