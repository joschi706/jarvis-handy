/* Globe: 3D-Erde per WebGL2. Die Kugel wird pro Pixel berechnet (kein Gitter, daher ohne Kanten).
   Das Bild kommt aus Satelliten-Kacheln (Web-Mercator), die in eine grosse Textur gezeichnet werden. */
function Globe(canvas, opt) {
  var self = this; opt = opt || {};
  self.canvas = canvas; self.lat = 20; self.lon = 10; self.z = 2.1; self.light = !!opt.light;
  self.minZ = 1.6; self.maxZ = 8; self.ok = false; self.onChange = null; self.onTap = null; self.onProgress = null;
  var gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: !!opt.preserve });
  if (!gl) { self.error = "WebGL2 wird von diesem Gerät nicht unterstützt."; return; }
  var W = 0, H = 0, dpr = 1, vel = { x: 0, y: 0 }, ptrs = {}, pan = null, pinch = null, raf = 0, lastT = 0, lastTap = 0, texW = 2048;
  var mem = navigator.deviceMemory || 4; texW = (mem >= 4 && !opt.small) ? 4096 : 2048;
  var maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE); if (maxTex < texW) texW = maxTex >= 4096 ? 4096 : 2048;
  self.texW = texW;

  var vs = "#version 300 es\nvoid main(){ vec2 p=vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position=vec4(p*2.0-1.0,0.0,1.0); }";
  var fs = "#version 300 es\nprecision highp float;\n" +
    "uniform vec2 uRes; uniform float uLat; uniform float uLon; uniform float uR; uniform sampler2D uTex; uniform float uTexW; uniform vec3 uSun; uniform float uLight; uniform float uTime;\n" +
    "out vec4 o;\nconst float PI=3.14159265359;\n" +
    "float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }\n" +
    "void main(){\n" +
    " vec2 p=gl_FragCoord.xy-0.5*uRes; vec2 q=p/uR; float r2=dot(q,q); float rr=sqrt(r2);\n" +
    " vec3 bg=vec3(0.012,0.02,0.045); vec2 sp=floor(gl_FragCoord.xy/1.0); float h=hash(sp); if(h>0.9985) bg+=vec3(0.5+0.5*hash(sp+7.0))*(0.5+0.5*sin(uTime*1.5+h*60.0)*0.3);\n" +
    " float glow=exp(-(rr-1.0)*7.0)*0.5*step(1.0,rr); bg+=vec3(0.12,0.4,0.9)*glow;\n" +
    " if(rr>=1.0){ o=vec4(bg,1.0); return; }\n" +
    " float z=sqrt(1.0-r2); vec3 v=vec3(q.x,q.y,z);\n" +
    " float ca=cos(-uLat), sa=sin(-uLat); vec3 w=vec3(v.x, v.y*ca - v.z*sa, v.y*sa + v.z*ca);\n" +
    " float cl=cos(uLon), sl=sin(uLon); vec3 P=vec3(w.x*cl + w.z*sl, w.y, -w.x*sl + w.z*cl);\n" +
    " float phi=asin(clamp(P.y,-1.0,1.0)); float lam=atan(P.x,P.z);\n" +
    " float cphi=max(cos(phi),0.03);\n" +
    " float ym=log(tan(PI*0.25+phi*0.5)); float vv=0.5-ym/(2.0*PI); float uu=lam/(2.0*PI)+0.5;\n" +
    " float lod=log2(max(1.0, uTexW/(2.0*PI*cphi)/(uR*max(z,0.12))));\n" +
    " vec3 col; if(abs(phi)>1.4844){ col=vec3(0.86,0.9,0.95); } else { col=textureLod(uTex,vec2(uu,clamp(vv,0.0,1.0)),lod).rgb; }\n" +
    " if(uLight>0.5){ float d=dot(P,uSun); col*=mix(0.22,1.0,smoothstep(-0.12,0.2,d)); col+=vec3(0.02,0.03,0.06)*(1.0-smoothstep(-0.12,0.2,d)); }\n" +
    " float rim=pow(1.0-z,3.0); col=mix(col,vec3(0.35,0.65,1.0),rim*0.55);\n" +
    " float edge=clamp((1.0-rr)*uR/1.5,0.0,1.0); o=vec4(mix(bg,col,edge),1.0);\n}";
  function sh(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
  var prog = gl.createProgram();
  try { gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog)); }
  catch (e) { self.error = "Grafikfehler: " + e.message; return; }
  gl.useProgram(prog);
  var U = {}; ["uRes", "uLat", "uLon", "uR", "uTex", "uTexW", "uSun", "uLight", "uTime"].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
  var tex = gl.createTexture();
  var tc = document.createElement("canvas"); tc.width = tc.height = texW; var tx = tc.getContext("2d");
  tx.fillStyle = "#0b2a4a"; tx.fillRect(0, 0, texW, texW);
  function upload() {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tc); }
    catch (e) { self.error = "Das Satellitenbild darf nicht in die Grafik geladen werden (" + e.name + ")."; if (self.onProgress) self.onProgress(self.loaded, self.total, self.error); return; }
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (self.draw) self.draw();
  }
  upload();

  /* Kacheln laden: erst grob, dann fein; spaetere Stufen ueberdecken die fruehen */
  self.loaded = 0; self.total = 0; var upTimer = 0;
  function sched() { if (upTimer) return; upTimer = setTimeout(function () { upTimer = 0; upload(); }, 250); }
  self.loadTiles = function (urlFn, maxLevel) {
    var levels = []; for (var L = 2; L <= maxLevel; L++) levels.push(L);
    var queue = [];
    levels.forEach(function (L) { var n = 1 << L; for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) queue.push([L, x, y]); });
    self.total = queue.length; self.loaded = 0; var active = 0, idx = 0, fails = 0, gen = self._gen = (self._gen || 0) + 1;
    function next() {
      while (gen === self._gen && active < 8 && idx < queue.length) {
        (function (t) {
          active++;
          var im = new Image(); im.crossOrigin = "anonymous";
          var fin = function (okk) { active--; self.loaded++; if (!okk) fails++; if (self.loaded % 6 === 0 || self.loaded === self.total) sched(); if (self.onProgress) self.onProgress(self.loaded, self.total, fails > self.total * 0.5 ? "Satellitenbilder nicht erreichbar" : ""); next(); };
          im.onload = function () { var s = texW / (1 << t[0]); tx.drawImage(im, t[1] * s, t[2] * s, s + 0.6, s + 0.6); fin(true); };
          im.onerror = function () { fin(false); };
          im.src = urlFn(t[0], t[1], t[2]);
        })(queue[idx++]);
      }
    }
    next();
  };

  function sunVec() {
    var d = new Date(), n = d.getTime() / 86400000 + 2440587.5 - 2451545.0;
    var L = (280.46 + 0.9856474 * n) % 360, g = (357.528 + 0.9856003 * n) * Math.PI / 180, lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * Math.PI / 180;
    var eps = 23.439 * Math.PI / 180, dec = Math.asin(Math.sin(eps) * Math.sin(lam)), ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
    var gmst = (18.697374558 + 24.06570982441908 * n) % 24, lon = ra - gmst * 15 * Math.PI / 180;
    return [Math.cos(dec) * Math.sin(lon), Math.sin(dec), Math.cos(dec) * Math.cos(lon)];
  }
  self.radius = function () { return Math.pow(2, self.z) * 256 / (2 * Math.PI); };      /* Kugelradius in CSS-Pixeln */
  self.resize = function () {
    dpr = Math.min(2.5, window.devicePixelRatio || 1);
    var w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
    W = w; H = h; var bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    self.draw();
  };
  self.draw = function () {
    if (!W) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(U.uRes, canvas.width, canvas.height); gl.uniform1f(U.uLat, self.lat * Math.PI / 180); gl.uniform1f(U.uLon, self.lon * Math.PI / 180);
    gl.uniform1f(U.uR, self.radius() * dpr); gl.uniform1f(U.uTexW, texW); gl.uniform1f(U.uLight, self.light ? 1 : 0);
    var s = sunVec(); gl.uniform3f(U.uSun, s[0], s[1], s[2]); gl.uniform1f(U.uTime, (performance.now() / 1000) % 1000);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(U.uTex, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  /* Bildschirm <-> Koordinaten */
  self.project = function (lat, lon) {
    var R = self.radius(), phi = lat * Math.PI / 180, lam = lon * Math.PI / 180, l0 = self.lon * Math.PI / 180, p0 = self.lat * Math.PI / 180;
    var P = [Math.cos(phi) * Math.sin(lam), Math.sin(phi), Math.cos(phi) * Math.cos(lam)];
    var cl = Math.cos(l0), sl = Math.sin(l0), x1 = P[0] * cl - P[2] * sl, z1 = P[0] * sl + P[2] * cl, y1 = P[1];
    var cp = Math.cos(p0), sp = Math.sin(p0), y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp;
    return { x: W / 2 + x1 * R, y: H / 2 - y2 * R, front: z2 > 0.02, depth: z2 };
  };
  self.unproject = function (sx, sy) {
    var R = self.radius(), qx = (sx - W / 2) / R, qy = -(sy - H / 2) / R, r2 = qx * qx + qy * qy; if (r2 >= 1) return null;
    var z = Math.sqrt(1 - r2), a = -self.lat * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    var wx = qx, wy = qy * ca - z * sa, wz = qy * sa + z * ca, l0 = self.lon * Math.PI / 180, cl = Math.cos(l0), sl = Math.sin(l0);
    var px = wx * cl + wz * sl, pz = -wx * sl + wz * cl;
    return { lat: Math.asin(Math.max(-1, Math.min(1, wy))) * 180 / Math.PI, lon: Math.atan2(px, pz) * 180 / Math.PI };
  };
  function changed() { if (self.onChange) self.onChange(); }
  self.setView = function (lat, lon, z) { self.lat = Math.max(-85, Math.min(85, lat)); self.lon = ((lon + 540) % 360) - 180; if (z !== undefined) self.z = Math.max(self.minZ, Math.min(self.maxZ, z)); self.draw(); changed(); };
  var anim = 0;
  self.stop = function () { anim++; vel.x = vel.y = 0; };
  self.flyTo = function (lat, lon, z, ms, cb) {
    var id = ++anim, a0 = self.lat, o0 = self.lon, z0 = self.z, dLon = ((lon - o0 + 540) % 360) - 180, t0 = performance.now(); ms = ms || 1600;
    var far = Math.min(1, Math.hypot(lat - a0, dLon) / 80), dip = far * 0.9;
    (function step(now) {
      if (id !== anim) return;
      var t = Math.min(1, (now - t0) / ms), e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      self.lat = a0 + (lat - a0) * e; self.lon = ((o0 + dLon * e + 540) % 360) - 180;
      self.z = Math.max(self.minZ, Math.min(self.maxZ, z0 + (z - z0) * e - dip * Math.sin(Math.PI * t)));
      self.draw(); changed();
      if (t < 1) requestAnimationFrame(step); else if (cb) cb();
    })(t0);
  };
  self.zoomBy = function (d) { self.flyTo(self.lat, self.lon, self.z + d, 320); };
  function inertia(now) {
    if (pan || anim && false) return;
    var dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
    if (Math.hypot(vel.x, vel.y) > 0.5) {
      var R = self.radius();
      self.lon -= vel.x * dt / R * 180 / Math.PI; self.lat += vel.y * dt / R * 180 / Math.PI;
      self.lat = Math.max(-85, Math.min(85, self.lat)); self.lon = ((self.lon + 540) % 360) - 180;
      vel.x *= Math.pow(0.04, dt); vel.y *= Math.pow(0.04, dt); self.draw(); changed(); raf = requestAnimationFrame(inertia);
    } else raf = 0;
  }
  canvas.addEventListener("pointerdown", function (ev) {
    anim++; vel.x = vel.y = 0; ptrs[ev.pointerId] = { x: ev.clientX, y: ev.clientY, sx: ev.clientX, sy: ev.clientY, t: performance.now() };
    var ids = Object.keys(ptrs);
    if (ids.length === 1) pan = { moved: false, lt: performance.now() };
    if (ids.length === 2) { var a = ptrs[ids[0]], b = ptrs[ids[1]]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: self.z }; pan = null; }
  });
  canvas.addEventListener("pointermove", function (ev) {
    var p = ptrs[ev.pointerId]; if (!p) return; var ids = Object.keys(ptrs);
    if (ids.length >= 2 && pinch) {
      p.x = ev.clientX; p.y = ev.clientY; var a = ptrs[ids[0]], b = ptrs[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.d > 10) { self.z = Math.max(self.minZ, Math.min(self.maxZ, pinch.z + Math.log(d / pinch.d) / Math.LN2)); self.draw(); changed(); }
      return;
    }
    if (pan && !pan.moved && Math.hypot(ev.clientX - p.sx, ev.clientY - p.sy) < 6) return;
    if (pan && !pan.moved) { pan.moved = true; try { canvas.setPointerCapture(ev.pointerId); } catch (e) {} }
    var dx = ev.clientX - p.x, dy = ev.clientY - p.y, now = performance.now(), dt = Math.max(0.008, (now - (pan ? pan.lt : now)) / 1000); if (pan) pan.lt = now;
    p.x = ev.clientX; p.y = ev.clientY;
    var R = self.radius();
    self.lon -= dx / R * 180 / Math.PI; self.lat += dy / R * 180 / Math.PI; self.lat = Math.max(-85, Math.min(85, self.lat)); self.lon = ((self.lon + 540) % 360) - 180;
    vel.x = 0.6 * vel.x + 0.4 * dx / dt; vel.y = 0.6 * vel.y + 0.4 * dy / dt;
    self.draw(); changed();
  });
  function up(ev) {
    var p = ptrs[ev.pointerId]; if (!p) return;
    var tap = pan && !pan.moved && performance.now() - p.t < 450;
    delete ptrs[ev.pointerId]; if (Object.keys(ptrs).length < 2) pinch = null;
    if (!Object.keys(ptrs).length) {
      var wasPan = pan && pan.moved; pan = null;
      if (tap && ev.type === "pointerup") {
        var r = canvas.getBoundingClientRect(), now = performance.now(), ll = self.unproject(ev.clientX - r.left, ev.clientY - r.top);
        if (now - lastTap < 320) { self.zoomBy(1); lastTap = 0; } else { lastTap = now; if (ll && self.onTap) self.onTap(ll); }
      } else if (wasPan && Math.hypot(vel.x, vel.y) > 30) { lastT = performance.now(); raf = requestAnimationFrame(inertia); }
    }
  }
  canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("wheel", function (ev) { ev.preventDefault(); self.z = Math.max(self.minZ, Math.min(self.maxZ, self.z - ev.deltaY / 400)); self.draw(); changed(); }, { passive: false });
  if (window.ResizeObserver) new ResizeObserver(function () { self.resize(); }).observe(canvas);
  window.addEventListener("resize", function () { self.resize(); });
  self.pause = false;
  setInterval(function () { if (!self.pause && W && canvas.offsetParent) self.draw(); }, 200);   /* Sterne funkeln, Licht wandert */
  self.ok = true; self.resize();
}
