"use strict";
// Perfil del inversor → estrategia. Mismo cálculo que gestor/perfil.py, para ver el resultado antes de guardar.
// El gestor lo recalcula al ejecutarse y es su resultado el que manda.

(function () {
  const CAP = { muy_buena: 0.80, estable: 0.60, ajustada: 0.35, sin_ingresos: 0.15 };
  const TXT = { muy_buena: "muy buena", estable: "estable", ajustada: "ajustada", sin_ingresos: "sin ingresos" };
  const MODELO_DEF = { activos: [
    { clase: "RV", rent: 0.069, ter: 0.0012, vol: 0.15 },
    { clase: "RF", rent: 0.024, ter: 0.0015, vol: 0.02 },
    { clase: "MON", rent: 0.018, ter: 0.0013, vol: 0.003 }],
    correlaciones: [[1, 0.1, 0], [0.1, 1, 0.4], [0, 0.4, 1]] };

  function erf(x) { // Abramowitz-Stegun 7.1.26
    const s = Math.sign(x); x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }
  const phi = (x) => 0.5 * (1 + erf(x / Math.SQRT2));

  function probPerdida(w, T, modelo, fRf) {
    const A = modelo.activos, idx = {}; A.forEach((a, i) => (idx[a.clase] = i));
    const p = new Array(A.length).fill(0);
    p[idx.RV] = w; p[idx.RF] = (1 - w) * fRf; p[idx.MON] = (1 - w) * (1 - fRf);
    const muAr = A.map((a) => Math.expm1(Math.log1p(a.rent - a.ter) + a.vol * a.vol / 2));
    let m = 0, v = 0;
    for (let i = 0; i < A.length; i++) { m += p[i] * muAr[i]; for (let j = 0; j < A.length; j++) v += p[i] * p[j] * A[i].vol * A[j].vol * modelo.correlaciones[i][j]; }
    const s = Math.sqrt(v), mLog = Math.log1p(m) - v / 2;
    return s > 0 ? phi(-mLog * Math.sqrt(T) / s) : 0;
  }

  function calcular(perfil, modelo, colchonMeses) {
    modelo = modelo && modelo.activos ? modelo : MODELO_DEF;
    const ingresos = perfil.ingresos || "estable", L = Number(perfil.perdida_max ?? 0.185), objetivo = perfil.objetivo || "crecer";
    let T = Number(perfil.horizonte_anos || 5);
    if (objetivo === "meta" && perfil.fecha_meta) {
      const [y, m] = perfil.fecha_meta.split("-").map(Number), hoy = new Date();
      T = Math.max(0.5, (y - hoy.getFullYear()) + (m - (hoy.getMonth() + 1)) / 12);
    }
    const fRf = T < 2 ? 0.25 : T < 3 ? 0.4 : 0.5;
    const wTol = (L - 0.025) / 0.532;
    let wHor = 0;
    for (let w = 0; w <= 1.0001; w += 0.005) if (probPerdida(w, T, modelo, fRf) <= 0.10) wHor = Math.round(w * 1000) / 1000;
    const lim = { tolerancia: wTol, horizonte: wHor, capacidad: CAP[ingresos] ?? 0.6 };
    const p1 = (x) => (x * 100).toLocaleString("es-ES", { maximumFractionDigits: 1 }) + " %";
    const razones = [
      `Tolerancia: aceptas perder hasta un ${Math.round(L * 100)} % → renta variable como mucho ${p1(wTol)}.`,
      `Horizonte de ${T.toLocaleString("es-ES", { maximumFractionDigits: 1 })} años: para que la probabilidad de acabar perdiendo sea ≤ 10 % → como mucho ${p1(wHor)}.`,
      `Capacidad con ingresos «${TXT[ingresos]}» → como mucho ${p1(lim.capacidad)}.`];
    if (colchonMeses != null && colchonMeses < 3) { lim.colchon = 0.2; razones.push(`Colchón de emergencia de ${colchonMeses.toLocaleString("es-ES", { maximumFractionDigits: 1 })} meses (< 3) → como mucho 20 % hasta completarlo.`); }
    if (objetivo === "conservar") { lim.objetivo = 0.2; razones.push("Objetivo «conservar» → como mucho 20 %."); }
    const clave = Object.keys(lim).reduce((a, b) => (lim[a] <= lim[b] ? a : b));
    const w = Math.min(0.8, Math.max(0.05, Math.round(lim[clave] / 0.005) * 0.005));
    const banda = w >= 0.2 ? 0.10 : Math.max(0.03, w / 2);
    const limites = [Math.max(0, w - banda), Math.min(0.95, w + banda)];
    return { peso_RV_base: w, limites_RV: limites, reparto_conservador_RF: fRf, limite_que_manda: clave, razones,
      prob_perdida: probPerdida(w, T, modelo, fRf), caida_peor_caso: 0.557 * w + 0.025 * (1 - w), horizonte_anos: T };
  }

  window.Estrategia = { calcular };
})();
