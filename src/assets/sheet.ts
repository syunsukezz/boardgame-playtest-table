// シートの切り分けと縮小の幾何。DOM に触れない純粋関数。
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** シートの切り出しの設定。余白は外枠の内側までの距離、間隔はカードとカードのすき間（ピクセル）。 */
export interface SheetLayout {
  rows: number;
  cols: number;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
  gapX: number;
  gapY: number;
}

export function defaultLayout(rows = 3, cols = 3): SheetLayout {
  return { rows, cols, marginTop: 0, marginRight: 0, marginBottom: 0, marginLeft: 0, gapX: 0, gapY: 0 };
}

export type LayoutResult = { ok: true; rects: Rect[] } | { ok: false; reason: string };

/**
 * 設定どおりに、行優先で同じ大きさの矩形を返す。
 * 余白と間隔を引いた残りを等分し、端数は切り捨てる（余白・間隔が0なら floor(w/cols) × floor(h/rows)）。
 * 設定が画像に収まらないときは、理由を返す。
 */
export function layoutRects(imageWidth: number, imageHeight: number, l: SheetLayout): LayoutResult {
  const ints = [l.rows, l.cols, l.marginTop, l.marginRight, l.marginBottom, l.marginLeft, l.gapX, l.gapY];
  if (!ints.every(Number.isInteger)) return { ok: false, reason: '数値は整数で入れてください' };
  if (l.rows < 1 || l.cols < 1) return { ok: false, reason: '行と列は1以上にしてください' };
  if (ints.slice(2).some((n) => n < 0)) return { ok: false, reason: '余白と間隔は0以上にしてください' };
  const usableW = imageWidth - l.marginLeft - l.marginRight - l.gapX * (l.cols - 1);
  const usableH = imageHeight - l.marginTop - l.marginBottom - l.gapY * (l.rows - 1);
  const width = Math.floor(usableW / l.cols);
  const height = Math.floor(usableH / l.rows);
  if (width < 1 || height < 1) return { ok: false, reason: '余白と間隔が大きすぎて、カードが画像に収まりません' };
  const rects: Rect[] = [];
  for (let r = 0; r < l.rows; r++) {
    for (let c = 0; c < l.cols; c++) {
      rects.push({ x: l.marginLeft + c * (width + l.gapX), y: l.marginTop + r * (height + l.gapY), width, height });
    }
  }
  return { ok: true, rects };
}

/** 行優先で、同じ大きさ floor(w/cols) × floor(h/rows) の矩形を返す（余白・間隔なし）。 */
export function sheetRects(imageWidth: number, imageHeight: number, rows: number, cols: number): Rect[] {
  if (rows < 1 || cols < 1) throw new Error('rows と cols は1以上にしてください');
  const res = layoutRects(imageWidth, imageHeight, defaultLayout(rows, cols));
  if (!res.ok) throw new Error(res.reason);
  return res.rects;
}

export type Edge = 'top' | 'right' | 'bottom' | 'left';

/**
 * プレビュー上で外枠の辺を動かしたときの、新しい余白。辺の位置は 0 から画像の大きさまでに収め、
 * 向かい側の辺を1ピクセル以上越えないようにする。整数に丸める。
 */
export function dragEdge(l: SheetLayout, edge: Edge, position: number, imageWidth: number, imageHeight: number): SheetLayout {
  const p = Math.round(position);
  // 入力欄が空などで数値でない余白は 0 として扱う
  const m = (v: number): number => (Number.isFinite(v) ? v : 0);
  switch (edge) {
    case 'left':
      return { ...l, marginLeft: Math.max(0, Math.min(p, imageWidth - m(l.marginRight) - 1)) };
    case 'right':
      return { ...l, marginRight: Math.max(0, Math.min(imageWidth - p, imageWidth - m(l.marginLeft) - 1)) };
    case 'top':
      return { ...l, marginTop: Math.max(0, Math.min(p, imageHeight - m(l.marginBottom) - 1)) };
    case 'bottom':
      return { ...l, marginBottom: Math.max(0, Math.min(imageHeight - p, imageHeight - m(l.marginTop) - 1)) };
  }
}

/** 長辺を maxLongEdge に収める。拡大はしない。 */
export function fitLongEdge(width: number, height: number, maxLongEdge: number): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= maxLongEdge) return { width, height };
  const k = maxLongEdge / long;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** ファイル名の順（数字は数として比べる: card2 < card10）。元の配列は変えない。 */
export function sortByName<T extends { name: string }>(files: readonly T[]): T[] {
  return [...files].sort((a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }));
}
