/*
 * 組写真のレイアウト計算（DOM に依存しないので Node でもテストできる）
 *
 * 用語:
 *   キャンバス … 書き出す画像全体
 *   セル       … 写真 1 枚が入るマス
 *   フレーム   … 外枠（キャンバスの縁）と、写真どうしの間隔
 */
(function (root) {
  /*
   * レイアウト（写真の並べ方）
   *   cols, rows … マス目の列数・行数
   *   cells      … 各写真が占める範囲 [列, 行, 横に何マス, 縦に何マス]。
   *                省略すると 1 マスずつ均等に並べる（左上から右へ、上から下へ）
   * 一覧の並び順がそのまま画面のボタンの並び順になる。
   */
  var LAYOUTS = {
    "3x3": { name: "3×3", cols: 3, rows: 3 },
    "2x3": { name: "2×3（縦長）", cols: 2, rows: 3 },
    "3x2": { name: "3×2（横長）", cols: 3, rows: 2 },
    "2x2": { name: "2×2", cols: 2, rows: 2 },
    "3big-left": { name: "左に大きく 1 枚＋右に 2 枚", cols: 2, rows: 2, cells: [[0, 0, 1, 2], [1, 0, 1, 1], [1, 1, 1, 1]] },
    "3big-top": { name: "上に大きく 1 枚＋下に 2 枚", cols: 2, rows: 2, cells: [[0, 0, 2, 1], [0, 1, 1, 1], [1, 1, 1, 1]] },
    "3x1": { name: "横に 3 枚", cols: 3, rows: 1 },
    "1x3": { name: "縦に 3 枚", cols: 1, rows: 3 },
    "2x1": { name: "横に 2 枚", cols: 2, rows: 1 },
    "1x2": { name: "縦に 2 枚", cols: 1, rows: 2 },
    "1x1": { name: "1 枚", cols: 1, rows: 1 }
  };

  var ASPECTS = {
    "1:1": { w: 1, h: 1 },
    "4:5": { w: 4, h: 5 },
    "5:4": { w: 5, h: 4 },
    "3:4": { w: 3, h: 4 }
  };

  var MAX_LONG_SIDE = 6000;
  var MIN_LONG_SIDE = 500;

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  // レイアウトの各写真の範囲 [列, 行, 横マス数, 縦マス数] の一覧を返す
  function cellsOf(key) {
    var lay = LAYOUTS[key];
    if (!lay) throw new Error("未知のレイアウト: " + key);
    if (lay.cells) return lay.cells;
    var cells = [];
    for (var r = 0; r < lay.rows; r++) {
      for (var c = 0; c < lay.cols; c++) cells.push([c, r, 1, 1]);
    }
    return cells;
  }

  // 写真の枚数
  function photoCount(key) {
    return cellsOf(key).length;
  }

  // 長辺の長さとアスペクト比からキャンバスの幅・高さを求める
  function canvasSize(aspectKey, longSide) {
    var a = ASPECTS[aspectKey];
    if (!a) throw new Error("未知のアスペクト比: " + aspectKey);
    var L = Math.round(clamp(Number(longSide) || 0, 1, MAX_LONG_SIDE));
    if (a.w >= a.h) return { width: L, height: Math.round((L * a.h) / a.w) };
    return { width: Math.round((L * a.w) / a.h), height: L };
  }

  /*
   * 各セルの位置を計算する。
   * frame.outer / frame.gap は「短辺に対する %」。解像度を変えても見た目の比率が変わらない。
   * セルの境界は整数ピクセルに丸め、隙間や重なりが出ないようにする。
   */
  function computeLayout(opts) {
    var size = canvasSize(opts.aspect, opts.longSide);
    var grid = LAYOUTS[opts.layout];
    var spans = cellsOf(opts.layout);
    var frame = opts.frame || {};
    var shortSide = Math.min(size.width, size.height);
    var outer = Math.round((shortSide * clamp(frame.outer || 0, 0, 20)) / 100);
    var gap = Math.round((shortSide * clamp(frame.gap || 0, 0, 20)) / 100);

    var innerW = size.width - outer * 2 - gap * (grid.cols - 1);
    var innerH = size.height - outer * 2 - gap * (grid.rows - 1);
    if (innerW < grid.cols || innerH < grid.rows) {
      throw new Error("フレームが太すぎて写真が入りません");
    }
    var cw = innerW / grid.cols;
    var ch = innerH / grid.rows;

    // 列 i の左端・右端（行も同じ）。同じ式で丸めるので、隣り合うマスの境界がずれない
    function left(i) { return Math.round(outer + i * (cw + gap)); }
    function right(i) { return Math.round(outer + i * (cw + gap) + cw); }
    function top(i) { return Math.round(outer + i * (ch + gap)); }
    function bottom(i) { return Math.round(outer + i * (ch + gap) + ch); }

    var cells = spans.map(function (sp, index) {
      var x0 = left(sp[0]), x1 = right(sp[0] + sp[2] - 1);
      var y0 = top(sp[1]), y1 = bottom(sp[1] + sp[3] - 1);
      return { index: index, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    });

    var radius = Math.round((Math.min(cw, ch) * clamp(frame.radius || 0, 0, 50)) / 100);
    return {
      width: size.width,
      height: size.height,
      cols: grid.cols,
      rows: grid.rows,
      outer: outer,
      gap: gap,
      radius: radius,
      cells: cells
    };
  }

  /*
   * 写真をセルいっぱいに敷き詰める（はみ出た部分は切り取る＝トリミング）ときの、
   * 元画像のどの範囲を使うかを求める。
   *   crop.zoom … 1 以上。大きいほど拡大
   *   crop.x, crop.y … -1〜1。0 が中央、-1 が左端/上端、1 が右端/下端
   */
  function sourceRect(imgW, imgH, cellW, cellH, crop) {
    crop = crop || {};
    var zoom = clamp(crop.zoom || 1, 1, 10);
    var scale = Math.max(cellW / imgW, cellH / imgH) * zoom;
    var sw = Math.min(imgW, cellW / scale);
    var sh = Math.min(imgH, cellH / scale);
    var px = clamp(crop.x || 0, -1, 1);
    var py = clamp(crop.y || 0, -1, 1);
    return {
      sx: ((imgW - sw) * (px + 1)) / 2,
      sy: ((imgH - sh) * (py + 1)) / 2,
      sw: sw,
      sh: sh
    };
  }

  // プレビュー上で dx, dy ピクセルドラッグしたときの新しい crop を返す
  function panCrop(imgW, imgH, cellW, cellH, crop, dx, dy) {
    var src = sourceRect(imgW, imgH, cellW, cellH, crop);
    var perPx = src.sw / cellW; // 画面 1px が元画像の何 px にあたるか
    var next = { zoom: crop.zoom || 1, x: crop.x || 0, y: crop.y || 0 };
    var spareX = (imgW - src.sw) / 2;
    var spareY = (imgH - src.sh) / 2;
    if (spareX > 0) next.x = clamp(next.x - (dx * perPx) / spareX, -1, 1);
    if (spareY > 0) next.y = clamp(next.y - (dy * perPx) / spareY, -1, 1);
    return next;
  }

  // ズームを変えても、見えている範囲の中心がずれないように crop を調整する
  function zoomCrop(imgW, imgH, cellW, cellH, crop, newZoom) {
    var before = sourceRect(imgW, imgH, cellW, cellH, crop);
    var cx = before.sx + before.sw / 2;
    var cy = before.sy + before.sh / 2;
    var z = clamp(newZoom, 1, 10);
    var after = sourceRect(imgW, imgH, cellW, cellH, { zoom: z, x: 0, y: 0 });
    var spareX = (imgW - after.sw) / 2;
    var spareY = (imgH - after.sh) / 2;
    return {
      zoom: z,
      x: spareX > 0 ? clamp((cx - after.sw / 2) / spareX - 1, -1, 1) : 0,
      y: spareY > 0 ? clamp((cy - after.sh / 2) / spareY - 1, -1, 1) : 0
    };
  }

  // 書き出し時の総ピクセル数（端末の上限チェック用）
  function pixelCount(aspectKey, longSide) {
    var s = canvasSize(aspectKey, longSide);
    return s.width * s.height;
  }

  var api = {
    LAYOUTS: LAYOUTS,
    ASPECTS: ASPECTS,
    MAX_LONG_SIDE: MAX_LONG_SIDE,
    MIN_LONG_SIDE: MIN_LONG_SIDE,
    cellsOf: cellsOf,
    photoCount: photoCount,
    canvasSize: canvasSize,
    computeLayout: computeLayout,
    sourceRect: sourceRect,
    panCrop: panCrop,
    zoomCrop: zoomCrop,
    pixelCount: pixelCount
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.CollageLayout = api;
  }
})(this);
