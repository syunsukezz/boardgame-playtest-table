import { describe, expect, it } from 'vitest';
import { defaultLayout, dragEdge, fitLongEdge, layoutRects, sheetRects } from '../../src/assets/sheet';

describe('シートの切り分け', () => {
  it('3行×4列の400×300は、同じ大きさ100×100の12枚になる（行優先）', () => {
    const rects = sheetRects(400, 300, 3, 4);
    expect(rects).toHaveLength(12);
    for (const r of rects) expect([r.width, r.height]).toEqual([100, 100]);
    expect(rects[0]).toMatchObject({ x: 0, y: 0 });
    expect(rects[4]).toMatchObject({ x: 0, y: 100 });
  });

  it('行数・列数が1未満なら例外', () => {
    expect(() => sheetRects(400, 300, 0, 4)).toThrow();
    expect(() => sheetRects(400, 300, 3, 0)).toThrow();
  });
});

describe('長辺の縮小', () => {
  it('長辺2000pxは1024pxに縮み、縦横比は保たれる', () => {
    const r = fitLongEdge(2000, 1400, 1024);
    expect(r.width).toBe(1024);
    expect(r.height).toBe(Math.round((1400 * 1024) / 2000));
  });

  it('小さい画像は拡大しない', () => {
    expect(fitLongEdge(500, 300, 1024)).toEqual({ width: 500, height: 300 });
  });
});

describe('余白と間隔つきの切り分け', () => {
  it('余白・間隔が0なら、従来の等分と同じ結果になる', () => {
    for (const [w, h, r, c] of [[400, 300, 3, 4], [1001, 777, 4, 7], [5, 5, 1, 1]] as const) {
      const res = layoutRects(w, h, defaultLayout(r, c));
      expect(res).toEqual({ ok: true, rects: sheetRects(w, h, r, c) });
    }
  });

  it('余白と間隔を引いた残りを等分する', () => {
    // 幅: 400 - 左10 - 右10 - 間隔5×1 = 375 → 2列で187。高さ: 100 - 上4 - 下6 = 90 → 1行で90
    const res = layoutRects(400, 100, { ...defaultLayout(1, 2), marginLeft: 10, marginRight: 10, marginTop: 4, marginBottom: 6, gapX: 5 });
    expect(res).toEqual({
      ok: true,
      rects: [
        { x: 10, y: 4, width: 187, height: 90 },
        { x: 202, y: 4, width: 187, height: 90 },
      ],
    });
  });

  it('縦の間隔も行ごとに入る', () => {
    const res = layoutRects(100, 205, { ...defaultLayout(3, 1), gapY: 2 });
    expect(res.ok && res.rects.map((r) => r.y)).toEqual([0, 69, 138]);
  });

  it('すべての矩形が画像の内側に収まる', () => {
    const res = layoutRects(1003, 701, { rows: 5, cols: 6, marginTop: 7, marginRight: 9, marginBottom: 3, marginLeft: 11, gapX: 4, gapY: 6 });
    expect(res.ok).toBe(true);
    if (res.ok) {
      for (const r of res.rects) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.width).toBeLessThanOrEqual(1003);
        expect(r.y + r.height).toBeLessThanOrEqual(701);
      }
    }
  });

  it('画像に収まらない設定は理由つきで失敗する', () => {
    const big = layoutRects(100, 100, { ...defaultLayout(2, 2), marginLeft: 60, marginRight: 40 });
    expect(big.ok).toBe(false);
    if (!big.ok) expect(big.reason).toContain('収まりません');
    expect(layoutRects(100, 100, { ...defaultLayout(2, 2), gapX: 100 }).ok).toBe(false);
  });

  it('負の値・小数・行列の0は失敗する', () => {
    expect(layoutRects(100, 100, { ...defaultLayout(2, 2), marginTop: -1 }).ok).toBe(false);
    expect(layoutRects(100, 100, { ...defaultLayout(2, 2), gapX: 1.5 }).ok).toBe(false);
    expect(layoutRects(100, 100, defaultLayout(0, 2)).ok).toBe(false);
  });
});

describe('プレビュー上での外枠のドラッグ', () => {
  const l = defaultLayout(2, 2);
  it('辺の位置から余白に直る（右と下は画像の端からの距離）', () => {
    expect(dragEdge(l, 'left', 12.4, 400, 300).marginLeft).toBe(12);
    expect(dragEdge(l, 'top', 20, 400, 300).marginTop).toBe(20);
    expect(dragEdge(l, 'right', 390, 400, 300).marginRight).toBe(10);
    expect(dragEdge(l, 'bottom', 280, 400, 300).marginBottom).toBe(20);
  });

  it('画像の外や向かい側の辺を越えては動かない', () => {
    expect(dragEdge(l, 'left', -30, 400, 300).marginLeft).toBe(0);
    expect(dragEdge(l, 'right', 999, 400, 300).marginRight).toBe(0);
    expect(dragEdge({ ...l, marginRight: 100 }, 'left', 390, 400, 300).marginLeft).toBe(299);
    expect(dragEdge({ ...l, marginTop: 100 }, 'bottom', 50, 400, 300).marginBottom).toBe(199);
  });

  it('向かい側の余白が空欄（NaN）でも、NaN にならない', () => {
    const r = dragEdge({ ...l, marginRight: NaN }, 'left', 40, 400, 300);
    expect(r.marginLeft).toBe(40);
    expect(dragEdge({ ...l, marginTop: NaN }, 'bottom', 250, 400, 300).marginBottom).toBe(50);
  });
});
