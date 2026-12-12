"use strict";
// Asistente de consulta local: responde con los datos de la app y los documentos del gestor.
// No usa ningún servicio externo de IA: interpreta la pregunta con reglas y busca en los textos (TF-IDF).

(function () {
  const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const PARADAS = new Set("el la los las un una unos unas de del al a en y o que me mi mis cuanto cuanta cuantos cuantas he has ha es son por para con sin como cual cuales que se lo le les su sus este esta estos estas ese esa mes ano dia dias semana hoy ayer gastado gaste gasto gastos pagado pague pagos pago dinero total euros eur cuando donde hay tengo tiene muy mas menos sobre entre".split(" "));
  const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  const eur = (x) => { try { return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", useGrouping: "always" }).format(x || 0); } catch (e) { return (x || 0).toFixed(2) + " €"; } };
  const pct = (x) => new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format((x || 0) * 100) + " %";
  const iso = (d) => d.toISOString().slice(0, 10);
  const fecha = (s) => { const [y, m, d] = s.split("-").map(Number); return `${d}/${m}/${y}`; };

  function periodo(q) {
    const hoy = new Date(); hoy.setHours(12, 0, 0, 0);
    const d0 = (d) => { const x = new Date(d); x.setHours(12, 0, 0, 0); return x; };
    let m;
    if (/\bhoy\b/.test(q)) return { desde: iso(hoy), hasta: iso(hoy), texto: "hoy" };
    if (/\bayer\b/.test(q)) { const a = d0(hoy); a.setDate(a.getDate() - 1); return { desde: iso(a), hasta: iso(a), texto: "ayer" }; }
    if ((m = q.match(/ultim[oa]s?\s+(\d+)\s+dias/))) { const a = d0(hoy); a.setDate(a.getDate() - Number(m[1]) + 1); return { desde: iso(a), hasta: iso(hoy), texto: `los últimos ${m[1]} días` }; }
    if (/esta semana/.test(q)) { const a = d0(hoy); a.setDate(a.getDate() - ((a.getDay() + 6) % 7)); return { desde: iso(a), hasta: iso(hoy), texto: "esta semana" }; }
    if (/mes pasado|ultimo mes/.test(q)) { const a = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1, 12); const b = new Date(hoy.getFullYear(), hoy.getMonth(), 0, 12); return { desde: iso(a), hasta: iso(b), texto: "el mes pasado" }; }
    if (/este mes/.test(q)) { const a = new Date(hoy.getFullYear(), hoy.getMonth(), 1, 12); return { desde: iso(a), hasta: iso(hoy), texto: "este mes" }; }
    if (/este ano/.test(q)) { const a = new Date(hoy.getFullYear(), 0, 1, 12); return { desde: iso(a), hasta: iso(hoy), texto: "este año" }; }
    for (let i = 0; i < 12; i++) {
      const r = new RegExp(`\\b${MESES[i]}\\b(?:\\s+(?:de\\s+)?(\\d{4}))?`);
      if ((m = q.match(r))) {
        let y = m[1] ? Number(m[1]) : hoy.getFullYear();
        if (!m[1] && i > hoy.getMonth()) y -= 1;
        const a = new Date(y, i, 1, 12), b = new Date(y, i + 1, 0, 12);
        return { desde: iso(a), hasta: iso(b), texto: `en ${MESES[i]} de ${y}` };
      }
    }
    return null;
  }

  function filtrarMovs(ctx, q, sentido) {
    const per = periodo(q);
    const etqs = (ctx.gastos?.etiquetas || []).filter((e) => q.includes(norm(e)));
    let movs = (ctx.gastos?.movimientos || []).filter((m) => !sentido || m.sentido === sentido);
    if (per) movs = movs.filter((m) => m.fecha >= per.desde && m.fecha <= per.hasta);
    let clave = null;
    if (etqs.length) movs = movs.filter((m) => (m.etiquetas || []).some((e) => etqs.includes(e)));
    else {
      const palabras = q.split(/[^a-z0-9ñ]+/).filter((w) => w.length > 2 && !PARADAS.has(w) && !MESES.includes(w)
        && !/^(enviad|recibid|ingres|cobr|ultim|semana|pasado|cuanto|gast|pag|compr|euro|dinero)/.test(w));
      const cand = palabras.filter((w) => movs.some((m) => norm(m.concepto + " " + (m.nota || "")).includes(w)));
      if (cand.length) { clave = cand.join(" "); movs = movs.filter((m) => cand.every((w) => norm(m.concepto + " " + (m.nota || "")).includes(w))); }
    }
    return { movs, per, etqs, clave };
  }
  const listaMovs = (movs, n = 5) => movs.slice(0, n).map((m) => `· ${fecha(m.fecha)}  ${m.concepto}  ${m.sentido === "enviado" ? "−" : "+"}${eur(m.importe)}`).join("\n");
  const ordenar = (movs) => movs.slice().sort((a, b) => (a.fecha < b.fecha ? 1 : -1));

  // ---- búsqueda en documentos (TF-IDF simple) ----
  function trozos(docs) {
    const out = [];
    for (const d of docs) {
      const partes = d.texto.split(/\n(?=##\s)/);
      for (const p of partes) {
        const titulo = (p.match(/^##\s+(.+)/) || [null, d.titulo])[1];
        const cuerpo = p.replace(/^#+\s+.+\n?/, "").trim();
        if (cuerpo.length > 20) out.push({ titulo, fuente: d.titulo, texto: cuerpo, tokens: norm(titulo + " " + cuerpo).split(/[^a-z0-9ñ]+/).filter((w) => w.length > 2 && !PARADAS.has(w)) });
      }
    }
    return out;
  }
  function buscar(ctx, q) {
    const T = trozos(ctx.docs || []);
    if (!T.length) return null;
    const qs = q.split(/[^a-z0-9ñ]+/).filter((w) => w.length > 2 && !PARADAS.has(w));
    if (!qs.length) return null;
    const df = {}; T.forEach((t) => new Set(t.tokens).forEach((w) => (df[w] = (df[w] || 0) + 1)));
    let mejor = null, max = 0;
    for (const t of T) {
      let s = 0, cubre = 0;
      for (const w of qs) {
        const tf = t.tokens.filter((x) => x === w || (w.length > 4 && x.startsWith(w.slice(0, -1)))).length;
        if (tf) { s += (1 + Math.log(tf)) * Math.log(1 + T.length / (df[w] || 1)); cubre++; }
      }
      if (cubre / qs.length < 0.6) continue;          // la sección debe contener la mayoría de las palabras clave
      if (norm(t.titulo).split(/\s+/).some((w) => qs.includes(w))) s *= 1.5;
      if (s > max) { max = s; mejor = t; }
    }
    if (!mejor || max < 1.5) return null;
    const texto = mejor.texto.length > 900 ? mejor.texto.slice(0, 900).replace(/\s+\S*$/, "") + "…" : mejor.texto;
    return { texto, fuente: `${mejor.fuente} › ${mejor.titulo}` };
  }

  function definicion(ctx, q) {
    const m = q.match(/(?:que es|que significa|define|definicion de)\s+(?:el |la |los |las |un |una )?(.+)/);
    if (!m) return null;
    const term = m[1].trim().split(/\s+/).slice(0, 3).join(" ");
    const fund = (ctx.docs || []).find((d) => d.titulo === "Fundamentos");
    if (!fund) return null;
    const lineas = fund.texto.split("\n").filter((l) => /^-\s/.test(l));
    const l = lineas.find((x) => norm(x).replace(/^-\s*/, "").startsWith(term.split(" ")[0]));
    return l ? { texto: l.replace(/^-\s*/, ""), fuente: "Fundamentos › Glosario" } : null;
  }

  function responder(pregunta, ctx) {
    const q = norm(pregunta).replace(/[¿?¡!.,;:%]/g, " ").replace(/\s+/g, " ").trim();
    const def = definicion(ctx, q);
    if (def) return def;
    const d = ctx.datos, g = ctx.gastos || { movimientos: [], etiquetas: [] };
    const saldoCorriente = ctx.saldoCorriente ? ctx.saldoCorriente() : 0;
    const r0c = (ctx.cuentas?.cuentas || []).find((c) => c.id === "riesgo0") || {};
    const riesgo0 = r0c.saldo || 0;

    // gastos por etiqueta
    if (/(en que|donde).*(gasto|gaste|gastado)|por etiqueta|reparto de (los )?gastos/.test(q)) {
      const { movs, per } = filtrarMovs(ctx, q.replace(/por etiqueta/, ""), "enviado");
      if (!movs.length) return { texto: `No hay gastos registrados${per ? " " + per.texto : ""}.` };
      const suma = {}; movs.forEach((m) => (m.etiquetas?.length ? m.etiquetas : ["Sin etiqueta"]).forEach((e) => (suma[e] = (suma[e] || 0) + m.importe)));
      const filas = Object.entries(suma).sort((a, b) => b[1] - a[1]).map(([e, v]) => `· ${e}: ${eur(v)}`).join("\n");
      return { texto: `Gastos por etiqueta${per ? " " + per.texto : ""}:\n${filas}`, fuente: "Registro de gastos" };
    }
    // gastos / ingresos
    const esGasto = /gast|pagad|pague|pagos|enviad|compr/.test(q);
    const esIngreso = /ingres|recibid|cobr|me han pagado|entrad/.test(q);
    if ((esGasto || esIngreso) && !/ultim(o|os) (pagos|movimientos)/.test(q)) {
      const sentido = esIngreso && !esGasto ? "recibido" : "enviado";
      const { movs, per, etqs, clave } = filtrarMovs(ctx, q, sentido);
      const total = movs.reduce((a, m) => a + m.importe, 0);
      const que = etqs.length ? ` en ${etqs.join(", ")}` : clave ? ` en «${clave}»` : "";
      if (!movs.length) return { texto: `No encuentro ${sentido === "enviado" ? "pagos" : "ingresos"}${que}${per ? " " + per.texto : ""} en el registro.`, fuente: "Registro de gastos" };
      const verbo = sentido === "enviado" ? "Has gastado" : "Has recibido";
      return { texto: `${verbo} ${eur(total)}${que}${per ? " " + per.texto : ""}, en ${movs.length} movimiento${movs.length > 1 ? "s" : ""}.\n${listaMovs(ordenar(movs))}`, fuente: "Registro de gastos" };
    }
    if (/ultim(o|os) (pagos|movimientos|gastos)|movimientos recientes/.test(q)) {
      const movs = ordenar(g.movimientos);
      return movs.length ? { texto: "Últimos movimientos:\n" + listaMovs(movs, 8), fuente: "Registro de gastos" } : { texto: "Aún no hay movimientos registrados en la cuenta corriente." };
    }
    if (/interes|tae|remunera/.test(q) && !/que es/.test(q)) {
      return typeof r0c.tae === "number"
        ? { texto: `La cuenta de renta fija · riesgo 0 tiene ${eur(riesgo0)} al ${pct(r0c.tae)} TAE: unos ${eur(riesgo0 * r0c.tae)} brutos al año (${eur(riesgo0 * r0c.tae / 12)} al mes), unos ${eur(riesgo0 * r0c.tae * 0.81)} netos tras la retención del 19 %.`, fuente: "Datos de la app" }
        : { texto: "Aún no has indicado el interés de la cuenta de renta fija · riesgo 0. Puedes ponerlo en Cartera › Otras cuentas." };
    }
    // saldos
    if (/saldo|patrimonio|cuanto tengo|cuanto dinero|valor (de la|total)|total invertido|cuenta corriente|riesgo 0|riesgo cero/.test(q) && d) {
      const total = d.total + saldoCorriente + riesgo0;
      return { texto: `Patrimonio total: ${eur(total)}.\n· Cartera de fondos: ${eur(d.total)} (aportado ${eur(d.aportado)}, resultado ${eur(d.total - d.aportado)})${d.modo === "simulacion" ? " · en simulación" : ""}\n· Cuenta corriente: ${eur(saldoCorriente)}\n· Renta fija · riesgo 0: ${eur(riesgo0)}${typeof r0c.tae === "number" ? ` al ${pct(r0c.tae)} TAE (unos ${eur(riesgo0 * r0c.tae)} brutos al año)` : ""}\nDatos del ${fecha(d.fecha)}.`, fuente: "Datos de la app" };
    }
    // avisos y traspasos
    if (/aviso|rebalance|traspaso|tengo que (hacer|mover)|hay que mover/.test(q) && d) {
      if (d.traspaso_en_curso) return { texto: `Hay un traspaso en curso desde el ${fecha(d.traspaso_en_curso.fecha)}:\n` + d.traspaso_en_curso.ops.map((o) => `· ${o.eur > 0 ? "Comprar" : "Vender"} ${o.nombre}: ${eur(Math.abs(o.eur))}`).join("\n"), fuente: "Datos de la app" };
      return { texto: d.avisos.length ? "Avisos de hoy:\n· " + d.avisos.join("\n· ") : "No hay nada que hacer hoy: la cartera está dentro de las bandas.", fuente: "Datos de la app" };
    }
    // estrategia según el perfil
    if (/estrategia|perfil|cuanto riesgo|por que (tanto|tan poco)/.test(q) && d) {
      if (!d.estrategia) return { texto: "Aún no has guardado tu perfil: el gestor usa la configuración inicial (30 % de renta variable). Puedes definirlo en Mi estrategia.", fuente: "Datos de la app" };
      return { texto: `Tu estrategia: ${pct(d.estrategia.peso_RV_base)} de renta variable base (el gestor puede moverla entre ${pct(d.estrategia.limites_RV[0])} y ${pct(d.estrategia.limites_RV[1])}).\n· ` + d.estrategia.razones.join("\n· "), fuente: "Mi estrategia (calculada por el gestor)" };
    }
    // objetivo y aprendizaje
    if (/objetivo|cuanta renta variable|peso (de|en) (la )?renta variable|por que (un |el )?30/.test(q) && d) {
      const doc = buscar(ctx, "por que 30 renta variable caida maxima monte carlo merton");
      return { texto: `Objetivo de renta variable: ${pct(d.objetivo_rv)} (óptimo de hoy según media-CVaR: ${pct(d.w_opt)}; límites ${pct(d.limites_rv[0])}–${pct(d.limites_rv[1])}).\n\n${doc ? doc.texto : ""}`, fuente: doc ? doc.fuente : "Datos de la app" };
    }
    if (/aprend|hipotesis|regimen|volatilidad|cvar|rentabilidad esperada/.test(q) && d && !/que es/.test(q)) {
      const a = d.aprende;
      return { texto: `Lo aprendido hasta el ${fecha(d.fecha)} (${a.dias} días de datos propios):\n· Peso de las hipótesis previas: ${pct(a.peso_prior_mu)} en rentabilidades y ${pct(a.peso_prior_cov)} en riesgos.\n· Régimen de mercado: ${a.regimen}.\n· Rentabilidad esperada anual: RV ${pct(a.rent.RV)}, RF ${pct(a.rent.RF)}, monetario ${pct(a.rent.MON)}.\n· Volatilidad anual: RV ${pct(a.vol.RV)}, RF ${pct(a.vol.RF)}, monetario ${pct(a.vol.MON)}.\n· CVaR 95 % a un mes: ${pct(a.cvar_mensual)}.`, fuente: "Datos de la app" };
    }
    if (/fondos?|isin|comision|ter\b|cartera tengo|que tengo invertido/.test(q) && d && !/que es/.test(q)) {
      return { texto: "Fondos de la cartera:\n" + d.fondos.map((f) => `· ${f.nombre} (${f.isin}): ${eur(f.valor)}, peso ${pct(f.peso)}, objetivo ${pct(f.objetivo)}`).join("\n"), fuente: "Datos de la app" };
    }
    // documentos
    const doc = buscar(ctx, q);
    if (doc) return doc;
    return { texto: "No encuentro eso en tus datos ni en los documentos del gestor. Prueba, por ejemplo:\n· ¿Cuánto he gastado este mes?\n· ¿En qué gasto más?\n· ¿Cuál es mi patrimonio?\n· ¿Por qué un 30 % en renta variable?\n· ¿Qué es el CVaR?" };
  }

  window.Bot = { responder, norm };
})();
