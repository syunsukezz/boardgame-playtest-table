// シートの選択・プレビュー・調整（複数枚）。DOM とブラウザの画像だけに触れ、切り出しの計算は assets/sheet に任せる。
import { defaultLayout, dragEdge, layoutRects, sortByName, type Edge, type SheetLayout } from '../assets/sheet';
import { MAX_SPAWN_CARDS } from '../core/validate-command';
import { button, h } from './dom';

/** 行・列の上限 */
export const SHEET_MAX = 20;
/** サムネイルに出す枚数の上限（多いと描き直しが重い） */
const THUMB_MAX = 100;
const THUMB_EDGE = 56;
const SVG_NS = 'http://www.w3.org/2000/svg';

export interface SheetEntry {
  file: File;
  url: string;
  img: HTMLImageElement;
  /** 画像を読み込めたら入る。読めるまでは 0。 */
  width: number;
  height: number;
  loadError: boolean;
  layout: SheetLayout;
}

/** このシートの問題（なければ null）と、切れる枚数。 */
export function checkEntry(e: Pick<SheetEntry, 'width' | 'height' | 'loadError' | 'layout'>): { problem: string | null; count: number } {
  if (e.loadError) return { problem: '画像を読み込めません', count: 0 };
  if (e.width === 0) return { problem: '読み込み中です', count: 0 };
  if (e.layout.rows > SHEET_MAX || e.layout.cols > SHEET_MAX) {
    return { problem: `行と列は${SHEET_MAX}以下にしてください`, count: 0 };
  }
  const res = layoutRects(e.width, e.height, e.layout);
  return res.ok ? { problem: null, count: res.rects.length } : { problem: res.reason, count: 0 };
}

export interface SheetPicker {
  root: HTMLElement;
  /** 選んだ順（ファイル名順）のシート */
  entries(): SheetEntry[];
  /** 取り込めない理由（取り込めるなら null） */
  problem(): string | null;
  dispose(): void;
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

type NumKey = Exclude<keyof SheetLayout, never>;
const FIELDS: { key: NumKey; label: string; group: 'grid' | 'margin' | 'gap' }[] = [
  { key: 'rows', label: '行', group: 'grid' },
  { key: 'cols', label: '列', group: 'grid' },
  { key: 'marginTop', label: '上', group: 'margin' },
  { key: 'marginBottom', label: '下', group: 'margin' },
  { key: 'marginLeft', label: '左', group: 'margin' },
  { key: 'marginRight', label: '右', group: 'margin' },
  { key: 'gapX', label: '横', group: 'gap' },
  { key: 'gapY', label: '縦', group: 'gap' },
];

export function createSheetPicker(onChange: () => void): SheetPicker {
  let list: SheetEntry[] = [];
  let selected = 0;
  let disposed = false;

  const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true });
  const listBox = h('div', { class: 'sheet-list' });
  const previewBox = h('div', { class: 'sheet-preview' });
  const status = h('p', { class: 'muted', 'aria-live': 'polite' });
  const thumbs = h('div', { class: 'sheet-thumbs' });
  const inputs = new Map<NumKey, HTMLInputElement>();
  const applyAll = button('この設定を全シートに適用', () => {
    const from = list[selected];
    if (!from) return;
    for (const e of list) e.layout = { ...from.layout };
    refresh();
  });
  applyAll.classList.add('small');

  const controls = h('div', { class: 'sheet-controls' });
  for (const [title, group] of [
    ['', 'grid'],
    ['余白(px) ', 'margin'],
    ['間隔(px) ', 'gap'],
  ] as const) {
    const row = h('div', { class: 'row' });
    if (title) row.append(h('span', { class: 'muted' }, title));
    for (const f of FIELDS.filter((x) => x.group === group)) {
      const input = h('input', { type: 'number', step: 1, min: f.group === 'grid' ? 1 : 0, class: 'num' });
      input.addEventListener('input', () => {
        const e = list[selected];
        if (!e) return;
        // 空欄や小数・負の値はそのまま入れて、checkEntry に理由を言わせる
        e.layout = { ...e.layout, [f.key]: input.value === '' ? NaN : Number(input.value) };
        refresh(false);
      });
      inputs.set(f.key, input);
      row.append(h('label', {}, f.label + ' ', input));
    }
    controls.append(row);
  }

  const root = h(
    'div',
    { class: 'field' },
    h('div', {}, 'シート画像（複数選べます。ファイル名の順に並びます）'),
    fileInput,
    listBox,
    previewBox,
    controls,
    h('div', { class: 'row' }, applyAll),
    status,
    thumbs,
  );
  root.hidden = false;
  previewBox.hidden = controls.hidden = applyAll.hidden = true;

  function clearEntries(): void {
    for (const e of list) URL.revokeObjectURL(e.url);
    list = [];
    selected = 0;
  }

  fileInput.addEventListener('change', () => {
    clearEntries();
    for (const file of sortByName([...(fileInput.files ?? [])])) {
      const url = URL.createObjectURL(file);
      const img = new Image();
      const entry: SheetEntry = { file, url, img, width: 0, height: 0, loadError: false, layout: defaultLayout() };
      img.onload = () => {
        entry.width = img.naturalWidth;
        entry.height = img.naturalHeight;
        if (!disposed && list.includes(entry)) rebuild();
      };
      img.onerror = () => {
        entry.loadError = true;
        if (!disposed && list.includes(entry)) rebuild();
      };
      img.src = url;
      list.push(entry);
    }
    rebuild();
  });

  // --- プレビュー（SVG） ---
  let svg: SVGSVGElement | null = null;
  let cellsG: SVGGElement | null = null;
  let frame: SVGRectElement | null = null;
  const handles = new Map<Edge, SVGLineElement>();

  function buildPreview(e: SheetEntry): void {
    previewBox.replaceChildren();
    svg = svgEl('svg', { viewBox: `0 0 ${e.width} ${e.height}`, class: 'sheet-svg' });
    svg.append(svgEl('image', { href: e.url, x: 0, y: 0, width: e.width, height: e.height }));
    cellsG = svgEl('g', { class: 'sheet-cells' });
    frame = svgEl('rect', { class: 'sheet-frame' });
    svg.append(cellsG, frame);
    handles.clear();
    for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
      const line = svgEl('line', { class: `sheet-handle ${edge}` });
      let dragging = false;
      line.addEventListener('pointerdown', (ev) => {
        dragging = true;
        line.setPointerCapture(ev.pointerId);
        ev.preventDefault();
      });
      line.addEventListener('pointermove', (ev) => {
        const cur = list[selected];
        const ctm = svg?.getScreenCTM();
        if (!dragging || !cur || !ctm) return;
        const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(ctm.inverse());
        cur.layout = dragEdge(cur.layout, edge, edge === 'left' || edge === 'right' ? p.x : p.y, cur.width, cur.height);
        refresh();
      });
      const stop = (): void => {
        dragging = false;
      };
      line.addEventListener('pointerup', stop);
      line.addEventListener('pointercancel', stop);
      handles.set(edge, line);
      svg.append(line);
    }
    previewBox.append(svg);
  }

  function drawOverlay(e: SheetEntry): void {
    if (!cellsG || !frame) return;
    const { layout: l, width: W, height: H } = e;
    const res = layoutRects(W, H, l);
    cellsG.replaceChildren();
    if (res.ok) for (const r of res.rects) cellsG.append(svgEl('rect', { x: r.x, y: r.y, width: r.width, height: r.height }));
    const x1 = Math.min(Math.max(0, l.marginLeft || 0), W);
    const y1 = Math.min(Math.max(0, l.marginTop || 0), H);
    const x2 = Math.max(x1, Math.min(W, W - (l.marginRight || 0)));
    const y2 = Math.max(y1, Math.min(H, H - (l.marginBottom || 0)));
    frame.setAttribute('x', String(x1));
    frame.setAttribute('y', String(y1));
    frame.setAttribute('width', String(x2 - x1));
    frame.setAttribute('height', String(y2 - y1));
    const set = (edge: Edge, ax1: number, ay1: number, ax2: number, ay2: number): void => {
      const el = handles.get(edge)!;
      el.setAttribute('x1', String(ax1));
      el.setAttribute('y1', String(ay1));
      el.setAttribute('x2', String(ax2));
      el.setAttribute('y2', String(ay2));
    };
    set('top', x1, y1, x2, y1);
    set('bottom', x1, y2, x2, y2);
    set('left', x1, y1, x1, y2);
    set('right', x2, y1, x2, y2);
  }

  let thumbsScheduled = false;
  function drawThumbs(): void {
    if (thumbsScheduled) return;
    thumbsScheduled = true;
    (globalThis.requestAnimationFrame ?? ((f: () => void) => setTimeout(f, 0)))(() => {
      thumbsScheduled = false;
      thumbs.replaceChildren();
      const e = list[selected];
      if (!e || disposed) return;
      const res = layoutRects(e.width, e.height, e.layout);
      if (!res.ok || e.layout.rows > SHEET_MAX || e.layout.cols > SHEET_MAX) return;
      for (const r of res.rects.slice(0, THUMB_MAX)) {
        const k = THUMB_EDGE / Math.max(r.width, r.height);
        const c = h('canvas', { width: Math.max(1, Math.round(r.width * k)), height: Math.max(1, Math.round(r.height * k)) });
        try {
          c.getContext('2d')?.drawImage(e.img, r.x, r.y, r.width, r.height, 0, 0, c.width, c.height);
        } catch {
          /* 読み込み直後などで描けないときは空のまま */
        }
        thumbs.append(c);
      }
      if (res.rects.length > THUMB_MAX) thumbs.append(h('span', { class: 'muted' }, `ほか${res.rects.length - THUMB_MAX}枚`));
    });
  }

  function problem(): string | null {
    if (list.length === 0) return 'シート画像を選んでください';
    let total = 0;
    for (const e of list) {
      const c = checkEntry(e);
      if (c.problem) return `${e.file.name}: ${c.problem}`;
      total += c.count;
    }
    return total > MAX_SPAWN_CARDS ? `カードが多すぎます（合計${total}枚。上限${MAX_SPAWN_CARDS}枚）` : null;
  }

  /** 設定が変わったときの描き直し。fromInputs=false なら、入力欄は触らない（入力中の値を壊さない）。 */
  function refresh(syncInputs = true): void {
    const e = list[selected];
    if (e && e.width > 0) {
      if (syncInputs) for (const [key, input] of inputs) input.value = Number.isNaN(e.layout[key]) ? '' : String(e.layout[key]);
      if (!svg) buildPreview(e);
      drawOverlay(e);
      drawThumbs();
    }
    renderList();
    const cur = e ? checkEntry(e) : null;
    const total = list.reduce((n, x) => n + checkEntry(x).count, 0);
    status.textContent = !e
      ? ''
      : cur?.problem
        ? `⚠ ${cur.problem}`
        : `このシート: ${cur!.count}枚` + (list.length > 1 ? ` ／ 全${list.length}シートの合計: ${total}枚` : '');
    onChange();
  }

  function renderList(): void {
    listBox.replaceChildren();
    listBox.hidden = list.length <= 1;
    list.forEach((e, i) => {
      const c = checkEntry(e);
      const b = button(`${c.problem && e.width > 0 ? '⚠ ' : ''}${e.file.name}${e.width > 0 && !c.problem ? `（${c.count}枚）` : ''}`, () => {
        selected = i;
        rebuild();
      });
      b.classList.add('small');
      if (i === selected) b.classList.add('active');
      listBox.append(b);
    });
  }

  /** 選んだシートが変わった・読み込めた。プレビューを作り直す。 */
  function rebuild(): void {
    svg = cellsG = frame = null;
    thumbs.replaceChildren();
    const e = list[selected];
    const ready = !!e && e.width > 0;
    previewBox.hidden = controls.hidden = !ready;
    applyAll.hidden = !ready || list.length < 2;
    if (!ready) previewBox.replaceChildren();
    refresh();
  }

  return {
    root,
    entries: () => list,
    problem,
    dispose() {
      disposed = true;
      clearEntries();
    },
  };
}
