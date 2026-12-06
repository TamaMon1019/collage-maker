/*
 * 画面の描画とイベント処理
 * 計算は layout.js（CollageLayout）に任せ、ここでは canvas への描画と操作だけを扱う。
 */
(function () {
  "use strict";
  var L = window.CollageLayout;
  var MAX_SLOTS = 9;
  var PREVIEW_MAX = 1600; // プレビュー用に縮小する写真の長辺（軽く動かすため）
  // iPhone/iPad の Safari は canvas の面積に上限がある（約 1,677 万ピクセル）
  var IOS_CANVAS_LIMIT = 16777216;

  var SWATCHES = [
    { name: "ホワイト", value: "#ffffff" },
    { name: "生成り", value: "#f3ede2" },
    { name: "ライトグレー", value: "#d9d9d9" },
    { name: "チャコール", value: "#3a3a3a" },
    { name: "ブラック", value: "#000000" }
  ];

  var state = {
    grid: "3x3",
    swap: false,
    aspect: "4:5",
    longSide: 4000,
    frame: { outer: 3, gap: 2, radius: 0, color: "#ffffff" },
    format: "jpeg",
    quality: 92,
    slots: new Array(MAX_SLOTS).fill(null), // { file, bmp, w, h, crop }
    selected: -1
  };

  var $ = function (id) { return document.getElementById(id); };
  var canvas = $("preview");
  var ctx = canvas.getContext("2d");
  var previewLayout = null;
  var previewScale = 1; // プレビュー canvas 1px = CSS 何 px か（の逆数）
  var pendingSlot = -1;

  /* ---------- 設定 UI ---------- */

  function gridIcon(cols, rows) {
    var s = 22, g = 2, cw = (s - g * (cols - 1)) / cols, ch = (s - g * (rows - 1)) / rows, r = "";
    for (var y = 0; y < rows; y++) {
      for (var x = 0; x < cols; x++) {
        r += '<rect x="' + (x * (cw + g)).toFixed(1) + '" y="' + (y * (ch + g)).toFixed(1) +
          '" width="' + cw.toFixed(1) + '" height="' + ch.toFixed(1) + '" rx="1"/>';
      }
    }
    return '<svg viewBox="0 0 22 22" width="22" height="22" aria-hidden="true">' + r + "</svg>";
  }

  function renderGridButtons() {
    var box = $("grids");
    box.innerHTML = "";
    Object.keys(L.GRIDS).forEach(function (key) {
      var g = L.gridOf(key, state.swap);
      var b = document.createElement("button");
      b.type = "button";
      b.dataset.grid = key;
      b.setAttribute("aria-pressed", String(key === state.grid));
      b.innerHTML = gridIcon(g.cols, g.rows) + "<span>" + g.cols + "×" + g.rows + "</span>";
      box.appendChild(b);
    });
    var g0 = L.GRIDS[state.grid];
    $("swap").disabled = g0.cols === g0.rows;
  }

  function renderAspectButtons() {
    var box = $("aspects");
    box.innerHTML = "";
    Object.keys(L.ASPECTS).forEach(function (key) {
      var a = L.ASPECTS[key];
      var b = document.createElement("button");
      b.type = "button";
      b.dataset.aspect = key;
      b.setAttribute("aria-pressed", String(key === state.aspect));
      var k = 16 / Math.max(a.w, a.h);
      b.innerHTML = '<i class="ratio" style="width:' + a.w * k + "px;height:" + a.h * k + 'px"></i><span>' + key + "</span>";
      box.appendChild(b);
    });
  }

  function renderSwatches() {
    var box = $("swatches");
    box.innerHTML = "";
    SWATCHES.forEach(function (s) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "swatch";
      b.title = s.name;
      b.setAttribute("aria-label", "フレームの色: " + s.name);
      b.style.background = s.value;
      b.dataset.color = s.value;
      b.setAttribute("aria-pressed", String(s.value === state.frame.color));
      box.appendChild(b);
    });
  }

  function updateInfo() {
    var size = L.canvasSize(state.aspect, state.longSide);
    var mp = (size.width * size.height) / 1e6;
    $("sizeInfo").textContent = "書き出しサイズ: " + size.width + " × " + size.height + " px（約 " + Math.round(mp * 100) + " 万画素）";
    $("outerOut").textContent = state.frame.outer + "%";
    $("gapOut").textContent = state.frame.gap + "%";
    $("radiusOut").textContent = state.frame.radius + "%";
    $("qualityOut").textContent = state.quality;
    $("qualityRow").hidden = state.format !== "jpeg";
    $("longSide").value = state.longSide;
    $("longSideNum").value = state.longSide;
    $("color").value = state.frame.color;
    document.querySelectorAll("#swatches .swatch").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.color === state.frame.color));
    });
    document.querySelectorAll("#formats button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.format === state.format));
    });
  }

  /* ---------- 描画 ---------- */

  function roundRectPath(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    if (r <= 0) { c.rect(x, y, w, h); return; }
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  // 1 マス分の写真を描く。img はプレビュー用の縮小画像でも元画像でもよい
  function drawPhoto(c, cell, slot, img, radius) {
    var src = L.sourceRect(slot.w, slot.h, cell.w, cell.h, slot.crop);
    var k = img.width / slot.w; // 元画像の座標 → img の座標
    c.save();
    roundRectPath(c, cell.x, cell.y, cell.w, cell.h, radius);
    c.clip();
    c.drawImage(img, src.sx * k, src.sy * k, src.sw * k, src.sh * k, cell.x, cell.y, cell.w, cell.h);
    c.restore();
  }

  function layoutFor(longSide) {
    return L.computeLayout({
      grid: state.grid, swap: state.swap, aspect: state.aspect,
      longSide: longSide, frame: state.frame
    });
  }

  function resizePreview() {
    var box = $("canvasBox");
    var a = L.ASPECTS[state.aspect];
    var availW = box.clientWidth;
    // プレビューの高さの上限は CSS（.canvas-box の max-height）で決める。
    // 設定を操作している間もプレビュー全体が画面に収まるようにするため
    var maxH = parseFloat(getComputedStyle(box).maxHeight);
    var availH = Math.max(160, isFinite(maxH) ? maxH : window.innerHeight * 0.7);
    var cssW = availW, cssH = (availW * a.h) / a.w;
    if (cssH > availH) { cssH = availH; cssW = (availH * a.w) / a.h; }
    var dpr = window.devicePixelRatio || 1;
    var longCss = Math.max(cssW, cssH);
    var longPx = Math.round(longCss * dpr);
    previewLayout = layoutFor(longPx);
    canvas.width = previewLayout.width;
    canvas.height = previewLayout.height;
    canvas.style.width = (previewLayout.width / dpr) + "px";
    canvas.style.height = (previewLayout.height / dpr) + "px";
    previewScale = dpr;
  }

  function render() {
    try {
      resizePreview();
    } catch (e) {
      setStatus(e.message, true);
      return;
    }
    var lay = previewLayout;
    ctx.fillStyle = state.frame.color;
    ctx.fillRect(0, 0, lay.width, lay.height);
    ctx.imageSmoothingQuality = "high";
    lay.cells.forEach(function (cell) {
      var slot = state.slots[cell.index];
      if (slot) {
        drawPhoto(ctx, cell, slot, slot.bmp, lay.radius);
      } else {
        drawEmpty(cell, lay.radius);
      }
    });
    var sel = lay.cells[state.selected];
    if (sel) {
      ctx.save();
      ctx.lineWidth = Math.max(2, 3 * previewScale);
      ctx.strokeStyle = "#2f6bff";
      roundRectPath(ctx, sel.x + ctx.lineWidth / 2, sel.y + ctx.lineWidth / 2, sel.w - ctx.lineWidth, sel.h - ctx.lineWidth, lay.radius);
      ctx.stroke();
      ctx.restore();
    }
    updateCellTools();
  }

  function drawEmpty(cell, radius) {
    ctx.save();
    roundRectPath(ctx, cell.x, cell.y, cell.w, cell.h, radius);
    ctx.fillStyle = isDark(state.frame.color) ? "rgba(255,255,255,.12)" : "rgba(0,0,0,.07)";
    ctx.fill();
    var s = Math.min(cell.w, cell.h) * 0.12;
    ctx.strokeStyle = isDark(state.frame.color) ? "rgba(255,255,255,.45)" : "rgba(0,0,0,.3)";
    ctx.lineWidth = Math.max(1.5, s / 8);
    ctx.lineCap = "round";
    var cx = cell.x + cell.w / 2, cy = cell.y + cell.h / 2;
    ctx.beginPath();
    ctx.moveTo(cx - s, cy); ctx.lineTo(cx + s, cy);
    ctx.moveTo(cx, cy - s); ctx.lineTo(cx, cy + s);
    ctx.stroke();
    ctx.restore();
  }

  function isDark(hex) {
    var n = parseInt(hex.slice(1), 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return r * 0.299 + g * 0.587 + b * 0.114 < 128;
  }

  var renderQueued = false;
  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(function () { renderQueued = false; render(); });
  }

  /* ---------- 写真の読み込み ---------- */

  function setStatus(text, isError) {
    var el = $("status");
    el.textContent = text || "";
    el.classList.toggle("error", !!isError);
  }

  async function loadPhoto(file) {
    // createImageBitmap はスマホ写真の向き（EXIF の回転情報）も反映して読み込む
    var full = await createImageBitmap(file);
    var w = full.width, h = full.height;
    var k = Math.min(1, PREVIEW_MAX / Math.max(w, h));
    var bmp = full;
    if (k < 1) {
      bmp = await createImageBitmap(full, {
        resizeWidth: Math.round(w * k), resizeHeight: Math.round(h * k), resizeQuality: "high"
      });
      full.close();
    }
    return { file: file, bmp: bmp, w: w, h: h, crop: { zoom: 1, x: 0, y: 0 } };
  }

  function visibleCount() {
    return previewLayout ? previewLayout.cells.length : 9;
  }

  // startSlot に 1 枚目を入れ、残りは空いているマスに順に入れる
  async function addFiles(files, startSlot) {
    files = Array.prototype.filter.call(files, function (f) { return /^image\//.test(f.type) || /\.(heic|heif)$/i.test(f.name); });
    if (!files.length) return;
    var targets = [];
    var n = visibleCount();
    if (startSlot >= 0) targets.push(startSlot);
    for (var i = 0; i < n && targets.length < files.length; i++) {
      if (!state.slots[i] && targets.indexOf(i) < 0) targets.push(i);
    }
    var skipped = files.length - targets.length;
    setStatus("読み込み中…");
    var failed = 0;
    for (var j = 0; j < targets.length; j++) {
      try {
        var p = await loadPhoto(files[j]);
        releaseSlot(targets[j]);
        state.slots[targets[j]] = p;
        requestRender();
      } catch (e) {
        failed++;
      }
    }
    var msg = [];
    if (failed) msg.push(failed + " 枚はこのブラウザで開けない形式でした（HEIC は JPEG に変換してください）");
    if (skipped > 0) msg.push(skipped + " 枚はマスが足りないため追加していません");
    setStatus(msg.join(" / "), failed > 0);
    if (startSlot >= 0) state.selected = startSlot;
    requestRender();
  }

  function releaseSlot(i) {
    var s = state.slots[i];
    if (s && s.bmp && s.bmp.close) s.bmp.close();
    state.slots[i] = null;
  }

  function pickFor(slot) {
    pendingSlot = slot;
    $("fileOne").value = "";
    $("fileOne").click();
  }

  /* ---------- マスの操作 ---------- */

  function cellAt(evt) {
    if (!previewLayout) return null;
    var r = canvas.getBoundingClientRect();
    var x = (evt.clientX - r.left) * (canvas.width / r.width);
    var y = (evt.clientY - r.top) * (canvas.height / r.height);
    for (var i = 0; i < previewLayout.cells.length; i++) {
      var c = previewLayout.cells[i];
      if (x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h) return c;
    }
    return null;
  }

  function updateCellTools() {
    var tools = $("cellTools");
    var slot = state.slots[state.selected];
    var visible = state.selected >= 0 && state.selected < visibleCount() && slot;
    tools.hidden = !visible;
    if (!visible) return;
    $("cellLabel").textContent = (state.selected + 1) + " 枚目";
    $("zoom").value = slot.crop.zoom;
    tools.querySelector('[data-act="prev"]').disabled = state.selected === 0;
    tools.querySelector('[data-act="next"]').disabled = state.selected >= visibleCount() - 1;
  }

  function setZoom(index, z) {
    var slot = state.slots[index];
    var cell = previewLayout && previewLayout.cells[index];
    if (!slot || !cell) return;
    slot.crop = L.zoomCrop(slot.w, slot.h, cell.w, cell.h, slot.crop, z);
    requestRender();
  }

  function swapSlots(a, b) {
    var t = state.slots[a];
    state.slots[a] = state.slots[b];
    state.slots[b] = t;
    state.selected = b;
    requestRender();
  }

  // ドラッグで位置調整、2 本指でピンチ拡大
  var pointers = new Map();
  var drag = null;

  canvas.addEventListener("pointerdown", function (e) {
    var cell = cellAt(e);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && drag) {
      drag.pinch = { dist: pointerDist(), zoom: state.slots[drag.index].crop.zoom };
      return;
    }
    if (!cell) return;
    canvas.setPointerCapture(e.pointerId);
    drag = { index: cell.index, x: e.clientX, y: e.clientY, moved: false, pinch: null };
    if (state.slots[cell.index]) {
      state.selected = cell.index;
      requestRender();
    }
  });

  canvas.addEventListener("pointermove", function (e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!drag) return;
    var slot = state.slots[drag.index];
    if (!slot) return;
    if (drag.pinch && pointers.size >= 2) {
      setZoom(drag.index, drag.pinch.zoom * (pointerDist() / drag.pinch.dist));
      drag.moved = true;
      return;
    }
    var r = canvas.getBoundingClientRect();
    var k = canvas.width / r.width;
    var dx = (e.clientX - drag.x) * k, dy = (e.clientY - drag.y) * k;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4 * k) return;
    drag.moved = true;
    drag.x = e.clientX; drag.y = e.clientY;
    var cell = previewLayout.cells[drag.index];
    slot.crop = L.panCrop(slot.w, slot.h, cell.w, cell.h, slot.crop, dx, dy);
    requestRender();
  });

  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (!drag) return;
    if (pointers.size > 0) { drag.pinch = null; return; }
    var d = drag;
    drag = null;
    if (e.type === "pointerup" && !d.moved && !state.slots[d.index]) pickFor(d.index);
  }
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);

  function pointerDist() {
    var p = Array.from(pointers.values());
    return Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1;
  }

  canvas.addEventListener("wheel", function (e) {
    var cell = cellAt(e);
    if (!cell || !state.slots[cell.index]) return;
    e.preventDefault();
    state.selected = cell.index;
    setZoom(cell.index, state.slots[cell.index].crop.zoom * Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  // ファイルを直接ドロップ
  canvas.addEventListener("dragover", function (e) { e.preventDefault(); $("canvasBox").classList.add("drop"); });
  canvas.addEventListener("dragleave", function () { $("canvasBox").classList.remove("drop"); });
  canvas.addEventListener("drop", function (e) {
    e.preventDefault();
    $("canvasBox").classList.remove("drop");
    var cell = cellAt(e);
    addFiles(e.dataTransfer.files, cell ? cell.index : -1);
  });

  /* ---------- 書き出し ---------- */

  function isIOS() {
    return /iP(hone|ad|od)/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }

  async function exportImage() {
    var lay;
    try { lay = layoutFor(state.longSide); } catch (e) { setStatus(e.message, true); return; }
    var empty = lay.cells.filter(function (c) { return !state.slots[c.index]; }).length;
    if (empty === lay.cells.length) { setStatus("写真を 1 枚以上入れてください", true); return; }
    if (empty && !confirm("空のマスが " + empty + " つあります。フレームの色で塗って書き出しますか？")) return;
    if (isIOS() && lay.width * lay.height > IOS_CANVAS_LIMIT) {
      var maxL = maxLongSideForIOS();
      if (!confirm("iPhone / iPad ではこの大きさの画像を作れないことがあります（目安: 長辺 " + maxL + "px まで）。このまま試しますか？")) return;
    }

    var btn = $("exportBtn");
    btn.disabled = true;
    setStatus("書き出し中…（大きいサイズは数秒かかります）");
    try {
      var out = document.createElement("canvas");
      out.width = lay.width;
      out.height = lay.height;
      var c = out.getContext("2d");
      if (!c) throw new Error("canvas");
      c.fillStyle = state.frame.color;
      c.fillRect(0, 0, lay.width, lay.height);
      c.imageSmoothingQuality = "high";
      // 元の写真を 1 枚ずつ読み直して描く（メモリを使いすぎないように）
      for (var i = 0; i < lay.cells.length; i++) {
        var cell = lay.cells[i];
        var slot = state.slots[cell.index];
        if (!slot) continue;
        var full = await createImageBitmap(slot.file);
        drawPhoto(c, cell, slot, full, lay.radius);
        full.close();
      }
      var type = state.format === "png" ? "image/png" : "image/jpeg";
      var blob = await new Promise(function (res) { out.toBlob(res, type, state.quality / 100); });
      out.width = out.height = 0; // メモリを早めに解放
      if (!blob) throw new Error("toBlob");
      var g = L.gridOf(state.grid, state.swap);
      var name = "collage_" + g.cols + "x" + g.rows + "_" + state.aspect.replace(":", "-") + "_" +
        lay.width + "x" + lay.height + (state.format === "png" ? ".png" : ".jpg");
      if (canSaveToPhotos(blob, name)) {
        openSaveDialog(blob, name, lay);
        setStatus("書き出しました。保存先を選んでください");
      } else {
        download(blob, name);
        setStatus("書き出しました: " + name);
      }
    } catch (e) {
      setStatus("書き出しに失敗しました。この端末には大きすぎる可能性があります。解像度を下げて試してください。", true);
    } finally {
      btn.disabled = false;
    }
  }

  function maxLongSideForIOS() {
    for (var s = L.MAX_LONG_SIDE; s >= L.MIN_LONG_SIDE; s -= 100) {
      if (L.pixelCount(state.aspect, s) <= IOS_CANVAS_LIMIT) return s;
    }
    return L.MIN_LONG_SIDE;
  }

  /*
   * スマホでは共有メニュー（Web Share API）経由で「写真」アプリに保存できる。
   * 普通のダウンロードだと iPhone では「ファイル」アプリに入ってしまうため。
   * 共有メニューは「ボタンを押した直後」にしか開けないので、
   * 書き出しが終わったら保存用の画面を出し、もう一度ボタンを押してもらう。
   */
  function toFile(blob, name) {
    try { return new File([blob], name, { type: blob.type }); } catch (e) { return null; }
  }

  function canSaveToPhotos(blob, name) {
    if (!navigator.canShare || !navigator.share) return false;
    var mobile = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    if (!mobile) return false; // PC は今まで通りダウンロード
    var file = toFile(blob, name);
    try { return !!file && navigator.canShare({ files: [file] }); } catch (e) { return false; }
  }

  var saved = null; // { blob, name, url }

  function openSaveDialog(blob, name, lay) {
    closeSaveDialog();
    saved = { blob: blob, name: name, url: URL.createObjectURL(blob) };
    $("saveImg").src = saved.url;
    $("saveInfo").textContent = lay.width + " × " + lay.height + " px・" + (blob.size / 1048576).toFixed(1) + " MB";
    var d = $("saveDialog");
    if (d.showModal) d.showModal(); else d.setAttribute("open", "");
  }

  function closeSaveDialog() {
    var d = $("saveDialog");
    if (d.open) { if (d.close) d.close(); else d.removeAttribute("open"); }
    if (saved) {
      $("saveImg").removeAttribute("src");
      URL.revokeObjectURL(saved.url);
      saved = null;
    }
  }

  $("shareBtn").addEventListener("click", async function () {
    if (!saved) return;
    try {
      await navigator.share({ files: [toFile(saved.blob, saved.name)] });
      setStatus("保存しました: " + saved.name);
      closeSaveDialog();
    } catch (e) {
      if (e && e.name === "AbortError") return; // 共有メニューを閉じただけ
      setStatus("共有メニューを開けませんでした。「ファイルとしてダウンロード」か、画像の長押しで保存してください。", true);
    }
  });
  $("downloadBtn").addEventListener("click", function () {
    if (!saved) return;
    download(saved.blob, saved.name);
    setStatus("書き出しました: " + saved.name);
  });
  $("closeSave").addEventListener("click", closeSaveDialog);
  $("saveDialog").addEventListener("close", function () {
    if (saved) closeSaveDialog();
  });

  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  /* ---------- イベント ---------- */

  $("grids").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-grid]");
    if (!b) return;
    state.grid = b.dataset.grid;
    var g = L.GRIDS[state.grid];
    if (g.cols === g.rows) state.swap = false;
    $("swap").checked = state.swap;
    renderGridButtons();
    requestRender();
  });
  $("swap").addEventListener("change", function (e) {
    state.swap = e.target.checked;
    renderGridButtons();
    requestRender();
  });
  $("aspects").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-aspect]");
    if (!b) return;
    state.aspect = b.dataset.aspect;
    renderAspectButtons();
    updateInfo();
    requestRender();
  });

  function setLongSide(v) {
    v = Math.round(Number(v));
    if (!isFinite(v)) return;
    state.longSide = Math.min(L.MAX_LONG_SIDE, Math.max(L.MIN_LONG_SIDE, v));
    updateInfo();
  }
  $("longSide").addEventListener("input", function (e) { setLongSide(e.target.value); });
  $("longSideNum").addEventListener("change", function (e) { setLongSide(e.target.value); });
  $("sizePresets").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-size]");
    if (b) setLongSide(b.dataset.size);
  });

  ["outer", "gap", "radius"].forEach(function (key) {
    $(key).addEventListener("input", function (e) {
      state.frame[key] = Number(e.target.value);
      updateInfo();
      requestRender();
    });
  });
  $("swatches").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-color]");
    if (!b) return;
    state.frame.color = b.dataset.color;
    updateInfo();
    requestRender();
  });
  $("color").addEventListener("input", function (e) {
    state.frame.color = e.target.value;
    updateInfo();
    requestRender();
  });
  $("formats").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-format]");
    if (!b) return;
    state.format = b.dataset.format;
    updateInfo();
  });
  $("quality").addEventListener("input", function (e) {
    state.quality = Number(e.target.value);
    updateInfo();
  });
  $("exportBtn").addEventListener("click", exportImage);

  $("addBtn").addEventListener("click", function () { $("fileMulti").value = ""; $("fileMulti").click(); });
  $("fileMulti").addEventListener("change", function (e) { addFiles(e.target.files, -1); });
  $("fileOne").addEventListener("change", function (e) { addFiles(e.target.files, pendingSlot); });
  $("clearBtn").addEventListener("click", function () {
    if (!state.slots.some(Boolean)) return;
    if (!confirm("すべての写真を外しますか？")) return;
    for (var i = 0; i < MAX_SLOTS; i++) releaseSlot(i);
    state.selected = -1;
    setStatus("");
    requestRender();
  });

  $("zoom").addEventListener("input", function (e) { setZoom(state.selected, Number(e.target.value)); });
  $("cellTools").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-act]");
    if (!b) return;
    var i = state.selected;
    var slot = state.slots[i];
    switch (b.dataset.act) {
      case "prev": if (i > 0) swapSlots(i, i - 1); break;
      case "next": if (i < visibleCount() - 1) swapSlots(i, i + 1); break;
      case "center": if (slot) { slot.crop = { zoom: 1, x: 0, y: 0 }; requestRender(); } break;
      case "replace": pickFor(i); break;
      case "remove": releaseSlot(i); state.selected = -1; requestRender(); break;
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.target.closest("input, textarea")) return;
    if ((e.key === "Delete" || e.key === "Backspace") && state.slots[state.selected]) {
      releaseSlot(state.selected);
      state.selected = -1;
      requestRender();
    } else if (e.key === "Escape") {
      state.selected = -1;
      requestRender();
    }
  });

  new ResizeObserver(requestRender).observe($("canvasBox"));
  window.addEventListener("resize", requestRender);

  renderGridButtons();
  renderAspectButtons();
  renderSwatches();
  updateInfo();
  render();
})();
