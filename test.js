const L = require('./logique.js'); const assert = require('assert'); let n = 0;
const ok = (c, m) => { assert(c, m); n++; };
const F = L.freqs();
ok(F.length === 80 && F[0] === 50 && F[79] === 4000, '80 bandes de 50 à 4000 Hz');
// grille
const g = L.buildGrid(10);
ok(g.count === 100 && g.pos.length === 200 && Math.max(...g.idx) === 99, 'grille');
const g250 = L.buildGrid(250); ok(g250.count <= 65536, 'indices Uint16 suffisants');
// arrondi au 50 Hz : un pic à f Hz allume la bande du multiple de 50 le plus proche, et elle seule
function tone(hz, sr, fft) { const d = new Uint8Array(fft / 2); d[Math.round(hz * fft / sr)] = 255; return L.bands(d, sr, fft); }
for (const [hz, idx] of [[1000, 19], [2400, 47], [50, 0], [4000, 79], [224, 3], [226, 4]]) {
  const b = tone(hz, 48000, 8192); let m = 0; b.forEach((v, i) => { if (v > b[m]) m = i; });
  ok(m === idx, hz + ' Hz → bande ' + m + ' (attendu ' + idx + ')');
}
ok(Math.max(...L.bands(new Uint8Array(4096), 48000, 8192)) === 0, 'silence = tout éteint');
// 200 Hz + harmoniques : seules les bandes 200, 400, 600 … sont actives, toutes les autres à 0
const bb = L.bands(L.toneSpectrum(200, 48000, 8192, 1), 48000, 8192);
let act = 0, bad = 0; bb.forEach((v, i) => { if (v > 0.0005) { act++; if ((i + 1) % 4) bad++; } });
ok(act === 20 && bad === 0, 'harmoniques actives seules : ' + act + ' actives, ' + bad + ' hors harmonique');
ok(bb[3] > bb[7] && bb[7] > bb[11], 'amplitude décroissante avec le rang');
// agc / lift / lissage
const st = L.newAgc(); let a; for (let i = 0; i < 2000; i++) a = L.agc(st, new Float32Array(80).fill(0.1)); ok(a[0] > 0.7, 'AGC');
ok(L.lift(new Float32Array([0, 0.1, 1]), 0.5)[0] === 0, 'lift : zéro reste zéro');
const p = new Float32Array([0]); L.smooth(p, new Float32Array([1]), 0.7, 0.1); ok(Math.abs(p[0] - 0.7) < 1e-6, 'lissage');
// anneau 80 × 1
const r = L.newRing(80, 1); L.pushRow(r, new Float32Array(80).fill(1)); ok(r.data.length === 80 && r.data[79] === 255, 'ligne écrite');
// rang d'une bande depuis la position (même formule que le shader)
function rank(x) { const K = 10, s = 0.65, rr = x <= s ? Math.exp(x / s * Math.log(K)) : K * Math.exp((x - s) / (1 - s) * Math.log(80 / K)); return Math.min(80, Math.max(1, Math.floor(rr + 0.5))); }
ok(rank(0) === 1 && rank(1) === 80, 'bord = 50 Hz, centre = 4000 Hz');
for (let x = 0.001; x <= 1; x += 0.001) ok(rank(x) >= rank(x - 0.001), 'rang croissant');
for (let i = 0; i < 80; i++) { const x = L.logFraction(i, 80); ok(rank(x) === i + 1, 'bande ' + (i + 1) + ' retrouvée'); }
const d = L.newDeform(); L.stepDeform(d, 0.016); ok(d.k.length === 3, 'déformation');
const I = L.mul(L.ident(), L.rotX(0.3)); ok(I.every((v, i) => Math.abs(v - L.rotX(0.3)[i]) < 1e-6), 'matrices');

// filtre absolu de fréquence
{
  const b = new Float32Array(80).fill(1); L.bandFilter(b, 200, 1000);
  ok(b[2] === 0 && b[3] === 1 && b[19] === 1 && b[20] === 0 && b.filter(v => v > 0).length === 17, 'filtre 200–1000 Hz : 17 bandes conservées (200 … 1000 inclus)');
  const c = new Float32Array(80).fill(1); L.bandFilter(c, 50, 4000); ok(c.every(v => v === 1), 'plage complète : rien ne change');
}

// échelles dynamiques (fréquence et amplitude)
{
  const mk = (o) => { const b = new Float32Array(80); Object.entries(o).forEach(([i, v]) => b[i] = v); return b; };
  let st = L.newDyn(), o;
  for (let k = 0; k < 80; k++) o = L.dynScale(st, mk({ 3: 0.9 }));            // une seule note, 200 Hz (rang 4)
  ok(Math.abs(o[3] - 1) < 1e-3 && o.filter(v => v > 0).length === 1, 'une seule bande active : amplitude = 1');
  ok(st.lo > 2.0 && st.lo < 2.5 && st.hi / st.lo >= L.DYN_MIN_RATIO - 0.05 && st.hi > 4, 'plage de fréquence resserrée autour de la note : ' + st.lo.toFixed(2) + ' – ' + st.hi.toFixed(2));
  st = L.newDyn(); for (let k = 0; k < 200; k++) o = L.dynScale(st, mk({ 3: 0.2, 5: 0.6, 9: 0.4 }));
  ok(Math.abs(o[5] - 1) < 1e-6 && Math.abs(o[3] - L.DYN_FLOOR) < 0.02 && o[9] > o[3] && o[9] < o[5], 'amplitude recalée : max = 1, min = plancher ' + o[3].toFixed(2));
  ok(Math.abs(st.lo - 3) < 0.1 && Math.abs(st.hi - 11) < 0.3, 'plage = plus basse − 1 rang … plus haute + 1 rang : ' + st.lo.toFixed(2) + ' – ' + st.hi.toFixed(2));
  // élargissement immédiat, resserrement lent
  const a = L.dynScale(st, mk({ 3: 0.5, 60: 0.5 })); ok(st.hi > 30, 'élargissement rapide dès la 1re image (hi = ' + st.hi.toFixed(1) + ')');
  const hiAvant = st.hi; L.dynScale(st, mk({ 3: 0.5, 5: 0.5 })); ok(st.hi < hiAvant && st.hi > hiAvant * 0.8, 'resserrement doux');
  // silence : rien d'actif, échelles conservées
  const s0 = { lo: st.lo, hi: st.hi }; o = L.dynScale(st, new Float32Array(80)); ok(o.every(v => v === 0) && st.lo === s0.lo && st.hi === s0.hi, 'silence : image vide, échelles inchangées');
  // bornes : plage toujours dans [1, 80]
  st = L.newDyn(); for (let k = 0; k < 100; k++) L.dynScale(st, mk({ 0: 0.9 })); ok(st.lo >= 1 && st.hi <= 80 && st.hi / st.lo >= 2.9, 'note à 50 Hz : bornes respectées (' + st.lo.toFixed(2) + ' – ' + st.hi.toFixed(2) + ')');
  st = L.newDyn(); for (let k = 0; k < 100; k++) L.dynScale(st, mk({ 79: 0.9 })); ok(st.lo >= 1 && st.hi <= 80 && st.hi / st.lo >= 2.9, 'note à 4000 Hz : bornes respectées (' + st.lo.toFixed(2) + ' – ' + st.hi.toFixed(2) + ')');
}
// couleur relative
{
  const mk = (o) => { const b = new Float32Array(80); Object.entries(o).forEach(([i, v]) => b[i] = v); return b; };
  const A = L.newHue(), B2 = L.newHue();
  for (let k = 0; k < 100; k++) { L.hueSpan(A, mk({ 0: 0.5, 9: 0.5 })); L.hueSpan(B2, mk({ 39: 0.5, 70: 0.5 })); }
  ok(Math.abs(A.a - 1) < 0.05 && Math.abs(A.b - 10) < 0.2, 'plage de couleur 50–500 Hz : ' + A.a.toFixed(2) + ' – ' + A.b.toFixed(2));
  ok(Math.abs(B2.a - 40) < 0.5 && Math.abs(B2.b - 71) < 0.5, 'plage de couleur 2000–3550 Hz : ' + B2.a.toFixed(2) + ' – ' + B2.b.toFixed(2));
  const h = (st, r) => 1 - Math.min(1, Math.max(0, (Math.log(r) - Math.log(st.a)) / (Math.log(st.b) - Math.log(st.a))));
  ok(Math.abs(h(A, A.a) - h(B2, B2.a)) < 1e-9 && h(A, A.a) === 1 && Math.abs(h(B2, B2.b)) < 1e-9, 'la plus basse a la même teinte quelle que soit sa fréquence');
  const s0 = { a: A.a, b: A.b }; L.hueSpan(A, new Float32Array(80)); ok(A.a === s0.a && A.b === s0.b, 'silence : couleurs inchangées');
}
// plage adaptative MAIS bornée par le filtre Min/Max
{
  const mk = (o) => { const b = new Float32Array(80); Object.entries(o).forEach(([i, v]) => b[i] = v); return b; };
  const bd = { lo: 4, hi: 40 };   // 200–2000 Hz
  let st = L.newDyn(); for (let k = 0; k < 300; k++) L.dynScale(st, mk({ 5: 0.6, 19: 0.9 }), bd);
  ok(Math.abs(st.lo - 5) < 0.2 && Math.abs(st.hi - 21) < 0.5, 'elle s\'adapte aux bandes actives (rangs 6 et 20) : ' + st.lo.toFixed(2) + ' – ' + st.hi.toFixed(2));
  st = L.newDyn(); for (let k = 0; k < 300; k++) L.dynScale(st, mk({ 6: 0.6, 8: 0.9 }), { lo: 4, hi: 12 });
  ok(st.lo >= 3.5 - 1e-9 && st.hi <= 12.5 + 1e-9, 'mais jamais hors de la sélection 200–600 Hz : ' + st.lo.toFixed(2) + ' – ' + st.hi.toFixed(2));
  st = L.newDyn(); for (let k = 0; k < 300; k++) L.dynScale(st, mk({ 5: 0.6, 19: 0.9 }), bd);
  const hi0 = st.hi; L.dynScale(st, mk({ 5: 0.6, 35: 0.9 }), bd); ok(st.hi > hi0 + 5, 'élargissement immédiat à l\'apparition d\'une bande plus aiguë');
  st = L.newDyn(); for (let k = 0; k < 5; k++) L.dynScale(st, new Float32Array(80), { lo: 10, hi: 20 });
  ok(st.lo >= 9.5 && st.hi <= 20.5, 'en silence l\'échelle reste dans la sélection : ' + st.lo.toFixed(1) + ' – ' + st.hi.toFixed(1));
  st = L.newDyn(); for (let k = 0; k < 200; k++) L.dynScale(st, mk({ 0: 0.5 }), { lo: 1, hi: 80 }); ok(st.lo >= 1 && st.hi <= 80, 'plage complète : bornes 1 – 80');
  st = L.newDyn(); for (let k = 0; k < 100; k++) L.dynScale(st, mk({ 19: 0.7 }), { lo: 19, hi: 21 }); ok(st.lo >= 18.5 && st.hi <= 21.5, 'sélection étroite (950–1050 Hz) respectée : ' + st.lo.toFixed(2) + ' – ' + st.hi.toFixed(2));
}
console.log(n + ' vérifications OK');
