// Reading the words in pictures and scans. AGPL-3.0-or-later.
// Uses Tesseract (Apache-2.0), served by this site from /lib, so it also works with no internet in the desktop app. Nothing leaves the device.
'use strict';
const OCR = (() => {
  let ready = null;
  const start = () => ready ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/lib/tesseract.min.js'; s.onload = ok; s.onerror = () => no(new Error('The text reader could not load. Check your connection and try again.')); document.head.append(s); })
    .then(() => Tesseract.createWorker('eng', 1, { workerPath: '/lib/ocr-worker.js', corePath: '/lib/tesseract-core-simd-lstm.wasm.js', langPath: '/lib', workerBlobURL: false, gzip: true }))
    .then(async w => { await w.setParameters({ preserve_interword_spaces: '1' }); return w; })
    .catch(e => { ready = null; throw e; });
  const mid = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
  const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  // look at the pixels of one line: paper colour, ink colour, and how thick the strokes are
  function look(img, W, H, b, cap) {
    const x0 = Math.max(0, b.x0 - 2), y0 = Math.max(0, b.y0 - 2), x1 = Math.min(W - 1, b.x1 + 2), y1 = Math.min(H - 1, b.y1 + 2), at = (x, y) => (y * W + x) * 4, d = img.data, edge = new Map();
    const add = (x, y) => { const k = at(x, y), q = (d[k] >> 3) + ',' + (d[k + 1] >> 3) + ',' + (d[k + 2] >> 3); edge.set(q, (edge.get(q) || 0) + 1); };
    for (let x = x0; x <= x1; x++) { add(x, y0); add(x, y1); } for (let y = y0; y <= y1; y++) { add(x0, y); add(x1, y); }
    const bg = ([...edge].sort((a, c) => c[1] - a[1])[0]?.[0] || '31,31,31').split(',').map(v => v * 8 + 4);
    const far = (x, y) => { const k = at(x, y); return Math.abs(d[k] - bg[0]) + Math.abs(d[k + 1] - bg[1]) + Math.abs(d[k + 2] - bg[2]); };
    let top = 0; for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) top = Math.max(top, far(x, y));
    const sum = [0, 0, 0]; let n = 0; const stems = [];
    for (let y = y0; y <= y1; y++) { let run = 0; for (let x = x0; x <= x1 + 1; x++) { const on = x <= x1 && far(x, y) > top * .55; if (on) { run++; const k = at(x, y); if (far(x, y) > top * .8) { sum[0] += d[k]; sum[1] += d[k + 1]; sum[2] += d[k + 2]; n++; } } else if (run) { stems.push(run); run = 0; } } }
    let ink = n ? sum.map(v => v / n) : [0, 0, 0]; if (Math.max(...ink) < 80 && Math.max(...ink) - Math.min(...ink) < 30) ink = [0, 0, 0];
    return { bg: hex(bg), ink: hex(ink), bold: cap > 0 && mid(stems) / cap > .17 };
  }
  // png: the whole page as a picture, pageW points wide. Gives blocks shaped like the editor's own, in points.
  async function read(png, pageW, say) {
    const w = await start(), src = await createImageBitmap(new Blob([png], { type: 'image/png' })); say?.();
    // small pictures are enlarged smoothly first: Tesseract reads much better at this size
    const up = Math.min(4, Math.max(1, 2000 / Math.max(src.width, src.height))), W = Math.round(src.width * up), H = Math.round(src.height * up), cv = new OffscreenCanvas(W, H), g = cv.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, W, H); const img = g.getImageData(0, 0, W, H), bmp = { width: W, height: H }, k = W / pageW;
    const r = await w.recognize(await cv.convertToBlob({ type: 'image/png' }), {}, { blocks: true, text: false });
    const lines = [];
    for (const B of r.data.blocks || []) for (const P of B.paragraphs) for (const l of P.lines) {
      const t = l.text.replace(/\s+$/, ''), sym = l.words.flatMap(w => w.symbols || []);
      if (l.confidence < 30 || !/[\p{L}\p{N}]{2}/u.test(t)) continue;
      const caps = sym.filter(s => /^[A-Z0-9]$/.test(s.text)), xs = sym.filter(s => /^[acemnorsuvwxz]$/.test(s.text));
      const cap = mid(caps.map(s => s.bbox.y1 - s.bbox.y0)), xh = mid(xs.map(s => s.bbox.y1 - s.bbox.y0));
      const size = cap ? cap / .72 : xh ? xh / .53 : (l.bbox.y1 - l.bbox.y0) / .95; if (size < 4) continue;
      const base = caps.length ? mid(caps.map(s => s.bbox.y1)) : xs.length ? mid(xs.map(s => s.bbox.y1)) : l.baseline.y0;
      const v = look(img, bmp.width, bmp.height, l.bbox, cap || xh / .73);
      const pitch = sym.filter(s => s.text.trim()).map(s => s.bbox.x0).map((x, i, a) => a[i + 1] - x).slice(0, -1).filter(d => d > 0), pm = mid(pitch);
      const mono = pitch.length > 7 && pitch.filter(d => Math.abs(d - pm) > pm * .15).length < pitch.length * .2;
      lines.push({ t, x: l.bbox.x0 / k, end: l.bbox.x1 / k, y: base / k, top: l.bbox.y0 / k, bot: l.bbox.y1 / k, size: Math.round(size / k * 2) / 2, ...v, fam: mono ? 'mono' : 'sans' });
    }
    // lines that start at the same place, with the same size and steady spacing, are edited together
    const out = [];
    for (const L of lines) {
      const b = out.at(-1), p = b?.L.at(-1), gap = p && L.y - p.y;
      if (b && Math.abs(L.x - b.x) < L.size * .6 && Math.abs(L.size - p.size) < p.size * .15 && gap > L.size * .9 && gap < L.size * 2 && (b.L.length < 2 || Math.abs(gap - (p.y - b.L.at(-2).y)) < L.size * .3) && L.fam === p.fam) b.L.push(L);
      else out.push({ x: L.x, L: [L] });
    }
    return out.map(({ L }) => {
      const styles = [], st = l => { let s = styles.findIndex(o => o.b === l.bold && o.color === l.ink && o.size === l.size); if (s < 0) s = styles.push({ fam: l.fam, b: l.bold, i: false, size: l.size, color: l.ink }) - 1; return s; };
      const x = Math.min(...L.map(l => l.x)), y = L[0].y, lead = L.length > 1 ? (L.at(-1).y - y) / (L.length - 1) : L[0].size * 1.2;
      return { id: 0, ocr: true, x, y, w: Math.max(...L.map(l => l.end)) - x, dir: [1, 0], size: L[0].size, lead, align: 'l', bg: L[0].bg, styles,
        boxes: L.map(l => { const p = l.size * .12; return [l.x - p, l.top - p, l.end + p, l.bot + p]; }),
        lines: L.map(l => ({ x: l.x - x, y: l.y - y, w: l.end - l.x, spans: [{ t: l.t, s: st(l) }] })) };
    });
  }
  return { read };
})();
