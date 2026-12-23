(function () {
  const L = window.MaillageLogique;
  const N = 250, BANDS = L.freqs().length, HIST = 1;   // 80 bandes : 50, 100 … 4000 Hz ; pas d'historique (seul l'instant compte)
  // Fréquences min / max d'analyse (filtre absolu) : réglées par deux curseurs, jamais croisées
  let fMin = 50, fMax = 4000;
  const fminEl = document.getElementById('fmin'), fmaxEl = document.getElementById('fmax'), fminV = document.getElementById('fminv'), fmaxV = document.getElementById('fmaxv');
  function majRng(src) {
    fMin = +fminEl.value; fMax = +fmaxEl.value;
    if (fMin >= fMax) { if (src === fminEl) { fMax = fMin + 50; fmaxEl.value = fMax; } else { fMin = fMax - 50; fminEl.value = fMin; } }
    fminV.textContent = fMin + ' Hz'; fmaxV.textContent = fMax + ' Hz';
  }
  fminEl.addEventListener('input', () => majRng(fminEl)); fmaxEl.addEventListener('input', () => majRng(fmaxEl));
  const canvas = document.getElementById('c');
  const gl = canvas.getContext('webgl', { antialias: true });
  const msg = document.getElementById('msg'), btn = document.getElementById('start');

  const VS = `attribute vec2 a_pos; attribute float a_r;
  uniform sampler2D u_tex; uniform mat4 u_mvp; uniform float u_head, u_spread, u_h, u_rot, u_twist; uniform vec3 u_k, u_ph, u_am, u_tw; uniform float u_t, u_lo, u_hi, u_ha, u_hb;
  float hash(float n){ return fract(sin(n * 127.1 + 311.7) * 43758.5453); }
  // inclinaison propre à chaque cercle : plan penché dont l'angle et la vitesse sont aléatoires, qui évolue sans cesse
  float ringTilt(float id, float th){
    float h1 = hash(id), h2 = hash(id + 17.0), h3 = hash(id + 41.0);
    float amp = 0.65 * sin(u_t * (0.3 + h1 * 0.9) + h2 * 6.28);
    float ph = u_t * (0.4 + h3 * 1.2) * (h1 > 0.5 ? 1.0 : -1.0) + h2 * 6.28;
    return amp * sin(th - ph);
  }
  varying float v_h, v_r, v_hue;
  const float NB = 80.0, KN = 10.0, SH = 0.65;
  void main(){
    // les anneaux de fréquence tournent : la fréquence dépend de l'angle décalé par le temps
    float th = atan(a_pos.y, a_pos.x);
    float rr0 = length(a_pos);
    float w = 0.12 * sin(4.0 * th + u_rot + u_twist * rr0)
      + u_am.x * sin(u_k.x * th + u_ph.x + u_tw.x * rr0)
      + u_am.y * sin(u_k.y * th + u_ph.y + u_tw.y * rr0)
      + u_am.z * sin(u_k.z * th + u_ph.z + u_tw.z * rr0);   // déformation aléatoire continue
    float rrd = rr0 * (1.0 + w);
    float x = 1.0 - min(1.0, rrd);   // 0 = bord (50 Hz) … 1 = centre (4000 Hz)
    // disposition logarithmique à deux zones (comme CERCLES) : rang de la fréquence = r, arrondi au 50 Hz le plus proche
    // échelle de fréquence DYNAMIQUE : le disque va du rang u_lo (bord) au rang u_hi (centre), en logarithmique, recalés à chaque image
    float r = exp(mix(log(u_lo), log(u_hi), x));
    float rank = clamp(floor(r + 0.5), 1.0, NB);
    float h = texture2D(u_tex, vec2((rank - 0.5) / NB, 0.5)).r;   // une seule valeur par bande : anneaux nets
    if (rrd > 1.0) h = 0.0;   // hors du disque : rien
    float ht = clamp((log(rank) - log(u_ha)) / (log(u_hb) - log(u_ha)), 0.0, 1.0);
    v_hue = (1.0 - ht) * 280.0 / 360.0;   // violet = bande active la plus basse … rouge = la plus haute (couleur relative)
    float y = h * u_h;
    float q = rr0 * 14.0, i0 = floor(q);
    y += mix(ringTilt(i0, th), ringTilt(i0 + 1.0, th), smoothstep(0.0, 1.0, fract(q))) * rr0 * (1.0 - smoothstep(0.72, 1.0, a_r));
    v_h = h; v_r = a_r;
    gl_Position = u_mvp * vec4(a_pos.x, y - 0.25, a_pos.y, 1.0);
  }`;
  const FS = `precision mediump float; varying float v_h, v_r, v_hue;
  void main(){
    // seules les bandes actives sont visibles : amplitude nulle = noir (aucun trait)
    float f = 1.0 - exp(-5.0 * v_h);
    vec3 c = clamp(abs(mod(v_hue * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
    c = mix(vec3(1.0), c, 0.9) * (1.0 + 1.6 * v_h);
    gl_FragColor = vec4(c, f);
  }`;
  function sh(t, s) { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o);
    if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; }
  const pg = gl.createProgram();
  gl.attachShader(pg, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pg, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(pg); gl.useProgram(pg);

  const g = L.buildGrid(N);
  function attr(name, data, size) {
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const l = gl.getAttribLocation(pg, name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0);
  }
  attr('a_pos', g.pos, 2); attr('a_r', g.rad, 1);
  const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, g.idx, gl.STATIC_DRAW);

  const ring = L.newRing(BANDS, HIST);
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, BANDS, HIST, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, ring.data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  const U = n => gl.getUniformLocation(pg, n);
  gl.uniform1i(U('u_tex'), 0);
  gl.uniform1f(U('u_spread'), 0.0); gl.uniform1f(U('u_h'), 1.0);
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);

  let analyser = null, analyserF = null, fftBuf = null, fftBufF = null, sr = 44100;
  const hue = L.newHue(), dyn = L.newDyn(), agc = L.newAgc(), agcHi = L.newAgcHigh(), sm = new Float32Array(BANDS);
  const sel = document.getElementById('dev');
  let stream = null, actx = null;
  async function startMic(deviceId) {
    try {
      if (stream) stream.getTracks().forEach(t => t.stop());
      if (actx) await actx.close();
      const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      if (deviceId) audio.deviceId = { exact: deviceId };
      stream = await navigator.mediaDevices.getUserMedia({ audio });
      actx = new (window.AudioContext || window.webkitAudioContext)(); await actx.resume();
      const src = actx.createMediaStreamSource(stream);
      analyser = actx.createAnalyser(); analyser.fftSize = 8192; analyser.smoothingTimeConstant = 0.4;
      analyser.minDecibels = -85; analyser.maxDecibels = -25;
      analyserF = actx.createAnalyser(); analyserF.fftSize = 2048; analyserF.smoothingTimeConstant = 0; analyserF.minDecibels = -115; analyserF.maxDecibels = -55;   // FFT courte, très sensible : cymbales
      src.connect(analyser); src.connect(analyserF); fftBuf = new Uint8Array(analyser.frequencyBinCount); fftBufF = new Uint8Array(analyserF.frequencyBinCount); sr = actx.sampleRate;
      btn.style.display = 'none'; msg.style.display = 'none';
      await listDevices(stream.getAudioTracks()[0].getSettings().deviceId);
    } catch (e) { msg.style.display = 'block'; msg.textContent = 'Entrée audio indisponible : ' + e.message; }
  }
  async function listDevices(current) {
    const ins = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
    sel.innerHTML = '';
    ins.forEach((d, i) => { const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || 'Entrée ' + (i + 1); sel.appendChild(o); });
    if (current) sel.value = current;
    sel.style.display = ins.length ? 'block' : 'none';
  }
  sel.addEventListener('change', () => startMic(sel.value));
  if (navigator.mediaDevices) navigator.mediaDevices.addEventListener('devicechange', () => { if (stream) listDevices(sel.value); });
  btn.addEventListener('click', () => startMic());

  // Plein écran : le canvas seul (image uniquement) ; sortie par Échap, natif, sans bouton
  // Enregistrement vidéo + son : le canvas (30 i/s) et le micro sont enregistrés ensemble, le fichier part dans les Téléchargements à l'arrêt
  const recBtn = document.getElementById('rec');
  let recorder = null, recChunks = [], recTracks = [], pending = null;
  recBtn.addEventListener('click', () => {
    if (pending) { pending(); return; }
    if (recorder) { recorder.stop(); return; }
    if (!window.MediaRecorder || !canvas.captureStream) { msg.style.display = 'block'; msg.textContent = 'Enregistrement non pris en charge par ce navigateur'; return; }
    const tracks = canvas.captureStream(30).getVideoTracks();
    recTracks = stream ? stream.getAudioTracks().map(t => t.clone()) : [];   // copie : changer de micro n'interrompt pas l'enregistrement
    const types = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    const type = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
    recChunks = [];
    recorder = new MediaRecorder(new MediaStream(tracks.concat(recTracks)), type ? { mimeType: type, videoBitsPerSecond: 8e6 } : {});
    recorder.ondataavailable = e => { if (e.data && e.data.size) recChunks.push(e.data); };
    recorder.onstop = () => {
      const mime = recorder.mimeType || type || 'video/webm', ext = /mp4/.test(mime) ? 'mp4' : 'webm';
      const blob = new Blob(recChunks, { type: mime }), d = new Date(), p = v => String(v).padStart(2, '0');
      const name = 'seb-visuelkaleidoson-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.' + ext;
      const save = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
      recTracks.forEach(t => t.stop()); recTracks = []; recorder = null; recChunks = [];
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const file = window.File ? new File([blob], name, { type: mime }) : null;
      if (ios && file && navigator.canShare && navigator.canShare({ files: [file] })) {
        // iPhone : le téléchargement automatique est bloqué hors d'un geste ; un bouton ouvre la feuille de partage (« Enregistrer la vidéo »)
        recBtn.textContent = 'Enregistrer la vidéo';
        pending = () => navigator.share({ files: [file] }).catch(() => {}).then(() => { pending = null; recBtn.textContent = 'Enregistrer'; });
      } else { save(); recBtn.textContent = 'Enregistrer'; }
    };
    recorder.start(1000);
    recBtn.textContent = "Arrêter l'enregistrement";
  });
  const fsBtn = document.getElementById('fs');
  if (!(canvas.requestFullscreen || canvas.webkitRequestFullscreen)) fsBtn.style.display = 'none';   // iPhone : pas de plein écran sur un canvas
  fsBtn.addEventListener('click', () => {
    (canvas.requestFullscreen || canvas.webkitRequestFullscreen).call(canvas);
  });
  document.addEventListener('fullscreenchange', resize);
  document.addEventListener('webkitfullscreenchange', resize);

  // Orientation manuelle dans les 2 dimensions : deux curseurs (rotation, inclinaison) ; le glisser sur l'image agit sur les mêmes curseurs
  const yawEl = document.getElementById('yaw'), pitEl = document.getElementById('pit'), yawV = document.getElementById('yawv'), pitV = document.getElementById('pitv');
  // yawDeg / pitDeg = valeur de base (réglée à la main) ; offY / offP = décalage instantané des LFO. Les curseurs affichent la valeur EFFECTIVE (base + LFO) et bougent avec les LFO.
  let yawDeg = +yawEl.value, pitDeg = +pitEl.value, drag = null, offY = 0, offP = 0;
  const wrap360 = v => ((v % 360) + 360) % 360;   // les deux curseurs vont de 0 à 360° (tour complet)
  function majCam() {
    const ey = wrap360(yawDeg + offY), ep = wrap360(pitDeg + offP);
    yawEl.value = ey; pitEl.value = ep; yawV.textContent = Math.round(ey) + '°'; pitV.textContent = Math.round(ep) + '°';
  }
  yawEl.addEventListener('input', () => { yawDeg = +yawEl.value - offY; majCam(); }); pitEl.addEventListener('input', () => { pitDeg = +pitEl.value - offP; majCam(); });
  canvas.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointerup', () => drag = null);
  canvas.addEventListener('pointermove', e => { if (drag) {
    yawDeg = wrap360(yawDeg + (e.clientX - drag[0]) * 0.35); pitDeg = wrap360(pitDeg - (e.clientY - drag[1]) * 0.25);
    drag = [e.clientX, e.clientY]; majCam(); } });

  function resize() {
    const d = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = innerWidth * d; canvas.height = innerHeight * d; gl.viewport(0, 0, canvas.width, canvas.height);
  }
  addEventListener('resize', resize); resize();

  const t0 = performance.now();
  // 2 LFO sinusoïdaux : un sur la rotation, un sur l'inclinaison (vitesse en Hz, amplitude en degrés) ; ils s'ajoutent aux curseurs de rotation / inclinaison
  // (par défaut : Tour +, vitesse 0, amplitude 180° pour les deux : la vue est fixe tant qu'on n'augmente pas la vitesse)
  const fmt = (v, d) => (+v).toFixed(d).replace('.', ',');
  const lfo = { y: { f: 0, a: 180, ph: 0, m: 'up' }, p: { f: 0, a: 180, ph: 0, m: 'up' } };
  const lyf = document.getElementById('lyf'), lya = document.getElementById('lya'), lpf = document.getElementById('lpf'), lpa = document.getElementById('lpa');
  function majLfo() {
    lfo.y.f = +lyf.value; lfo.y.a = +lya.value; lfo.p.f = +lpf.value; lfo.p.a = +lpa.value;
    lfo.y.m = lym.value; lfo.p.m = lpm.value;
    lya.disabled = lym.value !== 'sin'; lpa.disabled = lpm.value !== 'sin';   // en mode « Tour », l'amplitude est toujours un tour complet (360°)
    document.getElementById('lyfv').textContent = fmt(lfo.y.f, 2) + ' Hz'; document.getElementById('lyav').textContent = lfo.y.a + '°';
    document.getElementById('lpfv').textContent = fmt(lfo.p.f, 2) + ' Hz'; document.getElementById('lpav').textContent = lfo.p.a + '°';
  }
  const lym = document.getElementById('lym'), lpm = document.getElementById('lpm');
  [lyf, lya, lpf, lpa, lym, lpm].forEach(e => e.addEventListener('input', majLfo)); majLfo();
  let lfoWas = false;
  let rot = 0, lvlS = 0, tPrev = 0; const deform = L.newDeform();
  function frame() {
    if (canvas.width !== Math.round(canvas.clientWidth * Math.min(devicePixelRatio || 1, 2))) resize();
    const t = (performance.now() - t0) / 1000;
    let bands = null, exHi = null;
    if (analyser) { analyser.getByteFrequencyData(fftBuf); bands = L.bands(fftBuf, sr, analyser.fftSize); analyserF.getByteFrequencyData(fftBufF); const bf = L.bands(fftBufF, sr, analyserF.fftSize, -30); exHi = L.highExcess(bands, bf, L.HIGH_HZ); bands = L.mergeHigh(bands, bf, L.HIGH_HZ, 1); }   // pics arrondis au 50 Hz le plus proche
    else bands = new Float32Array(BANDS);
    L.bandFilter(bands, fMin, fMax); if (exHi) L.bandFilter(exHi, fMin, fMax);
    L.agc(agc, bands); if (exHi) L.addHigh(agcHi, bands, exHi); L.smoothSplit(sm, Float32Array.from(bands), 0.7, 0.2, 1.0, 0.5, L.HIGH_HZ); bands = Float32Array.from(sm); L.liftSplit(bands, 0.5, 0.3);
    bands = L.dynScale(dyn, bands, { lo: fMin / 50, hi: fMax / 50 });   // échelles de fréquence et d'amplitude recalées sur le min/max de l'image
    gl.uniform1f(U('u_lo'), dyn.lo); gl.uniform1f(U('u_hi'), dyn.hi);
    L.hueSpan(hue, bands); gl.uniform1f(U('u_ha'), hue.a); gl.uniform1f(U('u_hb'), hue.b);
    const head = L.pushRow(ring, bands);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, head, BANDS, 1, gl.LUMINANCE, gl.UNSIGNED_BYTE, ring.data.subarray(head * BANDS, (head + 1) * BANDS));
    gl.uniform1f(U('u_head'), (head + 0.5) / HIST);
    // rotation dynamique : la vitesse suit le niveau sonore, la torsion entre anneaux aussi
    let lvl = 0; for (let b = 0; b < BANDS; b++) lvl += sm[b]; lvl /= BANDS;
    lvlS += (Math.min(1, lvl * 6) - lvlS) * 0.08;
    const dt = Math.min(0.1, t - tPrev); tPrev = t;
    rot += dt * (0.3 + 4 * lvlS);
    L.stepDeform(deform, dt);
    gl.uniform3f(U('u_k'), deform.k[0], deform.k[1], deform.k[2]); gl.uniform3f(U('u_ph'), deform.ph[0], deform.ph[1], deform.ph[2]);
    gl.uniform3f(U('u_am'), deform.am[0], deform.am[1], deform.am[2]); gl.uniform3f(U('u_tw'), deform.tw[0], deform.tw[1], deform.tw[2]);
    gl.uniform1f(U('u_t'), t);
    gl.uniform1f(U('u_rot'), rot); gl.uniform1f(U('u_twist'), 1.5 + 5 * lvlS);
    lfo.y.ph += dt * 2 * Math.PI * lfo.y.f; lfo.p.ph += dt * 2 * Math.PI * lfo.p.f;   // la phase avance : changer la vitesse ne fait pas sauter la vue
    // forme : sinus (va-et-vient, amplitude en degrés) ou « tour » (phase modulo 2π : 360° par période, toujours dans le même sens, + ou −)
    const lfoOff = l => l.m === 'sin' ? l.a * Math.sin(l.ph) : (l.m === 'up' ? 1 : -1) * 360 * ((l.ph / (2 * Math.PI)) % 1);
    offY = lfoOff(lfo.y); offP = lfoOff(lfo.p);
    const lfoOn = (lfo.y.f > 0 && (lfo.y.m !== 'sin' || lfo.y.a > 0)) || (lfo.p.f > 0 && (lfo.p.m !== 'sin' || lfo.p.a > 0));
    if (lfoOn || lfoWas) { majCam(); lfoWas = lfoOn; }   // les curseurs suivent les LFO
    const yaw = (yawDeg + offY) * Math.PI / 180, pit = (pitDeg + offP) * Math.PI / 180;
    const asp = canvas.width / canvas.height, sx = Math.max(1, asp * 0.95);
    const S = L.ident(); S[0] = sx;
    const proj = L.perspective(0.9, canvas.width / canvas.height, 0.1, 20);
    const view = L.mul(L.translate(0, 0, -2.9), L.mul(L.rotX(-pit), L.mul(L.rotY(yaw), S)));
    gl.uniformMatrix4fv(U('u_mvp'), false, L.mul(proj, view));
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawElements(gl.LINES, g.idx.length, gl.UNSIGNED_SHORT, 0);
    window.__stats = { yaw: yaw * 180 / Math.PI, pit: pit * 180 / Math.PI, head, max: Math.max.apply(null, sm), lo: dyn.lo, hi: dyn.hi, mn: dyn.mn, mx: dyn.mx };
    requestAnimationFrame(frame);
  }
  frame();
})();
