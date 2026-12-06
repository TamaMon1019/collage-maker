/*
 * 組写真のレイアウト計算（DOM に依存しないので Node でもテストできる）
 *
 * 用語:
 *   キャンバス … 書き出す画像全体
 *   セル       … 写真 1 枚が入るマス
 *   フレーム   … 外枠（キャンバスの縁）と、写真どうしの間隔
 */
(function (root) {
  var GRIDS = {
    "3x3": { cols: 3, rows: 3 },
    "2x3": { cols: 2, rows: 3 },
    "2x2": { cols: 2, rows: 2 },
    "1x2": { cols: 1, rows: 2 },
    "1x1": { cols: 1, rows: 1 }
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

  // 列数・行数。swap=true なら縦横を入れ替える（2×3 → 3×2 など）
  function gridOf(key, swap) {
    var g = GRIDS[key];
    if (!g) throw new Error("未知のレイアウト: " + key);
    return swap ? { cols: g.rows, rows: g.cols } : { cols: g.cols, rows: g.rows };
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
    var grid = gridOf(opts.grid, opts.swap);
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

    var cells = [];
    for (var r = 0; r < grid.rows; r++) {
      var y0 = Math.round(outer + r * (ch + gap));
      var y1 = Math.round(outer + r * (ch + gap) + ch);
      for (var c = 0; c < grid.cols; c++) {
        var x0 = Math.round(outer + c * (cw + gap));
        var x1 = Math.round(outer + c * (cw + gap) + cw);
        cells.push({ index: cells.length, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      }
    }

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
    GRIDS: GRIDS,
    ASPECTS: ASPECTS,
    MAX_LONG_SIDE: MAX_LONG_SIDE,
    MIN_LONG_SIDE: MIN_LONG_SIDE,
    gridOf: gridOf,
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
