/* TMap: kleine Kartenengine (Web-Mercator) mit Wischen, Zwei-Finger-Zoom, Flug-Animation und scharfen Kacheln */
function TMap(host, opt) {
  var self = this;
  opt = opt || {};
  self.host = host; self.layers = opt.layers || []; self.lat = opt.lat === undefined ? 20 : opt.lat; self.lon = opt.lon === undefined ? 10 : opt.lon;
  self.z = opt.z === undefined ? 2 : opt.z; self.minZ = opt.minZ === undefined ? 1.5 : opt.minZ; self.maxZ = opt.maxZ === undefined ? 20 : opt.maxZ;
  self.tiles = {}; self.marks = []; self.onMove = null; self.onTap = null; self._raf = 0; self._anim = 0;
  host.classList.add("tm");
  self.tileBox = document.createElement("div"); self.tileBox.className = "tm-tiles";
  self.markBox = document.createElement("div"); self.markBox.className = "tm-marks";
  host.appendChild(self.tileBox); host.appendChild(self.markBox);
  var ptrs = {}, pan = null, pinch = null, lastTap = 0;

  function clampZ(z) { return Math.max(self.minZ, Math.min(self.maxZ, z)); }
  self.px = function (lat, lon, z) {
    var n = 256 * Math.pow(2, z), s = Math.sin(lat * Math.PI / 180); s = Math.max(-0.9999, Math.min(0.9999, s));
    return { x: (lon + 180) / 360 * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
  };
  self.ll = function (x, y, z) {
    var n = 256 * Math.pow(2, z);
    return { lon: x / n * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI };
  };
  self.toScreen = function (lat, lon) {
    var W = host.clientWidth, H = host.clientHeight, c = self.px(self.lat, self.lon, self.z), p = self.px(lat, lon, self.z), n = 256 * Math.pow(2, self.z);
    var dx = p.x - c.x; if (dx > n / 2) dx -= n; if (dx < -n / 2) dx += n;
    return { x: W / 2 + dx, y: H / 2 + (p.y - c.y) };
  };
  self.fromScreen = function (sx, sy) {
    var W = host.clientWidth, H = host.clientHeight, c = self.px(self.lat, self.lon, self.z);
    return self.ll(c.x + sx - W / 2, c.y + sy - H / 2, self.z);
  };
  self.bounds = function () {
    var W = host.clientWidth, H = host.clientHeight, a = self.fromScreen(0, 0), b = self.fromScreen(W, H);
    return { n: a.lat, w: a.lon, s: b.lat, e: b.lon };
  };
  self.setView = function (lat, lon, z) {
    self.lat = Math.max(-85, Math.min(85, lat)); self.lon = ((lon + 540) % 360) - 180; if (z !== undefined) self.z = clampZ(z);
    self.schedule();
  };
  self.zoomAt = function (sx, sy, nz) {
    nz = clampZ(nz);
    var g = self.fromScreen(sx, sy), W = host.clientWidth, H = host.clientHeight;
    self.z = nz;
    var p = self.px(g.lat, g.lon, nz), n = 256 * Math.pow(2, nz);
    var cx = p.x - (sx - W / 2), cy = p.y - (sy - H / 2);
    cx = ((cx % n) + n) % n;
    var c = self.ll(cx, cy, nz); self.lat = Math.max(-85, Math.min(85, c.lat)); self.lon = c.lon;
    self.schedule();
  };
  self.zoomBy = function (d) { self.animateTo(self.lat, self.lon, self.z + d, 260); };
  self.stop = function () { self._anim++; };
  self.animateTo = function (lat, lon, z, ms, cb) {
    var id = ++self._anim, z0 = self.z, a0 = self.lat, o0 = self.lon;
    var dLon = ((lon - o0 + 540) % 360) - 180;
    var dist = Math.min(1, Math.hypot(lat - a0, dLon) / 90), dip = Math.min(3.5, Math.abs(z - z0) > 1.5 ? dist * 4 : 0);
    z = clampZ(z); var t0 = performance.now(); ms = ms || 1400;
    (function step(now) {
      if (id !== self._anim) return;
      var t = Math.min(1, (now - t0) / ms), e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      self.lat = a0 + (lat - a0) * e; self.lon = ((o0 + dLon * e + 540) % 360) - 180;
      self.z = clampZ(z0 + (z - z0) * e - dip * Math.sin(Math.PI * t));
      self.render();
      if (t < 1) requestAnimationFrame(step); else { self.z = z; self.render(); if (cb) cb(); }
    })(t0);
  };
  self.schedule = function () { if (self._raf) return; self._raf = requestAnimationFrame(function () { self._raf = 0; self.render(); }); };

  function tileUrlFor(L, zt, x, y) { return L.url(zt, x, y, L.kind === "x2" && (window.devicePixelRatio || 1) >= 1.5); }
  self.render = function () {
    var W = host.clientWidth, H = host.clientHeight; if (!W || !H) return;
    var dpr = Math.min(3, window.devicePixelRatio || 1), c = self.px(self.lat, self.lon, self.z), nowKeys = {}, pending = {};
    self.layers.forEach(function (L, li) {
      var zt = L.kind === "plus1" ? Math.round(self.z + Math.log(dpr) / Math.LN2) : Math.round(self.z);
      zt = Math.max(0, Math.min(L.max || 19, zt));
      var f = Math.pow(2, zt - self.z), n = Math.pow(2, zt);
      var x0 = Math.floor((c.x - W / 2) * f / 256), x1 = Math.floor((c.x + W / 2) * f / 256), y0 = Math.floor((c.y - H / 2) * f / 256), y1 = Math.floor((c.y + H / 2) * f / 256);
      y0 = Math.max(0, y0); y1 = Math.min(n - 1, y1);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 160) return;
      pending[li] = 0;
      for (var ty = y0; ty <= y1; ty++) for (var tx = x0; tx <= x1; tx++) {
        var key = L.id + "|" + zt + "/" + tx + "/" + ty; nowKeys[key] = 1;
        var im = self.tiles[key];
        if (!im) {
          im = document.createElement("img"); im.draggable = false; im.alt = ""; im.decoding = "async";
          im.dataset.lvl = zt; im.dataset.tx = tx; im.dataset.ty = ty; im.dataset.li = li; im.className = "tmt"; im._L = L;
          im.onload = function () { this.dataset.ok = "1"; self.schedule(); };
          im.onerror = function () { this.dataset.ok = "0"; };
          im.src = tileUrlFor(L, zt, ((tx % n) + n) % n, ty);
          self.tileBox.appendChild(im); self.tiles[key] = im;
        }
        if (im.dataset.ok !== "1" && im.dataset.ok !== "0") pending[li]++;
      }
    });
    Object.keys(self.tiles).forEach(function (k) {
      var im = self.tiles[k], lvl = +im.dataset.lvl, li = +im.dataset.li, L = self.layers[li];
      if (!L) { im.remove(); delete self.tiles[k]; return; }
      var f = Math.pow(2, lvl - self.z), size = 256 / f;
      var cur = !!nowKeys[k];
      if (!cur) {
        var keep = pending[li] > 0 && lvl !== undefined;
        var tx0 = +im.dataset.tx, ty0 = +im.dataset.ty, left0 = W / 2 + (tx0 * 256 / f - c.x), top0 = H / 2 + (ty0 * 256 / f - c.y);
        var off = left0 > W + size * 2 || left0 < -size * 3 || top0 > H + size * 2 || top0 < -size * 3;
        if (!keep || off) { im.remove(); delete self.tiles[k]; return; }
      }
      var left = W / 2 + (+im.dataset.tx * 256 / f - c.x), top = H / 2 + (+im.dataset.ty * 256 / f - c.y);
      im.style.transform = "translate(" + left.toFixed(2) + "px," + top.toFixed(2) + "px)";
      im.style.width = (size + 0.5) + "px"; im.style.height = (size + 0.5) + "px";
      im.style.zIndex = li * 10 + (cur ? 2 : 1);
      im.style.opacity = L.opacity === undefined ? 1 : L.opacity;
      im.style.visibility = im.dataset.ok === "0" ? "hidden" : "visible";
    });
    self.marks.forEach(function (m) { place(m); });
    if (self.onRender) self.onRender();
  };
  function place(m) {
    var p = self.toScreen(m.lat, m.lon);
    var W = host.clientWidth, H = host.clientHeight;
    m.el.style.display = (p.x < -60 || p.y < -60 || p.x > W + 60 || p.y > H + 60) ? "none" : "";
    m.el.style.transform = "translate(" + p.x.toFixed(1) + "px," + p.y.toFixed(1) + "px)";
  }
  self.addMark = function (el, lat, lon) {
    el.classList.add("tm-mark"); self.markBox.appendChild(el);
    var m = { el: el, lat: lat, lon: lon }; self.marks.push(m); place(m); return m;
  };
  self.moveMark = function (m, lat, lon) { m.lat = lat; m.lon = lon; place(m); };
  self.removeMark = function (m) { var i = self.marks.indexOf(m); if (i >= 0) self.marks.splice(i, 1); m.el.remove(); };
  self.clearMarks = function () { self.marks.forEach(function (m) { m.el.remove(); }); self.marks = []; };
  self.setLayers = function (layers) { self.layers = layers; Object.keys(self.tiles).forEach(function (k) { self.tiles[k].remove(); }); self.tiles = {}; self.schedule(); };

  /* Bedienung: Wischen, Zwei-Finger-Zoom, Doppeltippen, Mausrad */
  function moved() { if (self.onMove) self.onMove(); }
  host.addEventListener("pointerdown", function (ev) {
    if (ev.target.closest && ev.target.closest(".tm-ui")) return;
    self.stop(); ptrs[ev.pointerId] = { x: ev.clientX, y: ev.clientY, sx: ev.clientX, sy: ev.clientY, t: performance.now() };
    var ids = Object.keys(ptrs);
    if (ids.length === 1) pan = { moved: false };
    if (ids.length === 2) { var a = ptrs[ids[0]], b = ptrs[ids[1]]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: self.z }; pan = null; }
  });
  host.addEventListener("pointermove", function (ev) {
    var p = ptrs[ev.pointerId]; if (!p) return;
    var r = host.getBoundingClientRect(), ids = Object.keys(ptrs);
    if (ids.length >= 2 && pinch) {
      p.x = ev.clientX; p.y = ev.clientY;
      var a = ptrs[ids[0]], b = ptrs[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.d > 10) self.zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, pinch.z + Math.log(d / pinch.d) / Math.LN2);
      moved(); return;
    }
    var dx = ev.clientX - p.x, dy = ev.clientY - p.y;
    if (pan && !pan.moved && Math.hypot(ev.clientX - p.sx, ev.clientY - p.sy) < 6) return;
    if (pan && !pan.moved) { pan.moved = true; try { host.setPointerCapture(ev.pointerId); } catch (e) {} }
    p.x = ev.clientX; p.y = ev.clientY;
    var c = self.px(self.lat, self.lon, self.z), g = self.ll(c.x - dx, c.y - dy, self.z);
    self.lat = Math.max(-85, Math.min(85, g.lat)); self.lon = g.lon; self.schedule(); moved();
  });
  function up(ev) {
    var p = ptrs[ev.pointerId]; if (!p) return;
    var wasTap = pan && !pan.moved && Math.hypot(ev.clientX - p.sx, ev.clientY - p.sy) < 8 && performance.now() - p.t < 450;
    delete ptrs[ev.pointerId];
    if (Object.keys(ptrs).length < 2) pinch = null;
    if (Object.keys(ptrs).length === 0) pan = null;
    if (wasTap && ev.type === "pointerup" && !(ev.target.closest && ev.target.closest(".tm-mark"))) {
      var r = host.getBoundingClientRect(), now = performance.now();
      if (now - lastTap < 320) { self.zoomBy(1); lastTap = 0; }
      else { lastTap = now; if (self.onTap) self.onTap(self.fromScreen(ev.clientX - r.left, ev.clientY - r.top)); }
    }
    moved();
  }
  host.addEventListener("pointerup", up); host.addEventListener("pointercancel", up);
  host.addEventListener("wheel", function (ev) {
    ev.preventDefault(); var r = host.getBoundingClientRect();
    self.zoomAt(ev.clientX - r.left, ev.clientY - r.top, self.z - ev.deltaY / 400); moved();
  }, { passive: false });
  if (window.ResizeObserver) new ResizeObserver(function () { self.schedule(); }).observe(host);
  window.addEventListener("resize", function () { self.schedule(); });
  self.schedule();
}
