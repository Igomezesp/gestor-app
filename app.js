"use strict";
// Gestor de inversiones · app web instalable.
// Lee data/app.json del repositorio privado con un token que se guarda solo en este dispositivo.

const COLOR = { RV: "#1D4ED8", RF: "#F59E0B", MON: "#CBD5E1" };
const BLOQUE = { RV: "Renta variable mundial", RF: "Renta fija corto plazo", MON: "Monetario" };
const REPO_DEF = "Igomezesp/gestor-inversiones";
const vista = document.getElementById("vista");
let datos = null;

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

function vCartera() {
  const d = datos, res = d.total - d.aportado;
  const barra = d.fondos.map((f) => `<div style="width:${(f.peso * 100).toFixed(2)}%;background:${COLOR[f.clase]}"></div>`).join("");
  const fondos = d.fondos.map((f) => `
    <div class="fondo"><span class="punto" style="background:${COLOR[f.clase]}"></span>
      <div class="nombre"><span>${BLOQUE[f.clase]}</span><span class="suave">${esc(f.corto)}</span></div>
      <div class="valor"><b>${eur(f.valor)}</b><span class="suave">${pct(f.peso)} · obj. ${pct(f.objetivo)}</span></div></div>`).join("");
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
      <a href="#aportar" class="boton">+ Registrar aportación</a></div>
      <section class="tarjeta"><div class="cabecera"><h2>Reparto</h2><span class="suave">Objetivo RV ${pct(d.objetivo_rv)} · límites ${pct(d.limites_rv[0], 0)}–${pct(d.limites_rv[1], 0)}</span></div>
        <div class="barra">${barra}</div>${fondos}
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
    <section class="tarjeta grafico"><div class="cabecera"><h2>Objetivo de renta variable</h2><span style="font:600 22px 'Space Grotesk';color:var(--azul)">${pct(d.objetivo_rv)}</span></div>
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
    <section class="tarjeta"><h2>Actualizar ahora</h2><span class="suave">Lanza el gestor fuera de su hora habitual (tarda uno o dos minutos).</span>
      <button class="boton sec" id="lanzar">Lanzar el gestor</button></section>`;
}

// ---------- enrutado ----------
async function mostrar() {
  const ruta = (location.hash || "#cartera").slice(1);
  document.querySelectorAll(".nav a").forEach((a) => a.classList.toggle("activa", a.dataset.ruta === ruta));
  if (!conf().token && ruta !== "ajustes") { location.hash = "#ajustes"; return; }
  if (ruta === "ajustes") { vista.innerHTML = vAjustes(); enganchar(ruta); return; }
  if (!datos) {
    const c = guardado("gestor_cache"); if (c) { try { datos = JSON.parse(c); } catch (e) {} }
    if (!datos) vista.innerHTML = `${cabecera("Cargando…")}<div class="tarjeta"><span class="suave">Leyendo tus datos…</span></div>`;
    try { await cargar(); } catch (e) {
      if (!datos) { vista.innerHTML = vAjustes(e.status === 401 || e.status === 404 ? "No se puede leer el repositorio: revisa el token y sus permisos." : "No hay conexión con GitHub."); enganchar("ajustes"); return; }
      toast("Sin conexión: mostrando los últimos datos guardados");
    }
  }
  const v = { cartera: vCartera, avisos: vAvisos, aportar: vAportar, aprende: vAprende }[ruta] || vCartera;
  vista.innerHTML = v();
  enganchar(ruta);
}

function enganchar(ruta) {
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

window.addEventListener("hashchange", mostrar);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && conf().token) cargar().then(mostrar).catch(() => {}); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
mostrar();
