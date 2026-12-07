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

test("レイアウト: 1・2・3・4・6・9 枚の並べ方がそろっている", () => {
  const count = (k) => L.photoCount(k);
  assert.deepStrictEqual(
    Object.keys(L.LAYOUTS).map((k) => [k, count(k)]),
    [["3x3", 9], ["2x3", 6], ["3x2", 6], ["2x2", 4], ["3big-left", 3], ["3big-top", 3],
     ["3x1", 3], ["1x3", 3], ["2x1", 2], ["1x2", 2], ["1x1", 1]]
  );
});

test("レイアウト: 2 枚は横並びと縦並びの両方がある", () => {
  const two = (k) => L.computeLayout({ layout: k, aspect: "1:1", longSide: 1000, frame: {} }).cells;
  const side = two("2x1");
  assert.strictEqual(side[0].y, side[1].y); // 横並び: 上端がそろう
  assert.ok(side[1].x > side[0].x);
  const stack = two("1x2");
  assert.strictEqual(stack[0].x, stack[1].x); // 縦並び: 左端がそろう
  assert.ok(stack[1].y > stack[0].y);
});

test("レイアウト: 大きい 1 枚＋小さい 2 枚の境界がぴったり合う", () => {
  const lay = L.computeLayout({ layout: "3big-left", aspect: "4:5", longSide: 3001, frame: { outer: 3, gap: 1.7 } });
  const [big, a, b] = lay.cells;
  assert.strictEqual(big.y, a.y);
  assert.strictEqual(big.y + big.h, b.y + b.h); // 大きい写真の下端 = 右下の写真の下端
  assert.strictEqual(a.x, b.x);
  assert.strictEqual(b.y - (a.y + a.h), a.x - (big.x + big.w)); // 縦の間隔 = 横の間隔
  const top = L.computeLayout({ layout: "3big-top", aspect: "1:1", longSide: 2000, frame: { gap: 2 } });
  assert.strictEqual(top.cells[0].w, top.cells[2].x + top.cells[2].w - top.cells[1].x);
});

test("レイアウト: セルが重ならず、フレーム込みでキャンバスにぴったり収まる", () => {
  const overlaps = (p, q) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
  for (const key of Object.keys(L.LAYOUTS)) {
    for (const aspect of Object.keys(L.ASPECTS)) {
      const lay = L.computeLayout({ layout: key, aspect, longSide: 3001, frame: { outer: 3, gap: 1.5 } });
      const label = `${key} ${aspect}`;
      assert.strictEqual(lay.cells.length, L.photoCount(key));
      for (const c of lay.cells) {
        assert.ok(c.w > 0 && c.h > 0, `${label} 大きさ`);
        assert.ok(c.x >= lay.outer && c.y >= lay.outer, `${label} 左上がはみ出す`);
        assert.ok(c.x + c.w <= lay.width - lay.outer && c.y + c.h <= lay.height - lay.outer, `${label} 右下がはみ出す`);
        for (const d of lay.cells) if (c !== d) assert.ok(!overlaps(c, d), `${label} 重なり`);
      }
      // 四辺とも外枠の内側にぴったり接している
      assert.ok(lay.cells.some((c) => c.x === lay.outer), `${label} 左端`);
      assert.ok(lay.cells.some((c) => c.y === lay.outer), `${label} 上端`);
      assert.ok(lay.cells.some((c) => c.x + c.w === lay.width - lay.outer), `${label} 右端`);
      assert.ok(lay.cells.some((c) => c.y + c.h === lay.height - lay.outer), `${label} 下端`);
      // 均等なレイアウトでは、隣のセルとの間隔がフレームの間隔と一致（丸め誤差 1px まで）
      if (lay.cols > 1 && !L.LAYOUTS[key].cells) {
        const gapX = lay.cells[1].x - (lay.cells[0].x + lay.cells[0].w);
        assert.ok(Math.abs(gapX - lay.gap) <= 1, `${label} 横の間隔 ${gapX}`);
      }
    }
  }
});

test("レイアウト: フレームなしなら写真がキャンバス全体を埋める", () => {
  const lay = L.computeLayout({ layout: "2x2", aspect: "1:1", longSide: 1000, frame: {} });
  assert.deepStrictEqual(lay.cells.map((c) => [c.x, c.y, c.w, c.h]), [
    [0, 0, 500, 500], [500, 0, 500, 500], [0, 500, 500, 500], [500, 500, 500, 500]
  ]);
});

test("レイアウト: フレームの太さは解像度に比例する", () => {
  const a = L.computeLayout({ layout: "3x3", aspect: "1:1", longSide: 1000, frame: { outer: 5, gap: 2 } });
  const b = L.computeLayout({ layout: "3x3", aspect: "1:1", longSide: 6000, frame: { outer: 5, gap: 2 } });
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
