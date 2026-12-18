// Logique pure (sans canvas ni audio) : testable sous Node, réutilisée par app.js
(function (root) {
  const L = {};
  L.STEP = 50; L.F_MIN = 50; L.F_MAX = 4000;

  // 50, 100, 150 … 4000 Hz : un cercle par fréquence
  L.freqs = function () { const o = []; for (let f = L.F_MIN; f <= L.F_MAX; f += L.STEP) o.push(f); return o; };

  // Teinte (degrés) du cercle i sur n : 0 = rouge … 280 = violet
  L.hue = function (i, n) { return 280 * i / (n - 1); };

  // Rayon du cercle i (0 = 50 Hz) : proportionnel à la fréquence → écart constant entre cercles.
  // reverse : 50 Hz au bord, 4000 Hz au centre.
  L.radius = function (i, n, R, reverse) { const k = reverse ? n - 1 - i : i; return R * (k + 1) / n; };

  // Disposition LOGARITHMIQUE À DEUX ZONES : la zone basse (50 → 500 Hz) occupe LOW_SHARE (65 %) du rayon, la zone haute le reste.
  // Les graves sont ainsi exagérément espacés : 200, 300 et 400 Hz tombent sur des rayons nettement distincts.
  // i peut être fractionnaire (i + 1 = rang de la fréquence, soit 50 Hz × (i + 1)).
  // reverse : 50 Hz au bord, 4000 Hz près du centre (rayon rmin).
  L.LOW_KNOT = 10; L.LOW_SHARE = 0.65;
  // Position (0..1) du cercle dans la disposition : 0 à 50 Hz, 1 à 4000 Hz. Sert au rayon ET à la teinte.
  L.logFraction = function (i, n) {
    const r = Math.max(i + 1, 0.5), K = L.LOW_KNOT, s = L.LOW_SHARE;
    return r <= K ? s * Math.log(r) / Math.log(K) : s + (1 - s) * Math.log(r / K) / Math.log(n / K);
  };
  L.radiusLog = function (i, n, R, reverse, rmin) {
    const x = L.logFraction(i, n);
    return reverse ? R - (R - rmin) * x : rmin + (R - rmin) * x;
  };
  // Teinte (degrés) suivant la POSITION du cercle : le dégradé rouge → violet s'étale sur tout le rayon, zone basse comprise.
  // reverse : violet à 50 Hz (bord), rouge à 4000 Hz (centre).
  L.hueLog = function (i, n, reverse) {
    const x = Math.max(0, Math.min(1, L.logFraction(i, n)));
    return 280 * (reverse ? 1 - x : x);
  };
  // Écart radial entre un cercle et son voisin (sert à régler la largeur des flammes)
  L.ringGap = function (i, n, R, reverse, rmin) { return Math.abs(L.radiusLog(i + 0.5, n, R, reverse, rmin) - L.radiusLog(i - 0.5, n, R, reverse, rmin)); };

  // Spectre FFT (octets 0..255) → une valeur 0..1 par cercle.
  // Chaque pic du spectre est localisé (interpolation parabolique), sa fréquence est ARRONDIE au 50 Hz le plus proche,
  // et son intensité va à ce seul cercle : une note de 224 Hz allume 200 Hz, une note de 226 Hz allume 250 Hz.
  // Les octets de l'analyseur sont en décibels (0 = −85 dB … 255 = −25 dB, soit 60 dB d'étendue) : on les reconvertit
  // en AMPLITUDE LINÉAIRE (255 → 1, −20 dB → 0,1, −40 dB → 0,01). Sans cela, un harmonique très faible garderait
  // 67 % de la hauteur d'une fondamentale.
  L.DB_RANGE = 60;
  L.byteToAmp = function (b) { return Math.pow(10, (b / 255 * L.DB_RANGE - L.DB_RANGE) / 20); };
  L.ampToByte = function (a) { return Math.max(0, Math.round(255 * (1 + 20 * Math.log10(Math.max(a, 1e-9)) / L.DB_RANGE))); };

  L.bands = function (data, sampleRate, fftSize, shiftDb) {
    const n = L.freqs().length, out = new Float32Array(n), binHz = sampleRate / fftSize, sh = Math.pow(10, (shiftDb || 0) / 20);   // shiftDb : décalage d'échelle d'un analyseur réglé autrement
    for (let k = 1; k < data.length - 1; k++) {
      const b = data[k];
      if (b < 8 || b < data[k - 1] || b <= data[k + 1]) continue;       // pas un maximum local
      const a = data[k - 1], c = data[k + 1], den = a - 2 * b + c;
      const delta = den === 0 ? 0 : Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den));
      const idx = Math.round((k + delta) * binHz / L.STEP) - 1;          // 50 Hz → cercle 0
      if (idx >= 0 && idx < n) out[idx] = Math.max(out[idx], L.byteToAmp(b) * sh);
    }
    return out;
  };

  // Gain automatique : crête suivie, décroissance lente
  L.newAgc = function () { return { peak: 0.3, decay: 0.995, floor: 0.12 }; };
  L.agc = function (st, b) {
    let mx = 0; for (let i = 0; i < b.length; i++) if (b[i] > mx) mx = b[i];
    st.peak = Math.max(st.peak * st.decay, mx, st.floor);
    for (let i = 0; i < b.length; i++) b[i] = Math.min(1, b[i] / st.peak);
    return b;
  };
  // Relève les faibles valeurs (v^p, p<1) : les petits sons restent visibles
  L.lift = function (b, p) { for (let i = 0; i < b.length; i++) b[i] = Math.pow(Math.max(0, Math.min(1, b[i])), p); return b; };
  // Lissage : attaque rapide, retombée lente
  L.smooth = function (prev, cur, att, rel) { for (let i = 0; i < cur.length; i++) prev[i] += (cur[i] - prev[i]) * (cur[i] > prev[i] ? att : rel); return prev; };

  // ---------- Échelles dynamiques (version C) : fréquence ET amplitude se recalent sur le min/max de chaque image ----------
  // Fréquence : la plage de rangs affichée (1 = 50 Hz … 80 = 4000 Hz) va de la plus basse à la plus haute bande active, avec 1 rang de marge
  // et une largeur minimale (rapport hi/lo ≥ MIN_RATIO) ; elle s'élargit tout de suite, se resserre doucement.
  // Amplitude : les bandes actives sont recalées entre leur min et leur max du moment (le plus fort = 1, le plus faible = DYN_FLOOR).
  L.DYN_ACTIVE = 0.03; L.DYN_FLOOR = 0.1; L.DYN_MIN_RATIO = 3; L.DYN_MIN_SPAN = 0.15;
  L.newDyn = function () { return { lo: 1, hi: 80, mn: 0, mx: 1 }; };
  // bounds = { lo, hi } (rangs, 1 = 50 Hz) : limites imposées par le filtre Min/Max ; la plage affichée s'adapte à chaque image
  // aux bandes actives MAIS reste toujours à l'intérieur de ces limites (+ ½ rang pour que les bandes des bornes soient entières).
  L.dynScale = function (st, b, bounds) {
    const n = b.length, out = new Float32Array(n);
    const bLo = bounds ? Math.max(1, bounds.lo - 0.5) : 1, bHi = bounds ? Math.min(n, bounds.hi + 0.5) : n;
    let iLo = -1, iHi = -1, mn = Infinity, mx = 0;
    for (let i = 0; i < n; i++) if (b[i] > L.DYN_ACTIVE) { if (iLo < 0) iLo = i; iHi = i; if (b[i] < mn) mn = b[i]; if (b[i] > mx) mx = b[i]; }
    st.lo = Math.min(Math.max(st.lo, bLo), bHi); st.hi = Math.min(Math.max(st.hi, bLo), bHi);   // une sélection qui change ramène aussitôt l'échelle dans ses limites
    if (iLo < 0) return out;                                   // silence : plus rien d'actif, les échelles restent où elles sont
    // fréquence
    let tLo = Math.max(1, iLo + 1 - 1), tHi = Math.min(n, iHi + 1 + 1);
    if (tHi / tLo < L.DYN_MIN_RATIO) {                          // plage trop étroite : élargie autour de son centre géométrique, bornée à [1, n]
      const c = Math.sqrt(tLo * tHi), h = Math.sqrt(L.DYN_MIN_RATIO); tLo = c / h; tHi = c * h;
      if (tLo < 1) { tLo = 1; tHi = Math.min(n, L.DYN_MIN_RATIO); } if (tHi > n) { tHi = n; tLo = Math.max(1, n / L.DYN_MIN_RATIO); }
    }
    tLo = Math.min(Math.max(tLo, bLo), bHi); tHi = Math.min(Math.max(tHi, bLo), bHi);   // jamais en dehors du Min/Max choisi
    st.lo += (tLo - st.lo) * (tLo < st.lo ? 0.5 : 0.06);
    st.hi += (tHi - st.hi) * (tHi > st.hi ? 0.5 : 0.06);
    // amplitude
    st.mx += (mx - st.mx) * (mx > st.mx ? 0.6 : 0.1);
    st.mn += (mn - st.mn) * (mn < st.mn ? 0.6 : 0.1);
    const span = Math.max(st.mx - st.mn, L.DYN_MIN_SPAN), base = st.mx - span;
    for (let i = 0; i < n; i++) if (b[i] > L.DYN_ACTIVE) out[i] = L.DYN_FLOOR + (1 - L.DYN_FLOOR) * Math.max(0, Math.min(1, (b[i] - base) / span));
    return out;
  };

  // Couleur RELATIVE : le violet = bande active la plus basse, le rouge = la plus haute (quelle que soit leur fréquence réelle).
  // Rangs lissés : s'élargissent tout de suite, se resserrent doucement. Silence : inchangés.
  L.HUE_ACTIVE = 0.03; L.HUE_MIN_RATIO = 1.5;
  L.newHue = function () { return { a: 1, b: 80 }; };
  L.hueSpan = function (st, b) {
    let iLo = -1, iHi = -1;
    for (let i = 0; i < b.length; i++) if (b[i] > L.HUE_ACTIVE) { if (iLo < 0) iLo = i; iHi = i; }
    if (iLo < 0) return st;
    const tA = iLo + 1, tB = Math.max(iHi + 1, tA * L.HUE_MIN_RATIO);
    st.a += (tA - st.a) * (tA < st.a ? 0.5 : 0.06);
    st.b += (tB - st.b) * (tB > st.b ? 0.5 : 0.06);
    return st;
  };

  // Spectre de démonstration : une note qui balaie + impulsions graves
  L.demo = function (t, n) {
    const o = new Float32Array(n), c = 0.5 + 0.45 * Math.sin(t * 0.7), pulse = Math.pow(Math.max(0, Math.sin(t * 6)), 6);
    for (let i = 0; i < n; i++) { const u = i / (n - 1);
      o[i] = Math.min(1, Math.exp(-Math.pow((u - c) / 0.05, 2)) * 0.9 + pulse * Math.exp(-Math.pow(u / 0.1, 2)) + 0.04 * Math.random()); }
    return o;
  };

  // Matrices 4x4 colonnes-majeures
  L.mul = function (a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s;
    }
    return o;
  };
  L.perspective = function (fov, asp, n, f) {
    const t = 1 / Math.tan(fov / 2), o = new Float32Array(16);
    o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o;
  };
  L.translate = function (x, y, z) { const o = L.ident(); o[12] = x; o[13] = y; o[14] = z; return o; };
  L.ident = function () { const o = new Float32Array(16); o[0] = o[5] = o[10] = o[15] = 1; return o; };
  L.rotX = function (a) { const o = L.ident(), c = Math.cos(a), s = Math.sin(a); o[5] = c; o[6] = s; o[9] = -s; o[10] = c; return o; };
  L.rotY = function (a) { const o = L.ident(), c = Math.cos(a), s = Math.sin(a); o[0] = c; o[2] = -s; o[8] = s; o[10] = c; return o; };

  // Tube unit : rayon (u_r ± épaisseur/2) et hauteur appliqués dans le shader.
  // Attributs par sommet : direction (cos, sin), y (0 bas / 1 haut), k (+1 face extérieure / −1 intérieure), normale.
  L.tubeMesh = function (seg) {
    const d = [], y = [], k = [], n = [], idx = [];
    const push = (i, yy, kk, nx, ny, nz) => { const th = 2 * Math.PI * i / seg; d.push(Math.cos(th), Math.sin(th)); y.push(yy); k.push(kk); n.push(nx, ny, nz); };
    function strip(kk, up) {                 // paroi
      const base = y.length;
      for (let i = 0; i <= seg; i++) { const th = 2 * Math.PI * i / seg, c = Math.cos(th) * kk, s = Math.sin(th) * kk;
        push(i, 0, kk, c, 0, s); push(i, 1, kk, c, 0, s); }
      for (let i = 0; i < seg; i++) { const a = base + 2 * i; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    strip(1); strip(-1);
    const base = y.length;                   // dessus (anneau)
    for (let i = 0; i <= seg; i++) { push(i, 1, 1, 0, 1, 0); push(i, 1, -1, 0, 1, 0); }
    for (let i = 0; i < seg; i++) { const a = base + 2 * i; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    return { d: new Float32Array(d), y: new Float32Array(y), k: new Float32Array(k), n: new Float32Array(n), idx: new Uint16Array(idx), count: y.length };
  };

  L.hsv = function (h, s, v) {
    const i = Math.floor(h * 6) % 6, f = h * 6 - Math.floor(h * 6), p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i];
  };


  // Spectre FFT simulé (octets) d'un son de fondamentale f0 et de tous ses harmoniques jusqu'à F_MAX ; amplitude ∝ 1/n^rolloff
  L.toneSpectrum = function (f0, sampleRate, fftSize, rolloff) {
    const d = new Uint8Array(fftSize / 2), binHz = sampleRate / fftSize;
    for (let n = 1; n * f0 <= L.F_MAX + L.STEP; n++) {
      const c = n * f0 / binHz, a = 1 / Math.pow(n, rolloff);                 // amplitude linéaire de l'harmonique n
      for (let k = Math.floor(c) - 1; k <= Math.ceil(c) + 1; k++) if (k >= 0 && k < d.length) d[k] = Math.max(d[k], L.ampToByte(a * Math.exp(-Math.pow((k - c) / 0.8, 2))));   // codé en dB, comme l'analyseur
    }
    return d;
  };

  // ---------- Hautes fréquences réactives (cymbales, souffle, claquements) ----------
  // Un son bref et bruité (cymbale) est dilué par la grande FFT (8192 points ≈ 170 ms) et son lissage. Au-dessus de HIGH_HZ on ajoute
  // les pics d'une FFT courte (2048 points ≈ 43 ms, sans lissage) : max(grande FFT, FFT courte) → les notes tenues restent identiques.
  L.HIGH_HZ = 1500;
  // gain : l'EXCÈS de la FFT courte sur la grande (= énergie brève, typique d'une attaque de cymbale) est multiplié par gain ;
  // une note tenue (FFT courte ≈ grande FFT) n'est pas amplifiée → l'échelle d'amplitude des harmoniques reste vraie.
  L.HIGH_GAIN = 4;
  L.mergeHigh = function (slow, fast, fromHz, gain) {
    const out = Float32Array.from(slow), g = gain || 1;
    for (let i = 0; i < out.length; i++) if ((i + 1) * L.STEP >= fromHz && fast[i] > out[i]) out[i] = slow[i] + g * (fast[i] - slow[i]);
    return out;
  };
  // Lissage à deux régimes : (att, rel) sous fromHz, (attHi, relHi) au-dessus — les aigus montent tout de suite et retombent plus vite
  L.smoothSplit = function (prev, cur, att, rel, attHi, relHi, fromHz) {
    for (let i = 0; i < cur.length; i++) { const hi = (i + 1) * L.STEP >= fromHz, a = hi ? attHi : att, r = hi ? relHi : rel; prev[i] += (cur[i] - prev[i]) * (cur[i] > prev[i] ? a : r); }
    return prev;
  };
  // Relevé v^p : p vaut p0 dans le grave et glisse vers p1 entre 800 et 3300 Hz (les faibles aigus restent visibles ; 0 reste 0)
  L.liftSplit = function (b, p0, p1) {
    for (let i = 0; i < b.length; i++) { const f = (i + 1) * L.STEP, u = Math.max(0, Math.min(1, (f - 800) / 2500)), p = p0 + (p1 - p0) * u * u * (3 - 2 * u);
      b[i] = Math.pow(Math.max(0, Math.min(1, b[i])), p); }
    return b;
  };

  // Les aigus ont leur propre gain automatique : le grave domine la crête globale (L.agc) et écrase une cymbale 20–30 dB plus faible.
  // On normalise à part l'EXCÈS bref (FFT courte − grande FFT) des aigus ; une note tenue n'a pas d'excès, son échelle ne bouge pas.
  L.highExcess = function (slow, fast, fromHz) {
    const ex = new Float32Array(slow.length);
    for (let i = 0; i < ex.length; i++) if ((i + 1) * L.STEP >= fromHz && fast[i] > slow[i]) ex[i] = fast[i] - slow[i];
    return ex;
  };
  L.newAgcHigh = function () { return { peak: 0.0006, decay: 0.99, floor: 0.0006 }; };
  L.addHigh = function (st, b, ex) {
    let mx = 0; for (let i = 0; i < ex.length; i++) if (ex[i] > mx) mx = ex[i];
    st.peak = Math.max(st.peak * st.decay, mx, st.floor);
    for (let i = 0; i < b.length; i++) if (ex[i] > 0) b[i] = Math.min(1, b[i] + 0.9 * ex[i] / st.peak);
    return b;
  };

  // Filtre absolu de fréquence d'analyse : tout ce qui est hors de [fMin, fMax] est mis à 0 (avant le gain automatique)
  L.bandFilter = function (b, fMin, fMax) {
    for (let i = 0; i < b.length; i++) { const f = (i + 1) * L.STEP; if (f < fMin || f > fMax) b[i] = 0; }
    return b;
  };

  // Note jouée à l'instant t dans une alternance de notes (chacune dure dur secondes)
  L.noteAt = function (t, notes, dur) { return notes[Math.floor(t / dur) % notes.length]; };

  // Projection d'un point monde sur l'écran (coordonnées normalisées −1..1) ; null si derrière la caméra
  L.projectNdc = function (m, x, y, z) {
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (w <= 1e-4) return null;
    return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w];
  };
  // Normalisation de la hauteur : plus grand facteur s (≤ 1) tel que le sommet de CHAQUE flamme (rayon r·(1+margin), hauteur h·s)
  // reste dans l'écran (|x|,|y| ≤ limit). items : [{ r, h }]. Les hauteurs gardent leurs proportions entre elles.
  L.fitHeightScale = function (m, items, limit, margin) {
    const ok = s => {
      for (const it of items) for (let k = 0; k < 16; k++) {
        const th = 2 * Math.PI * k / 16, rr = it.r * (1 + margin);
        const p = L.projectNdc(m, rr * Math.cos(th), it.h * s, rr * Math.sin(th));
        if (!p || Math.abs(p[0]) > limit || Math.abs(p[1]) > limit) return false;
      }
      return true;
    };
    if (ok(1)) return 1;
    let lo = 0.02, hi = 1;
    for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
    return lo;
  };


  // Grille [-1,1]² : positions (x,z), rayon normalisé, coordonnée de fréquence, indices de lignes
  L.mapFreq = function (x, z) {
    const r = Math.hypot(x, z);
    const th = Math.atan2(z, x);
    const rr = Math.min(1, r * (1 + 0.05 * Math.sin(3 * th)));
    return { r: Math.min(1, r / Math.SQRT2), f: 1 - rr };   // centre = aigus, bord = graves
  };

  L.buildGrid = function (n) {
    const nv = n * n;
    const pos = new Float32Array(nv * 2), rad = new Float32Array(nv), fq = new Float32Array(nv);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, x = (i / (n - 1)) * 2 - 1, z = (j / (n - 1)) * 2 - 1;
      const m = L.mapFreq(x, z);
      pos[2 * k] = x; pos[2 * k + 1] = z; rad[k] = m.r; fq[k] = m.f;
    }
    const idx = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i;
      if (i < n - 1) idx.push(k, k + 1);
      if (j < n - 1) idx.push(k, k + n);
    }
    return { pos, rad, fq, idx: new Uint16Array(idx), count: nv };
  };

  // Anneau d'historique : une ligne par image
  L.newRing = function (w, h) { return { w, h, data: new Uint8Array(w * h), head: 0 }; };
  L.pushRow = function (ring, bands) {
    ring.head = (ring.head + 1) % ring.h;
    const o = ring.head * ring.w;
    for (let b = 0; b < ring.w; b++) ring.data[o + b] = Math.round(Math.max(0, Math.min(1, bands[b])) * 255);
    return ring.head;
  };

  // Déformation aléatoire continue des anneaux : 3 lobes (k entier → pas de couture) dont phase, vitesse,
  // amplitude et torsion dérivent au hasard, sans jamais s'arrêter ni sortir de leurs bornes.
  L.newDeform = function (rnd) {
    rnd = rnd || Math.random;
    const pool = [2, 3, 5, 6, 7], k = [];
    while (k.length < 3) { const v = pool[Math.floor(rnd() * pool.length)]; if (k.indexOf(v) < 0) k.push(v); }
    return { k, ph: [0, 1, 2].map(() => rnd() * 6.28), sp: [0, 1, 2].map(() => (rnd() - 0.5) * 6),
             am: [0, 1, 2].map(() => 0.04 + rnd() * 0.1), tw: [0, 1, 2].map(() => (rnd() - 0.5) * 14), rnd };
  };
  L.stepDeform = function (d, dt) {
    const c = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
    for (let i = 0; i < 3; i++) {
      d.sp[i] = c(d.sp[i] + (d.rnd() - 0.5) * dt * 12, -4, 4);
      d.ph[i] += d.sp[i] * dt;
      d.am[i] = c(d.am[i] + (d.rnd() - 0.5) * dt * 1.6, 0.04, 0.16);
      d.tw[i] = c(d.tw[i] + (d.rnd() - 0.5) * dt * 8, -10, 10);
    }
    return d;
  };

  if (typeof module !== 'undefined') module.exports = L; else root.MaillageLogique = L;
})(this);
