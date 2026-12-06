const test = require("node:test");
const assert = require("node:assert");
const L = require("../js/layout.js");

test("キャンバス: アスペクト比と長辺からサイズが決まる", () => {
  assert.deepStrictEqual(L.canvasSize("1:1", 6000), { width: 6000, height: 6000 });
  assert.deepStrictEqual(L.canvasSize("4:5", 6000), { width: 4800, height: 6000 });
  assert.deepStrictEqual(L.canvasSize("5:4", 6000), { width: 6000, height: 4800 });
  assert.deepStrictEqual(L.canvasSize("3:4", 4000), { width: 3000, height: 4000 });
});

test("キャンバス: 長辺は 6000px を超えない", () => {
  assert.deepStrictEqual(L.canvasSize("1:1", 9999), { width: 6000, height: 6000 });
});

test("レイアウト: 5 種類のグリッドと縦横入れ替え", () => {
  assert.deepStrictEqual(Object.keys(L.GRIDS), ["3x3", "2x3", "2x2", "1x2", "1x1"]);
  assert.deepStrictEqual(L.gridOf("2x3", true), { cols: 3, rows: 2 });
  assert.deepStrictEqual(L.gridOf("1x2", false), { cols: 1, rows: 2 });
});

test("レイアウト: セルが重ならず、フレーム込みでキャンバスにぴったり収まる", () => {
  for (const grid of Object.keys(L.GRIDS)) {
    for (const aspect of Object.keys(L.ASPECTS)) {
      for (const swap of [false, true]) {
        const lay = L.computeLayout({ grid, swap, aspect, longSide: 3001, frame: { outer: 3, gap: 1.5 } });
        assert.strictEqual(lay.cells.length, lay.cols * lay.rows);
        const first = lay.cells[0];
        const last = lay.cells[lay.cells.length - 1];
        assert.strictEqual(first.x, lay.outer);
        assert.strictEqual(first.y, lay.outer);
        assert.strictEqual(last.x + last.w, lay.width - lay.outer, `${grid} ${aspect} 右端`);
        assert.strictEqual(last.y + last.h, lay.height - lay.outer, `${grid} ${aspect} 下端`);
        // 隣のセルとの間隔はフレームの間隔と一致（丸め誤差 1px まで）
        if (lay.cols > 1) {
          const gapX = lay.cells[1].x - (first.x + first.w);
          assert.ok(Math.abs(gapX - lay.gap) <= 1, `${grid} 横の間隔 ${gapX}`);
        }
        for (const c of lay.cells) assert.ok(c.w > 0 && c.h > 0);
      }
    }
  }
});

test("レイアウト: フレームなしなら写真がキャンバス全体を埋める", () => {
  const lay = L.computeLayout({ grid: "2x2", aspect: "1:1", longSide: 1000, frame: {} });
  assert.deepStrictEqual(lay.cells.map((c) => [c.x, c.y, c.w, c.h]), [
    [0, 0, 500, 500], [500, 0, 500, 500], [0, 500, 500, 500], [500, 500, 500, 500]
  ]);
});

test("レイアウト: フレームの太さは解像度に比例する", () => {
  const a = L.computeLayout({ grid: "3x3", aspect: "1:1", longSide: 1000, frame: { outer: 5, gap: 2 } });
  const b = L.computeLayout({ grid: "3x3", aspect: "1:1", longSide: 6000, frame: { outer: 5, gap: 2 } });
  assert.strictEqual(a.outer, 50);
  assert.strictEqual(b.outer, 300);
  assert.strictEqual(b.gap, 120);
});

test("トリミング: 写真はマスを埋めるように中央で切り取られる", () => {
  // 横長 3000×2000 の写真を正方形のマスに入れると左右が切れる
  const r = L.sourceRect(3000, 2000, 500, 500, { zoom: 1, x: 0, y: 0 });
  assert.deepStrictEqual(r, { sx: 500, sy: 0, sw: 2000, sh: 2000 });
  // 左端に寄せる
  assert.strictEqual(L.sourceRect(3000, 2000, 500, 500, { zoom: 1, x: -1, y: 0 }).sx, 0);
  // 2 倍に拡大すると使う範囲は半分
  assert.strictEqual(L.sourceRect(3000, 2000, 500, 500, { zoom: 2, x: 0, y: 0 }).sw, 1000);
});

test("トリミング: ドラッグで動かしても写真の外にはみ出さない", () => {
  let crop = { zoom: 1, x: 0, y: 0 };
  crop = L.panCrop(3000, 2000, 500, 500, crop, -100000, -100000);
  assert.strictEqual(crop.x, 1);
  assert.strictEqual(crop.y, 0); // 縦は余白がないので動かない
  const r = L.sourceRect(3000, 2000, 500, 500, crop);
  assert.strictEqual(r.sx + r.sw, 3000);
});

test("トリミング: 拡大しても見ている中心がずれない", () => {
  const before = { zoom: 1.5, x: 0.4, y: -0.2 };
  const after = L.zoomCrop(4000, 3000, 400, 400, before, 2.5);
  const c = (r) => [r.sx + r.sw / 2, r.sy + r.sh / 2];
  const [x0, y0] = c(L.sourceRect(4000, 3000, 400, 400, before));
  const [x1, y1] = c(L.sourceRect(4000, 3000, 400, 400, after));
  assert.ok(Math.abs(x0 - x1) < 1e-6 && Math.abs(y0 - y1) < 1e-6);
  assert.strictEqual(after.zoom, 2.5);
});
