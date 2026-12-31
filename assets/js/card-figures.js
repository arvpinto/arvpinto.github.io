/* Animated figures of the portfolio cards, in the matte + neon style of
   enzyme_neon_style.py: light grey matte molecules whose edges glow from
   light blue to neon pink across the frame, with a soft bloom.

   One WebGL2 context renders every 3D scene (spheres, tapered cylinders and
   cartoon meshes, two render targets: colour and glow, then a two-level
   bloom) and the result is copied into a 2D canvas on each card, where the
   charts and labels are drawn on top. The data of each card (structures,
   energies, charges...) comes from the tutorial repositories and is loaded
   from assets/data/cards/<slug>.json when the card comes near the screen.

   Only cards on screen are animated; with "reduce motion" each card shows a
   single still frame. Without WebGL2 the static image of the card stays. */

(function () {
  'use strict';

  var figs = Array.prototype.slice.call(document.querySelectorAll('.card-fig[data-fig]'));
  if (!figs.length || !window.WebGLRenderingContext) return;

  var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var script = document.currentScript;
  var DATA = new URL('../data/cards/', script ? script.src : location.href).href;
  var DPR_MAX = 2;

  function isLight() { return document.documentElement.getAttribute('data-theme') === 'light'; }

  /* ------------------------------------------------------------ colours */

  function hex(h) {
    h = h.replace('#', '');
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  }
  function mixc(a, b, f) { return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]; }
  function css(c, a) {
    return 'rgba(' + Math.round(c[0] * 255) + ',' + Math.round(c[1] * 255) + ',' + Math.round(c[2] * 255) + ',' + (a === undefined ? 1 : a) + ')';
  }

  // the "neon" theme of enzyme_neon_style.py
  var EL = { C: hex('#D3D6DC'), N: hex('#7F98D4'), O: hex('#D9808A'), S: hex('#E0C874'),
             P: hex('#E0A26C'), H: hex('#F2F3F6'), M: hex('#9ED9B8') };
  var VDW = { H: 1.10, C: 1.70, N: 1.55, O: 1.52, P: 1.80, S: 1.80, M: 1.97 };
  var CARTOON = hex('#D7DBE2');
  var ACID = hex('#D2384A'), BASE = hex('#3D63D8');

  function tone() {
    var light = isLight();
    return light ? {
      light: true,
      neonA: hex('#1E9BE0'), neonB: hex('#E0168C'),
      bg0: '#ffffff', bg1: '#e6ebf1',
      ink: hex('#12161c'), ink2: hex('#4c5563'), ink3: hex('#8a929e'), grid: hex('#c9d0d9'),
      rim: 0.9, bloom: 0.55, ambient: 0.42, fog: 0.18
    } : {
      light: false,
      neonA: hex('#5CCBFF'), neonB: hex('#FF2FA8'),
      bg0: '#171d2a', bg1: '#040507',
      ink: hex('#eef2f6'), ink2: hex('#9ea7b4'), ink3: hex('#5d6672'), grid: hex('#262c36'),
      rim: 1.15, bloom: 1.25, ambient: 0.30, fog: 0.42
    };
  }
  function neonAt(T, f) { return mixc(T.neonA, T.neonB, Math.max(0, Math.min(1, f))); }

  /* ------------------------------------------------------------ small maths */

  var V3 = {
    sub: function (a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; },
    add: function (a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; },
    scale: function (a, s) { return [a[0] * s, a[1] * s, a[2] * s]; },
    dot: function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; },
    cross: function (a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; },
    len: function (a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); },
    norm: function (a) { var l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
    lerp: function (a, b, f) { return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]; },
    dist: function (a, b) { var x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2]; return Math.sqrt(x * x + y * y + z * z); }
  };
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(v) { v = clamp(v, 0, 1); return v * v * (3 - 2 * v); }
  function ease(v) { v = clamp(v, 0, 1); return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2; }
  function win(t, a, b) { return clamp((t - a) / (b - a), 0, 1); }
  function rand(seed) { var s = seed || 1; return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }

  // rotation matrices (row-major 3x3) applied as R * v
  function rotY(a) { var c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; }
  function rotX(a) { var c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; }
  function rotZ(a) { var c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; }
  function mul3(A, B) {
    var o = [];
    for (var r = 0; r < 3; r++) for (var c = 0; c < 3; c++)
      o.push(A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]);
    return o;
  }
  function app3(R, v) { return [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]]; }
  function axisRot(axis, a, v) {
    // Rodrigues
    var k = V3.norm(axis), c = Math.cos(a), s = Math.sin(a);
    var kv = V3.cross(k, v), kd = V3.dot(k, v);
    return [v[0] * c + kv[0] * s + k[0] * kd * (1 - c), v[1] * c + kv[1] * s + k[1] * kd * (1 - c), v[2] * c + kv[2] * s + k[2] * kd * (1 - c)];
  }

  /* ------------------------------------------------------------ renderer */

  var VS_SPHERE = [
    '#version 300 es',
    'layout(location=0) in vec3 aPos;',
    'layout(location=1) in vec4 iPR;',
    'layout(location=2) in vec4 iCol;',
    'layout(location=3) in float iRim;',
    'uniform mat4 uView, uProj;',
    'out vec3 vP; out vec3 vN; out vec3 vCol; out vec2 vFx;',
    'void main(){',
    '  vec4 p = uView * vec4(iPR.xyz + aPos * iPR.w, 1.0);',
    '  vP = p.xyz; vN = mat3(uView) * aPos; vCol = iCol.rgb; vFx = vec2(iCol.a, iRim);',
    '  gl_Position = uProj * p;',
    '}'].join('\n');

  var VS_CYL = [
    '#version 300 es',
    'layout(location=0) in vec3 aPos;',
    'layout(location=1) in vec4 iA;',      // a.xyz, radius at a
    'layout(location=2) in vec4 iB;',      // b.xyz, radius at b
    'layout(location=3) in vec4 iCol;',
    'layout(location=4) in float iRim;',
    'uniform mat4 uView, uProj;',
    'out vec3 vP; out vec3 vN; out vec3 vCol; out vec2 vFx;',
    'void main(){',
    '  vec3 d = iB.xyz - iA.xyz; float L = max(length(d), 1e-5); vec3 w = d / L;',
    '  vec3 t = abs(w.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);',
    '  vec3 u = normalize(cross(w, t)); vec3 v = cross(w, u);',
    '  vec3 radial = u * aPos.x + v * aPos.y;',
    '  float r = mix(iA.w, iB.w, aPos.z);',
    '  vec3 pos = iA.xyz + d * aPos.z + radial * r;',
    '  vec3 n = normalize(radial + w * (iA.w - iB.w) / L);',
    '  vec4 p = uView * vec4(pos, 1.0);',
    '  vP = p.xyz; vN = mat3(uView) * n; vCol = iCol.rgb; vFx = vec2(iCol.a, iRim);',
    '  gl_Position = uProj * p;',
    '}'].join('\n');

  var VS_MESH = [
    '#version 300 es',
    'layout(location=0) in vec3 aPos;',
    'layout(location=1) in vec3 aNor;',
    'layout(location=2) in vec4 aCol;',
    'layout(location=3) in float aRim;',
    'uniform mat4 uView, uProj;',
    'out vec3 vP; out vec3 vN; out vec3 vCol; out vec2 vFx;',
    'void main(){',
    '  vec4 p = uView * vec4(aPos, 1.0);',
    '  vP = p.xyz; vN = mat3(uView) * aNor; vCol = aCol.rgb; vFx = vec2(aCol.a, aRim);',
    '  gl_Position = uProj * p;',
    '}'].join('\n');

  // Matte Principled-like surface, clear coat highlight, colored back
  // lights, depth cue, and the neon edge: a band of the silhouette (facing
  // ratio) coloured by the horizontal screen position, light blue to pink.
  var FS_SURF = [
    '#version 300 es',
    'precision highp float;',
    'in vec3 vP; in vec3 vN; in vec3 vCol; in vec2 vFx;',
    'uniform vec3 uNeonA, uNeonB; uniform vec2 uVP;',
    'uniform vec4 uRim;',   // edge width, falloff, strength, ambient
    'uniform vec3 uFog;',   // near, far, amount
    'layout(location=0) out vec4 oCol; layout(location=1) out vec4 oGlow;',
    'void main(){',
    '  vec3 N = normalize(vN); vec3 V = normalize(-vP);',
    '  float nv = dot(N, V); if (nv < 0.0) { N = -N; nv = -nv; }',
    '  vec3 L = normalize(vec3(-0.45, 0.62, 0.64));',
    '  float key = max(dot(N, L), 0.0);',
    '  float fill = max(dot(N, normalize(vec3(0.75, -0.25, 0.6))), 0.0);',
    '  float sx = clamp((gl_FragCoord.x / uVP.x - 0.06) / 0.88, 0.0, 1.0);',
    '  vec3 neon = mix(uNeonA, uNeonB, sx);',
    '  vec3 base = vCol;',
    '  vec3 col = base * (uRim.w + 0.70 * key + 0.16 * fill);',
    '  col += base * 0.16 * (max(dot(N, vec3(-0.9, 0.2, -0.35)), 0.0) * uNeonA + max(dot(N, vec3(0.9, 0.1, -0.35)), 0.0) * uNeonB);',
    '  vec3 H = normalize(L + V);',
    '  col += vec3(0.30 * pow(max(dot(N, H), 0.0), 64.0));',
    '  float band = clamp(((1.0 - nv) - (1.0 - uRim.x)) / uRim.x, 0.0, 1.0);',
    '  band = pow(band, uRim.y);',
    '  vec3 rim = neon * band * uRim.z * vFx.y;',
    '  float m = max(max(base.r, base.g), max(base.b, 0.001));',
    '  vec3 viv = base / m; viv = clamp(mix(vec3(dot(viv, vec3(0.333))), viv, 1.8), 0.0, 1.0);',
    '  vec3 glow = viv * vFx.x;',
    '  float fz = clamp((-vP.z - uFog.x) / max(uFog.y - uFog.x, 0.001), 0.0, 1.0);',
    '  col *= 1.0 - uFog.z * fz;',
    '  float edge = clamp(band * uRim.z * vFx.y, 0.0, 1.0);',
    '  col = mix(col, neon * (1.0 - 0.3 * fz), edge);',
    '  vec3 em = rim * (1.0 - 0.45 * fz) + glow;',
    '  oCol = vec4(min(col + em * 0.35 + glow * 0.65, vec3(1.0)), 1.0);',
    '  oGlow = vec4(em, 1.0);',
    '}'].join('\n');

  var VS_QUAD = [
    '#version 300 es',
    'const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));',
    'void main(){ gl_Position = vec4(P[gl_VertexID], 0.0, 1.0); }'].join('\n');

  // 9-tap gaussian along uDir, reading a texture whose used area may be
  // smaller than the texture (uTexel = 1 / texture size)
  var FS_BLUR = [
    '#version 300 es',
    'precision highp float;',
    'uniform sampler2D uTex; uniform vec2 uTexel; uniform vec2 uDir; uniform vec2 uScale; uniform vec2 uMax;',
    'out vec4 o;',
    'void main(){',
    '  vec2 uv = gl_FragCoord.xy * uScale * uTexel;',
    '  float w[5] = float[5](0.227, 0.194, 0.122, 0.054, 0.016);',
    '  vec3 s = texture(uTex, min(uv, uMax)).rgb * w[0];',
    '  for (int i = 1; i < 5; i++) {',
    '    vec2 off = uDir * uTexel * float(i) * 1.6;',
    '    s += texture(uTex, clamp(uv + off, vec2(0.0), uMax)).rgb * w[i];',
    '    s += texture(uTex, clamp(uv - off, vec2(0.0), uMax)).rgb * w[i];',
    '  }',
    '  o = vec4(s, 1.0);',
    '}'].join('\n');

  var FS_COMP = [
    '#version 300 es',
    'precision highp float;',
    'uniform sampler2D uScene, uB1, uB2; uniform vec2 uS0, uS1, uS2; uniform vec2 uM1, uM2; uniform float uK;',
    'out vec4 o;',
    'void main(){',
    '  vec4 s = texture(uScene, gl_FragCoord.xy * uS0);',
    '  vec3 b = (texture(uB1, min(gl_FragCoord.xy * uS1, uM1)).rgb * 0.65 + texture(uB2, min(gl_FragCoord.xy * uS2, uM2)).rgb * 0.75) * uK;',
    '  float a = max(s.a, max(b.r, max(b.g, b.b)));',
    '  o = vec4(min(s.rgb + b, vec3(1.0)), min(a, 1.0));',
    '}'].join('\n');

  function icosphere(level) {
    var t = (1 + Math.sqrt(5)) / 2;
    var v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
             [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(V3.norm);
    var f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
             [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    for (var l = 0; l < level; l++) {
      var cache = {}, nf = [];
      var mid = function (a, b) {
        var k = a < b ? a + '_' + b : b + '_' + a;
        if (cache[k] === undefined) { v.push(V3.norm(V3.scale(V3.add(v[a], v[b]), 0.5))); cache[k] = v.length - 1; }
        return cache[k];
      };
      f.forEach(function (tr) {
        var a = mid(tr[0], tr[1]), b = mid(tr[1], tr[2]), c = mid(tr[2], tr[0]);
        nf.push([tr[0], a, c], [tr[1], b, a], [tr[2], c, b], [a, b, c]);
      });
      f = nf;
    }
    return { pos: new Float32Array([].concat.apply([], v)), idx: new Uint16Array([].concat.apply([], f)) };
  }

  function cylinderMesh(seg) {
    var pos = [], idx = [];
    for (var i = 0; i <= seg; i++) {
      var a = i / seg * Math.PI * 2;
      pos.push(Math.cos(a), Math.sin(a), 0, Math.cos(a), Math.sin(a), 1);
    }
    for (var j = 0; j < seg; j++) {
      var k = j * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
    return { pos: new Float32Array(pos), idx: new Uint16Array(idx) };
  }

  function Batch(stride) { this.stride = stride; this.data = new Float32Array(stride * 256); this.n = 0; }
  Batch.prototype.reset = function () { this.n = 0; };
  Batch.prototype.slot = function () {
    if ((this.n + 1) * this.stride > this.data.length) {
      var d = new Float32Array(this.data.length * 2); d.set(this.data); this.data = d;
    }
    return this.n++ * this.stride;
  };

  function Renderer() {
    var canvas = document.createElement('canvas');
    canvas.width = 4; canvas.height = 4;
    var gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: false, depth: false });
    if (!gl) throw new Error('no webgl2');
    this.canvas = canvas; this.gl = gl;
    this.samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) || 0);

    function shader(type, src) {
      var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    }
    function program(vs, fs) {
      var p = gl.createProgram();
      gl.attachShader(p, shader(gl.VERTEX_SHADER, vs)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (var i = 0; i < n; i++) { var info = gl.getActiveUniform(p, i); u[info.name.replace('[0]', '')] = gl.getUniformLocation(p, info.name); }
      return { p: p, u: u };
    }
    this.progSphere = program(VS_SPHERE, FS_SURF);
    this.progCyl = program(VS_CYL, FS_SURF);
    this.progMesh = program(VS_MESH, FS_SURF);
    this.progBlur = program(VS_QUAD, FS_BLUR);
    this.progComp = program(VS_QUAD, FS_COMP);
    this.quadVao = gl.createVertexArray();

    // instanced primitives
    var self = this;
    function instanced(mesh, layout) {
      var vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      var vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, mesh.pos, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      var ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.idx, gl.STATIC_DRAW);
      var inst = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, inst);
      var stride = layout.reduce(function (a, b) { return a + b; }, 0);
      var off = 0;
      layout.forEach(function (size, k) {
        gl.enableVertexAttribArray(k + 1); gl.vertexAttribPointer(k + 1, size, gl.FLOAT, false, stride * 4, off * 4);
        gl.vertexAttribDivisor(k + 1, 1); off += size;
      });
      gl.bindVertexArray(null);
      return { vao: vao, inst: inst, count: mesh.idx.length, stride: stride };
    }
    this.sphereHi = instanced(icosphere(3), [4, 4, 1]);
    this.sphereLo = instanced(icosphere(1), [4, 4, 1]);
    this.cyl = instanced(cylinderMesh(14), [4, 4, 4, 1]);
    this.w = 0; this.h = 0;
    void self;
  }

  Renderer.prototype.targets = function (w, h) {
    var gl = this.gl;
    if (w <= this.w && h <= this.h) return;
    this.w = Math.max(w, this.w); this.h = Math.max(h, this.h);
    w = this.w; h = this.h;
    this.canvas.width = w; this.canvas.height = h;
    var self = this;
    function tex(tw, th) {
      var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return { t: t, w: tw, h: th };
    }
    function fbo(colors) {
      var f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      colors.forEach(function (c, i) { gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, c.t, 0); });
      return f;
    }
    // multisampled scene target: colour + glow + depth
    this.msFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFbo);
    var samples = this.samples;
    [0, 1].forEach(function (i) {
      var rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      if (samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
      else gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.RENDERBUFFER, rb);
    });
    var db = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, db);
    if (samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
    else gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, db);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    this.sceneTex = tex(w, h); this.glowTex = tex(w, h);
    this.sceneFbo = fbo([this.sceneTex]); this.glowFbo = fbo([this.glowTex]);
    var w1 = Math.ceil(w / 2), h1 = Math.ceil(h / 2), w2 = Math.ceil(w / 5), h2 = Math.ceil(h / 5);
    this.b1 = [tex(w1, h1), tex(w1, h1)]; this.b2 = [tex(w2, h2), tex(w2, h2)];
    this.b1f = this.b1.map(function (t) { return fbo([t]); });
    this.b2f = this.b2.map(function (t) { return fbo([t]); });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    void self;
  };

  Renderer.prototype.mesh = function (m) {
    // m: {pos, nor, col (rgba per vertex), rim (per vertex), idx (Uint32)}
    var gl = this.gl;
    var vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    function attr(loc, data, size) {
      var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      return b;
    }
    var out = {
      vao: vao, count: m.idx.length,
      pos: attr(0, m.pos, 3), nor: attr(1, m.nor, 3), col: attr(2, m.col, 4), rim: attr(3, m.rim, 1)
    };
    var ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    out.update = function (key, data) { gl.bindBuffer(gl.ARRAY_BUFFER, out[key]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data); };
    return out;
  };

  function perspective(fovy, aspect, near, far, sx, sy) {
    var f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, -sx, -sy, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function viewMatrix(R, dist, target) {
    // view = translate(0,0,-dist) * R * translate(-target); R row-major 3x3
    var t = target || [0, 0, 0];
    var tx = -(R[0] * t[0] + R[1] * t[1] + R[2] * t[2]);
    var ty = -(R[3] * t[0] + R[4] * t[1] + R[5] * t[2]);
    var tz = -(R[6] * t[0] + R[7] * t[1] + R[8] * t[2]) - dist;
    return new Float32Array([R[0], R[3], R[6], 0, R[1], R[4], R[7], 0, R[2], R[5], R[8], 0, tx, ty, tz, 1]);
  }

  // Draw lists filled by the scenes every frame
  function Lists() { this.spheres = new Batch(9); this.dots = new Batch(9); this.cyls = new Batch(13); this.meshes = []; }
  Lists.prototype.reset = function () { this.spheres.reset(); this.dots.reset(); this.cyls.reset(); this.meshes.length = 0; };
  Lists.prototype.sphere = function (p, r, c, glow, rim, lo) {
    var b = lo ? this.dots : this.spheres, o = b.slot(), d = b.data;
    d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2]; d[o + 3] = r;
    d[o + 4] = c[0]; d[o + 5] = c[1]; d[o + 6] = c[2]; d[o + 7] = glow || 0; d[o + 8] = rim === undefined ? 1 : rim;
  };
  Lists.prototype.cyl = function (a, b, ra, rb, c, glow, rim) {
    var o = this.cyls.slot(), d = this.cyls.data;
    d[o] = a[0]; d[o + 1] = a[1]; d[o + 2] = a[2]; d[o + 3] = ra;
    d[o + 4] = b[0]; d[o + 5] = b[1]; d[o + 6] = b[2]; d[o + 7] = rb;
    d[o + 8] = c[0]; d[o + 9] = c[1]; d[o + 10] = c[2]; d[o + 11] = glow || 0; d[o + 12] = rim === undefined ? 1 : rim;
  };
  Lists.prototype.mesh = function (m) { this.meshes.push(m); };

  Renderer.prototype.render = function (L, cam, w, h, T) {
    var gl = this.gl;
    this.targets(w, h);
    var aspect = w / h;
    var proj = perspective(cam.fov || 0.5, aspect, cam.near || 1, cam.far || 400, cam.shift ? cam.shift[0] : 0, cam.shift ? cam.shift[1] : 0);
    var view = viewMatrix(cam.R, cam.dist, cam.target);
    this.last = { proj: proj, view: view, w: w, h: h };

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msFbo);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);
    gl.disable(gl.BLEND);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 1]);
    gl.clearBufferfi(gl.DEPTH_STENCIL, 0, 1, 0);

    var fogN = cam.dist - (cam.depth || 20), fogF = cam.dist + (cam.depth || 20);
    var rim = cam.rim || [0.56, 1.0, 1.1];
    function common(p) {
      gl.useProgram(p.p);
      gl.uniformMatrix4fv(p.u.uView, false, view); gl.uniformMatrix4fv(p.u.uProj, false, proj);
      gl.uniform3fv(p.u.uNeonA, T.neonA); gl.uniform3fv(p.u.uNeonB, T.neonB);
      gl.uniform2f(p.u.uVP, w, h);
      gl.uniform4f(p.u.uRim, rim[0], rim[1], rim[2] * T.rim, T.ambient + (cam.ambient || 0));
      gl.uniform3f(p.u.uFog, fogN, fogF, T.fog * (cam.fog === undefined ? 1 : cam.fog));
    }
    var self = this;
    function drawInst(prim, batch) {
      if (!batch.n) return;
      gl.bindVertexArray(prim.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, prim.inst);
      gl.bufferData(gl.ARRAY_BUFFER, batch.data.subarray(0, batch.n * batch.stride), gl.DYNAMIC_DRAW);
      gl.drawElementsInstanced(gl.TRIANGLES, prim.count, gl.UNSIGNED_SHORT, 0, batch.n);
    }
    if (L.spheres.n || L.dots.n) {
      common(this.progSphere);
      drawInst(this.sphereHi, L.spheres);
      drawInst(this.sphereLo, L.dots);
    }
    if (L.cyls.n) {
      common(this.progCyl);
      gl.disable(gl.CULL_FACE);
      drawInst(this.cyl, L.cyls);
      gl.enable(gl.CULL_FACE);
    }
    if (L.meshes.length) {
      common(this.progMesh);
      gl.disable(gl.CULL_FACE);
      L.meshes.forEach(function (m) { gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0); });
    }
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);

    // resolve the two attachments
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msFbo);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.sceneFbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.readBuffer(gl.COLOR_ATTACHMENT1);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.glowFbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);

    // bloom: two blurred levels
    var B = this.progBlur;
    gl.useProgram(B.p);
    gl.bindVertexArray(this.quadVao);
    function pass(src, dst, dstF, vw, vh, dir, scale) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, dstF);
      gl.viewport(0, 0, vw, vh);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.t);
      gl.uniform1i(B.u.uTex, 0);
      gl.uniform2f(B.u.uTexel, 1 / src.w, 1 / src.h);
      gl.uniform2f(B.u.uDir, dir[0], dir[1]);
      gl.uniform2f(B.u.uScale, scale, scale);
      gl.uniform2f(B.u.uMax, (vw * scale - 0.5) / src.w, (vh * scale - 0.5) / src.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      void dst;
    }
    var w1 = Math.ceil(w / 2), h1 = Math.ceil(h / 2), w2 = Math.ceil(w / 5), h2 = Math.ceil(h / 5);
    pass(this.glowTex, this.b1[0], this.b1f[0], w1, h1, [1, 0], 2);
    pass(this.b1[0], this.b1[1], this.b1f[1], w1, h1, [0, 1], 1);
    pass(this.b1[1], this.b2[0], this.b2f[0], w2, h2, [1, 0], 2.5);
    pass(this.b2[0], this.b2[1], this.b2f[1], w2, h2, [0, 1], 1);

    // composite into the visible canvas (bottom-left w x h)
    var C = this.progComp;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.w, this.h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(0, 0, w, h);
    gl.useProgram(C.p);
    [[this.sceneTex, 'uScene', 'uS0'], [this.b1[1], 'uB1', 'uS1'], [this.b2[1], 'uB2', 'uS2']].forEach(function (e, i) {
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, e[0].t);
      gl.uniform1i(C.u[e[1]], i);
    });
    gl.uniform2f(C.u.uS0, 1 / this.sceneTex.w, 1 / this.sceneTex.h);
    gl.uniform2f(C.u.uS1, 0.5 / this.b1[1].w, 0.5 / this.b1[1].h);
    gl.uniform2f(C.u.uS2, 0.2 / this.b2[1].w, 0.2 / this.b2[1].h);
    gl.uniform2f(C.u.uM1, (w1 - 0.5) / this.b1[1].w, (h1 - 0.5) / this.b1[1].h);
    gl.uniform2f(C.u.uM2, (w2 - 0.5) / this.b2[1].w, (h2 - 0.5) / this.b2[1].h);
    gl.uniform1f(C.u.uK, T.bloom * (cam.bloom === undefined ? 1 : cam.bloom));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    void self;
  };

  // screen position (CSS px of the card canvas) of a world point
  Renderer.prototype.project = function (p, cssW, cssH) {
    var v = this.last.view, P = this.last.proj;
    var x = v[0] * p[0] + v[4] * p[1] + v[8] * p[2] + v[12];
    var y = v[1] * p[0] + v[5] * p[1] + v[9] * p[2] + v[13];
    var z = v[2] * p[0] + v[6] * p[1] + v[10] * p[2] + v[14];
    var cx = P[0] * x + P[8] * z, cy = P[5] * y + P[9] * z, cw = -z;
    return [(cx / cw * 0.5 + 0.5) * cssW, (1 - (cy / cw * 0.5 + 0.5)) * cssH, -z];
  };

  /* ------------------------------------------------------------ cartoon */

  var RIB = { C: [0.30, 0.30, 2.0], H: [1.30, 0.42, 2.2], E: [1.40, 0.26, 5.0] };
  var ARROW = 2.3, RING = 12;

  // Cartoon mesh (helix ribbons, strand arrows, coil tubes) from CA traces
  // and carbonyl directions: a light port of build_cartoon() in
  // enzyme_neon_style.py.
  function cartoon(segs, opt) {
    opt = opt || {};
    var nsub = opt.nsub || 6, scale = opt.scale || 1;
    var P = [], N = [], R = [], I = [], nres = 0;
    segs.forEach(function (seg) {
      var ca = seg.ca, n = ca.length, ss = seg.ss;
      var side = seg.o.map(V3.norm);
      for (var i = 1; i < n; i++) if (V3.dot(side[i], side[i - 1]) < 0) side[i] = V3.scale(side[i], -1);
      for (var pass = 0; pass < 2; pass++) {
        var sm = side.slice();
        for (i = 1; i < n - 1; i++) sm[i] = V3.norm(V3.add(V3.add(side[i - 1], V3.scale(side[i], 2)), side[i + 1]));
        side = sm;
      }
      var ctrl = ca.map(function (p) { return p.slice(); });
      for (pass = 0; pass < 2; pass++) {
        var c2 = ctrl.map(function (p) { return p.slice(); });
        for (i = 1; i < n - 1; i++) {
          var wgt = ss[i] === 'E' ? 0.25 : ss[i] === 'C' ? 0.1 : 0;
          if (wgt) c2[i] = V3.add(V3.scale(ctrl[i], 1 - 2 * wgt), V3.scale(V3.add(ctrl[i - 1], ctrl[i + 1]), wgt));
        }
        ctrl = c2;
      }
      // Catmull-Rom samples
      var ext = [V3.sub(V3.scale(ctrl[0], 2), ctrl[1])].concat(ctrl, [V3.sub(V3.scale(ctrl[n - 1], 2), ctrl[n - 2])]);
      var pos = [], tan = [], par = [];
      for (i = 0; i < n - 1; i++) {
        var p0 = ext[i], p1 = ext[i + 1], p2 = ext[i + 2], p3 = ext[i + 3];
        for (var k = 0; k < nsub; k++) {
          var f = k / nsub, f2 = f * f, f3 = f2 * f;
          var q = [], d = [];
          for (var c = 0; c < 3; c++) {
            var a0 = 2 * p1[c], b0 = p2[c] - p0[c], cc = 2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c], dd = -p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c];
            q.push(0.5 * (a0 + b0 * f + cc * f2 + dd * f3));
            d.push(0.5 * (b0 + 2 * cc * f + 3 * dd * f2));
          }
          pos.push(q); tan.push(V3.norm(d)); par.push(i + f);
        }
      }
      pos.push(ctrl[n - 1]); tan.push(V3.norm(V3.sub(ctrl[n - 1], ctrl[n - 2]))); par.push(n - 1);

      var arrowStart = {};
      for (i = 1; i < n; i++) if (ss[i] === 'E' && (i === n - 1 || ss[i + 1] !== 'E') && ss[i - 1] === 'E') arrowStart[i - 1] = true;
      function dims(i, f) {
        var j = Math.min(i + 1, n - 1);
        if (arrowStart[i]) return [ARROW + (RIB.C[0] - ARROW) * f, RIB.E[1], RIB.E[2]];
        var d0 = RIB[ss[i]], d1 = RIB[ss[j]];
        if (arrowStart[i - 1]) { d0 = RIB.C; if (ss[j] === 'E') d1 = RIB.C; }
        var s = f * f * (3 - 2 * f);
        return [d0[0] + (d1[0] - d0[0]) * s, d0[1] + (d1[1] - d0[1]) * s, d0[2] + (d1[2] - d0[2]) * s];
      }
      function ring(cen, s, nr, dm, resi) {
        var a = dm[0] * scale, b = dm[1] * scale, e = 2 / dm[2];
        var out = [];
        for (var q = 0; q < RING; q++) {
          var th = q / RING * Math.PI * 2, co = Math.cos(th), si = Math.sin(th);
          var x = a * Math.sign(co) * Math.pow(Math.abs(co), e), y = b * Math.sign(si) * Math.pow(Math.abs(si), e);
          var nx = Math.sign(co) * Math.pow(Math.abs(co), 2 - e) / a, ny = Math.sign(si) * Math.pow(Math.abs(si), 2 - e) / b;
          out.push({ p: V3.add(cen, V3.add(V3.scale(s, x), V3.scale(nr, y))), n: V3.norm(V3.add(V3.scale(s, nx), V3.scale(nr, ny))), r: resi });
        }
        return out;
      }
      var strips = [], cur = [], prevSide = null;
      for (k = 0; k < pos.length; k++) {
        i = Math.min(Math.floor(par[k] + 1e-9), n - 1);
        f = par[k] - i;
        if (i >= n - 1) { i = n - 2; f = 1; }
        var s = V3.lerp(side[i], side[i + 1], f), t = tan[k];
        s = V3.sub(s, V3.scale(t, V3.dot(s, t)));
        if (V3.len(s) < 1e-6) s = prevSide || V3.cross(t, [0, 0, 1]);
        s = V3.norm(s); prevSide = s;
        var nr = V3.cross(t, s), resi = nres + Math.min(Math.round(par[k]), n - 1);
        if (arrowStart[i] && f < 1e-9 && cur.length) {
          cur.push(ring(pos[k], s, nr, RIB.E, resi));
          strips.push(cur);
          cur = [ring(pos[k], s, nr, dims(i, 0), resi)];
          strips.push([ring(pos[k], s, nr, RIB.E, resi), cur[0]]);
          continue;
        }
        cur.push(ring(pos[k], s, nr, dims(i, f), resi));
      }
      strips.push(cur);
      strips.forEach(function (st) {
        var base = P.length / 3;
        st.forEach(function (rg) { rg.forEach(function (v) { P.push(v.p[0], v.p[1], v.p[2]); N.push(v.n[0], v.n[1], v.n[2]); R.push(v.r); }); });
        for (var m = 0; m < st.length - 1; m++) {
          var a0 = base + m * RING, a1 = a0 + RING;
          for (var q = 0; q < RING; q++) {
            var q2 = (q + 1) % RING;
            I.push(a0 + q, a0 + q2, a1 + q2, a0 + q, a1 + q2, a1 + q);
          }
        }
      });
      nres += n;
    });
    var nv = P.length / 3;
    return { pos: new Float32Array(P), nor: new Float32Array(N), res: R, nres: nres, idx: new Uint32Array(I),
             col: new Float32Array(nv * 4), rim: new Float32Array(nv), nv: nv };
  }

  // colour a cartoon by residue: fn(resIndex) -> [r,g,b,glow,rim]
  function paintCartoon(C, fn) {
    var cache = [];
    for (var r = 0; r < C.nres; r++) cache.push(fn(r));
    for (var v = 0; v < C.nv; v++) {
      var c = cache[C.res[v]];
      C.col[v * 4] = c[0]; C.col[v * 4 + 1] = c[1]; C.col[v * 4 + 2] = c[2]; C.col[v * 4 + 3] = c[3];
      C.rim[v] = c[4];
    }
  }

  /* ------------------------------------------------------------ molecules */

  function elColor(e) { return EL[e] || EL.C; }
  function bsRadius(e) { return 0.25 * (VDW[e] || 1.6) + 0.05; }

  // ball-and-stick (or licorice) with half bonds
  function drawMol(L, xyz, el, bonds, o) {
    o = o || {};
    var s = o.scale === undefined ? 1 : o.scale, br = (o.bond || 0.17) * (o.bondScale || 1);
    var lic = o.licorice;
    var cols = [];
    for (var i = 0; i < xyz.length; i++) {
      var e = el[i];
      if (o.noH && e === 'H') { cols.push(null); continue; }
      var c = o.color ? o.color(i, e) : elColor(e);
      cols.push(c);
      var r = (lic ? (e === 'H' ? 0.17 : 0.26) : bsRadius(e)) * s * (o.radius ? o.radius(i) : 1);
      if (r > 0.01) L.sphere(xyz[i], r, c, o.glow ? o.glow(i) : (o.glowAll || 0), o.rim === undefined ? 1 : o.rim, o.lo);
    }
    if (!bonds) return;
    for (var k = 0; k < bonds.length; k++) {
      var a = bonds[k][0], b = bonds[k][1];
      if (!cols[a] || !cols[b]) continue;
      var bs = o.bondK ? o.bondK(a, b) : 1;
      if (bs <= 0.02) continue;
      var rr = (lic ? (el[a] === 'H' || el[b] === 'H' ? 0.17 : 0.26) : br) * s * bs;
      var m = V3.lerp(xyz[a], xyz[b], 0.5);
      var ga = o.glow ? o.glow(a) : (o.glowAll || 0), gb = o.glow ? o.glow(b) : (o.glowAll || 0);
      L.cyl(xyz[a], m, rr, rr, cols[a], ga, o.rim === undefined ? 1 : o.rim);
      L.cyl(m, xyz[b], rr, rr, cols[b], gb, o.rim === undefined ? 1 : o.rim);
    }
  }

  function bondsByDistance(xyz, el, slack) {
    var COV = { H: 0.31, C: 0.76, N: 0.71, O: 0.66, P: 1.07, S: 1.05 };
    var out = [];
    for (var i = 0; i < xyz.length; i++) for (var j = i + 1; j < xyz.length; j++) {
      if (el[i] === 'H' && el[j] === 'H') continue;
      if (el[i] === 'M' || el[j] === 'M') continue;
      if (V3.dist(xyz[i], xyz[j]) < (COV[el[i]] || 0.77) + (COV[el[j]] || 0.77) + (slack || 0.45)) out.push([i, j]);
    }
    return out;
  }

  function arrow3(L, a, b, r, c, glow, rim) {
    var d = V3.sub(b, a), len = V3.len(d), u = V3.scale(d, 1 / len);
    var head = Math.min(len * 0.32, r * 5.5);
    var m = V3.sub(b, V3.scale(u, head));
    L.cyl(a, m, r, r, c, glow, rim);
    L.cyl(m, b, r * 2.6, 0.001, c, glow, rim);
    L.sphere(a, r, c, glow, rim);
  }

  /* ------------------------------------------------------------ 2D helpers */

  var FONT = '"Hanken Grotesk", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  function font(ctx, size, weight) { ctx.font = (weight || 500) + ' ' + size + 'px ' + FONT; }
  function label(ctx, text, x, y, o) {
    o = o || {};
    font(ctx, o.size || 11, o.weight || 600);
    ctx.textAlign = o.align || 'left'; ctx.textBaseline = o.base || 'alphabetic';
    ctx.fillStyle = o.color;
    if (o.spacing && 'letterSpacing' in ctx) ctx.letterSpacing = o.spacing + 'px';
    ctx.fillText(text, x, y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }
  // neon tube stroke of a path, coloured across [x0, x1]
  function neon(ctx, T, path, x0, x1, width, alpha, stops) {
    width = width || 1.6; alpha = alpha === undefined ? 1 : alpha;
    var g = ctx.createLinearGradient(x0, 0, x1, 0);
    (stops || [[0, T.neonA], [1, T.neonB]]).forEach(function (s) { g.addColorStop(s[0], css(s[1], 1)); });
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.strokeStyle = g;
    var layers = T.light ? [[width * 3.2, 0.10], [width * 1.8, 0.25], [width, 1]] : [[width * 5, 0.10], [width * 2.6, 0.22], [width, 1]];
    layers.forEach(function (l) { ctx.globalAlpha = l[1] * alpha; ctx.lineWidth = l[0]; ctx.stroke(path); });
    if (!T.light) { ctx.globalAlpha = 0.75 * alpha; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = width * 0.35; ctx.stroke(path); }
    ctx.restore();
  }
  function glowDot(ctx, T, x, y, r, c, alpha) {
    alpha = alpha === undefined ? 1 : alpha;
    ctx.save();
    var g = ctx.createRadialGradient(x, y, 0, x, y, r * 4);
    g.addColorStop(0, css(c, 0.55 * alpha)); g.addColorStop(1, css(c, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 4, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = css(c, 1); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    if (!T.light) { ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.beginPath(); ctx.arc(x, y, r * 0.45, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }
  function curvePath(pts) {
    // smooth path through points (Catmull-Rom to Bezier)
    var p = new Path2D();
    if (!pts.length) return p;
    p.moveTo(pts[0][0], pts[0][1]);
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[Math.max(i - 1, 0)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(i + 2, pts.length - 1)];
      p.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
    }
    return p;
  }
  function linePath(pts) { var p = new Path2D(); pts.forEach(function (q, i) { if (i) p.lineTo(q[0], q[1]); else p.moveTo(q[0], q[1]); }); return p; }
  function hair(ctx, T, x0, y0, x1, y1, a, dash) {
    ctx.save(); ctx.strokeStyle = css(T.ink3, a === undefined ? 0.6 : a); ctx.lineWidth = 1;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); ctx.restore();
  }
  function tag(ctx, T, text, x, y, o) {
    // small caption in the corner of a figure
    o = o || {};
    ctx.save();
    ctx.shadowColor = T.light ? 'rgba(255,255,255,0.95)' : 'rgba(0,0,0,0.95)';
    ctx.shadowBlur = 6;
    label(ctx, text, x, y, { size: o.size || 10.5, weight: 600, color: css(o.color || T.ink2, o.alpha === undefined ? 0.95 : o.alpha), align: o.align, spacing: 0.6 });
    ctx.restore();
  }

  /* ------------------------------------------------------------ scenes */

  // Every scene: { file: data file or null, period (s), still (s),
  //   init(data, ctx) -> state, frame(state, t, L, T) -> camera,
  //   overlay(state, t, ctx, w, h, T, project) }

  var SCENES = {};

  /* Graphene oxide: a rippling GO sheet, an aromatic probe lands flat on it
     (pi stacking) and wanders, its footprint lights up the sheet. */
  SCENES['go-sheets'] = {
    file: 'go-sheets', period: 12, still: 6.2,
    init: function (d) {
      var xyz = d.xyz, el = d.el;
      return { xyz: xyz, el: el, bonds: d.bonds, mol: d.mol, rnd: rand(7) };
    },
    frame: function (S, t, L, T) {
      var ph = t / 12;
      // molecule path: falls in, lands, wanders, lifts off
      var land = ease(win(t, 0.3, 3.4)), lift = ease(win(t, 10.4, 12));
      var wx = -2 + 5 * Math.sin(t * 0.42), wy = 1.5 * Math.sin(t * 0.61 + 1);
      var h = 3.45 + 16 * (1 - land) + 22 * lift;
      var cen = [wx - 9 * (1 - land) + 8 * lift, wy + 6 * (1 - land), h];
      var tumble = (1 - land) * 2.2 + lift * 1.6;
      var mol = S.mol.xyz.map(function (p) {
        var q = app3(rotZ(t * 0.35), p);
        q = app3(rotX(tumble * Math.sin(t * 1.3)), q);
        q = app3(rotY(tumble * 0.7), q);
        return [q[0] + cen[0], q[1] + cen[1], q[2] + cen[2]];
      });
      S.cen = cen; S.h = h; S.contact = land * (1 - lift);
      // sheet with thermal ripples
      var xyz = S.xyz, el = S.el, out = [];
      for (var i = 0; i < xyz.length; i++) {
        var p = xyz[i];
        var z = p[2] + 0.55 * Math.sin(0.23 * p[0] + t * 1.1) * Math.cos(0.19 * p[1] - t * 0.8) + 0.25 * Math.sin(0.5 * p[1] + p[0] * 0.1 + t * 1.7);
        out.push([p[0], p[1], z]);
      }
      S.sheet = out;
      var contact = S.contact;
      var foot = function (k) {
        if (contact < 0.01) return 0;
        var dx = out[k][0] - cen[0], dy = out[k][1] - cen[1];
        return contact * Math.exp(-(dx * dx + dy * dy) / 12);
      };
      drawMol(L, out, el, S.bonds, {
        scale: 1.25, bondScale: 1.35,
        color: function (k, e) { var f = foot(k); return f > 0.02 ? mixc(elColor(e), mixc(T.neonA, T.neonB, 0.5 + 0.5 * Math.sin(t * 1.3)), 0.7 * f) : elColor(e); },
        glow: function (k) {
          if (contact < 0.01) return 0;
          var dx = out[k][0] - cen[0], dy = out[k][1] - cen[1];
          var r2 = dx * dx + dy * dy;
          return contact * 0.32 * Math.exp(-r2 / 12) * (0.7 + 0.3 * Math.sin(t * 4 - Math.sqrt(r2)));
        },
        rim: 0.75
      });
      drawMol(L, mol, S.mol.el, S.mol.bonds, { scale: 1.5, bondScale: 1.5, glowAll: 0.04 + 0.05 * contact, rim: 2.2,
        color: function (i, e) { return e === 'C' ? [0.97, 0.97, 1] : elColor(e); } });
      void ph;
      return { R: mul3(rotX(-1.02), rotZ(0.32 + 0.05 * Math.sin(t * 0.25))), dist: 50, fov: 0.62, target: [0, 1.5, 0], depth: 26, fog: 1.1, rim: [0.56, 1.0, 1.1] };
    },
    overlay: function (S, t, ctx, w, h, T, P) {
      if (S.contact < 0.05) { tag(ctx, T, 'GRAPHENE OXIDE  ·  GAFF2-AIM', 16, 24, { alpha: 0.85 }); return; }
      var a = P(S.cen), b = P([S.cen[0], S.cen[1], 0.2]);
      ctx.save(); ctx.globalAlpha = S.contact;
      ctx.setLineDash([2, 3]);
      hair(ctx, T, a[0], a[1], b[0], b[1], 0.95, [2, 3]);
      ctx.restore();
      tag(ctx, T, S.h.toFixed(1) + ' Å', a[0] + 10, (a[1] + b[1]) / 2 + 4, { color: T.ink, alpha: S.contact });
      tag(ctx, T, 'GRAPHENE OXIDE  ·  GAFF2-AIM', 16, 24, { alpha: 0.85 });
    }
  };

  /* CI-NEB: the band relaxes onto the minimum energy path, then the QM
     region of hPLA2 walks from reactant to product along the 16 images,
     while the forming bonds light up. */
  SCENES['static-qmmm'] = {
    file: 'static-qmmm', period: 11, still: 6.6,
    init: function (d) {
      var core = {};
      d.core.forEach(function (i) { core[i] = 1; });
      var keyset = {};
      d.keys.forEach(function (k) { keyset[Math.min(k[0], k[1]) + '_' + Math.max(k[0], k[1])] = 1; });
      return { d: d, core: core, keys: keyset, el: d.el, n: d.frames.length };
    },
    s: function (t) {
      // image coordinate along the band (0..n-1)
      return 15 * ease(win(t, 2.6, 8.4));
    },
    frame: function (S, t, L) {
      var d = S.d, s = this.s(t), i = Math.min(Math.floor(s), S.n - 2), f = s - i;
      var A = d.frames[i], B = d.frames[i + 1], xyz = [];
      for (var k = 0; k < A.length; k++) xyz.push(V3.lerp(A[k], B[k], f));
      S.xyz = xyz; S.sv = s;
      var el = S.el;
      var bonds = bondsByDistance(xyz, el, 0.75);
      var core = S.core, keys = S.keys;
      var pulse = 0.5 + 0.5 * Math.sin(t * 5);
      drawMol(L, xyz, el, bonds, {
        scale: 1.05,
        glow: function (a) { return core[a] ? 0.10 + 0.08 * pulse : 0; },
        bondK: function (a, b) {
          var COV = { H: 0.31, C: 0.76, N: 0.71, O: 0.66, P: 1.07 };
          var dd = V3.dist(xyz[a], xyz[b]), ref = (COV[el[a]] || 0.77) + (COV[el[b]] || 0.77);
          return 1 - smooth((dd - ref - 0.25) / 0.5);
        },
        rim: 1.1
      });
      // reacting pairs: a glowing dashed link while the bond is not formed
      Object.keys(keys).forEach(function (kk) {
        var ab = kk.split('_').map(Number), p = xyz[ab[0]], q = xyz[ab[1]];
        var dd = V3.dist(p, q);
        if (dd < 1.2 || dd > 3.2) return;
        var m = 6;
        for (var j = 1; j < m; j++) L.sphere(V3.lerp(p, q, j / m), 0.07, [1, 1, 1], 0.8, 0, true);
      });
      // Ca2+
      for (k = 0; k < xyz.length; k++) if (el[k] === 'M') L.sphere(xyz[k], 0.95, EL.M, 0.25, 1.2);
      return { R: mul3(rotY(0.35 * Math.sin(t * 0.45)), rotX(0.08 * Math.sin(t * 0.3))), dist: 30, fov: 0.6, target: [0, 0, 0],
               shift: [-0.44, 0.02], depth: 12, rim: [0.56, 1.0, 1.1] };
    },
    overlay: function (S, t, ctx, w, h, T) {
      var d = S.d, E = d.energies, n = E.length;
      var x0 = w * 0.56, x1 = w - 18, y0 = h * 0.24, y1 = h * 0.78;
      var lo = -4, hi = 16;
      function X(i) { return x0 + (x1 - x0) * i / (n - 1); }
      function Y(e) { return y1 - (y1 - y0) * (e - lo) / (hi - lo); }
      // band relaxation: images start on a straight line and settle
      var relax = ease(win(t, 0.2, 2.4)), out = 1 - smooth(win(t, 10.2, 11));
      var pts = E.map(function (e, i) {
        var guess = E[0] + (E[n - 1] - E[0]) * i / (n - 1) + 3.2 * Math.sin(i * 1.7);
        return [X(i), Y(guess + (e - guess) * relax)];
      });
      hair(ctx, T, x0, y1 + 8, x1, y1 + 8, 0.5);
      hair(ctx, T, x0, Y(0), x1, Y(0), 0.35, [2, 4]);
      ctx.save(); ctx.globalAlpha = out;
      neon(ctx, T, curvePath(pts), x0, x1, 1.6);
      pts.forEach(function (p, i) {
        var climb = i === d.climb;
        glowDot(ctx, T, p[0], p[1], climb ? 3.2 : 2.1, neonAt(T, i / (n - 1)), 0.9);
        if (climb && relax > 0.95) {
          ctx.strokeStyle = css(T.ink, 0.9); ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(p[0], p[1], 6.5, 0, Math.PI * 2); ctx.stroke();
        }
      });
      // travelling image
      var sv = S.sv, k = Math.min(Math.floor(sv), n - 2), f = sv - k;
      if (t > 2.4) {
        var cx = pts[k][0] + (pts[k + 1][0] - pts[k][0]) * f, cy = pts[k][1] + (pts[k + 1][1] - pts[k][1]) * f;
        glowDot(ctx, T, cx, cy, 3.4, T.light ? T.ink : [1, 1, 1], 1);
      }
      // dimer TS
      var dim = smooth(win(t, 8.4, 9.0));
      if (dim > 0) {
        var tx = X(d.climb), ty = Y(d.ts);
        ctx.globalAlpha = out * dim;
        hair(ctx, T, tx, ty, tx, y1 + 8, 0.7, [2, 3]);
        label(ctx, 'TS‡ ' + d.ts.toFixed(1), tx, ty - 10, { size: 10.5, weight: 700, color: css(T.ink), align: 'center' });
      }
      ctx.restore();
      tag(ctx, T, 'R', x0, y1 + 22, { align: 'center' });
      tag(ctx, T, 'P', x1, y1 + 22, { align: 'center' });
      tag(ctx, T, t < 2.4 ? 'CI-NEB  ·  BAND RELAXING' : 'CI-NEB  ·  kcal/mol', x0, y0 - 16, { alpha: 0.85 });
    }
  };

  /* Umbrella sampling: windows fill one after the other, each histogram
     sampled under its harmonic bias, then WHAM joins them into the PMF. */
  SCENES['dynamic-qmmm'] = {
    file: null, period: 12, still: 9.4,
    init: function () {
      var nw = 15, wins = [], r = rand(11);
      for (var i = 0; i < nw; i++) {
        var c = i / (nw - 1);
        var bins = [];
        for (var b = 0; b < 24; b++) bins.push(r());
        wins.push({ c: c, w: 0.045 + 0.012 * Math.sin(i * 1.3) * Math.sin(i * 1.3), noise: bins });
      }
      return { wins: wins, r: rand(5) };
    },
    pmf: function (x) {
      // free energy profile (illustrative shape) on 0..1, kcal/mol
      return 15 * Math.exp(-Math.pow((x - 0.52) / 0.17, 2)) - 4 * smooth((x - 0.35) / 0.6) + 1.2 * Math.exp(-Math.pow((x - 0.18) / 0.08, 2)) - 1.2 * Math.exp(-Math.pow((x - 0.06) / 0.07, 2));
    },
    frame: function () { return null; },
    overlay: function (S, t, ctx, w, h, T) {
      var self = this;
      var x0 = 22, x1 = w - 22, yb = h * 0.82, yt = h * 0.18;
      var lo = -6, hi = 17;
      function X(x) { return x0 + (x1 - x0) * x; }
      function Y(e) { return yb - (yb - yt) * (e - lo) / (hi - lo); }
      var out = 1 - smooth(win(t, 11.2, 12));
      ctx.save(); ctx.globalAlpha = out;
      // faint grid
      for (var g = 0; g <= 4; g++) hair(ctx, T, x0, yt + (yb - yt) * g / 4, x1, yt + (yb - yt) * g / 4, 0.18);
      hair(ctx, T, x0, yb + 6, x1, yb + 6, 0.6);
      var nw = S.wins.length, per = 0.42, start = 0.3;
      var active = -1;
      S.wins.forEach(function (wd, i) {
        var a = win(t, start + i * per, start + i * per + 0.9);
        if (a <= 0) return;
        if (a < 1) active = i;
        var c = neonAt(T, wd.c);
        // histogram: gaussian bins around the window centre
        var nb = 18, span = wd.w * 6, hmax = (yb - yt) * (0.2 + 0.16 * wd.noise[3]) * smooth(a * 1.3);
        var hp = new Path2D(), bw = span / nb;
        hp.moveTo(X(wd.c - span / 2), yb);
        for (var b = 0; b < nb; b++) {
          var xb = wd.c - span / 2 + bw * (b + 0.5);
          var gss = Math.exp(-Math.pow((xb - wd.c) / wd.w, 2) / 2);
          var hv = hmax * gss * (0.88 + 0.24 * wd.noise[b]);
          hp.lineTo(X(xb - bw / 2), yb - hv); hp.lineTo(X(xb + bw / 2), yb - hv);
        }
        hp.lineTo(X(wd.c + span / 2), yb); hp.closePath();
        ctx.save();
        ctx.beginPath(); ctx.rect(x0, yt - 20, x1 - x0, yb - yt + 20); ctx.clip();
        ctx.fillStyle = css(c, T.light ? 0.22 : 0.16); ctx.fill(hp);
        ctx.strokeStyle = css(c, 0.85); ctx.lineWidth = 1; ctx.stroke(hp);
        ctx.restore();
        // umbrella bias of the running window
        if (a < 1) {
          var pts = [];
          for (var q = -1; q <= 1.0001; q += 0.1) {
            var xx = wd.c + q * 0.09;
            pts.push([X(xx), Y(self.pmf(wd.c) + 2 + 140 * Math.pow(xx - wd.c, 2))]);
          }
          ctx.save(); ctx.globalAlpha = out * Math.sin(a * Math.PI);
          ctx.strokeStyle = css(c, 0.9); ctx.lineWidth = 1.2; ctx.setLineDash([3, 3]);
          ctx.stroke(curvePath(pts)); ctx.restore();
          // walker sampling the window
          var jit = wd.c + wd.w * 1.2 * Math.sin(t * 13.1 + i) * Math.sin(t * 7.3);
          glowDot(ctx, T, X(jit), Y(self.pmf(jit)) - 4, 2.6, c, out);
        }
      });
      void nw;
      // WHAM: the PMF is drawn from left to right
      var wham = win(t, start + S.wins.length * per + 0.5, start + S.wins.length * per + 2.2);
      if (wham > 0) {
        var pts2 = [], N = 90, upto = Math.round(N * ease(wham));
        for (var k = 0; k <= upto; k++) { var xk = k / N; pts2.push([X(xk), Y(self.pmf(xk))]); }
        neon(ctx, T, curvePath(pts2), x0, x1, 1.8);
        if (wham >= 1) {
          var xts = 0.505, ets = self.pmf(xts), e0 = self.pmf(0.06);
          var a2 = smooth(win(t, start + S.wins.length * per + 2.2, start + S.wins.length * per + 2.8));
          ctx.globalAlpha = out * a2;
          var bx = X(0.27);
          hair(ctx, T, X(0.06), Y(e0), bx + 4, Y(e0), 0.55, [2, 3]);
          hair(ctx, T, bx - 4, Y(ets), X(xts), Y(ets), 0.55, [2, 3]);
          ctx.strokeStyle = css(T.ink, 0.9); ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(bx, Y(e0)); ctx.lineTo(bx, Y(ets)); ctx.stroke();
          label(ctx, 'ΔG‡', bx - 7, (Y(e0) + Y(ets)) / 2 + 4, { size: 12, weight: 700, color: css(T.ink), align: 'right' });
        }
      }
      ctx.restore();
      tag(ctx, T, wham > 0 ? 'WHAM  ·  PMF' : 'UMBRELLA SAMPLING' + (active >= 0 ? '  ·  window ' + (active + 1) + '/' + S.wins.length : ''), 22, 26, { alpha: 0.85 });
      tag(ctx, T, 'ξ', x1, yb + 22, { align: 'right', size: 12 });
    }
  };

  /* Residue deletion scan on hPLA2: the scan travels along the sequence,
     each residue flashes as it is deleted and its bar (change of the QM/MM
     barrier) grows below. */
  SCENES['residue-deletion'] = {
    file: 'residue-deletion', period: 13, still: 10.5,
    init: function (d, R) {
      var C = cartoon(d.segs, { nsub: 5 });
      var byNum = {};
      d.res.forEach(function (r, i) { byNum[r[0]] = i; });
      var resNums = [].concat.apply([], d.segs.map(function (s) { return s.num; }));
      return { d: d, C: C, mesh: null, R: R, byNum: byNum, resNums: resNums, maxAbs: Math.max.apply(null, d.res.map(function (r) { return Math.abs(r[3]); })) };
    },
    cursor: function (t) { return 121 * win(t, 0.8, 10.2); },
    frame: function (S, t, L, T, R) {
      var d = S.d, C = S.C, cur = this.cursor(t);
      if (!S.mesh) S.mesh = R.mesh(C);
      S.cur = cur;
      var done = Math.floor(cur);
      // cartoon: neutral, the scanned residue lit
      var resNums = S.resNums, byNum = S.byNum, maxAbs = S.maxAbs;
      paintCartoon(C, function (ri) {
        var num = resNums[ri], k = byNum[num];
        var c = CARTOON, g = 0;
        if (k !== undefined && k < done) {
          var v = d.res[k][3], f = Math.min(1, Math.abs(v) / 0.5);
          if (Math.abs(v) > 0.25) { c = mixc(CARTOON, v > 0 ? ACID : BASE, 0.55 * f); }
        }
        if (k !== undefined && Math.abs(k - cur) < 1.5) { g = 0.9 * (1 - Math.abs(k - cur) / 1.5); c = mixc(c, [1, 1, 1], 0.3); }
        return [c[0], c[1], c[2], g, 1];
      });
      S.mesh.update('col', C.col);
      L.mesh(S.mesh);
      // QM region
      drawMol(L, d.qm.xyz, d.qm.el, d.qm.bonds, { scale: 1.05, glowAll: 0.06, rim: 1.2, noH: true });
      d.qm.xyz.forEach(function (p, i) { if (d.qm.el[i] === 'M') L.sphere(p, 0.95, EL.M, 0.25, 1.2); });
      // the residue being deleted
      var k = Math.min(Math.floor(cur), d.res.length - 1);
      if (t < 10.2 && t > 0.8) {
        var r = d.res[k], fr = cur - k;
        var col = r[3] > 0 ? ACID : BASE;
        L.sphere(r[2], 1.5 * (1 - fr * 0.6), col, 0.6 + 0.4 * (1 - fr), 1.5);
      }
      // residues that matter stay marked
      for (var j = 0; j < Math.min(done, d.res.length); j++) {
        var rr = d.res[j];
        if (Math.abs(rr[3]) > 0.4) L.sphere(rr[2], 0.55 + 0.6 * Math.min(1, Math.abs(rr[3]) / maxAbs), rr[3] > 0 ? ACID : BASE, 0.18, 1.2);
      }
      return { R: mul3(rotY(0.32 * Math.sin(t * 0.33)), rotX(-0.1)), dist: 78, fov: 0.6, target: [0, 0, 0], shift: [0, 0.17], depth: 22, rim: [0.56, 1.0, 1.1] };
    },
    overlay: function (S, t, ctx, w, h, T) {
      var d = S.d, n = d.res.length, x0 = 16, x1 = w - 16, y0 = h - 34, sc = 22;
      var cur = S.cur, done = Math.floor(cur);
      hair(ctx, T, x0, y0, x1, y0, 0.55);
      var bw = (x1 - x0) / n;
      for (var i = 0; i < Math.min(done + 1, n); i++) {
        var v = d.res[i][3], f = i === done ? cur - done : 1;
        var hgt = -Math.sign(v) * Math.pow(Math.min(1, Math.abs(v)), 0.75) * sc * smooth(f);
        var col = v > 0 ? T.neonB : T.neonA;
        ctx.fillStyle = css(col, Math.abs(v) > 0.25 ? 0.95 : 0.55);
        ctx.fillRect(x0 + i * bw + bw * 0.15, Math.min(y0, y0 + hgt), Math.max(1, bw * 0.7), Math.abs(hgt));
      }
      if (t > 0.8 && t < 10.4) {
        var k = Math.min(done, n - 1), r = d.res[k];
        var cx = x0 + (k + 0.5) * bw;
        hair(ctx, T, cx, y0 - 24, cx, y0 + 24, 0.8);
        var name = r[1].charAt(0) + r[1].slice(1).toLowerCase() + r[0];
        var txt = 'Δ ' + name + '   ' + (r[3] > 0 ? '+' : '−') + Math.abs(r[3]).toFixed(2) + ' kcal/mol';
        tag(ctx, T, txt, clamp(cx, 80, w - 80), y0 - 30, { align: 'center', color: T.ink });
      } else {
        tag(ctx, T, 'BARRIER CHANGE PER DELETED RESIDUE', x0, y0 - 30, { alpha: 0.85 });
      }
      tag(ctx, T, 'DELETION SCAN  ·  hPLA2', 16, 24, { alpha: 0.85 });
      tag(ctx, T, '▲ raises', w - 16, 24, { align: 'right', color: T.neonB, size: 9.5 });
      tag(ctx, T, '▼ lowers', w - 16, 38, { align: 'right', color: T.neonA, size: 9.5 });
    }
  };

  /* Macrodipole: hPLA2 turns with its charged groups (acidic red, basic
     blue); the dipole vector and the direction to the active site, with
     the angle between them. */
  SCENES.macrodipole = {
    file: 'macrodipole', period: 16, still: 3.0,
    init: function (d) {
      var C = cartoon(d.segs, { nsub: 5 });
      paintCartoon(C, function () { return [CARTOON[0], CARTOON[1], CARTOON[2], 0, 0.8]; });
      var mu = [0, 0, 0];
      d.charges.forEach(function (c) { mu = V3.add(mu, V3.scale(c[2], c[1])); });
      var ang = Math.acos(V3.dot(V3.norm(mu), V3.norm(d.ts))) * 180 / Math.PI;
      return { d: d, C: C, mesh: null, mu: V3.norm(mu), ang: ang, rnd: rand(3) };
    },
    frame: function (S, t, L, T, R) {
      var d = S.d;
      if (!S.mesh) S.mesh = R.mesh(S.C);
      L.mesh(S.mesh);
      var grow = ease(win(t, 0.3, 2.0));
      d.charges.forEach(function (c, i) {
        var j = [0.25 * Math.sin(t * 2.3 + i), 0.25 * Math.sin(t * 1.9 + 2 * i), 0.25 * Math.sin(t * 2.7 + 3 * i)];
        L.sphere(V3.add(c[2], j), 1.05, c[1] < 0 ? ACID : BASE, 0.22 + 0.12 * Math.sin(t * 3 + i), 1.2);
      });
      // active site (Ca2+ of the TS model)
      L.sphere(d.ts, 1.1, EL.M, 0.55 + 0.25 * Math.sin(t * 4), 1.4);
      var len = 30 * grow;
      if (len > 1) {
        var a = V3.scale(S.mu, -len * 0.55), b = V3.scale(S.mu, len);
        var travel = (t * 0.6) % 1;
        arrow3(L, a, b, 0.75, [0.86, 0.88, 0.92], 0.04, 1.6);
        L.sphere(V3.lerp(a, b, travel), 1.0, mixc(T.neonA, T.neonB, travel), 0.55, 0.6);
      }
      var tsLen = V3.len(d.ts) * grow;
      if (tsLen > 1) arrow3(L, [0, 0, 0], V3.scale(V3.norm(d.ts), tsLen), 0.32, EL.M, 0.35, 1.2);
      S.grow = grow;
      return { R: mul3(rotX(0.32), rotY(t / 16 * Math.PI * 2)), dist: 80, fov: 0.6, target: [0, 0, 0], depth: 24, rim: [0.56, 1.0, 1.1] };
    },
    overlay: function (S, t, ctx, w, h, T, P) {
      if (S.grow < 0.5) return;
      var a = smooth(win(t, 1.6, 2.4));
      var tip = P(V3.scale(S.mu, 30 * S.grow));
      ctx.save(); ctx.globalAlpha = a;
      label(ctx, 'μ', tip[0] + 9, tip[1] - 6, { size: 15, weight: 700, color: css(T.ink) });
      ctx.restore();
      tag(ctx, T, 'θ(μ, TS) = ' + Math.round(S.ang) + '°', 16, h - 16, { color: T.ink, alpha: a });
      tag(ctx, T, 'Asp/Glu', w - 16, h - 32, { align: 'right', color: ACID, alpha: 0.95 });
      tag(ctx, T, 'Lys/Arg', w - 16, h - 16, { align: 'right', color: BASE, alpha: 0.95 });
    }
  };

  /* 3D clustering on PC1-PC3: the frames of the chignolin trajectory appear,
     then each cluster lights up in turn with its representative frames. */
  var CLUSTER = ['#9aa3ae', '#5CCBFF', '#FF2FA8', '#9B8CFF', '#FFB454', '#44E0B4', '#FF6F6F'].map(hex);
  SCENES['pca-clustering'] = {
    file: 'pca-clustering', period: 15, still: 5.5,
    init: function (d) {
      var r = rand(17), pts = [];
      var total = 0;
      d.clusters.forEach(function (c) { total += c.length; });
      d.clusters.forEach(function (c, k) {
        c.forEach(function (p) { pts.push({ p: V3.scale(p, 13), k: k, delay: r() }); });
      });
      var frac = d.clusters.map(function (c) { return c.length / total; });
      return { d: d, pts: pts, frac: frac };
    },
    frame: function (S, t, L) {
      var grow = win(t, 0.2, 3.2);
      var nk = S.d.clusters.length - 1;
      var phase = t < 3.6 ? -1 : Math.floor((t - 3.6) / ((15 - 3.6) / nk)) + 1;
      S.focus = Math.min(phase, nk);
      S.pts.forEach(function (q) {
        var a = smooth((grow - q.delay * 0.7) / 0.3);
        if (a <= 0) return;
        var on = S.focus === q.k;
        var c = q.k === 0 ? CLUSTER[0] : CLUSTER[q.k];
        var r = (q.k === 0 ? 0.16 : 0.26) * a * (on ? 1.2 : 1);
        var g = on ? 0.45 : (S.focus > 0 ? 0.0 : 0.12);
        if (S.focus > 0 && !on) c = mixc(c, [0.55, 0.58, 0.63], 0.55);
        L.sphere(V3.scale(q.p, 0.6 + 0.4 * a), r, c, g, on ? 0.9 : 0.5, true);
      });
      S.d.reps.forEach(function (p, k) {
        var on = S.focus === k + 1, a = smooth(win(t, 3.0, 3.6));
        if (a <= 0) return;
        L.sphere(V3.scale(p, 13), (on ? 0.75 : 0.5) * a, CLUSTER[k + 1], on ? 0.6 : 0.2, 1.4);
      });
      // axes
      var ax = 17, rr = 0.07, gc = [0.75, 0.78, 0.83];
      [[ax, 0, 0], [0, ax, 0], [0, 0, ax]].forEach(function (e) {
        L.cyl(V3.scale(e, -1), e, rr, rr, gc, 0, 0.5);
        L.cyl(e, V3.scale(e, 1.07), 0.32, 0.001, gc, 0, 0.5);
      });
      return { R: mul3(rotX(0.42), rotY(-0.7 + t / 15 * Math.PI * 2 * 0.5)), dist: 78, fov: 0.6, target: [0, 0, 0], shift: [0, 0.04], depth: 24, rim: [0.6, 1.0, 1.1], fog: 0.8 };
    },
    overlay: function (S, t, ctx, w, h, T, P) {
      var ax = 17;
      [['PC1', [ax * 1.15, 0, 0]], ['PC2', [0, ax * 1.13, 0]], ['PC3', [0, 0, ax * 1.15]]].forEach(function (a) {
        var p = P(a[1]);
        tag(ctx, T, a[0], p[0], p[1] + 4, { align: 'center', alpha: 0.8, size: 9.5 });
      });
      if (S.focus > 0) {
        var k = S.focus, c = CLUSTER[k];
        tag(ctx, T, 'CLUSTER ' + (k - 1) + '  ·  ' + Math.round(S.frac[k] * 100) + '% OF FRAMES', 16, h - 16, { color: T.light ? mixc(c, [0, 0, 0], 0.35) : c });
      } else {
        tag(ctx, T, 'DBSCAN + GMM  ·  ' + S.pts.length + ' FRAMES', 16, h - 16, { alpha: 0.85 });
      }
    }
  };

  /* Dihedral refit: the QM scan of 1,3-propanediol turns the torsion while
     the GAFF2 profile morphs into the refitted one over the QM points. */
  SCENES.dihedral = {
    file: 'dihedral', period: 12, still: 7.6,
    init: function (d) {
      var order = d.angles.map(function (a, i) { return [a, i]; }).sort(function (a, b) { return a[0] - b[0]; });
      // sense of rotation of the moving group when the dihedral increases
      var tor = d.torsion, f0 = d.frames[order[0][1]], f1 = d.frames[order[1][1]];
      var u = V3.norm(V3.sub(f0[tor[2]], f0[tor[1]]));
      var perp = function (f) { var v = V3.sub(f[tor[3]], f[tor[2]]); return V3.sub(v, V3.scale(u, V3.dot(v, u))); };
      var sense = V3.dot(V3.cross(perp(f0), perp(f1)), u) >= 0 ? 1 : -1;
      return { d: d, order: order, sense: sense };
    },
    angle: function (t) {
      if (t < 3.4) return -176.5;
      return -176.5 + 353 * ease(win(t, 3.4, 11.2));
    },
    geom: function (S, ang) {
      var o = S.order, n = o.length;
      var i = 0;
      while (i < n - 1 && o[i + 1][0] <= ang) i++;
      var j = Math.min(i + 1, n - 1), f = j === i ? 0 : clamp((ang - o[i][0]) / (o[j][0] - o[i][0]), 0, 1);
      var A = S.d.frames[o[i][1]], B = S.d.frames[o[j][1]];
      return A.map(function (p, k) { return V3.lerp(p, B[k], f); });
    },
    frame: function (S, t, L) {
      var ang = this.angle(t);
      var xyz = this.geom(S, ang), tor = S.d.torsion;
      S.ang = ang;
      var on = {}; tor.forEach(function (i) { on[i] = 1; });
      drawMol(L, xyz, S.d.el, S.d.bonds, { scale: 1.25, bondScale: 1.25, glow: function (i) { return on[i] ? 0.05 : 0; }, rim: 1.2 });
      // the rotatable bond as a glowing axis
      var a = xyz[tor[1]], b = xyz[tor[2]], u = V3.norm(V3.sub(b, a));
      L.cyl(V3.sub(a, V3.scale(u, 0.9)), V3.add(b, V3.scale(u, 0.9)), 0.06, 0.06, [1, 1, 1], 0.9, 0);
      S.axis = [a, b];
      return { R: mul3(rotX(0.25), rotY(-0.5 + 0.25 * Math.sin(t * 0.4))), dist: 17.5, fov: 0.6, target: [0, 0, 0], shift: [-0.45, 0.04], depth: 6, rim: [0.56, 1.0, 1.1] };
    },
    overlay: function (S, t, ctx, w, h, T, P) {
      var d = S.d, x0 = w * 0.55, x1 = w - 18, y0 = h * 0.2, y1 = h * 0.76, emax = 6;
      function X(a) { return x0 + (x1 - x0) * (a + 180) / 360; }
      function Y(e) { return y1 - (y1 - y0) * e / emax; }
      hair(ctx, T, x0, y1 + 6, x1, y1 + 6, 0.55);
      [-180, 0, 180].forEach(function (a) { tag(ctx, T, String(a).replace('-', '−'), X(a), y1 + 20, { align: 'center', size: 9.5, alpha: 0.75 }); });
      var appear = win(t, 0.2, 1.6), morph = ease(win(t, 1.8, 3.2));
      // QM points
      d.qm.forEach(function (p, i) {
        if (i / d.qm.length > appear) return;
        ctx.fillStyle = css(T.ink, 0.85);
        ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), 1.6, 0, Math.PI * 2); ctx.fill();
      });
      // GAFF2 -> refit
      var pts = d.mm.map(function (p, i) { var e = p[1] + (d.fit[i][1] - p[1]) * morph; return [X(p[0]), Y(e)]; });
      if (morph < 1) {
        ctx.save(); ctx.globalAlpha = 1 - morph; ctx.strokeStyle = css(T.ink3, 0.9); ctx.setLineDash([3, 3]); ctx.lineWidth = 1.2;
        ctx.stroke(curvePath(d.mm.map(function (p) { return [X(p[0]), Y(p[1])]; }))); ctx.restore();
      }
      neon(ctx, T, curvePath(pts), x0, x1, 1.6, appear);
      if (t >= 3.4) {
        var a = S.ang, e = 0;
        for (var i = 0; i < d.fit.length - 1; i++) if (d.fit[i][0] <= a && d.fit[i + 1][0] >= a) {
          var f = (a - d.fit[i][0]) / (d.fit[i + 1][0] - d.fit[i][0]); e = d.fit[i][1] + (d.fit[i + 1][1] - d.fit[i][1]) * f;
        }
        hair(ctx, T, X(a), y0 - 4, X(a), y1 + 6, 0.5);
        glowDot(ctx, T, X(a), Y(e), 3.2, neonAt(T, (a + 180) / 360), 1);
        tag(ctx, T, Math.round(a).toString().replace('-', '−') + '°', X(a), y0 - 9, { align: 'center', color: T.ink });
      }
      tag(ctx, T, morph < 0.5 ? 'GAFF2 vs QM' : 'REFIT vs QM', x0, 22, { alpha: 0.85 });
      // rotation arc around the bond
      if (S.axis) {
        var A = S.axis[0], B = S.axis[1], u = V3.norm(V3.sub(B, A));
        var e1 = V3.norm(V3.cross(u, Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), e2 = V3.cross(u, e1);
        var c3 = V3.lerp(A, B, 0.62), rad = 1.0, sense = S.sense, spin = t * 1.5 * sense;
        var pts = [];
        for (var q = 0; q <= 40; q++) {
          var th = spin + sense * q / 40 * Math.PI * 1.6;
          pts.push(P(V3.add(c3, V3.add(V3.scale(e1, rad * Math.cos(th)), V3.scale(e2, rad * Math.sin(th))))));
        }
        var xs = pts.map(function (p) { return p[0]; });
        neon(ctx, T, linePath(pts), Math.min.apply(null, xs), Math.max.apply(null, xs), 1.2, 0.95);
        // arrowhead along the direction of rotation
        var tip = pts[pts.length - 1], prev = pts[pts.length - 4];
        var dx = tip[0] - prev[0], dy = tip[1] - prev[1], dl = Math.sqrt(dx * dx + dy * dy) || 1;
        dx /= dl; dy /= dl;
        ctx.save();
        ctx.fillStyle = css(T.neonB, 0.95);
        ctx.beginPath();
        ctx.moveTo(tip[0] + dx * 6, tip[1] + dy * 6);
        ctx.lineTo(tip[0] - dy * 4, tip[1] + dx * 4);
        ctx.lineTo(tip[0] + dy * 4, tip[1] - dx * 4);
        ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }
  };

  /* SciAscent: the corners of the logo are the nodes of a graph. A light
     climbs the route to the flask, the logo opens into the project map of
     the app (mountains are projects, bubbles what belongs to them), a light
     visits each project, and the nodes return to close the logo again. The
     last frame joins the first one. Positions are in a 160 x 100 frame. */
  var SCI = {
    ridge: 'M27.32 57.8L39.6 66L44.8 58.4L50 66.2L55.2 58.4L60.4 66L72.68 57.8L77.36 65.6L87.3 50.34Q88.5 48.5 89.59 50.26L105.55 76Q108.65 81 102.65 81H19.4Q13.4 81 16.4 76Z',
    cap: 'M43.6 13.5H56.4a2.6 2.6 0 0 1 0 5.2H56V30L69.2 52L60.4 60.2L55.2 52.6L50 60.4L44.8 52.6L39.6 60.2L30.8 52L44 30V18.7H43.6a2.6 2.6 0 0 1 0-5.2Z',
    route: 'M55.91 81.8C57.14 81.39 58.63 80.94 59.61 80.58C60.27 80.34 60.73 80.15 61.26 79.92C61.76 79.7 62.33 79.42 62.71 79.21C62.97 79.07 63.15 78.96 63.36 78.82C63.57 78.68 63.77 78.54 63.96 78.38C64.15 78.23 64.34 78.07 64.51 77.89C64.69 77.71 64.85 77.51 65 77.3C65.15 77.08 65.29 76.85 65.39 76.6C65.5 76.35 65.58 76.07 65.62 75.79C65.66 75.51 65.67 75.2 65.64 74.92C65.61 74.64 65.54 74.36 65.44 74.09C65.34 73.82 65.2 73.54 65.04 73.3C64.88 73.06 64.68 72.83 64.47 72.63C64.27 72.44 64.06 72.29 63.84 72.14C63.62 71.99 63.39 71.86 63.16 71.74C62.93 71.62 62.74 71.53 62.45 71.42C62.03 71.26 61.42 71.07 60.89 70.93C60.34 70.78 59.77 70.67 59.19 70.56C58.6 70.45 58.18 70.39 57.37 70.28C55.73 70.07 51.5 69.69 49.92 69.5C49.19 69.41 48.87 69.38 48.31 69.29C47.69 69.19 46.8 69.01 46.37 68.9C46.16 68.85 46.06 68.82 45.9 68.76C45.73 68.7 45.55 68.61 45.37 68.53C45.44 68.45 45.51 68.36 45.59 68.28C45.68 68.19 45.75 68.14 45.9 68.02C46.29 67.73 47.46 67.01 48.01 66.59C48.4 66.29 48.68 66.05 48.95 65.78C49.18 65.55 49.38 65.29 49.54 65.09C49.65 64.94 49.72 64.86 49.82 64.7C49.97 64.47 50.18 64.07 50.3 63.82C50.39 63.64 50.43 63.53 50.5 63.33C50.6 63.04 50.75 62.55 50.82 62.24C50.87 62.01 50.9 61.88 50.93 61.64C50.98 61.29 51.03 60.69 51.05 60.32C51.06 60.05 51.05 59.86 51.05 59.63L48.95 59.57C48.92 59.97 48.91 60.39 48.86 60.76C48.81 61.1 48.75 61.42 48.67 61.72C48.6 62 48.52 62.24 48.4 62.5C48.27 62.8 48.06 63.15 47.89 63.4C47.76 63.59 47.65 63.71 47.5 63.87C47.31 64.06 47.07 64.28 46.83 64.46C46.59 64.64 46.37 64.78 46.08 64.96C45.69 65.2 45.1 65.5 44.7 65.76C44.38 65.97 44.1 66.16 43.86 66.37C43.65 66.55 43.49 66.72 43.33 66.92C43.17 67.13 43.01 67.39 42.9 67.61C42.81 67.79 42.75 67.92 42.71 68.11C42.66 68.33 42.62 68.59 42.64 68.83C42.66 69.09 42.73 69.37 42.83 69.61C42.93 69.84 43.08 70.06 43.24 70.24C43.39 70.42 43.57 70.57 43.75 70.7C43.93 70.83 44.12 70.94 44.31 71.04C44.5 71.14 44.67 71.22 44.91 71.32C45.27 71.46 45.74 71.63 46.26 71.77C46.94 71.95 47.63 72.09 48.64 72.28C50.41 72.61 54.16 73.09 55.97 73.41C57.03 73.6 57.7 73.72 58.5 73.91C59.22 74.09 60.01 74.3 60.55 74.5C60.92 74.64 61.24 74.79 61.47 74.92C61.63 75.01 61.72 75.09 61.84 75.18C61.66 75.3 61.51 75.43 61.3 75.55C61.03 75.7 60.7 75.86 60.36 76.01C59.97 76.18 59.53 76.34 59.07 76.5C58.57 76.67 58.09 76.82 57.48 76.99C56.68 77.22 55.87 77.43 54.66 77.73C52.48 78.27 47.84 79.3 45.45 79.88C43.92 80.25 42.81 80.53 41.69 80.83C40.77 81.07 40.03 81.3 39.2 81.53C39.23 81.62 39.26 81.71 39.29 81.8Z',
    word: 'M143.84 0.7Q138.68 0.7 135 -1.16Q131.31 -3.02 128.76 -6.03L133.92 -11.02Q136.01 -8.58 138.59 -7.31Q141.17 -6.03 144.31 -6.03Q147.84 -6.03 149.64 -7.6Q151.44 -9.16 151.44 -11.72Q151.44 -13.11 150.95 -14.12Q150.45 -15.14 149.24 -15.83Q148.02 -16.53 145.93 -16.88L142.1 -17.46Q138.04 -18.1 135.34 -19.6Q132.65 -21.11 131.31 -23.55Q129.98 -25.98 129.98 -29.23Q129.98 -32.89 131.78 -35.55Q133.58 -38.22 136.85 -39.7Q140.13 -41.18 144.65 -41.18Q149.24 -41.18 152.66 -39.64Q156.08 -38.11 158.52 -35.21L153.3 -30.28Q151.79 -32.13 149.64 -33.29Q147.5 -34.45 144.25 -34.45Q141 -34.45 139.32 -33.21Q137.64 -31.96 137.64 -29.7Q137.64 -28.13 138.22 -27.14Q138.8 -26.16 140.07 -25.61Q141.35 -25.06 143.26 -24.65L147.03 -23.95Q151.15 -23.26 153.82 -21.75Q156.49 -20.24 157.76 -17.89Q159.04 -15.54 159.04 -12.18Q159.04 -8.35 157.27 -5.45Q155.5 -2.55 152.08 -0.93Q148.66 0.7 143.84 0.7ZM177.48 0.7Q170.75 0.7 167.13 -3.6Q163.5 -7.89 163.5 -15.2Q163.5 -22.45 167.13 -26.71Q170.75 -30.97 177.48 -30.97Q182.06 -30.97 185.05 -28.94Q188.04 -26.91 189.37 -23.32L183.28 -20.59Q182.76 -22.5 181.31 -23.75Q179.86 -25 177.48 -25Q174.41 -25 172.84 -23.05Q171.28 -21.11 171.28 -17.86V-12.35Q171.28 -9.22 172.84 -7.25Q174.41 -5.28 177.48 -5.28Q180.09 -5.28 181.57 -6.64Q183.05 -8 183.86 -10.03L189.55 -7.31Q188.1 -3.31 184.99 -1.3Q181.89 0.7 177.48 0.7ZM198.3 -34.68Q196.04 -34.68 195 -35.76Q193.95 -36.83 193.95 -38.4V-39.56Q193.95 -41.18 195 -42.22Q196.04 -43.27 198.3 -43.27Q200.57 -43.27 201.61 -42.22Q202.65 -41.18 202.65 -39.56V-38.4Q202.65 -36.83 201.61 -35.76Q200.57 -34.68 198.3 -34.68ZM194.59 0V-30.28H202.02V0ZM242.09 0H236.99L232.93 -11.95H216.57L212.51 0H207.58L221.74 -40.48H227.94ZM231.71 -16.24 226.61 -30.91 224.87 -35.96H224.58L222.84 -30.91L217.73 -16.24ZM256.65 0.7Q252.53 0.7 249.69 -0.9Q246.85 -2.49 244.82 -5.16L248.13 -7.83Q249.87 -5.68 252.01 -4.47Q254.16 -3.25 257 -3.25Q259.96 -3.25 261.61 -4.52Q263.26 -5.8 263.26 -8.12Q263.26 -9.86 262.13 -11.14Q261 -12.41 258.04 -12.82L255.67 -13.17Q252.94 -13.57 250.74 -14.53Q248.53 -15.49 247.29 -17.26Q246.04 -19.02 246.04 -21.81Q246.04 -26.27 249.08 -28.45Q252.13 -30.62 256.71 -30.62Q259.15 -30.62 261.03 -30.04Q262.92 -29.46 264.42 -28.39Q265.93 -27.32 267.15 -25.81L264.08 -23.03Q263.09 -24.42 261.18 -25.55Q259.26 -26.68 256.36 -26.68Q253.52 -26.68 252.01 -25.43Q250.5 -24.19 250.5 -22.04Q250.5 -19.89 251.98 -18.88Q253.46 -17.86 256.25 -17.4L258.57 -17.05Q263.55 -16.3 265.64 -14.18Q267.73 -12.06 267.73 -8.64Q267.73 -5.74 266.4 -3.65Q265.06 -1.57 262.57 -0.43Q260.07 0.7 256.65 0.7ZM286.35 0.7Q280.03 0.7 276.52 -3.54Q273.01 -7.77 273.01 -14.96Q273.01 -22.16 276.52 -26.39Q280.03 -30.62 286.35 -30.62Q290.81 -30.62 293.54 -28.65Q296.27 -26.68 297.54 -23.61L293.66 -21.63Q292.84 -23.95 290.96 -25.23Q289.07 -26.51 286.35 -26.51Q282.23 -26.51 280.11 -23.98Q278 -21.46 278 -17.52V-12.41Q278 -8.53 280.11 -5.97Q282.23 -3.42 286.35 -3.42Q289.19 -3.42 291.22 -4.76Q293.25 -6.09 294.47 -8.64L297.83 -6.38Q296.38 -3.19 293.51 -1.25Q290.64 0.7 286.35 0.7ZM314.94 0.7Q310.88 0.7 307.87 -1.25Q304.85 -3.19 303.17 -6.7Q301.49 -10.21 301.49 -14.96Q301.49 -19.72 303.17 -23.23Q304.85 -26.74 307.87 -28.68Q310.88 -30.62 314.94 -30.62Q318.94 -30.62 321.84 -28.74Q324.74 -26.85 326.31 -23.55Q327.88 -20.24 327.88 -16.01V-13.8H306.36V-12.41Q306.36 -8.53 308.71 -5.95Q311.06 -3.36 315.23 -3.36Q318.07 -3.36 320.19 -4.7Q322.31 -6.03 323.47 -8.53L326.77 -6.15Q325.32 -3.13 322.25 -1.22Q319.18 0.7 314.94 0.7ZM314.94 -26.74Q312.45 -26.74 310.5 -25.58Q308.56 -24.42 307.46 -22.36Q306.36 -20.3 306.36 -17.69V-17.28H322.89V-17.92Q322.89 -20.59 321.9 -22.56Q320.92 -24.53 319.12 -25.64Q317.32 -26.74 314.94 -26.74ZM339.48 0H334.84V-29.93H339.48V-25.06H339.71Q340.81 -27.61 342.81 -29.12Q344.81 -30.62 348.18 -30.62Q352.82 -30.62 355.51 -27.64Q358.21 -24.65 358.21 -19.2V0H353.57V-18.39Q353.57 -22.39 351.86 -24.42Q350.15 -26.45 346.78 -26.45Q344.93 -26.45 343.25 -25.84Q341.56 -25.23 340.52 -23.95Q339.48 -22.68 339.48 -20.76ZM379.5 0H373.7Q371.32 0 370.04 -1.39Q368.77 -2.78 368.77 -4.93V-25.87H363.84V-29.93H366.62Q368.13 -29.93 368.68 -30.54Q369.23 -31.15 369.23 -32.65V-38.22H373.41V-29.93H379.96V-25.87H373.41V-4.06H379.5Z',
    // middle line of the route, from the foot of the mountains to the flask
    climb: [[48, 81], [55, 79], [61.6, 76.9], [64, 75], [61.5, 72.5], [54.5, 71.2], [47, 70], [43.8, 68.4], [46.4, 65.7], [49.2, 63], [50, 59.6], [50, 48]],
    trail: 'M-.131 1.173L-.047 1.094L0.046 1.028L0.146 0.97L0.374 0.851L0.484 0.78L0.53 0.738L0.567 0.687L0.587 0.625L0.59 0.591L0.577 0.524L0.543 0.458L0.489 0.408L0.424 0.374L0.272 0.334L-.168 0.271L-.225 0.255L-.282 0.227L-.297 0.209L-.301 0.189L-.288 0.142L-.265 0.107L-.184 0.023L-.167 -.011L-.156 -.053L-.155 -.121L-.225 -.119L-.229 -.065L-.243 -.026L-.341 0.069L-.364 0.104L-.382 0.15L-.389 0.214L-.38 0.245L-.343 0.297L-.29 0.332L-.192 0.369L0.209 0.447L0.345 0.485L0.394 0.507L0.424 0.53L0.437 0.55L0.445 0.581L0.444 0.6L0.431 0.625L0.374 0.671L-.047 0.871L-.161 0.941L-.269 1.027Z',
    // kinds of bubble, in the colours of the app: [dark mode, light mode]
    kinds: { log: ['#7C9CFF', '#4A6BE0'], pipe: ['#34E3D3', '#0E9C92'], prot: ['#43F5A0', '#12995A'], idea: ['#B98CFF', '#8550DB'],
             hpc: ['#FF9A4D', '#D9681A'], stock: ['#FFD23F', '#BC8A00'], assay: ['#FF6FCB', '#CF2E94'], paper: ['#5CC8FF', '#1583C4'] },
    // name, place, corner of the logo, then the bubbles: kind, angle, distance, corner of the logo
    hubs: [
      ['Cutinase QM/MM', 31, 32, [27.3, 57.8], [['log', 206, 17, [15, 79.5]], ['log', 238, 17, [30.8, 52]], ['log', 270, 17, [44, 30]], ['idea', 302, 17, [43.6, 13.5]], ['pipe', 334, 17, [44, 19]], ['hpc', 175, 17, [22, 67]]]],
      ['Esterase kinetics', 129, 32, [88.5, 49.5], [['assay', 206, 17, [69.2, 52]], ['prot', 238, 17, [56, 30]], ['log', 270, 17, [56.4, 13.5]], ['log', 304, 17, [56, 19]], ['idea', 334, 17, [98, 64]], ['stock', 5, 17, [107, 79.5]]]],
      ['Lipase MD', 40, 70, [44.8, 58.4], [['pipe', 172, 16, [39.6, 66]], ['log', 208, 15, [39.6, 60.2]], ['paper', 6, 16, [50, 66.2]]]],
      ['PET models', 120, 70, [72.7, 57.8], [['paper', 174, 16, [55.2, 58.4]], ['hpc', 334, 15, [77.4, 65.6]], ['log', 8, 16, [60.4, 60.2]]]]
    ],
    // what ties projects together: [hub, bubble] to [hub, bubble]
    ties: [[0, 5, 2, 0, -0.16], [1, 5, 3, 2, 0.16], [2, 2, 3, 0, 0.22]],
    // corners of the logo in drawing order, for the outline that opens
    rings: [[[27.3, 57.8], [39.6, 66], [44.8, 58.4], [50, 66.2], [55.2, 58.4], [60.4, 66], [72.7, 57.8], [77.4, 65.6], [88.5, 49.5], [98, 64], [107, 79.5], [15, 79.5], [22, 67]],
            [[43.6, 13.5], [56.4, 13.5], [56, 19], [56, 30], [69.2, 52], [60.4, 60.2], [55.2, 52.6], [50, 60.4], [44.8, 52.6], [39.6, 60.2], [30.8, 52], [44, 30], [44, 19]]]
  };
  SCENES.sciascent = {
    file: null, period: 16, still: 7.55,
    OPEN: 2.6, CLOSE: 12.2,
    init: function () {
      var P = {}, nodes = [], hubs = [];
      ['ridge', 'cap', 'route', 'word', 'trail'].forEach(function (k) { P[k] = new Path2D(SCI[k]); });
      SCI.hubs.forEach(function (H, k) {
        var hub = { hub: true, k: k, name: H[0], x: H[1], y: H[2], at: H[3], r: 6.6, lag: k * 0.12, items: [] };
        nodes.push(hub); hubs.push(hub);
        H[4].forEach(function (b, i) {
          var a = b[1] * Math.PI / 180;
          var n = { k: k, i: i, kind: b[0], x: hub.x + Math.cos(a) * b[2], y: hub.y + Math.sin(a) * b[2], at: b[3], r: 2.75, lag: 0.25 + k * 0.1 + i * 0.07 };
          nodes.push(n); hub.items.push(n);
        });
      });
      return { P: P, nodes: nodes, hubs: hubs };
    },
    frame: function () { return null; },
    // 0: closed logo, 1: open map, with a little overshoot when it opens
    open: function (t, lag) {
      if (t < this.CLOSE - 0.5) {
        var v = win(t, this.OPEN + lag, this.OPEN + lag + 1.5);
        return 1 - Math.pow(1 - v, 3) * Math.cos(v * 4.2);
      }
      return 1 - ease(win(t, this.CLOSE + lag * 0.7, this.CLOSE + lag * 0.7 + 1.4));
    },
    overlay: function (S, t, ctx, w, h, T) {
      var self = this, TAU = Math.PI * 2, per = this.period;
      var u = Math.min(w / 160, h / 100), ox = w / 2 - 80 * u, oy = h / 2 - 50 * u;
      var X = function (x) { return ox + x * u; }, Y = function (y) { return oy + y * u; };
      var tint = function (n) { return hex(SCI.kinds[n.kind][T.light ? 1 : 0]); };
      var g = this.open(t, t < 8 ? 0.15 : 0.95), map = clamp(g, 0, 1);

      // the logo: large and centred when closed, the middle of the map when open
      var mw = 74 + (31 - 74) * g, ms = mw / 96.9 * u, mx = X(80), my = Y(42 + (47 - 42) * g);
      var LX = function (x) { return mx + (x - 61) * ms; }, LY = function (y) { return my + (y - 47.2) * ms; };

      // where every node is now
      S.nodes.forEach(function (n, i) {
        var f = self.open(t, n.lag), wob = clamp(f, 0, 1);
        n.f = f;
        n.px = LX(n.at[0]) + (X(n.x) - LX(n.at[0])) * f + wob * u * 0.7 * Math.sin(TAU * (2 * t / per) + i * 1.9);
        n.py = LY(n.at[1]) + (Y(n.y) - LY(n.at[1])) * f + wob * u * 0.7 * Math.cos(TAU * (3 * t / per) + i * 2.7);
      });

      // which project the light is visiting
      var t0 = 5.0, each = 1.75, k = Math.floor((t - t0) / each), q = (t - t0) / each - k, on = k >= 0 && k < 4 ? k : -1;
      var amt = on < 0 ? 0 : smooth(q / 0.16) * (1 - smooth((q - 0.86) / 0.14));
      var dimOf = function (n) { return n.k === on ? 1 : 1 - 0.45 * amt; };

      ridges(ctx, T, w, h, u, map);

      // links appear once both ends are nearly in place
      var tied = function (a, b) { return smooth((Math.min(a.f, b.f) - 0.55) / 0.4); };
      ctx.save(); ctx.lineCap = 'round';
      SCI.ties.forEach(function (e) {
        var a = S.hubs[e[0]].items[e[1]], b = S.hubs[e[2]].items[e[3]];
        var cx = (a.px + b.px) / 2 - (b.py - a.py) * e[4], cy = (a.py + b.py) / 2 + (b.px - a.px) * e[4];
        ctx.strokeStyle = css(T.ink2, 0.75 * tied(a, b)); ctx.lineWidth = 1; ctx.setLineDash([2, 4]);
        ctx.lineDashOffset = -t * 6;
        ctx.beginPath(); ctx.moveTo(a.px, a.py); ctx.quadraticCurveTo(cx, cy, b.px, b.py); ctx.stroke();
      });
      ctx.setLineDash([]);
      S.hubs.forEach(function (H) {
        var a = smooth((H.f - 0.55) / 0.4), lit = H.k === on ? amt : 0;
        if (a > 0.01) {
          var p = linePath([[mx, my], [H.px, H.py]]);
          neon(ctx, T, p, 0, w, 1.1, a * (0.5 + 0.5 * lit) * dimOf(H));
        }
        H.items.forEach(function (n) {
          var v = tied(H, n); if (v < 0.01) return;
          ctx.strokeStyle = css(tint(n), v * (T.light ? 0.6 : 0.5) * dimOf(n)); ctx.lineWidth = 1.1;
          ctx.beginPath(); ctx.moveTo(H.px, H.py); ctx.lineTo(n.px, n.py); ctx.stroke();
          if (lit) {                              // the light runs outwards along the link
            var s = ease(win(q, 0.24 + n.i * 0.035, 0.46 + n.i * 0.035));
            if (s > 0) {
              var ex = H.px + (n.px - H.px) * s, ey = H.py + (n.py - H.py) * s;
              ctx.strokeStyle = css(tint(n), lit); ctx.lineWidth = 1.9;
              ctx.beginPath(); ctx.moveTo(H.px, H.py); ctx.lineTo(ex, ey); ctx.stroke();
              if (s < 1) glowDot(ctx, T, ex, ey, 1.7, tint(n), lit);
            }
          }
        });
        if (lit) {
          var c = ease(win(q, 0.02, 0.24));
          if (c > 0 && c < 1) glowDot(ctx, T, mx + (H.px - mx) * c, my + (H.py - my) * c, 2.2, neonAt(T, H.px / w), 1);
        }
      });
      ctx.restore();

      // the outline of the logo follows its corners while they leave
      var trace = 1 - smooth(map / (t < 8 ? 0.5 : 0.12)), start = smooth(win(t, this.OPEN - 0.5, this.OPEN)) * (1 - smooth(win(t, per - 1.3, per - 0.5)));
      if (trace * start > 0.01) SCI.rings.forEach(function (R) {
        var pts = R.map(function (c) {
          var n = S.nodes.filter(function (m) { return m.at[0] === c[0] && m.at[1] === c[1]; })[0];
          return n ? [n.px, n.py] : [LX(c[0]), LY(c[1])];
        });
        var p = linePath(pts); p.closePath();
        neon(ctx, T, p, LX(13), LX(108), 1.2, trace * start);
      });

      // the light climbs the route
      var up = smooth(win(t, 0.35, 2.0)), fire = smooth(win(t, 1.85, 2.3)) * (1 - smooth(win(t, 2.6, 3.4)));
      sciMark(ctx, T, S.P, LX, LY, ms, map, fire);
      if (up > 0 && up < 1) {
        for (var j = 7; j >= 0; j--) {
          var z = up - j * 0.022; if (z <= 0) continue;
          var c = along(SCI.climb, z);
          glowDot(ctx, T, LX(c[0]), LY(c[1]), (j ? 1.5 : 2.5) * (1 - j * 0.08) * ms / 1.75, T.neonB, j ? 0.35 - j * 0.03 : 1);
        }
      }

      // the name of the app, under the closed logo
      var name = 1 - smooth(win(t, this.OPEN - 0.5, this.OPEN)) * (1 - smooth(win(t, per - 1.5, per - 0.6)));
      if (name > 0.01) {
        var ws = 62 * u / 251.3;
        ctx.save(); ctx.globalAlpha = name; ctx.translate(X(80) - 31 * u, Y(83.5)); ctx.scale(ws, ws); ctx.translate(-128.7, 0);
        ctx.fillStyle = T.light ? '#161B33' : '#F4F6FF'; ctx.fill(S.P.word); ctx.restore();
      }

      // nodes: sparks on the logo, bubbles and mountains on the map
      var spark = smooth(win(t, this.OPEN - 0.6, this.OPEN)) * (1 - smooth(win(t, per - 1.0, per - 0.4)));
      S.nodes.forEach(function (n) {
        if (n.hub) return;
        var f = clamp(n.f, 0, 1), lit = n.k === on ? amt * smooth(win(q, 0.44 + n.i * 0.035, 0.52 + n.i * 0.035)) : 0;
        var r = (0.75 + (n.r - 0.75) * smooth(f)) * u * (1 + 0.2 * lit), a = spark * dimOf(n), c = tint(n);
        if (a < 0.01) return;
        bubble(ctx, T, n.px, n.py, r, c, a, n.kind, smooth((f - 0.5) / 0.4), lit);
      });
      S.hubs.forEach(function (H) {
        var f = clamp(H.f, 0, 1), lit = H.k === on ? amt : 0, r = (0.9 + (H.r - 0.9) * smooth(f)) * u * (1 + 0.08 * lit);
        if (spark < 0.01) return;
        var arrive = H.k === on ? win(q, 0.2, 0.6) : 0;
        if (arrive > 0 && arrive < 1) {
          ctx.save(); ctx.globalAlpha = 0.7 * (1 - arrive); ctx.strokeStyle = css(neonAt(T, H.px / w)); ctx.lineWidth = 2.2 * (1 - arrive) + 0.4;
          ctx.beginPath(); ctx.arc(H.px, H.py, r + 3 + 9 * u * (1 - Math.pow(1 - arrive, 3)), 0, TAU); ctx.stroke(); ctx.restore();
        }
        mountain(ctx, T, S.P, H.px, H.py, r, spark * dimOf(H), w, smooth((f - 0.3) / 0.5));
        var a = smooth((f - 0.8) / 0.2) * (H.k === on ? 1 : 1 - 0.35 * amt);
        if (a > 0.01) {
          var size = clamp(4.3 * u, 9, 14);
          ctx.save(); ctx.globalAlpha = a; ctx.lineJoin = 'round';
          font(ctx, size, 650); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
          ctx.strokeStyle = T.light ? 'rgba(247,249,251,0.95)' : 'rgba(8,10,16,0.95)'; ctx.lineWidth = 4;
          ctx.strokeText(H.name, H.px, H.py + r + size * 1.15);
          ctx.fillStyle = css(T.ink); ctx.fillText(H.name, H.px, H.py + r + size * 1.15); ctx.restore();
        }
      });
      var cap = smooth(win(map, 0.7, 1));
      if (cap > 0.01 && w > 330) tag(ctx, T, 'PROJECT MAP', 16, h - 14, { color: T.ink, alpha: cap });
      tag(ctx, T, 'ANDROID  ·  iOS  ·  WINDOWS  ·  macOS', w - 16, h - 14, { align: 'right', alpha: 0.8 * cap });
    }
  };
  // point at fraction f of a smooth line through pts (Catmull-Rom)
  function along(pts, f) {
    var n = pts.length - 1, s = clamp(f, 0, 1) * n, i = Math.min(n - 1, Math.floor(s)), v = s - i;
    var a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(n, i + 2)];
    return [0, 1].map(function (k) {
      return 0.5 * (2 * b[k] + (c[k] - a[k]) * v + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * v * v + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * v * v * v);
    });
  }
  function brand(ctx, x0, y0, x1, y1) {
    var g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, '#2EF2FF'); g.addColorStop(0.48, '#5B7CFF'); g.addColorStop(1, '#B44DFF');
    return g;
  }
  // far ridges in thin neon lines, as behind the map of the app
  function ridges(ctx, T, w, h, u, a) {
    if (a < 0.01) return;
    [[[0, 74], [22, 60], [40, 72], [62, 55], [84, 71], [104, 58], [126, 73], [146, 61], [160, 70]],
     [[0, 90], [18, 80], [36, 91], [58, 76], [80, 90], [102, 79], [122, 91], [144, 78], [160, 88]]].forEach(function (R, i) {
      var pts = R.map(function (p) { return [p[0] / 160 * w, h / 2 + (p[1] - 50) * u]; });
      var fill = linePath(pts.concat([[w, h], [0, h]])); fill.closePath();
      var g = ctx.createLinearGradient(0, h * 0.55, 0, h);
      g.addColorStop(0, css(mixc(T.neonA, T.neonB, 0.45), (T.light ? 0.07 : 0.09) * a)); g.addColorStop(1, css(T.neonA, 0));
      ctx.fillStyle = g; ctx.fill(fill);
      neon(ctx, T, linePath(pts), 0, w, 0.8, (i ? 0.26 : 0.18) * a);
    });
  }
  function sciMark(ctx, T, P, LX, LY, s, map, fire) {
    var ink = T.light ? '#161B33' : '#F4F6FF', x = LX(61), y = LY(47.2);
    ctx.save();
    // light behind the flask, and darkness behind the whole mark so links end at its edge
    var g = ctx.createRadialGradient(x, y, 0, x, y, 62 * s), glow = T.light ? 0.16 : 0.24;
    g.addColorStop(0, css(mixc(T.neonA, T.neonB, 0.3), glow + 0.25 * fire)); g.addColorStop(1, css(T.neonA, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 62 * s, 0, Math.PI * 2); ctx.fill();
    ctx.translate(LX(0), LY(0)); ctx.scale(s, s);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = T.light ? 'rgba(247,249,251,' + 0.9 * map + ')' : 'rgba(8,10,16,' + 0.9 * map + ')'; ctx.lineWidth = 9;
    ctx.stroke(P.cap); ctx.stroke(P.ridge);
    ctx.lineWidth = 1.6;
    ctx.fillStyle = ctx.strokeStyle = brand(ctx, 13, 58, 106, 76); ctx.fill(P.ridge); ctx.stroke(P.ridge);
    neon(ctx, T, P.ridge, 13, 108, 0.9 / s, 0.55);
    ctx.fillStyle = ctx.strokeStyle = ink; ctx.fill(P.cap); ctx.stroke(P.cap);
    neon(ctx, T, P.cap, 30, 70, 0.9 / s, 0.45 + 0.55 * fire);
    ctx.fillStyle = ink; ctx.fill(P.route);
    ctx.restore();
  }
  // a project: the mountain medallion of the app
  function mountain(ctx, T, P, x, y, r, a, w, detail) {
    var poly = function (q) { ctx.beginPath(); q.forEach(function (p, i) { ctx[i ? 'lineTo' : 'moveTo'](x + p[0] * r, y + p[1] * r); }); ctx.closePath(); };
    var c = neonAt(T, x / w), g = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 2);
    ctx.save(); ctx.globalAlpha = a;
    g.addColorStop(0, css(c, T.light ? 0.3 : 0.5)); g.addColorStop(1, css(c, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 2, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;                          // the disc stays opaque, so links do not show through
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = T.light ? '#ffffff' : '#0b0e14'; ctx.fill();
    ctx.save(); ctx.clip(); ctx.globalAlpha = a * detail;
    poly([[-1.1, 0.62], [-0.16, -0.46], [0.24, 0.06], [0.46, -0.14], [1.1, 0.62], [1.1, 1.1], [-1.1, 1.1]]);
    ctx.fillStyle = brand(ctx, x - r, y, x + r, y + r * 0.5); ctx.fill();
    ctx.fillStyle = T.light ? '#161B33' : '#F4F6FF';
    poly([[-0.16, -0.46], [-0.45, -0.13], [-0.3, -0.02], [-0.2, -0.16], [-0.08, 0.02], [0.02, -0.12], [0.13, -0.08]]); ctx.fill();
    ctx.translate(x, y); ctx.scale(r, r); ctx.fill(P.trail);
    ctx.restore();
    var ring = new Path2D(); ring.arc(x, y, r, 0, Math.PI * 2);
    neon(ctx, T, ring, 0, w, 1.2, a);
    ctx.restore();
  }
  // something that belongs to a project, with a small sign for its kind
  function bubble(ctx, T, x, y, r, c, a, kind, sign, lit) {
    ctx.save(); ctx.globalAlpha = a;
    var R = r * (2.3 + 0.8 * lit), g = ctx.createRadialGradient(x, y, r * 0.5, x, y, R);
    g.addColorStop(0, css(c, T.light ? 0.35 : 0.6)); g.addColorStop(1, css(c, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1; ctx.fillStyle = css(mixc(T.light ? [0.95, 0.96, 0.98] : [0.05, 0.06, 0.09], c, a));
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    if (sign > 0.01) {
      ctx.globalAlpha = a * sign; ctx.translate(x, y); ctx.scale(r, r);
      ctx.strokeStyle = ctx.fillStyle = T.light ? '#ffffff' : '#0a0d14'; ctx.lineWidth = 0.17; ctx.lineCap = ctx.lineJoin = 'round';
      ctx.stroke(SIGNS[kind] = SIGNS[kind] || new Path2D(SIGN[kind]));
    }
    ctx.restore();
  }
  var SIGNS = {}, SIGN = {
    log: 'M-.4 -.45H.4V.45H-.4ZM-.15 -.15H.18M-.15 .13H.18',
    pipe: 'M-.45 0H-.05M-.05 0C.1 0 .05 -.32 .42 -.32M-.05 0C.1 0 .05 .32 .42 .32',
    prot: 'M-.4 .02L-.1 .32L.42 -.3',
    idea: 'M-.16 .2C-.16 .08 -.34 0 -.34 -.2A.34 .34 0 0 1 .34 -.2C.34 0 .16 .08 .16 .2ZM-.12 .45H.12',
    hpc: 'M-.42 -.38H.42V-.06H-.42ZM-.42 .1H.42V.42H-.42Z',
    stock: 'M-.4 -.4H.4V.4H-.4ZM0 -.4V.4M-.4 0H.4',
    assay: 'M-.42 -.45V.42H.45M-.32 .28C-.15 -.2 .05 -.28 .4 -.3',
    paper: 'M-.33 -.46H.12L.34 -.24V.46H-.33ZM-.12 .06H.14'
  };

  /* Preparing a QM/MM system (amylase): a selection sphere grows from the
     substrate, the residues it reaches appear as sticks, then the QM region
     (65 atoms) lights up with its link atoms. */
  SCENES['qmmm-prep'] = {
    file: 'qmmm-prep', period: 12, still: 8.2,
    init: function (d) {
      var C = cartoon(d.segs, { nsub: 4 });
      var dim = mixc(CARTOON, [0.45, 0.48, 0.55], 0.35);
      paintCartoon(C, function () { return [dim[0], dim[1], dim[2], 0, 0.55]; });
      // link atoms: QM atoms bonded to fewer neighbours than a full valence, on protein residues (the CB of Asp/Glu)
      var links = [];
      d.qm.xyz.forEach(function (p, i) { if (d.qm.el[i] === 'C' && i < 20 && [0, 7, 14].indexOf(i) >= 0) links.push(i); });
      return { d: d, C: C, mesh: null, links: links };
    },
    radius: function (t) { return 9.5 * ease(win(t, 0.6, 4.2)); },
    frame: function (S, t, L, T, R) {
      var d = S.d;
      if (!S.mesh) S.mesh = R.mesh(S.C);
      L.mesh(S.mesh);
      var r = this.radius(t), out = 1 - smooth(win(t, 11.2, 12));
      S.r = r * out;
      var qmOn = smooth(win(t, 4.6, 5.6)) * out;
      // substrate: always there, dimmed where the QM region takes over
      drawMol(L, d.lig.xyz, d.lig.el, d.lig.bonds, { scale: 1.1, rim: 1.2 });
      // residues reached by the selection
      d.side.forEach(function (s) {
        var a = smooth((S.r - s.d) / 1.2);
        if (a <= 0) return;
        drawMol(L, s.xyz, s.el, s.bonds, { licorice: true, scale: a, rim: 1.1 });
      });
      if (qmOn > 0) {
        drawMol(L, d.qm.xyz, d.qm.el, d.qm.bonds, {
          scale: 1.3 * qmOn, rim: 1.6,
          glow: function () { return 0.05 + 0.04 * Math.sin(t * 4); },
          color: function (i, e) { return e === 'C' ? mixc(EL.C, T.neonB, 0.35) : elColor(e); }
        });
        S.links.forEach(function (i) { L.sphere(d.qm.xyz[i], 0.42 * qmOn, [1, 1, 1], 0.9, 0.5); });
      }
      S.qmOn = qmOn;
      var orbit = 0.22 * Math.sin(t * 0.35);
      return { R: mul3(rotY(orbit), rotX(0.12)), dist: 70, fov: 0.62, target: d.qmc, shift: [0, -0.07], depth: 20, rim: [0.56, 1.0, 1.1] };
    },
    overlay: function (S, t, ctx, w, h, T, P) {
      var d = S.d;
      if (S.r > 0.3) {
        var c = P(d.qmc), e = P(V3.add(d.qmc, [S.r, 0, 0]));
        var rad = Math.abs(e[0] - c[0]);
        var ring = new Path2D(); ring.arc(c[0], c[1], rad, 0, Math.PI * 2);
        ctx.save(); ctx.setLineDash([4, 4]);
        ctx.lineDashOffset = -t * 12;
        neon(ctx, T, ring, c[0] - rad, c[0] + rad, 1.6, 1);
        ctx.restore();
        if (S.qmOn < 0.5) tag(ctx, T, 'r = ' + S.r.toFixed(1) + ' Å', c[0] + rad * 0.72 + 6, c[1] - rad * 0.72, { color: T.ink });
      }
      var txt = S.qmOn > 0.5 ? 'QM REGION  ·  ' + d.qm.xyz.length + ' ATOMS  ·  LINK ATOMS' : 'SELECTING THE QM REGION';
      tag(ctx, T, txt, 16, 24, { alpha: 0.9 });
    }
  };

  /* Conformer-averaged ABCG2 charges of MHET: conformers replace each
     other, atoms coloured by charge (red negative, blue positive), and the
     charge of every heavy atom converges on the right. */
  SCENES['abcg2-charges'] = {
    file: 'abcg2-charges', period: 12, still: 8.4,
    init: function (d) {
      var xyz = d.xyz, n = xyz.length;
      var adj = []; for (var i = 0; i < n; i++) adj.push([]);
      d.bonds.forEach(function (b) { adj[b[0]].push(b[1]); adj[b[1]].push(b[0]); });
      function side(a, b) {
        // atoms on the b side of bond a-b
        var seen = {}, st = [b]; seen[a] = 1; seen[b] = 1; var out = [b];
        while (st.length) { var x = st.pop(); adj[x].forEach(function (y) { if (!seen[y]) { seen[y] = 1; out.push(y); st.push(y); } }); }
        return out;
      }
      var idx = {}; d.names.forEach(function (nm, i) { idx[nm] = i; });
      var tors = [[idx.C1, idx.C2], [idx.C2, idx.O2], [idx.O1, idx.C1]];
      var sets = [[0, 0, 0], [72, -24, 110], [-80, 30, -60], [150, 12, 40]];
      var confs = sets.map(function (ang) {
        var p = xyz.map(function (q) { return q.slice(); });
        tors.forEach(function (tb, k) {
          var a = tb[0], b = tb[1], mov = side(a, b);
          if (mov.length > n / 2) { mov = side(b, a); var tmp = a; a = b; b = tmp; }
          var ax = V3.sub(p[b], p[a]), o = p[b];
          mov.forEach(function (m) { if (m !== b) p[m] = V3.add(o, axisRot(ax, ang[k] * Math.PI / 180, V3.sub(p[m], o))); });
        });
        // keep the aromatic ring fixed in place: centre on ring atoms
        return p;
      });
      var heavy = []; d.el.split('').forEach(function (e, i) { if (e !== 'H') heavy.push(i); });
      return { d: d, confs: confs, heavy: heavy };
    },
    k: function (t) { return Math.min(3, Math.floor(win(t, 0.4, 9.2) * 4)); },
    qcol: function (q) {
      var f = clamp(q / 0.75, -1, 1);
      return f < 0 ? mixc([0.93, 0.94, 0.96], ACID, -f) : mixc([0.93, 0.94, 0.96], BASE, f);
    },
    frame: function (S, t, L, T) {
      var d = S.d, k = this.k(t), tk = 0.4 + k * 2.2, f = ease(win(t, tk, tk + 0.8));
      var prev = S.confs[Math.max(0, k - 1)], curr = S.confs[k];
      var xyz = curr.map(function (p, i) { return V3.lerp(prev[i], p, k ? f : 1); });
      // the atom whose charge is read out on the chart
      var pick = S.heavy[Math.floor(t / 0.75) % S.heavy.length], pulse = 0.5 + 0.5 * Math.sin(t * 8.4);
      var mark = mixc(T.neonA, T.neonB, 0.5 + 0.5 * Math.sign(d.mean[pick]) * -1);
      drawMol(L, xyz, d.el, d.bonds, { scale: 1.15, bondScale: 1.2, rim: 1.2,
        color: function (i, e) { return i === pick ? mixc(elColor(e), mark, 0.6) : elColor(e); },
        glow: function (i) { return i === pick ? 0.10 + 0.08 * pulse : 0; },
        radius: function (i) { return i === pick ? 1.15 : 1; } });
      S.k = k; S.f = f; S.pick = pick;
      return { R: mul3(rotY(0.3 * Math.sin(t * 0.4)), rotX(0.35)), dist: 31, fov: 0.6, target: [0, 0, 0], shift: [-0.46, 0.0], depth: 8, rim: [0.56, 1.0, 1.1] };
    },
    overlay: function (S, t, ctx, w, h, T) {
      var d = S.d, hv = S.heavy, n = hv.length;
      var x0 = w * 0.58, x1 = w - 18, y0 = h * 0.24, y1 = h * 0.78;
      var ym = (y0 + y1) / 2;
      function Y(q) { return ym - (y1 - y0) / 2 * q / 0.85; }
      for (var gl = 0; gl < n; gl++) { var gx = x0 + (x1 - x0) * (gl + 0.5) / n; hair(ctx, T, gx, y0, gx, y1, 0.12); }
      hair(ctx, T, x0, ym, x1, ym, 0.55);
      var k = S.k, f = S.f;
      for (var a = 0; a < n; a++) {
        var i = hv[a], x = x0 + (x1 - x0) * (a + 0.5) / n;
        var sum = 0;
        for (var j = 0; j <= k; j++) {
          var q = d.charges[j][i], vis = j < k ? 1 : f;
          if (k === 0) vis = 1;
          sum += q;
          ctx.fillStyle = css(T.ink3, 0.9 * vis);
          ctx.beginPath(); ctx.arc(x, Y(q), 1.5, 0, Math.PI * 2); ctx.fill();
        }
        var mean = sum / (k + 1);
        var c = mean < 0 ? T.neonB : T.neonA, on = i === S.pick;
        if (on) {
          ctx.fillStyle = css(c, 0.12);
          ctx.fillRect(x - (x1 - x0) / n / 2, y0, (x1 - x0) / n, y1 - y0);
        }
        ctx.fillStyle = css(c, 0.95);
        ctx.fillRect(x - 3.2, Y(mean) - 1, 6.4, 2);
        ctx.fillStyle = css(c, on ? 0.45 : 0.18);
        ctx.fillRect(x - 1.2, Math.min(ym, Y(mean)), 2.4, Math.abs(Y(mean) - ym));
        if (on) {
          var qs = (mean < 0 ? '−' : '+') + Math.abs(mean).toFixed(3);
          tag(ctx, T, d.names[i] + '  ' + qs, clamp(x, x0 + 30, x1 - 30), mean < 0 ? Y(mean) + 16 : Y(mean) - 8, { align: 'center', color: T.ink });
        }
      }
      tag(ctx, T, '+', x0 - 8, y0 + 4, { align: 'center' });
      tag(ctx, T, '−', x0 - 8, y1 + 4, { align: 'center' });
      tag(ctx, T, 'N = ' + (S.k + 1) + ' conformer' + (S.k ? 's' : ''), x0, y0 - 12, { color: T.ink });
      tag(ctx, T, 'ABCG2  ·  MHET', 16, 24, { alpha: 0.85 });
      tag(ctx, T, 'mean charge (e)', x0, y1 + 18, { alpha: 0.7, size: 9.5 });
    }
  };

  /* pKa comparison on lysozyme (4LZT): pH sweeps from 2 to 12 and back;
     every titratable group changes from protonated (blue) to deprotonated
     (red) at its consensus pKa, glowing while it titrates. */
  SCENES['pka-comparison'] = {
    file: 'pka-comparison', period: 14, still: 4.6,
    init: function (d) {
      var C = cartoon(d.segs, { nsub: 6 });
      paintCartoon(C, function () { return [CARTOON[0], CARTOON[1], CARTOON[2], 0, 0.85]; });
      return { d: d, C: C, mesh: null };
    },
    pH: function (t) { var u = (t % 14) / 14; return 2 + 10 * (0.5 - 0.5 * Math.cos(u * Math.PI * 2)); },
    frame: function (S, t, L, T, R) {
      var d = S.d, pH = this.pH(t);
      if (!S.mesh) S.mesh = R.mesh(S.C);
      L.mesh(S.mesh);
      S.pHv = pH; S.prot = 0;
      d.sites.forEach(function (s) {
        var fp = 1 / (1 + Math.pow(10, pH - s.pka));
        if (fp > 0.5) S.prot++;
        var c = mixc(ACID, BASE, fp);
        L.sphere(s.xyz, 1.05, c, 0.12 + 1.6 * fp * (1 - fp), 1.25);
      });
      d.ss.forEach(function (b) { L.cyl(b[0], b[1], 0.42, 0.42, EL.S, 0.15, 1.1); L.sphere(b[0], 0.55, EL.S, 0.15, 1); L.sphere(b[1], 0.55, EL.S, 0.15, 1); });
      return { R: mul3(rotX(0.25), rotY(t / 14 * Math.PI * 2 * 0.5 - 0.6)), dist: 80, fov: 0.6, target: [0, 0, 0], shift: [0, 0.16], depth: 18, rim: [0.56, 1.0, 1.1] };
    },
    overlay: function (S, t, ctx, w, h, T) {
      var d = S.d, x0 = 18, x1 = w - 18, y = h - 30, pH = S.pHv;
      function X(v) { return x0 + (x1 - x0) * v / 14; }
      var g = ctx.createLinearGradient(x0, 0, x1, 0);
      g.addColorStop(0, css(BASE, 0.9)); g.addColorStop(1, css(ACID, 0.9));
      ctx.fillStyle = css(T.ink3, 0.35); ctx.fillRect(x0, y - 1, x1 - x0, 2);
      d.sites.forEach(function (s) {
        var fp = 1 / (1 + Math.pow(10, pH - s.pka));
        ctx.fillStyle = css(mixc(ACID, BASE, fp), 0.95);
        ctx.beginPath(); ctx.arc(X(s.pka), y - 8, 2.2, 0, Math.PI * 2); ctx.fill();
        var pr = s.pred.filter(function (v) { return v !== null; });
        if (pr.length > 1) {
          ctx.fillStyle = css(T.ink3, 0.5);
          ctx.fillRect(X(Math.min.apply(null, pr)), y - 8.5, X(Math.max.apply(null, pr)) - X(Math.min.apply(null, pr)), 1);
        }
      });
      [2, 4, 6, 8, 10, 12].forEach(function (v) { tag(ctx, T, String(v), X(v), y + 14, { align: 'center', size: 9, alpha: 0.7 }); });
      var path = new Path2D(); path.moveTo(X(pH), y - 22); path.lineTo(X(pH), y + 4);
      neon(ctx, T, path, x0, x1, 1.4, 1, [[0, T.neonA], [1, T.neonB]]);
      tag(ctx, T, 'pH ' + pH.toFixed(1), clamp(X(pH), 30, w - 30), y - 28, { align: 'center', color: T.ink, size: 11 });
      tag(ctx, T, S.prot + ' / ' + d.sites.length + ' PROTONATED', 16, 24, { alpha: 0.85 });
      tag(ctx, T, '5 PREDICTORS  ·  CONSENSUS', w - 16, 24, { align: 'right', alpha: 0.85 });
    }
  };

  /* ------------------------------------------------------------ cards */

  var renderer = null;
  try { renderer = new Renderer(); } catch (e) { renderer = null; }
  var needsGL = function (sc) { return !!sc.file; };

  var T = tone();
  var active = [];
  var cache = {};

  function load(name) {
    if (!cache[name]) cache[name] = fetch(DATA + name + '.json').then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
    return cache[name];
  }

  function Fig(el) {
    this.el = el; this.slug = el.getAttribute('data-fig'); this.sc = SCENES[this.slug];
    this.state = null; this.ready = false; this.visible = false; this.t0 = 0; this.tPaused = 0;
    this.canvas = null; this.ctx = null; this.L = new Lists();
  }
  Fig.prototype.start = function () {
    var self = this, sc = this.sc;
    if (this.loading || !sc) return;
    if (needsGL(sc) && !renderer) return;
    this.loading = true;
    (sc.file ? load(sc.file) : Promise.resolve(null)).then(function (data) {
      self.state = sc.init(data, renderer);
      var cv = document.createElement('canvas');
      cv.className = 'card-canvas';
      cv.setAttribute('aria-hidden', 'true');
      self.el.appendChild(cv);
      self.canvas = cv; self.ctx = cv.getContext('2d');
      self.ready = true;
      self.resize();
      self.el.classList.add('is-live');
      self.draw(reduceMotion ? sc.still : self.time(performance.now()));
      schedule();
    }).catch(function () { self.loading = false; });
  };
  Fig.prototype.time = function (now) {
    if (!this.t0) this.t0 = now - (this.sc.offset || 0) * 1000;
    return (Math.max(0, now - this.t0) / 1000) % this.sc.period;
  };
  Fig.prototype.resize = function () {
    if (!this.canvas) return;
    var r = this.el.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, DPR_MAX);
    this.cw = Math.max(1, Math.round(r.width)); this.ch = Math.max(1, Math.round(r.height));
    this.dpr = dpr;
    var W = Math.round(this.cw * dpr), H = Math.round(this.ch * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
  };
  Fig.prototype.draw = function (t) {
    var ctx = this.ctx, sc = this.sc, w = this.cw, h = this.ch, dpr = this.dpr;
    var W = this.canvas.width, H = this.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // background
    var g = ctx.createRadialGradient(W * 0.5, H * 0.42, 0, W * 0.5, H * 0.5, Math.max(W, H) * 0.75);
    g.addColorStop(0, T.bg0); g.addColorStop(1, T.bg1);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    var project = null;
    if (sc.file && renderer) {
      this.L.reset();
      try {
        var cam = sc.frame(this.state, t, this.L, T, renderer);
        if (cam) {
          renderer.render(this.L, cam, W, H, T);
          ctx.drawImage(renderer.canvas, 0, renderer.h - H, W, H, 0, 0, W, H);
          project = function (p) { return renderer.project(p, w, h); };
        }
      } catch (e) {
        // WebGL context lost or out of memory: fall back to the still image
        this.el.classList.remove('is-live');
        this.visible = false; this.ready = false;
        if (this.canvas) this.canvas.remove();
        return;
      }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (sc.overlay) sc.overlay(this.state, t, ctx, w, h, T, project);
  };

  var raf = 0, lastFrame = 0;
  function frame(now) {
    raf = 0;
    var any = false;
    // keep each frame affordable: when many cards are visible, update them in turns
    var vis = active.filter(function (f) { return f.ready && f.visible; });
    var budget = vis.length > 4 ? 2 : 1, slot = Math.round(now / 16.7) % budget;
    vis.forEach(function (f, i) {
      if (i % budget === slot) f.draw(f.time(now));
      any = true;
    });
    lastFrame = now;
    if (any && !reduceMotion && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function schedule() { if (!raf && !reduceMotion) raf = requestAnimationFrame(frame); }

  figs.forEach(function (el) { active.push(new Fig(el)); });

  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        var f = active.filter(function (a) { return a.el === e.target; })[0];
        if (!f) return;
        if (e.isIntersecting) f.start();
        f.visible = e.intersectionRatio > 0 && e.isIntersecting;
      });
      schedule();
    }, { rootMargin: '200px 0px' });
    active.forEach(function (f) { io.observe(f.el); });
  } else {
    active.forEach(function (f) { f.visible = true; f.start(); });
  }

  // hidden cards (filters) report zero size: redraw them when they come back
  if ('ResizeObserver' in window) {
    var ro = new ResizeObserver(function (entries) {
      entries.forEach(function (e) {
        var f = active.filter(function (a) { return a.el === e.target; })[0];
        if (f && f.ready) { f.resize(); if (reduceMotion) f.draw(f.sc.still); }
      });
    });
    active.forEach(function (f) { ro.observe(f.el); });
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) schedule(); });
  document.addEventListener('themechange', function () {
    T = tone();
    active.forEach(function (f) { if (f.ready) f.draw(reduceMotion ? f.sc.still : f.time(performance.now())); });
  });

  // stills of the figures on request (used to make the card images)
  window.cardFigures = {
    still: function (slug, t) {
      var f = active.filter(function (a) { return a.slug === slug; })[0];
      if (!f || !f.ready) return false;
      f.resize(); f.draw(t === undefined ? f.sc.still : ((t % f.sc.period) + f.sc.period) % f.sc.period);
      return true;
    },
    pause: function () { reduceMotion = true; cancelAnimationFrame(raf); raf = 0; },
    scenes: Object.keys(SCENES)
  };
})();
