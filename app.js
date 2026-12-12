"use strict";
// Gestor de inversiones · app web instalable.
// Lee data/app.json del repositorio privado con un token que se guarda solo en este dispositivo.

const COLOR = { RV: "#1D4ED8", RF: "#F59E0B", MON: "#CBD5E1" };
const BLOQUE = { RV: "Renta variable mundial", RF: "Renta fija corto plazo", MON: "Monetario" };
const REPO_DEF = "Igomezesp/gestor-inversiones";
const vista = document.getElementById("vista");
let datos = null;
let cuentas = null, gastos = null;          // { obj, sha }
let docs = null;                            // documentos para el chat
let perfil = null;                          // { obj, sha } de data/perfil.json
const PERFIL_DEF = { ingresos: "estable", objetivo: "crecer", horizonte_anos: 5, fecha_meta: "", perdida_max: 0.185, gastos_mensuales: "", colchon_externo: "" };
const chatLog = [];
const filtro = { texto: "", etqs: [], sentido: "todos", min: "", max: "", orden: "fecha-desc", editando: null, nuevo: false };

// ---------- utilidades ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const FMT_EUR = (() => { try { return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", useGrouping: "always" }); }
  catch (e) { return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }); } })();
const eur = (x) => FMT_EUR.format(x || 0);
const pct = (x, d = 1) => new Intl.NumberFormat("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d }).format((x || 0) * 100) + " %";
const fechaLarga = (iso) => { const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"][m - 1]} ${y}`; };
function guardado(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }
const conf = () => ({ token: guardado("gestor_token"), repo: guardado("gestor_repo") || REPO_DEF });
function toast(t) { const el = document.getElementById("toast"); el.textContent = t; el.classList.add("ver"); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("ver"), 3500); }

// ---------- API de GitHub ----------
async function api(ruta, opciones = {}) {
  const { token, repo } = conf();
  const r = await fetch(`https://api.github.com/repos/${repo}${ruta}`, {
    ...opciones,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(opciones.headers || {}) },
  });
  if (!r.ok) { const e = new Error(`GitHub respondió ${r.status}`); e.status = r.status; throw e; }
  return r.status === 204 ? null : r;
}
const b64aTexto = (b) => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\n/g, "")), (c) => c.charCodeAt(0)));
const textoAb64 = (t) => { let s = ""; new TextEncoder().encode(t).forEach((b) => (s += String.fromCharCode(b))); return btoa(s); };

async function cargar() {
  const r = await api(`/contents/data/app.json?t=${Date.now()}`, { headers: { Accept: "application/vnd.github.raw+json" }, cache: "no-store" });
  datos = await r.json();
  guardado("gestor_cache", JSON.stringify(datos));
  return datos;
}
async function anadirMovimiento(fila) {
  const r = await (await api(`/contents/data/movimientos.csv?t=${Date.now()}`, { cache: "no-store" })).json();
  let csv = b64aTexto(r.content);
  if (!csv.endsWith("\n")) csv += "\n";
  csv += fila + "\n";
  await api("/contents/data/movimientos.csv", { method: "PUT",
    body: JSON.stringify({ message: "App: " + fila.split(",")[1], content: textoAb64(csv), sha: r.sha }) });
}
async function leerJSON(ruta) {
  const r = await (await api(`/contents/${ruta}?t=${Date.now()}`, { cache: "no-store" })).json();
  return { obj: JSON.parse(b64aTexto(r.content)), sha: r.sha };
}
async function escribirJSON(ruta, actual, mensaje) {
  const cuerpo = JSON.stringify(actual.obj, null, 1) + "\n";
  const r = await (await api(`/contents/${ruta}`, { method: "PUT",
    body: JSON.stringify({ message: "App: " + mensaje, content: textoAb64(cuerpo), sha: actual.sha }) })).json();
  actual.sha = r.content.sha;
  guardado("gestor_cache_" + ruta, JSON.stringify(actual.obj));
}
async function cargarCuentas() {
  try { cuentas = await leerJSON("data/cuentas.json"); gastos = await leerJSON("data/gastos.json"); }
  catch (e) {
    const c = guardado("gestor_cache_data/cuentas.json"), g = guardado("gestor_cache_data/gastos.json");
    if (c && g) { cuentas = { obj: JSON.parse(c), sha: null }; gastos = { obj: JSON.parse(g), sha: null }; } else throw e;
  }
  guardado("gestor_cache_data/cuentas.json", JSON.stringify(cuentas.obj));
  guardado("gestor_cache_data/gastos.json", JSON.stringify(gastos.obj));
}
// Escritura con reintento: si el archivo cambió en el repositorio (409), se relee y se reaplica el cambio
async function modificar(cual, cambio, mensaje) {
  const ruta = cual === "gastos" ? "data/gastos.json" : "data/cuentas.json";
  for (let i = 0; i < 2; i++) {
    const actual = cual === "gastos" ? gastos : cuentas;
    if (!actual.sha) { const n = await leerJSON(ruta); actual.obj = n.obj; actual.sha = n.sha; }
    cambio(actual.obj);
    try { await escribirJSON(ruta, actual, mensaje); return; }
    catch (e) { if (e.status !== 409 && e.status !== 422) throw e; const n = await leerJSON(ruta); actual.obj = n.obj; actual.sha = n.sha; }
  }
  throw new Error("conflicto al guardar");
}
const saldoCorriente = () => {
  const c = cuentas?.obj.cuentas.find((x) => x.id === "corriente"); if (!c) return 0;
  return (c.saldo_base || 0) + (gastos?.obj.movimientos || []).reduce((a, m) => a + (m.sentido === "recibido" ? m.importe : -m.importe), 0);
};
const saldoRiesgo0 = () => cuentas?.obj.cuentas.find((x) => x.id === "riesgo0")?.saldo || 0;
async function cargarPerfil() {
  try { perfil = await leerJSON("data/perfil.json"); }
  catch (e) { if (e.status === 404) perfil = { obj: { ...PERFIL_DEF }, sha: null }; else throw e; }
}
function colchonMeses(p) {
  let gasto = parseFloat(p.gastos_mensuales);
  if (!(gasto > 0) && gastos) {
    const lim = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
    const env = gastos.obj.movimientos.filter((m) => m.sentido === "enviado" && m.fecha >= lim).reduce((a, m) => a + m.importe, 0);
    gasto = env > 0 ? env / 3 : NaN;
  }
  if (!(gasto > 0)) return null;
  return (saldoCorriente() + saldoRiesgo0() + (parseFloat(p.colchon_externo) || 0)) / gasto;
}
async function cargarDocs() {
  if (docs) return docs;
  const out = [];
  const leer = async (ruta, titulo) => { try { const r = await api(`/contents/${ruta}`, { headers: { Accept: "application/vnd.github.raw+json" } }); out.push({ titulo, texto: await r.text() }); } catch (e) {} };
  await leer("docs/fundamentos.md", "Fundamentos");
  await leer("informes/ultimo.md", "Último informe diario");
  try {
    const lista = await (await api("/contents/informes")).json();
    const revs = lista.filter((f) => /^revision-mensual-.*\.md$/.test(f.name)).map((f) => f.name).sort().slice(-6);
    for (const n of revs) await leer("informes/" + n, "Revisión " + n.replace("revision-mensual-", "").replace(".md", ""));
  } catch (e) {}
  if (out.length) { docs = out; guardado("gestor_cache_docs", JSON.stringify(out)); }
  else { try { docs = JSON.parse(guardado("gestor_cache_docs") || "[]"); } catch (e) { docs = []; } }
  return docs;
}
async function lanzarGestor() {
  try { await api("/actions/workflows/diario.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) }); return true; }
  catch (e) { return false; }
}
const hoyISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });

// ---------- vistas ----------
function avisoCaducidad() {
  const c = guardado("gestor_caduca"); if (!c) return "";
  const dias = Math.ceil((new Date(c + "T00:00:00") - new Date()) / 86400000);
  if (dias > 30) return "";
  return `<a href="#ajustes" class="error" style="display:block">${dias > 0 ? `El token de acceso caduca en ${dias} días` : "El token de acceso ha caducado"}: genera uno nuevo y pégalo en Ajustes.</a>`;
}
function cabecera(titulo, sub) {
  const sim = datos && datos.modo === "simulacion" ? '<span class="chip">Simulación</span>' : "";
  const engranaje = `<a href="#ajustes" class="engranaje" aria-label="Ajustes"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg></a>`;
  return `${avisoCaducidad()}<div class="cabecera"><div><h1>${esc(titulo)}</h1>${sub ? `<div class="suave">${esc(sub)}</div>` : ""}</div><div style="display:flex;align-items:center;gap:8px">${sim}${engranaje}</div></div>`;
}

function bloqueCuentas() {
  if (!cuentas) return "";
  const total = datos.total + saldoCorriente() + saldoRiesgo0();
  const r0 = cuentas.obj.cuentas.find((c) => c.id === "riesgo0") || {};
  const tae = typeof r0.tae === "number" ? r0.tae : null;
  let linObj = `<span class="suave">${tae === null ? "Sin interés indicado" : `Interés ${pct(tae, 2)} TAE`}</span>`;
  if (tae !== null && saldoRiesgo0() > 0) {
    const anual = saldoRiesgo0() * tae;
    linObj = `<span class="suave">Interés ${pct(tae, 2)} TAE · unos ${eur(anual)} al año (${eur(anual / 12)} al mes) brutos; con la retención del 19 %, unos ${eur(anual * 0.81)} netos al año.</span>`;
  }
  const ed = filtro.editCuenta;
  return `<section class="tarjeta"><div class="cabecera"><h2>Otras cuentas</h2><span class="suave">Patrimonio total ${eur(total)}</span></div>
    <div class="cuenta"><a href="#gastos"><b style="font-size:14px">Cuenta corriente (tarjeta)</b><div class="suave">Ver gastos y movimientos</div></a><b>${eur(saldoCorriente())}</b></div>
    ${ed === "corriente" ? `<div class="fila"><input class="campo" type="number" id="ccval" inputmode="decimal" step="0.01" value="${saldoCorriente().toFixed(2)}" aria-label="Saldo de la cuenta corriente"><button class="boton" id="ccok" style="flex:0 0 auto">Guardar</button><button class="boton sec" data-cancela style="flex:0 0 auto">Cancelar</button></div><span class="suave">Corrige el saldo sin crear movimientos.</span>`
      : `<button class="enlace" data-edcuenta="corriente">Editar saldo de la cuenta corriente</button>`}
    <div class="cuenta"><div><b style="font-size:14px">Renta fija · riesgo 0</b><div class="suave">Cuenta remunerada o depósito</div></div><b>${eur(saldoRiesgo0())}</b></div>
    ${linObj}
    ${ed === "riesgo0" ? `<div class="fila"><div><label for="r0">Saldo (€)</label><input class="campo" type="number" id="r0" inputmode="decimal" step="0.01" value="${saldoRiesgo0()}"></div>
        <div><label for="r0p">Interés (TAE %)</label><input class="campo" type="number" id="r0p" inputmode="decimal" step="0.01" min="0" max="20" value="${tae === null ? "" : Math.round(tae * 10000) / 100}" placeholder="Ej.: 2,5"></div></div></div>
        <div class="botones"><button class="boton" id="r0ok">Guardar</button><button class="boton sec" data-cancela>Cancelar</button></div>`
      : `<button class="enlace" data-edcuenta="riesgo0">Editar saldo e interés de riesgo 0</button>`}</section>`;
}
function vCartera() {
  const d = datos, res = d.total - d.aportado;
  const barra = d.fondos.map((f) => `<div style="width:${(f.peso * 100).toFixed(2)}%;background:${COLOR[f.clase]}"></div>`).join("");
  const pendAj = JSON.parse(guardado("gestor_ajustes_pend") || "{}");
  const fondos = d.fondos.map((f) => `
    <div class="fondo"><span class="punto" style="background:${COLOR[f.clase]}"></span>
      <div class="nombre"><span>${BLOQUE[f.clase]}</span><span class="suave">${esc(f.corto)}</span></div>
      <div class="valor"><b>${eur(f.valor)}</b><span class="suave">${pct(f.peso)} · obj. ${pct(f.objetivo)}</span></div></div>
    ${pendAj[f.isin] && pendAj[f.isin].t > Date.parse(d.generado) ? `<span class="suave" style="color:var(--azul);padding-left:20px">Ajuste a ${eur(pendAj[f.isin].v)} pendiente de aplicar</span>` : ""}
    ${filtro.editFondo === f.isin ? `<div class="fila"><input class="campo" type="number" id="fval" inputmode="decimal" step="0.01" min="0" value="${f.valor.toFixed(2)}" aria-label="Valor actual de ${esc(f.corto)}"><button class="boton" id="fok" style="flex:0 0 auto">Guardar</button><button class="boton sec" data-cancela style="flex:0 0 auto">Cancelar</button></div>
      <span class="suave">Pon lo que vale hoy según MyInvestor. No cuenta como aportación: si has metido dinero nuevo, usa "Registrar aportación".</span>`
      : `<button class="enlace" data-edfondo="${esc(f.isin)}" style="padding:0 0 4px 20px;font-size:13px">Editar valor</button>`}`).join("");
  const pend = d.avisos.length || d.traspaso_en_curso;
  const estado = pend
    ? `<a href="#avisos" class="tarjeta aviso"><h2 style="color:var(--azul)">Hay ${d.traspaso_en_curso ? "un traspaso en curso" : "avisos nuevos"}</h2><span class="suave">Toca para verlos</span></a>`
    : `<a href="#avisos" class="tarjeta ok"><div style="flex:1"><b>Todo en orden</b><div style="font-size:13px">No hay que mover nada hoy</div></div><span aria-hidden="true">›</span></a>`;
  return `${cabecera("Mi cartera")}
    <div class="rejilla"><div style="display:flex;flex-direction:column;gap:14px">
      <section class="tarjeta oscura"><span class="etiqueta">Valor total · ${fechaLarga(d.fecha)}</span>
        <span class="cifra">${eur(d.total)}</span>
        <div class="fila-datos"><span>Aportado ${eur(d.aportado)}</span><b>Resultado ${eur(res)} (${pct(d.aportado ? res / d.aportado : 0, 2)})</b></div></section>
      ${estado}
      <a href="#aportar" class="boton">+ Registrar aportación</a>
      ${bloqueCuentas()}</div>
      <section class="tarjeta"><div class="cabecera"><h2>Reparto</h2><span class="suave">Objetivo RV ${pct(d.objetivo_rv)} · límites ${pct(d.limites_rv[0], 0)}–${pct(d.limites_rv[1], 0)}</span></div>
        <div class="barra">${barra}</div>${fondos}
        <a href="#estrategia" class="enlace">Mi estrategia: ${d.estrategia ? `${pct(d.estrategia.peso_RV_base)} de renta variable base (manda ${esc(d.estrategia.limite_que_manda)})` : "configuración inicial"} · Cambiar</a>
        <span class="suave">Actualizado ${esc(d.generado.replace("T", " ").slice(0, 16))}</span></section></div>`;
}

function vAvisos() {
  const d = datos, tc = d.traspaso_en_curso;
  let bloque = "";
  if (tc) {
    const ops = tc.ops.map((o) => `<div class="op"><span>${o.eur > 0 ? "Comprar" : "Vender (traspaso)"} ${esc(o.nombre.split(" ").slice(0, 3).join(" "))}</span>
      <span class="${o.eur > 0 ? "mas" : "menos"}">${o.eur > 0 ? "+" : "−"}${eur(Math.abs(o.eur))}</span></div>`).join("");
    bloque = `<section class="tarjeta aviso"><div class="cabecera"><span class="chip" style="background:var(--azul-claro);color:var(--azul)">REBALANCEO</span>
      <span class="suave">Desde el ${fechaLarga(tc.fecha)}</span></div>
      <p style="margin:0;font-size:14px;line-height:1.45">Pide estos traspasos en MyInvestor (no tributan; tardan hasta ${d.dias_maximos_traspaso} días hábiles):</p>
      ${ops}<div class="botones"><button class="boton" id="hecho">Ya lo he hecho</button><a class="boton sec" href="#cartera">Más tarde</a></div></section>`;
  } else if (d.avisos.length) {
    bloque = `<section class="tarjeta aviso">${d.avisos.map((a) => `<p style="margin:0;font-size:14px;line-height:1.45">${esc(a)}</p>`).join("")}</section>`;
  } else {
    bloque = `<section class="tarjeta ok"><div><b>Todo en orden</b><div style="font-size:13px">No hay que mover nada hoy</div></div></section>`;
  }
  const hist = d.historial_avisos.length
    ? d.historial_avisos.map((h) => `<div class="item"><div class="texto">${esc(h.texto)}</div><span class="suave">${fechaLarga(h.fecha)}</span></div>`).join("")
    : `<div class="item"><div class="texto suave">Aún no hay avisos.</div></div>`;
  return `${cabecera("Avisos")}${bloque}<h2 class="seccion">Historial</h2><div class="lista">${hist}</div>`;
}

function reparto(importe) {
  const d = datos, total = d.total + importe;
  const def = d.fondos.map((f) => Math.max(0, f.objetivo * total - f.valor));
  const s = def.reduce((a, b) => a + b, 0);
  return d.fondos.map((f, i) => ({ ...f, eur: s > 0 ? (def[i] / s) * importe : f.objetivo * importe }));
}
function vAportar() {
  return `${cabecera("Aportar")}
    <section class="tarjeta"><label for="importe">¿Cuánto vas a aportar?</label>
      <div class="importe"><input id="importe" type="number" inputmode="decimal" min="0" step="10" value="750"><span>€</span></div>
      <div class="pildoras"><button data-v="250">250 €</button><button data-v="500">500 €</button><button data-v="750">750 €</button></div>
      <h2>Reparto sugerido</h2><span class="suave">Va a los fondos más por debajo de su objetivo, sin vender nada.</span>
      <div id="reparto"></div>
      <button class="boton" id="guardar">Guardar aportación</button>
      <span class="suave">Haz primero las compras en MyInvestor y guárdala aquí: el gestor la registra y te confirma el reparto en uno o dos minutos.</span></section>`;
}
function pintarReparto() {
  const v = parseFloat(document.getElementById("importe").value) || 0;
  document.getElementById("reparto").innerHTML = reparto(v).map((f) => `<div class="fondo" style="padding:6px 0">
    <span class="punto" style="background:${COLOR[f.clase]}"></span><span style="flex:1;font-size:14px">${esc(f.corto)}</span><b>${eur(f.eur)}</b></div>`).join("");
}

function grafico(puntos, minY, maxY, bandas) {
  if (puntos.length < 2) puntos = [puntos[0], puntos[0]];
  const W = 320, H = 120, y = (v) => H - 10 - ((v - minY) / (maxY - minY || 1)) * (H - 20);
  const x = (i) => (i / (puntos.length - 1)) * W;
  const banda = bandas ? `<rect x="0" y="${y(bandas[1])}" width="${W}" height="${y(bandas[0]) - y(bandas[1])}" fill="#EFF6FF"/>` : "";
  const linea = (k, col, w) => `<polyline fill="none" stroke="${col}" stroke-width="${w}" points="${puntos.map((p, i) => `${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join(" ")}"/>`;
  return { banda, linea };
}
function vAprende() {
  const d = datos, a = d.aprende;
  const ho = d.historial_objetivo.map((h) => ({ w: h.w }));
  const g1 = grafico(ho, 0.15, 0.45, d.limites_rv);
  const hv = d.historial_valor.map((h) => ({ v: h.valor, a: h.aportado }));
  const vals = hv.flatMap((h) => [h.v, h.a]);
  const g2 = grafico(hv, Math.min(...vals) * 0.995, Math.max(...vals) * 1.005);
  const reg = a.regimen.split(" (")[0];
  const on = (n) => (reg === n ? "on" : "");
  return `${cabecera("Lo que aprende", `${a.dias} días de datos propios · aprende sin predecir`)}
    <div class="rejilla"><div style="display:flex;flex-direction:column;gap:14px">
    <section class="tarjeta grafico"><div class="cabecera"><h2>Objetivo de renta variable</h2><span style="font:600 22px 'Space Grotesk',Inter,sans-serif;color:var(--azul)">${pct(d.objetivo_rv)}</span></div>
      <svg viewBox="0 0 320 120" role="img" aria-label="Evolución del objetivo de renta variable dentro de su banda">${g1.banda}${g1.linea("w", "#1D4ED8", 3)}</svg>
      <span class="suave">Banda ${pct(d.limites_rv[0], 0)}–${pct(d.limites_rv[1], 0)}. Óptimo de hoy (media-CVaR): ${pct(d.w_opt)}.</span></section>
    <section class="tarjeta grafico"><h2>Valor frente a lo aportado</h2>
      <svg viewBox="0 0 320 120" role="img" aria-label="Evolución del valor de la cartera y del dinero aportado">${g2.linea("a", "#94A3B8", 2)}${g2.linea("v", "#0F172A", 3)}</svg>
      <span class="suave">Línea oscura: valor. Gris: aportado.</span></section></div>
    <div style="display:flex;flex-direction:column;gap:14px">
    <section class="tarjeta"><h2>Régimen de mercado</h2>
      <div class="regimen"><span class="${on("calma")}">Calma</span><span class="${on("normal")}">Normal</span><span class="${on("tensión")}">Tensión</span></div>
      <span class="suave">${esc(a.regimen)}${a.ratio_vol ? ` · volatilidad reciente / largo plazo = ${a.ratio_vol.toFixed(2)}` : ""}</span></section>
    <section class="tarjeta"><h2>Hipótesis frente a datos</h2>
      <div class="op"><span>Peso de las hipótesis en rentabilidades</span><b>${pct(a.peso_prior_mu, 0)}</b></div>
      <div class="progreso"><div style="width:${a.peso_prior_mu * 100}%"></div></div>
      <div class="op"><span>Peso de las hipótesis en riesgos</span><b>${pct(a.peso_prior_cov, 0)}</b></div>
      <div class="progreso"><div style="width:${a.peso_prior_cov * 100}%"></div></div>
      <div class="tabla"><span class="t">Activo</span><span class="t" style="text-align:right">Rent. esp.</span><span class="t" style="text-align:right">Volatilidad</span>
        ${["RV", "RF", "MON"].map((k) => `<span>${BLOQUE[k]}</span><span class="d">${pct(a.rent[k])}</span><span class="d">${pct(a.vol[k])}</span>`).join("")}</div>
      <span class="suave">Riesgo de cola a un mes (CVaR 95 %): ${pct(a.cvar_mensual, 2)}. Próxima revisión: ${esc(d.proxima_revision)}.</span></section></div></div>`;
}

function movsFiltrados() {
  const n = window.Bot.norm, f = filtro;
  let m = gastos.obj.movimientos.slice();
  if (f.texto) m = m.filter((x) => n(x.concepto + " " + (x.nota || "")).includes(n(f.texto)));
  if (f.etqs.length) m = m.filter((x) => (x.etiquetas || []).some((e) => f.etqs.includes(e)));
  if (f.sentido !== "todos") m = m.filter((x) => x.sentido === f.sentido);
  if (f.min !== "") m = m.filter((x) => x.importe >= parseFloat(f.min));
  if (f.max !== "") m = m.filter((x) => x.importe <= parseFloat(f.max));
  const [k, dir] = f.orden.split("-");
  m.sort((a, b) => { const va = k === "fecha" ? a.fecha + (a.id || "") : a.importe, vb = k === "fecha" ? b.fecha + (b.id || "") : b.importe;
    return (va < vb ? -1 : va > vb ? 1 : 0) * (dir === "desc" ? -1 : 1); });
  return m;
}
function formMovimiento(m) {
  const etqs = gastos.obj.etiquetas, sel = new Set(m?.etiquetas || []);
  return `<section class="tarjeta formulario" id="formmov"><h2>${m ? "Editar movimiento" : "Nuevo movimiento"}</h2>
    <div class="segmento" role="group" aria-label="Tipo"><button type="button" data-s="enviado" class="${!m || m.sentido === "enviado" ? "on" : ""}">Pago (enviado)</button><button type="button" data-s="recibido" class="${m?.sentido === "recibido" ? "on" : ""}">Ingreso (recibido)</button></div>
    <label for="fconcepto">Concepto</label><input id="fconcepto" type="text" value="${esc(m?.concepto || "")}" placeholder="Supermercado, Netflix, nómina…" autocomplete="off">
    <div class="fila"><div><label for="fimporte">Importe (€)</label><input id="fimporte" class="campo" type="number" inputmode="decimal" step="0.01" min="0" value="${m ? m.importe : ""}"></div>
      <div><label for="ffecha">Fecha</label><input id="ffecha" class="campo" type="date" value="${m?.fecha || hoyISO()}"></div></div>
    <label>Etiquetas</label><div class="etiquetas" id="fetqs">${etqs.map((e) => `<button type="button" class="etq ${sel.has(e) ? "on" : ""}" data-e="${esc(e)}">${esc(e)}</button>`).join("")}</div>
    <div class="fila"><input id="fnueva" type="text" placeholder="Nueva etiqueta" autocomplete="off"><button type="button" class="boton sec" id="fcrear" style="flex:0 0 auto">Crear</button></div>
    <label for="fnota">Nota (opcional)</label><input id="fnota" type="text" value="${esc(m?.nota || "")}" autocomplete="off">
    <div class="botones"><button class="boton" id="fguardar">Guardar</button><button class="boton sec" id="fcancelar">Cancelar</button></div>
    ${m ? '<button class="enlace" id="fborrar" style="color:var(--rojo)">Borrar este movimiento</button>' : ""}</section>`;
}
function vGastos() {
  if (!gastos) return `${cabecera("Gastos")}<div class="tarjeta"><span class="suave">Cargando…</span></div>`;
  const f = filtro, movs = movsFiltrados();
  const env = movs.filter((m) => m.sentido === "enviado").reduce((a, m) => a + m.importe, 0);
  const rec = movs.filter((m) => m.sentido === "recibido").reduce((a, m) => a + m.importe, 0);
  const editM = f.editando ? gastos.obj.movimientos.find((m) => m.id === f.editando) : null;
  const lista = movs.length ? movs.map((m) => `<button class="mov" data-id="${esc(m.id)}"><div class="izq"><span class="concepto">${esc(m.concepto)}</span>
      <span class="suave">${fechaLarga(m.fecha)}${(m.etiquetas || []).map((e) => ` <span class="etq-mini">${esc(e)}</span>`).join("")}</span></div>
      <span class="imp ${m.sentido === "enviado" ? "menos" : "mas"}">${m.sentido === "enviado" ? "−" : "+"}${eur(m.importe)}</span></button>`).join("")
    : `<div class="item"><div class="texto suave">${gastos.obj.movimientos.length ? "Ningún movimiento cumple los filtros." : "Aún no hay movimientos. Añade el primero con el botón de arriba."}</div></div>`;
  return `${cabecera("Gastos", "Cuenta corriente (tarjeta)")}
    <section class="tarjeta oscura"><span class="etiqueta">Saldo de la cuenta corriente</span><span class="cifra">${eur(saldoCorriente())}</span>
      <button class="enlace" id="ajsaldo" style="color:#93C5FD">Ajustar al saldo real del banco</button></section>
    ${f.ajustando ? `<section class="tarjeta formulario"><label for="saldoreal">Saldo real según tu banco</label><div class="fila"><input id="saldoreal" class="campo" type="number" inputmode="decimal" step="0.01"><button class="boton" id="saldook" style="flex:0 0 auto">Ajustar</button></div><span class="suave">No crea ningún movimiento: solo corrige el saldo de partida.</span></section>` : ""}
    ${f.nuevo || editM ? formMovimiento(editM) : `<button class="boton" id="nuevo">+ Nuevo movimiento</button>`}
    <section class="tarjeta filtros">
      <input id="buscar" type="search" placeholder="Buscar por nombre" value="${esc(f.texto)}" aria-label="Buscar por nombre">
      <div class="segmento" role="group" aria-label="Enviado o recibido">${[["todos", "Todos"], ["enviado", "Enviados"], ["recibido", "Recibidos"]].map(([k, t]) => `<button type="button" data-sent="${k}" class="${f.sentido === k ? "on" : ""}">${t}</button>`).join("")}</div>
      <div class="etiquetas">${gastos.obj.etiquetas.map((e) => `<button type="button" class="etq ${f.etqs.includes(e) ? "on" : ""}" data-fe="${esc(e)}">${esc(e)}</button>`).join("")}
        <button type="button" class="etq" id="netq" style="border-style:dashed;color:var(--azul)">+ Nueva etiqueta</button></div>
      ${f.creandoEtq ? `<div class="fila"><input id="netqnombre" type="text" placeholder="Nombre de la etiqueta" autocomplete="off" aria-label="Nombre de la nueva etiqueta"><button type="button" class="boton" id="netqok" style="flex:0 0 auto">Crear</button></div>` : ""}
      <div class="fila"><input class="campo" id="fmin" type="number" inputmode="decimal" placeholder="Importe mín." value="${esc(f.min)}" aria-label="Importe mínimo">
        <input class="campo" id="fmax" type="number" inputmode="decimal" placeholder="Importe máx." value="${esc(f.max)}" aria-label="Importe máximo">
        <select id="orden" aria-label="Ordenar">${[["fecha-desc", "Más recientes"], ["fecha-asc", "Más antiguos"], ["importe-desc", "Mayor importe"], ["importe-asc", "Menor importe"]].map(([k, t]) => `<option value="${k}" ${f.orden === k ? "selected" : ""}>${t}</option>`).join("")}</select></div>
    </section>
    <div class="resumen"><div><span class="suave">Enviado</span><b class="menos">${eur(env)}</b></div><div><span class="suave">Recibido</span><b class="mas">${eur(rec)}</b></div><div><span class="suave">Movimientos</span><b>${movs.length}</b></div></div>
    <div class="lista">${lista}</div>`;
}
function vChat() {
  const sug = ["¿Cuánto he gastado este mes?", "¿En qué gasto más?", "¿Cuál es mi patrimonio?", "¿Por qué un 30 % en renta variable?", "¿Qué es el CVaR?", "¿Cómo aprende el gestor?"];
  const burbujas = chatLog.length ? chatLog.map((m) => `<div class="burbuja ${m.yo ? "yo" : "bot"}">${esc(m.texto)}${m.fuente ? `<span class="fuente">Fuente: ${esc(m.fuente)}</span>` : ""}</div>`).join("")
    : `<div class="burbuja bot">Hola. Puedo consultar tus cuentas, tus gastos, la cartera, lo que ha aprendido el gestor y los fundamentos en los que se basa. No doy consejos nuevos ni muevo dinero: solo busco en tus datos.</div>`;
  return `${cabecera("Chat", "Consulta tus datos y los fundamentos del gestor")}
    <div class="chat" id="chatlog">${burbujas}</div>
    ${chatLog.length ? "" : `<div class="etiquetas">${sug.map((t) => `<button class="etq" data-sug="${esc(t)}">${esc(t)}</button>`).join("")}</div>`}
    <form class="entrada" id="chatform"><input id="pregunta" type="text" placeholder="Escribe tu pregunta" autocomplete="off" aria-label="Pregunta"><button class="boton" style="flex:0 0 auto">Enviar</button></form>`;
}

function leerFormPerfil() {
  const v = (id) => $(id) ? $(id).value : "";
  return { ingresos: document.querySelector("[data-ing].on")?.dataset.ing || "estable",
    objetivo: document.querySelector("[data-obj].on")?.dataset.obj || "crecer",
    horizonte_anos: parseFloat(v("phor")) || 5, fecha_meta: v("pmeta"),
    perdida_max: (parseFloat(v("pperd")) || 18.5) / 100,
    gastos_mensuales: v("pgasto") === "" ? "" : parseFloat(v("pgasto")), colchon_externo: v("pcolchon") === "" ? "" : parseFloat(v("pcolchon")) };
}
function htmlResultado(p) {
  const r = window.Estrategia.calcular(p, datos?.modelo, colchonMeses(p));
  const base = datos?.modelo?.peso_RV_base ?? 0.3;
  const cart = datos?.total || 0;
  return `<div class="cabecera"><h2>Resultado</h2><span style="font:600 22px 'Space Grotesk',Inter,sans-serif;color:var(--azul)">${pct(r.peso_RV_base)} renta variable</span></div>
    <div class="barra"><div style="width:${r.peso_RV_base * 100}%;background:${COLOR.RV}"></div><div style="width:${(1 - r.peso_RV_base) * r.reparto_conservador_RF * 100}%;background:${COLOR.RF}"></div><div style="width:${(1 - r.peso_RV_base) * (1 - r.reparto_conservador_RF) * 100}%;background:${COLOR.MON}"></div></div>
    <div class="op"><span>Renta variable / renta fija corto / monetario</span><b>${pct(r.peso_RV_base, 0)} / ${pct((1 - r.peso_RV_base) * r.reparto_conservador_RF, 0)} / ${pct((1 - r.peso_RV_base) * (1 - r.reparto_conservador_RF), 0)}</b></div>
    <div class="op"><span>El gestor podrá moverla entre</span><b>${pct(r.limites_RV[0], 0)} y ${pct(r.limites_RV[1], 0)}</b></div>
    <div class="op"><span>Caída en el peor caso histórico</span><b>−${pct(r.caida_peor_caso)}${cart ? ` (≈ ${eur(r.caida_peor_caso * cart)})` : ""}</b></div>
    <div class="op"><span>Probabilidad de acabar perdiendo a ${r.horizonte_anos.toLocaleString("es-ES", { maximumFractionDigits: 1 })} años</span><b>${pct(r.prob_perdida)}</b></div>
    <div style="display:flex;flex-direction:column;gap:6px">${r.razones.map((t) => `<span class="suave">· ${esc(t)}</span>`).join("")}</div>
    ${Math.abs(r.peso_RV_base - base) >= 0.005 ? `<span class="suave" style="color:var(--azul)">Ahora mismo la base es ${pct(base)}: al guardar, el objetivo se moverá hacia ${pct(r.peso_RV_base)} como mucho 10 puntos al mes, y puede saltar un aviso de rebalanceo.</span>` : `<span class="suave">Es la misma base que tienes ahora.</span>`}`;
}
function vEstrategia() {
  if (!perfil) return `${cabecera("Mi estrategia")}<div class="tarjeta"><span class="suave">Cargando…</span></div>`;
  const p = { ...PERFIL_DEF, ...perfil.obj };
  const seg = (attr, val, ops) => `<div class="segmento" role="group">${ops.map(([k, t]) => `<button type="button" data-${attr}="${k}" class="${val === k ? "on" : ""}">${t}</button>`).join("")}</div>`;
  const col = colchonMeses(p);
  return `${cabecera("Mi estrategia", "Tu situación decide cuánto riesgo asume el gestor")}
    <div class="rejilla"><section class="tarjeta formulario">
      <label>Situación de tus ingresos</label>
      ${seg("ing", p.ingresos, [["muy_buena", "Muy buena"], ["estable", "Estable"], ["ajustada", "Ajustada"], ["sin_ingresos", "Sin ingresos"]])}
      <label>Objetivo</label>
      ${seg("obj", p.objetivo, [["crecer", "Hacer crecer"], ["conservar", "Conservar"], ["meta", "Meta con fecha"]])}
      ${p.objetivo === "meta" ? `<label for="pmeta">¿Para cuándo necesitas el dinero?</label><input id="pmeta" class="campo" type="month" value="${esc(p.fecha_meta)}">`
        : `<label for="phor">Horizonte (años hasta que podrías necesitar el dinero)</label><input id="phor" class="campo" type="number" min="0.5" max="40" step="0.5" value="${p.horizonte_anos}">`}
      <label for="pperd">Pérdida temporal máxima que aceptarías: <b id="pperdv">${Math.round(p.perdida_max * 1000) / 10} %</b></label>
      <input id="pperd" type="range" min="5" max="50" step="0.5" value="${p.perdida_max * 100}" aria-describedby="pperdv">
      <div class="fila"><div><label for="pgasto">Gastos al mes (€)</label><input id="pgasto" class="campo" type="number" min="0" step="10" placeholder="Del registro de gastos" value="${p.gastos_mensuales}"></div>
        <div><label for="pcolchon">Colchón fuera de la app (€)</label><input id="pcolchon" class="campo" type="number" min="0" step="50" placeholder="0" value="${p.colchon_externo}"></div></div>
      <span class="suave">Colchón de emergencia: ${col == null ? "indica tus gastos al mes o registra gastos para calcularlo" : `${col.toLocaleString("es-ES", { maximumFractionDigits: 1 })} meses de gastos (cuenta corriente + riesgo 0 + colchón externo)`}.</span>
      <button class="boton" id="pguardar">Guardar mi estrategia</button>
      ${perfil.sha ? "" : `<span class="suave">Aún no has guardado ningún perfil: el gestor usa la configuración inicial (30 % de renta variable).</span>`}
    </section>
    <section class="tarjeta" id="presultado">${htmlResultado(p)}</section></div>`;
}

function vAjustes(error) {
  const { repo, token } = conf();
  return `${cabecera("Ajustes")}
    ${error ? `<div class="error">${esc(error)}</div>` : ""}
    <section class="tarjeta">
      <h2>Conexión con tus datos</h2>
      <span class="suave">La app lee tus datos del repositorio privado con un token de GitHub. El token se guarda solo en este dispositivo.</span>
      <label for="repo">Repositorio</label><input id="repo" type="text" value="${esc(repo)}" autocomplete="off">
      <label for="token">Token de GitHub</label><input id="token" type="password" placeholder="${token ? "Guardado (escribe otro para cambiarlo)" : "github_pat_…"}" autocomplete="off">
      <label for="caduca">El token caduca el</label><input id="caduca" type="date" value="${esc(guardado("gestor_caduca") || "")}">
      <span class="suave">La app te avisará 30 días antes para que lo renueves (GitHub → Settings → Developer settings → Fine-grained tokens → Regenerate).</span>
      <button class="boton" id="conectar">Guardar y conectar</button>
      ${token ? '<button class="boton sec" id="olvidar">Olvidar el token en este dispositivo</button>' : ""}
    </section>
    ${gastos ? `<section class="tarjeta"><h2>Etiquetas de gastos</h2><div class="etiquetas">${gastos.obj.etiquetas.map((e) => `<button class="etq" data-borra="${esc(e)}" aria-label="Borrar etiqueta ${esc(e)}">${esc(e)} ×</button>`).join("")}</div>
      <span class="suave">Toca una etiqueta para borrarla. Los movimientos que la tenían la pierden.</span>
      <div class="fila"><input id="ajetq" type="text" placeholder="Nueva etiqueta" autocomplete="off" aria-label="Nueva etiqueta"><button class="boton" id="ajetqok" style="flex:0 0 auto">Crear</button></div></section>` : ""}
    ${datos ? `<section class="tarjeta"><h2>Punto de partida</h2>
      <span class="suave">Lo aportado ahora: ${eur(datos.aportado)} · valor de los fondos: ${eur(datos.total)}. Si has cambiado a tus cantidades reales con "Editar valor", fija lo aportado en lo que de verdad has metido para que el resultado se cuente desde ahí.</span>
      <div class="fila"><input id="aport" class="campo" type="number" inputmode="decimal" step="0.01" min="0" value="${datos.total.toFixed(2)}" aria-label="Lo aportado"><button class="boton" id="aportok" style="flex:0 0 auto">Fijar</button></div></section>` : ""}
    <section class="tarjeta"><h2>Mi estrategia</h2><span class="suave">Tu situación de ingresos, horizonte y tolerancia deciden cuánto riesgo asume el gestor.</span><a class="boton sec" href="#estrategia">Abrir mi estrategia</a></section>
    <section class="tarjeta"><h2>Actualizar ahora</h2><span class="suave">Lanza el gestor fuera de su hora habitual (tarda uno o dos minutos).</span>
      <button class="boton sec" id="lanzar">Lanzar el gestor</button></section>`;
}

// ---------- enrutado ----------
async function mostrar() {
  const ruta = (location.hash || "#cartera").slice(1);
  document.querySelectorAll(".nav a").forEach((a) => a.classList.toggle("activa", a.dataset.ruta === ruta));
  if (!conf().token && ruta !== "ajustes") { location.hash = "#ajustes"; return; }
  if (ruta === "ajustes") { if (!cuentas && conf().token) { try { await cargarCuentas(); } catch (e) {} } vista.innerHTML = vAjustes(); enganchar(ruta); return; }
  if (!datos) {
    const c = guardado("gestor_cache"); if (c) { try { datos = JSON.parse(c); } catch (e) {} }
    if (!datos) vista.innerHTML = `${cabecera("Cargando…")}<div class="tarjeta"><span class="suave">Leyendo tus datos…</span></div>`;
    try { await cargar(); } catch (e) {
      if (!datos) { vista.innerHTML = vAjustes(e.status === 401 || e.status === 404 ? "No se puede leer el repositorio: revisa el token y sus permisos." : "No hay conexión con GitHub."); enganchar("ajustes"); return; }
      toast("Sin conexión: mostrando los últimos datos guardados");
    }
  }
  if (!cuentas) { try { await cargarCuentas(); } catch (e) { /* cuentas aún no disponibles */ } }
  if (ruta === "chat") cargarDocs().catch(() => {});
  if (ruta === "estrategia" && !perfil) { try { await cargarPerfil(); } catch (e) { toast("No se pudo leer tu perfil"); } }
  pintar(ruta);
}
function pintar(ruta) {
  const v = { cartera: vCartera, avisos: vAvisos, aportar: vAportar, aprende: vAprende, gastos: vGastos, chat: vChat, estrategia: vEstrategia }[ruta] || vCartera;
  vista.innerHTML = v();
  enganchar(ruta);
}

const $ = (id) => document.getElementById(id);
function enganchar(ruta) {
  if (ruta === "cartera") {
    document.querySelectorAll("[data-edcuenta]").forEach((b) => b.addEventListener("click", () => { filtro.editCuenta = b.dataset.edcuenta; filtro.editFondo = null; pintar("cartera"); }));
    document.querySelectorAll("[data-edfondo]").forEach((b) => b.addEventListener("click", () => { filtro.editFondo = b.dataset.edfondo; filtro.editCuenta = null; pintar("cartera"); }));
    document.querySelectorAll("[data-cancela]").forEach((b) => b.addEventListener("click", () => { filtro.editFondo = null; filtro.editCuenta = null; pintar("cartera"); }));
    const cc = $("ccok"); if (cc) cc.addEventListener("click", async () => {
      const real = parseFloat($("ccval").value); if (isNaN(real)) return toast("Escribe un importe");
      cc.disabled = true;
      try { await modificar("cuentas", (o) => { const c = o.cuentas.find((x) => x.id === "corriente");
          const neto = gastos.obj.movimientos.reduce((a, m) => a + (m.sentido === "recibido" ? m.importe : -m.importe), 0);
          c.saldo_base = Math.round((real - neto) * 100) / 100; }, "editar saldo corriente");
        filtro.editCuenta = null; toast("Saldo actualizado"); pintar("cartera"); }
      catch (e) { toast("No se pudo guardar: " + e.message); cc.disabled = false; }
    });
    const r0 = $("r0ok"); if (r0) r0.addEventListener("click", async () => {
      const v = parseFloat($("r0").value), ptxt = $("r0p").value.trim(), pv = ptxt === "" ? null : parseFloat(ptxt) / 100;
      if (isNaN(v) || v < 0) return toast("Escribe un saldo válido");
      if (pv !== null && (isNaN(pv) || pv < 0 || pv > 0.2)) return toast("El interés debe estar entre 0 y 20 %");
      r0.disabled = true;
      try { await modificar("cuentas", (o) => { const c = o.cuentas.find((x) => x.id === "riesgo0");
          c.saldo = Math.round(v * 100) / 100; delete c.objetivo_pct; if (pv === null) delete c.tae; else c.tae = Math.round(pv * 100000) / 100000; }, "editar riesgo 0");
        filtro.editCuenta = null; toast("Guardado"); pintar("cartera"); }
      catch (e) { toast("No se pudo guardar: " + e.message); r0.disabled = false; }
    });
    const fok = $("fok"); if (fok) fok.addEventListener("click", async () => {
      const v = parseFloat($("fval").value), isin = filtro.editFondo; if (isNaN(v) || v < 0) return toast("Escribe un importe válido");
      fok.disabled = true;
      try { await anadirMovimiento(`${hoyISO()},ajuste,${isin},${v.toFixed(2)},,,pendiente,ajuste manual (app)`);
        const pa = JSON.parse(guardado("gestor_ajustes_pend") || "{}"); pa[isin] = { v, fecha: hoyISO(), t: Date.now() }; guardado("gestor_ajustes_pend", JSON.stringify(pa));
        const ok = await lanzarGestor(); filtro.editFondo = null;
        toast(ok ? "Ajuste enviado. El gestor lo aplica en 1–2 minutos." : "Ajuste guardado. Se aplicará en la próxima ejecución.");
        pintar("cartera"); }
      catch (e) { toast("No se pudo guardar: " + e.message); fok.disabled = false; }
    });
  }
  if (ruta === "gastos" && gastos) engancharGastos();
  if (ruta === "estrategia" && perfil) {
    const recalc = () => { const p = leerFormPerfil(); $("pperdv").textContent = (Math.round(p.perdida_max * 1000) / 10).toLocaleString("es-ES") + " %"; $("presultado").innerHTML = htmlResultado(p); };
    document.querySelectorAll("[data-ing]").forEach((b) => b.addEventListener("click", () => { document.querySelectorAll("[data-ing]").forEach((x) => x.classList.toggle("on", x === b)); recalc(); }));
    document.querySelectorAll("[data-obj]").forEach((b) => b.addEventListener("click", () => { perfil.obj = { ...perfil.obj, ...leerFormPerfil(), objetivo: b.dataset.obj }; pintar("estrategia"); }));
    ["phor", "pmeta", "pperd", "pgasto", "pcolchon"].forEach((id) => $(id) && $(id).addEventListener("input", recalc));
    $("pguardar").addEventListener("click", async (ev) => {
      const p = leerFormPerfil(); ev.target.disabled = true;
      try {
        const nuevo = { ...p, actualizado: new Date().toISOString() };
        const r = await (await api("/contents/data/perfil.json", { method: "PUT", body: JSON.stringify({ message: "App: mi estrategia", content: textoAb64(JSON.stringify(nuevo, null, 1) + "\n"), ...(perfil.sha ? { sha: perfil.sha } : {}) }) })).json();
        perfil = { obj: nuevo, sha: r.content.sha };
        toast((await lanzarGestor()) ? "Estrategia guardada. El gestor la aplica en 1–2 minutos." : "Estrategia guardada. Se aplicará en la próxima ejecución.");
        pintar("estrategia");
      } catch (e) { toast(e.status === 409 ? "Tu perfil cambió en otro dispositivo: vuelve a abrir esta pantalla." : "No se pudo guardar: " + e.message); ev.target.disabled = false; }
    });
  }
  if (ruta === "chat") {
    const enviar = async (texto) => {
      if (!texto.trim()) return;
      chatLog.push({ yo: true, texto });
      await cargarDocs().catch(() => {});
      const r = window.Bot.responder(texto, { datos, cuentas: cuentas?.obj, gastos: gastos?.obj, docs, saldoCorriente });
      chatLog.push({ yo: false, texto: r.texto, fuente: r.fuente });
      pintar("chat");
      const ult = document.querySelectorAll(".burbuja"); if (ult.length) ult[ult.length - 1].scrollIntoView({ block: "end" });
      $("pregunta").focus();
    };
    $("chatform").addEventListener("submit", (ev) => { ev.preventDefault(); enviar($("pregunta").value); });
    document.querySelectorAll("[data-sug]").forEach((b) => b.addEventListener("click", () => enviar(b.dataset.sug)));
  }
  if (ruta === "ajustes" && $("aportok")) $("aportok").addEventListener("click", async (ev) => {
    const v = parseFloat($("aport").value); if (isNaN(v) || v < 0) return toast("Escribe un importe válido");
    ev.target.disabled = true;
    try { await anadirMovimiento(`${hoyISO()},fijar_aportado,,${v.toFixed(2)},,,pendiente,punto de partida (app)`);
      toast((await lanzarGestor()) ? "Hecho. El gestor lo aplica en 1–2 minutos." : "Guardado. Se aplicará en la próxima ejecución."); }
    catch (e) { toast("No se pudo guardar: " + e.message); ev.target.disabled = false; }
  });
  if (ruta === "ajustes" && $("ajetqok")) $("ajetqok").addEventListener("click", async () => {
    try { if (await crearEtiqueta($("ajetq").value)) { vista.innerHTML = vAjustes(); enganchar("ajustes"); } } catch (e) { toast("No se pudo crear: " + e.message); }
  });
  if (ruta === "ajustes") document.querySelectorAll("[data-borra]").forEach((b) => b.addEventListener("click", async () => {
    const e = b.dataset.borra;
    try { await modificar("gastos", (o) => { o.etiquetas = o.etiquetas.filter((x) => x !== e); o.movimientos.forEach((m) => (m.etiquetas = (m.etiquetas || []).filter((x) => x !== e))); }, "borrar etiqueta " + e);
      toast("Etiqueta borrada"); vista.innerHTML = vAjustes(); enganchar("ajustes"); }
    catch (err) { toast("No se pudo borrar: " + err.message); }
  }));
  if (ruta === "aportar") {
    const inp = document.getElementById("importe");
    inp.addEventListener("input", pintarReparto);
    document.querySelectorAll(".pildoras button").forEach((b) => b.addEventListener("click", () => { inp.value = b.dataset.v; pintarReparto(); }));
    pintarReparto();
    document.getElementById("guardar").addEventListener("click", async (ev) => {
      const v = parseFloat(inp.value); if (!(v > 0)) { toast("Escribe un importe"); return; }
      ev.target.disabled = true;
      try { await anadirMovimiento(`${hoyISO()},aportacion,,${v.toFixed(2)},,,pendiente,registrada en la app`);
        toast((await lanzarGestor()) ? "Aportación guardada. El gestor la registra en 1–2 minutos." : "Aportación guardada. Se registrará en la próxima ejecución.");
        location.hash = "#cartera";
      } catch (e) { toast("No se pudo guardar: " + e.message); ev.target.disabled = false; }
    });
  }
  if (ruta === "avisos") {
    const b = document.getElementById("hecho");
    if (b) b.addEventListener("click", async () => {
      b.disabled = true;
      try { await anadirMovimiento(`${hoyISO()},confirmacion,,,,,pendiente,traspaso hecho (app)`);
        toast((await lanzarGestor()) ? "Anotado. El gestor actualiza tus posiciones en 1–2 minutos." : "Anotado. Se aplicará en la próxima ejecución.");
      } catch (e) { toast("No se pudo guardar: " + e.message); b.disabled = false; }
    });
  }
  if (ruta === "ajustes") {
    document.getElementById("conectar").addEventListener("click", async () => {
      const t = document.getElementById("token").value.trim(), r = document.getElementById("repo").value.trim() || REPO_DEF;
      if (t) guardado("gestor_token", t);
      const cad = document.getElementById("caduca").value;
      if (cad) guardado("gestor_caduca", cad);
      else if (t) { const f = new Date(); f.setFullYear(f.getFullYear() + 1); guardado("gestor_caduca", f.toISOString().slice(0, 10)); }
      guardado("gestor_repo", r);
      datos = null;
      try { await cargar(); toast("Conectado"); location.hash = "#cartera"; mostrar(); }
      catch (e) { vista.innerHTML = vAjustes(e.status === 401 || e.status === 404 ? "No se puede leer el repositorio: revisa el token y sus permisos." : "No hay conexión con GitHub."); enganchar("ajustes"); }
    });
    const o = document.getElementById("olvidar");
    if (o) o.addEventListener("click", () => { guardado("gestor_token", null); guardado("gestor_cache", null); datos = null; mostrar(); });
    document.getElementById("lanzar").addEventListener("click", async () => toast((await lanzarGestor()) ? "Gestor lanzado: vuelve en uno o dos minutos." : "No se pudo lanzar: revisa el permiso Actions del token."));
  }
}

async function crearEtiqueta(nombre) {
  nombre = nombre.trim(); if (!nombre) return false;
  if (gastos.obj.etiquetas.some((e) => e.toLowerCase() === nombre.toLowerCase())) { toast("Esa etiqueta ya existe"); return false; }
  await modificar("gastos", (o) => { if (!o.etiquetas.includes(nombre)) o.etiquetas.push(nombre); }, "nueva etiqueta " + nombre);
  toast("Etiqueta creada"); return true;
}
function engancharGastos() {
  const f = filtro, re = () => pintar("gastos");
  $("netq").addEventListener("click", () => { f.creandoEtq = !f.creandoEtq; re(); if (f.creandoEtq) $("netqnombre").focus(); });
  const nok = $("netqok"); if (nok) nok.addEventListener("click", async () => {
    try { if (await crearEtiqueta($("netqnombre").value)) { f.creandoEtq = false; re(); } } catch (e) { toast("No se pudo crear: " + e.message); }
  });
  const nuevo = $("nuevo"); if (nuevo) nuevo.addEventListener("click", () => { f.nuevo = true; f.editando = null; re(); });
  const bus = $("buscar"); bus.addEventListener("input", () => { f.texto = bus.value; const pos = bus.selectionStart; re(); const b2 = $("buscar"); b2.focus(); b2.setSelectionRange(pos, pos); });
  document.querySelectorAll("[data-sent]").forEach((b) => b.addEventListener("click", () => { f.sentido = b.dataset.sent; re(); }));
  document.querySelectorAll("[data-fe]").forEach((b) => b.addEventListener("click", () => { const e = b.dataset.fe; f.etqs = f.etqs.includes(e) ? f.etqs.filter((x) => x !== e) : [...f.etqs, e]; re(); }));
  $("fmin").addEventListener("change", (ev) => { f.min = ev.target.value; re(); });
  $("fmax").addEventListener("change", (ev) => { f.max = ev.target.value; re(); });
  $("orden").addEventListener("change", (ev) => { f.orden = ev.target.value; re(); });
  document.querySelectorAll(".mov").forEach((b) => b.addEventListener("click", () => { f.editando = b.dataset.id; f.nuevo = false; re(); window.scrollTo({ top: 0, behavior: "smooth" }); }));
  $("ajsaldo").addEventListener("click", () => { f.ajustando = !f.ajustando; re(); });
  const sok = $("saldook"); if (sok) sok.addEventListener("click", async () => {
    const real = parseFloat($("saldoreal").value); if (isNaN(real)) return toast("Escribe el saldo");
    sok.disabled = true;
    try { await modificar("cuentas", (o) => { const c = o.cuentas.find((x) => x.id === "corriente");
        const neto = gastos.obj.movimientos.reduce((a, m) => a + (m.sentido === "recibido" ? m.importe : -m.importe), 0);
        c.saldo_base = Math.round((real - neto) * 100) / 100; }, "ajustar saldo corriente");
      f.ajustando = false; toast("Saldo ajustado"); re(); }
    catch (e) { toast("No se pudo guardar: " + e.message); sok.disabled = false; }
  });
  const form = $("formmov"); if (!form) return;
  let sentido = form.querySelector(".segmento .on")?.dataset.s || "enviado";
  form.querySelectorAll("[data-s]").forEach((b) => b.addEventListener("click", () => { sentido = b.dataset.s; form.querySelectorAll("[data-s]").forEach((x) => x.classList.toggle("on", x === b)); }));
  form.querySelectorAll("[data-e]").forEach((b) => b.addEventListener("click", () => b.classList.toggle("on")));
  $("fcrear").addEventListener("click", async () => {
    const nombre = $("fnueva").value.trim(); if (!nombre) return;
    if (gastos.obj.etiquetas.some((e) => e.toLowerCase() === nombre.toLowerCase())) return toast("Esa etiqueta ya existe");
    try { await modificar("gastos", (o) => { if (!o.etiquetas.includes(nombre)) o.etiquetas.push(nombre); }, "nueva etiqueta " + nombre);
      const cont = $("fetqs"); const b = document.createElement("button"); b.type = "button"; b.className = "etq on"; b.dataset.e = nombre; b.textContent = nombre;
      b.addEventListener("click", () => b.classList.toggle("on")); cont.appendChild(b); $("fnueva").value = ""; }
    catch (e) { toast("No se pudo crear: " + e.message); }
  });
  $("fcancelar").addEventListener("click", () => { f.nuevo = false; f.editando = null; re(); });
  $("fguardar").addEventListener("click", async (ev) => {
    const concepto = $("fconcepto").value.trim(), importe = Math.round(parseFloat($("fimporte").value) * 100) / 100, fecha = $("ffecha").value;
    if (!concepto || !(importe > 0) || !fecha) return toast("Rellena concepto, importe y fecha");
    const etiquetas = [...form.querySelectorAll("[data-e].on")].map((b) => b.dataset.e);
    const nota = $("fnota").value.trim();
    ev.target.disabled = true;
    const id = f.editando || (Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    try {
      await modificar("gastos", (o) => {
        const mov = { id, fecha, concepto, importe, sentido, etiquetas, nota };
        const i = o.movimientos.findIndex((m) => m.id === id);
        if (i >= 0) o.movimientos[i] = mov; else o.movimientos.push(mov);
      }, (f.editando ? "editar " : "nuevo ") + "movimiento");
      f.nuevo = false; f.editando = null; toast("Guardado"); re();
    } catch (e) { toast("No se pudo guardar: " + e.message); ev.target.disabled = false; }
  });
  const borrar = $("fborrar"); if (borrar) borrar.addEventListener("click", async () => {
    const id = f.editando;
    try { await modificar("gastos", (o) => { o.movimientos = o.movimientos.filter((m) => m.id !== id); }, "borrar movimiento");
      f.editando = null; toast("Movimiento borrado"); re(); }
    catch (e) { toast("No se pudo borrar: " + e.message); }
  });
}

window.addEventListener("hashchange", mostrar);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && conf().token) cargar().then(mostrar).catch(() => {}); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
mostrar();
