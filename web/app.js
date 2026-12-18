import { API } from "./config.js";
import { Zip } from "./zip.js";
import { fotosDe, ranking, puntosPosibles, enCarton, DIFICULTAD, pide } from "./logica.js";

const CADA_MS = 5000;
const $app = document.querySelector("#app");
const $hoja = document.querySelector("#hoja");
const $aviso = document.querySelector("#aviso");

// Si el navegador bloquea el almacenamiento, la app funciona igual pero no recuerda la sesión.
const leer = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const anotar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin memoria */ } };

// El enlace para compartir lleva el código después del #, así nadie tiene que escribirlo.
// Formatos: "/#mi-cabana-123" (invitación) o "/?c=mi-cabana-123&j=<jugador>" (sesión guardada en la dirección).
let codigoEnlace = "";
let jugadorEnlace = "";
try {
const q = new URLSearchParams(location.search);
codigoEnlace = q.get("c") ?? decodeURIComponent(location.hash.slice(1));
jugadorEnlace = q.get("j") ?? "";
} catch { /* enlace cortado */ }
let sesion = leer("bingo-sesion"); // { codigo, jugador: { id, nombre } }
let estado = sesion && leer("bingo-estado");
let crudo = estado; // lo último que llegó del servidor; `estado` le suma lo que falta subir
let sinRed = false;
let vista = null; // función que dibuja la hoja abierta
let subiendo = null; // texto de avance
let pendientes = []; // fotos, videos y marcas que faltan por subir (quedan guardados en el teléfono)
let trabajando = false;
let errorSubida = "";

/** Cola guardada en el teléfono (IndexedDB): si no hay señal o se cierra la app, lo pendiente no se pierde. */
const cola = (() => {
let db = null;
const abrirDb = () => db ?? (db = new Promise((ok, mal) => {
const r = indexedDB.open("bingo-cola", 1);
r.onupgradeneeded = () => r.result.createObjectStore("pendientes", { keyPath: "id" });
r.onsuccess = () => ok(r.result);
r.onerror = () => mal(r.error);
}));
const tx = async (modo, f) => {
const d = await abrirDb();
return new Promise((ok, mal) => {
const t = d.transaction("pendientes", modo);
const r = f(t.objectStore("pendientes"));
t.oncomplete = () => ok(r.result);
t.onerror = t.onabort = () => mal(t.error);
});
};
return {
todos: () => tx("readonly", (st) => st.getAll()).catch(() => []),
poner: (x) => tx("readwrite", (st) => st.put(x)).catch(() => {}),
quitar: (id) => tx("readwrite", (st) => st.delete(id)).catch(() => {}),
};
})();

/** El estado del servidor más lo mío que todavía no sube: así se ve marcado al tiro, aunque no haya señal. */
function conCola(e) {
const mias = pendientes.filter((x) => x.jugador === sesion?.jugador.id);
if (!e || !mias.length) return e;
const ya = new Set([...e.fotos, ...(e.momentoFotos ?? [])].map((f) => f.id));
const nuevas = mias.filter((x) => !ya.has(x.id));
const como = (x) => ({ id: x.id, jugador: x.jugador, creada: x.cuando, tipo: x.clase, pendiente: true });
return {
...e,
fotos: [...e.fotos, ...nuevas.filter((x) => x.tipo === "reto").map((x) => ({ ...como(x), reto: x.ref }))],
momentoFotos: [...(e.momentoFotos ?? []), ...nuevas.filter((x) => x.tipo === "momento").map((x) => ({ ...como(x), momento: x.ref }))],
};
}
const refrescar = () => { estado = conCola(crudo); dibujar(); };
let pedido = 0;
const urls = new Map();
// Al tocar un aviso, la app se abre con ?ver=momentos (momento) o ?ver=bingo (reto o línea).
const verAviso = new URLSearchParams(location.search).get("ver");
let pestana = ["momentos", "bingo"].includes(verAviso) ? verAviso : (leer("bingo-pestana") ?? "bingo");
const vieneDeAviso = new URLSearchParams(location.search).has("ver");
if (vieneDeAviso) { // se quita "ver" para que recargar no vuelva a forzar la pestaña
const q = new URLSearchParams(location.search); q.delete("ver");
history.replaceState(null, "", location.pathname + (q.size ? `?${q}` : "") + location.hash);
}
let desfase = 0; // diferencia entre el reloj del teléfono y el del servidor
const ahoraReal = () => Date.now() + desfase;
let sincronizado = false;

function h(tag, props = {}, ...hijos) {
const e = document.createElement(tag);
for (const [k, v] of Object.entries(props)) {
if (v === undefined || v === false) continue;
if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
else if (k === "style") e.style.cssText = v;
else e.setAttribute(k, v === true ? "" : v);
}
e.append(...hijos.flat().filter((x) => x !== null && x !== undefined && x !== false));
return e;
}

async function api(metodo, ruta, body, codigo = sesion?.codigo) {
let r;
try {
r = await fetch(`${API}/${ruta}`, {
method: metodo,
headers: { "x-codigo": encodeURIComponent(codigo ?? ""), "content-type": body instanceof Blob ? "image/jpeg" : "application/json" },
body: body instanceof Blob ? body : body && JSON.stringify(body),
signal: AbortSignal.timeout(body instanceof Blob ? 90000 : 15000),
});
} catch {
throw Object.assign(new Error("No hay señal. Prueba de nuevo en un rato."), { red: true });
}
const datos = await r.json().catch(() => ({}));
if (!r.ok) throw Object.assign(new Error(datos.error ?? "Algo falló. Prueba de nuevo."), { status: r.status });
return datos;
}

let timerAviso;
function avisar(texto) {
$aviso.textContent = texto;
// Un <dialog> modal tapa todo lo que está fuera de él, por eso el aviso se muda adentro.
(document.querySelector("dialog[open]") ?? document.body).append($aviso);
$aviso.classList.add("ver");
clearTimeout(timerAviso);
timerAviso = setTimeout(() => $aviso.classList.remove("ver"), 3500);
}

/* ---------- Datos ---------- */

async function actualizar() {
if (!sesion) return;
const n = ++pedido;
try {
const nuevo = await api("GET", "estado");
if (n !== pedido || !sesion) return; // llegó tarde: ya hay una respuesta más nueva en camino
const antes = estado;
const cambio = sinRed || JSON.stringify(nuevo) !== JSON.stringify(crudo);
sinRed = false;
crudo = nuevo;
estado = conCola(nuevo);
desfase = Date.parse(nuevo.ahora) - Date.now() || 0;
anotar("bingo-estado", nuevo);
if (!nuevo.jugadores.some((j) => j.id === sesion.jugador.id)) return salir();
if (antes) anunciar(antes, estado);
if (pendientes.length && !trabajando) subir(); // volvió la señal: sube lo que quedó guardado
if (cambio) dibujar();
if (!sincronizado) { sincronizado = true; sincronizarAvisos(); }
if (await pedirUrls([...nuevo.fotos, ...(nuevo.momentoFotos ?? []), ...(nuevo.extras ?? [])].map((f) => f.id))) dibujar();
} catch (e) {
if (n !== pedido) return;
if (e.status === 401) return salir();
if (!sinRed) { sinRed = true; dibujar(); }
}
}

function anunciar(antes, ahora) {
const nuevoMomento = (ahora.momentos ?? []).find((m) => !(antes.momentos ?? []).some((x) => x.id === m.id));
if (nuevoMomento && ahoraReal() < finDe(nuevoMomento)) {
avisar("📸 ¡Momento! Saca tu foto");
navigator.vibrate?.(300);
if (!$hoja.open) cambiar("momentos");
}
const previo = new Map(ranking(antes).map((j) => [j.id, j]));
for (const j of ranking(ahora)) {
if (j.id === sesion.jugador.id) continue;
const a = previo.get(j.id);
const nuevo = [...j.hechos].find((i) => !a?.hechos.has(i));
if (j.bingos > (a?.bingos ?? 0)) avisar(`¡${j.nombre} hizo bingo!`);
else if (nuevo !== undefined) avisar(`${j.nombre} completó “${ahora.retos[nuevo].titulo}”`);
}
}

async function pedirUrls(ids) {
const faltan = ids.filter((i) => !urls.has(i));
if (!faltan.length) return false;
const r = await api("POST", "urls", { ids: faltan });
Object.entries(r.urls).forEach(([id, u]) => urls.set(id, u));
return Object.keys(r.urls).length > 0;
}

function imagen(id, alt, clase) {
const url = urls.get(id);
if (!url) return null;
// Las URLs duran 24 h: si vence, se olvida y la próxima actualización pide otra.
return h("img", { src: url, alt, class: clase, onerror: (e) => { e.target.remove(); if (urls.get(id) === url) urls.delete(id); } });
}

/**
* Deja la sesión en la dirección de la página. Al agregarla a la pantalla de inicio, el iPhone guarda
* esa dirección, y la app instalada (que no comparte datos con Safari) entra sola.
*/
function fijarEnlace() {
// Navegación real (no replaceState): Safari guarda en la pantalla de inicio la última dirección cargada.
if (vieneDeAviso) return; // abierta desde un aviso: no recargar
const destino = sesion
? `/?${new URLSearchParams({ c: sesion.codigo, j: sesion.jugador.id })}`
: (codigoEnlace ? `/#${encodeURIComponent(codigoEnlace)}` : "/");
if (location.pathname + location.search + location.hash !== destino) {
location.replace(destino);
return true;
}
}

/** Recupera la sesión desde la dirección (la app recién instalada todavía no tiene nada guardado). */
async function restaurar() {
try {
const e = await api("GET", "estado", undefined, codigoEnlace);
const jugador = e.jugadores.find((j) => j.id === jugadorEnlace);
if (!jugador) return;
sesion = { codigo: codigoEnlace, jugador };
estado = crudo = e;
anotar("bingo-sesion", sesion);
} catch { /* sin señal o código viejo: se muestra el formulario */ }
}

function salir() {
sesion = null; estado = crudo = null; vista = null; errorSubida = ""; // lo pendiente queda guardado para cuando vuelva
jugadorEnlace = "";
anotar("bingo-sesion", null); anotar("bingo-estado", null);
$hoja.close();
if (!fijarEnlace()) dibujar();
}

/* ---------- Pantallas ---------- */

let editando = false; // modo editar el cartón (solo admin)
let arrastrando = false; // mientras se arrastra una casilla no se redibuja, para no soltarla
let redibujarLuego = false;

function dibujar() {
if (arrastrando) { redibujarLuego = true; return; }
if (!sesion) return dibujarEntrada();
if (estado) dibujarJuego();
else $app.replaceChildren(h("p", {}, sinRed ? "No hay señal. Seguimos intentando…" : "Cargando el cartón…"));
if (vista) dibujarHoja();
}

function dibujarEntrada() {
if ($app.querySelector("form")) return;
const error = h("p", { class: "error", role: "alert" });
const boton = h("button", { class: "boton" }, "Entrar");
const enviar = async (e) => {
e.preventDefault();
const f = new FormData(e.target);
const codigo = codigoEnlace || f.get("codigo");
boton.disabled = true;
error.textContent = "";
try {
const { jugador } = await api("POST", "entrar", { nombre: f.get("nombre") }, codigo);
sesion = { codigo, jugador };
anotar("bingo-sesion", sesion);
if (fijarEnlace()) return;
dibujar();
actualizar();
} catch (err) {
error.textContent = err.message;
boton.disabled = false;
if (err.status === 401 && codigoEnlace) { // el enlace traía un código malo: dejar escribirlo
codigoEnlace = "";
campoCodigo.hidden = false;
campoCodigo.querySelector("input").required = true;
}
}
};
const campoCodigo = h("label", { hidden: !!codigoEnlace }, "Código de la cabaña",
h("input", { name: "codigo", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", required: !codigoEnlace }));
$app.replaceChildren(h("section", { class: "entrada" },
h("h1", {}, "Bingo del Ombligo"),
h("form", { onsubmit: enviar },
h("label", {}, "Tu nombre", h("input", { name: "nombre", maxlength: 20, required: true, autocomplete: "given-name", autocorrect: "off" })),
campoCodigo, error, boton),
h("p", {}, "Si ya jugaste en otro teléfono, entra con el mismo nombre y sigues donde quedaste.")));
}

function dibujarJuego() {
const tabla = ranking(estado);
const yo = tabla.find((j) => j.id === sesion.jugador.id);
if (!yo) return;
const total = enCarton(estado).length;
const activo = momentoActivo();
const pendiente = activo && !fotoDe(activo, yo.id);
const pesta = (id, texto) => h("button", { class: "pestana", role: "tab", "aria-selected": String(pestana === id), onclick: () => cambiar(id) }, texto);
$app.replaceChildren(
h("header", { class: "cabecera" }, h("h1", {}, "Bingo del Ombligo")),
h("nav", { class: "pestanas", role: "tablist" }, pesta("bingo", "Cartón"),
pesta("momentos", pendiente ? h("span", {}, "Momentos ", h("span", { class: "punto", "aria-label": "hay un momento abierto" })) : "Momentos"),
pesta("resumen", "Resumen")),
sinRed ? h("p", { class: "sinred" }, "Sin señal: esto es lo último que alcanzó a llegar.") : "",
...(pestana === "momentos" ? vistaMomentos(yo) : pestana === "resumen" ? vistaResumen(tabla) : vistaBingo(tabla, yo, total)).filter(Boolean),
h("footer", { class: "pie" },
h("button", { class: "enlace", onclick: invitar }, "Invitar a la cabaña"),
h("button", { class: "enlace", onclick: () => { if (!subiendo) salir(); } }, `No soy ${yo.nombre}`)));
}

function cambiar(p) {
if (pestana === p) return;
pestana = p;
anotar("bingo-pestana", p);
dibujar();
scrollTo(0, 0);
}

const estrellas = (r) => "★".repeat(r.dificultad ?? 1);
/** Qué pide un reto: "foto", "video", "cualquiera" o "nada" (solo marcarlo). */
const medioDe = (r) => (r.fotos === 0 ? "nada" : r.medio ?? "foto");
const icono = (r) => ({ nada: "✔️ ", video: "🎥 ", cualquiera: "📷🎥 " })[medioDe(r)] ?? "";
const QUE = { foto: ["foto", "fotos"], video: ["video", "videos"], cualquiera: ["foto o video", "fotos o videos"] };
const cuantasDe = (r, n = pide(r)) => `${n} ${QUE[medioDe(r)]?.[n === 1 ? 0 : 1] ?? ""}`.trim();

/** Video chico para la casilla: muestra el primer cuadro, sin sonido ni controles. */
function miniVideo(id) {
const url = urls.get(id);
if (!url) return null; const minis = (miniVideo.c ??= new Map()); const ya = minis.get(id); if (ya?.dataset.url === url) return ya; const el = h("video", { src: `${url}#t=0.1`, muted: true, playsinline: true, preload: "metadata", "aria-hidden": "true", "data-url": url }); minis.set(id, el); return el; // se reutiliza: así no se vuelve a cargar con cada actualización
}

/** Lo que subió alguien a un reto: foto (se abre en grande), video (se reproduce ahí mismo) o una marca. */
function cosa(f, pie, volver) {
if (f.tipo === "marca") return h("div", { class: "marco marcado", "aria-label": "Marcado" }, "✔️");
if (f.tipo === "video") return h("div", { class: "marco" }, medio({ id: f.id, tipo: "video" }, `reto:${f.id}`));
return h("button", { class: "marco", "aria-label": `Ver foto: ${pie}`, onclick: () => abrir(() => hojaFoto(f.id, pie, volver)) }, imagen(f.id, ""));
}

function vistaBingo(tabla, yo, total) {
if (editando && soyAdmin()) return vistaEditar();
editando = false;
const lado = estado.lado ?? 4;
const posibles = puntosPosibles(estado) || 1;
return [
h("ol", { class: "ranking", "aria-label": "Ranking en vivo" }, tabla.map((j, i) =>
h("li", { class: [j.id === yo.id && "yo", i === 0 && j.total && "primero"].filter(Boolean).join(" ") },
h("button", { onclick: () => abrir(() => hojaJugador(j.id)), "aria-label": `${i + 1}. ${j.nombre}: ${j.puntos} puntos, ${j.total} de ${total} retos. Ver su viaje` },
h("span", { class: "puesto" }, String(i + 1)),
h("span", { class: "nombre" }, j.nombre),
h("span", { class: "barra" }, h("i", { style: `width:${Math.min(100, (j.puntos / posibles) * 100)}%` }),
j.bingos > 0 && h("span", { class: "sello" }, j.bingos > 1 ? `BINGO ×${j.bingos}` : "BINGO")),
h("span", { class: "total" }, String(j.puntos)))))),
h("p", { class: "reglas" }, `Puntos: ★ fácil 1 · ★★ media 2 · ★★★ difícil 3, más ${estado.bonus ?? 0} de bonus por cada línea completa.`),
h("section", { class: `carton lado-${lado}`, style: `--lado:${lado}`, "aria-label": "Tu cartón" }, enCarton(estado).map((r, i) => {
const fotos = fotosDe(estado, yo.id, r.id);
const hecha = yo.hechos.has(i);
if (!r.titulo) return h("button", { class: "casilla vacia", onclick: () => abrir(() => hojaReto(r.id)), "aria-label": `${i + 1}. Reto por definir` },
h("span", { class: "num" }, String(i + 1)), h("span", { class: "tit" }, "Por definir"));
const portada = hecha && fotos.find((f) => f.tipo !== "marca");
const espera = fotos.some((f) => f.pendiente);
return h("button", { class: `casilla${hecha ? " hecha" : ""}${yo.enLinea.has(i) ? " linea" : ""}`, onclick: () => abrir(() => hojaReto(r.id)),
"aria-label": `${i + 1}. ${r.titulo}. ${DIFICULTAD[r.dificultad ?? 1]}. ${hecha ? "Completado" : r.fotos === 0 ? "Sin marcar" : `${fotos.length} de ${pide(r)}`}${espera ? ". Falta subirlo" : ""}` },
portada && (portada.tipo === "video" ? miniVideo(portada.id) : imagen(portada.id, "")),
h("span", { class: "num" }, String(i + 1)),
h("span", { class: `estrellas d${r.dificultad ?? 1}`, "aria-hidden": "true" }, estrellas(r)),
!hecha && pide(r) > 1 && h("span", { class: `van${fotos.length ? " algo" : ""}` }, `${fotos.length}/${pide(r)}`),
espera && h("span", { class: "espera", "aria-hidden": "true" }, "⏳"),
h("span", { class: `tit${r.titulo.length > 26 ? " largo" : ""}` }, icono(r) + r.titulo));
})),
soyAdmin() && h("button", { class: "boton claro editar-carton", onclick: () => { editando = true; dibujar(); scrollTo(0, 0); } }, "✏️ Editar cartón")];
}

/* ---------- Editar el cartón (admin) ---------- */

function vistaEditar() {
const lado = estado.lado ?? 4;
const n = lado * lado;
const selector = (nombre, valor, opciones, alCambiar) => h("label", {}, nombre,
h("select", { onchange: (e) => alCambiar(Number(e.target.value)) },
opciones.map(([v, t]) => h("option", { value: v, selected: v === valor }, t))));
const fuera = estado.retos.slice(n);
return [
h("section", { class: "editor" },
h("div", { class: "editor-fila" }, h("h2", {}, "Editar cartón"),
h("button", { class: "listo", onclick: () => { editando = false; dibujar(); } }, "Listo")),
h("div", { class: "editor-ajustes formulario" },
selector("Tamaño", lado, [3, 4, 5, 6].map((k) => [k, `${k}×${k} · ${k * k} casillas`]), (v) => guardarCarton({ lado: v },
v < lado ? `Al achicar a ${v}×${v}, las ${lado * lado - v * v} últimas casillas quedan “fuera del cartón” y no cuentan puntos mientras estén afuera. ¿Seguir?` : null)),
selector("Bonus por línea", estado.bonus ?? 0, [...Array(11).keys()].map((k) => [k, k === 1 ? "1 punto" : `${k} puntos`]), (v) => guardarCarton({ bonus: v }))),
h("p", { class: "nota" }, "Mantén apretada una casilla y arrástrala sobre otra para cambiarlas de lugar. Tócala para editarla.")),
h("section", { class: `carton editando lado-${lado}`, style: `--lado:${lado}`, "aria-label": "Cartón en edición" },
estado.retos.slice(0, n).map((r, i) => fichaEditable(r, i))),
h("div", { class: "seccion-fila" }, h("h2", { class: "seccion" }, "Fuera del cartón"),
h("button", { class: "agregar", onclick: agregarReto }, "＋ Reto nuevo")),
fuera.length
? h("section", { class: "carton editando fuera lado-4", style: "--lado:4", "aria-label": "Retos fuera del cartón" }, fuera.map((r, i) => fichaEditable(r, n + i)))
: h("p", { class: "nota" }, "Aquí quedan los retos que no están en el cartón. Arrastra uno sobre una casilla para cambiarlos."),
];
}

function fichaEditable(r, i) {
const ficha = h("div", { class: `casilla${r.titulo ? "" : " vacia"}`, "data-reto": r.id, role: "button", tabindex: 0,
"aria-label": `${i + 1}. ${r.titulo || "Por definir"}. Tocar para editar` },
h("span", { class: "num" }, String(i + 1)),
r.titulo && h("span", { class: `estrellas d${r.dificultad ?? 1}`, "aria-hidden": "true" }, estrellas(r)),
h("span", { class: `tit${r.titulo.length > 26 ? " largo" : ""}` }, r.titulo ? icono(r) + r.titulo : "Por definir"));
arrastrable(ficha, r.id);
return ficha;
}

/** Mantener apretado (o empezar a mover) levanta la casilla; al soltarla sobre otra, se intercambian. Un toque la edita. */
function arrastrable(el, id) {
el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); editarReto(id); } });
el.addEventListener("contextmenu", (e) => e.preventDefault());
el.addEventListener("pointerdown", (e) => {
if (e.button !== 0) return;
const [x0, y0] = [e.clientX, e.clientY];
let fantasma = null, sobre = null, ancho = 0, alto = 0;
el.setPointerCapture(e.pointerId);
const mover = (x, y) => {
fantasma.style.transform = `translate(${x - ancho / 2}px, ${y - alto / 2}px) scale(1.08)`;
if (y < 70) scrollBy(0, -14); else if (y > innerHeight - 70) scrollBy(0, 14);
const debajo = document.elementFromPoint(x, y)?.closest("[data-reto]");
const nuevo = debajo && debajo !== el ? debajo : null;
if (nuevo !== sobre) { sobre?.classList.remove("destino"); nuevo?.classList.add("destino"); sobre = nuevo; }
};
const levantar = () => {
arrastrando = true;
({ width: ancho, height: alto } = el.getBoundingClientRect());
fantasma = el.cloneNode(true);
fantasma.classList.add("fantasma");
fantasma.style.width = `${ancho}px`;
fantasma.style.height = `${alto}px`;
document.body.append(fantasma);
el.classList.add("levantada");
navigator.vibrate?.(15);
mover(x0, y0);
};
const timer = setTimeout(levantar, 220);
const alMover = (ev) => {
if (fantasma) return mover(ev.clientX, ev.clientY);
if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 8) { clearTimeout(timer); levantar(); mover(ev.clientX, ev.clientY); }
};
const fin = (ev) => {
clearTimeout(timer);
el.removeEventListener("pointermove", alMover);
el.removeEventListener("pointerup", fin);
el.removeEventListener("pointercancel", fin);
if (!fantasma) { if (ev.type === "pointerup") editarReto(id); return; }
fantasma.remove();
el.classList.remove("levantada");
sobre?.classList.remove("destino");
arrastrando = false;
if (sobre && ev.type === "pointerup") intercambiar(id, sobre.dataset.reto);
else if (redibujarLuego) { redibujarLuego = false; dibujar(); }
};
el.addEventListener("pointermove", alMover);
el.addEventListener("pointerup", fin);
el.addEventListener("pointercancel", fin);
});
}

async function intercambiar(a, b) {
const ids = estado.retos.map((r) => r.id);
const [i, j] = [ids.indexOf(a), ids.indexOf(b)];
if (i < 0 || j < 0) return;
[ids[i], ids[j]] = [ids[j], ids[i]];
const porId = new Map(estado.retos.map((r) => [r.id, r]));
estado = { ...estado, retos: ids.map((x) => porId.get(x)) }; // se ve al tiro
pedido++; // descarta una actualización que venía en camino con el orden viejo
redibujarLuego = false;
dibujar();
try {
await api("POST", "carton", { jugador: sesion.jugador.id, orden: ids });
} catch (e) {
avisar(e.message);
}
await actualizar();
}

async function guardarCarton(cambios, pregunta) {
if (pregunta && !confirm(pregunta)) return dibujar();
try {
await api("POST", "carton", { jugador: sesion.jugador.id, ...cambios });
await actualizar();
avisar("Cartón actualizado");
} catch (e) {
avisar(e.message);
dibujar();
}
}

async function agregarReto() {
try {
const { id } = await api("POST", "agregar", { jugador: sesion.jugador.id });
await actualizar();
editarReto(id);
} catch (e) {
avisar(e.message);
}
}

async function invitar() {
const url = `${location.origin}${location.pathname}#${encodeURIComponent(sesion.codigo)}`;
try {
if (navigator.share) await navigator.share({ title: "Bingo del Ombligo", url });
else { await navigator.clipboard.writeText(url); avisar("Enlace copiado"); }
} catch (e) {
if (e.name !== "AbortError") prompt("Copia este enlace:", url);
}
}

/* ---------- Hoja de detalle ---------- */

function abrir(f) {
vista = f;
dibujarHoja();
if (!$hoja.open) $hoja.showModal();
$hoja.scrollTop = 0;
}
function dibujarHoja() {
const contenido = vista();
if (contenido) $hoja.replaceChildren(contenido, ...($hoja.contains($aviso) ? [$aviso] : []));
}
$hoja.addEventListener("close", () => { vista = null; document.body.append($aviso); });
const soyAdmin = () => !!estado?.jugadores.find((j) => j.id === sesion?.jugador.id)?.admin;
$hoja.addEventListener("click", (e) => { if (e.target === $hoja) $hoja.close(); });

const encabezado = (titulo, volver) => h("header", {},
h("h2", { id: "hoja-titulo" }, titulo),
h("button", { class: "cerrar", onclick: volver ?? (() => $hoja.close()) }, volver ? "Volver" : "Cerrar"));

function miniatura(foto, pie, volver) {
return h("figure", {}, cosa(foto, pie, volver), h("figcaption", {}, pie));
}

function hojaFoto(id, pie, volver) {
return h("div", { class: "hoja" }, encabezado(pie, volver && (() => abrir(volver))), imagen(id, pie, "grande") ?? h("p", {}, "Cargando la foto…"));
}

function hojaReto(id) {
const reto = estado.retos.find((r) => r.id === id);
if (!reto) return null;
if (!reto.titulo) return h("div", { class: "hoja" }, encabezado(`Reto ${estado.retos.indexOf(reto) + 1}`),
h("p", {}, "Este reto todavía no está definido. Cuando lo esté, aquí vas a poder subir tus fotos."),
soyAdmin() && h("button", { class: "boton", onclick: () => editarReto(id) }, "Definir este reto"));
const aqui = () => hojaReto(id);
const mias = fotosDe(estado, sesion.jugador.id, id);
const faltan = pide(reto) - mias.length;
const medioR = medioDe(reto);
const porSubir = mias.some((f) => f.pendiente);
const otros = estado.jugadores.filter((j) => j.id !== sesion.jugador.id)
.flatMap((j) => fotosDe(estado, j.id, id).map((f) => ({ f, j })));
const boton = medioR === "nada" ? "✔️ Marcar como hecho"
: faltan === pide(reto) && faltan === 1 ? `Subir ${medioR === "video" ? "el video" : medioR === "foto" ? "la foto" : "foto o video"}`
: faltan === 1 ? `Subir ${medioR === "video" ? "el último video" : medioR === "foto" ? "la última foto" : "lo último"}`
: `Subir ${QUE[medioR][1]} (faltan ${faltan})`;
return h("div", { class: "hoja" },
encabezado(reto.titulo),
h("p", { class: "dificultad" }, `${estrellas(reto)} ${DIFICULTAD[reto.dificultad ?? 1]} · ${reto.dificultad ?? 1} ${reto.dificultad > 1 ? "puntos" : "punto"} · ${medioR === "nada" ? "✔️ basta con marcarlo" : `${icono(reto)}${cuantasDe(reto)}`}`),
reto.detalle && h("p", {}, reto.detalle),
h("div", { class: "espacios" },
mias.map((f, i) => h("figure", {},
cosa(f, `${reto.titulo} ${pide(reto) > 1 ? i + 1 : ""}`.trim(), aqui),
f.pendiente && h("figcaption", {}, "⏳ Por subir"),
h("button", { class: "enlace", onclick: () => borrar(f) }, f.tipo === "marca" ? "Desmarcar" : f.pendiente ? "Quitar" : "Borrar"))),
medioR !== "nada" && [...Array(Math.max(0, faltan)).keys()].map((i) => h("div", { class: "marco vacio", "aria-hidden": "true" }, String(mias.length + i + 1)))),
errorSubida && h("p", { class: "error", role: "alert" }, errorSubida),
porSubir && h("p", { class: "nota", "data-subiendo": "" }, subiendo ?? "⏳ Quedó guardado en tu teléfono. Se sube solo apenas haya señal (con la app abierta)."),
faltan <= 0 ? h("p", {}, h("strong", {}, "Reto completado."))
: medioR === "nada" ? h("button", { class: "boton", onclick: () => agregarCosas({ tipo: "reto", ref: reto.id }, [{ clase: "marca" }]) }, boton)
: h("button", { class: "boton", onclick: () => pedirFotos({ tipo: "reto", ref: reto.id }, faltan, false, medioR) }, boton),
otros.length > 0 && h("h3", {}, "El resto de la cabaña"),
otros.length > 0 && h("div", { class: "espacios" }, otros.map(({ f, j }) => miniatura(f, j.nombre, aqui))),
soyAdmin() && h("button", { class: "enlace", onclick: () => editarReto(id) }, "✏️ Editar este reto"));
}

/** Solo el admin. El formulario se arma una vez: si se redibujara con cada actualización, se perdería lo escrito. */
function editarReto(id) {
let hecho = null;
abrir(() => hecho ? null : (hecho = formReto(id)));
}

function formReto(id) {
const reto = estado.retos.find((r) => r.id === id);
const volver = () => (editando ? $hoja.close() : abrir(() => hojaReto(id)));
const error = h("p", { class: "error", role: "alert" });
const eliminar = async () => {
if (!confirm("¿Eliminar este reto? Si está en el cartón, su casilla queda “Por definir”.")) return;
try {
await api("DELETE", `reto?id=${encodeURIComponent(id)}&jugador=${sesion.jugador.id}`);
$hoja.close();
await actualizar();
avisar("Reto eliminado");
} catch (err) {
error.textContent = err.message;
}
};
const boton = h("button", { class: "boton" }, "Guardar");
const cuantas = h("label", { style: reto.fotos === 0 ? "display:none" : undefined }, "Cuántas para completarlo", h("select", { name: "fotos" },
[1, 2, 3, 4, 5].map((n) => h("option", { value: n, selected: n === pide(reto) }, String(n)))));
const enviar = async (e) => {
e.preventDefault();
const f = new FormData(e.target);
boton.disabled = true;
error.textContent = "";
try {
const m = f.get("medio");
await api("POST", "reto", { jugador: sesion.jugador.id, id, titulo: f.get("titulo"), detalle: f.get("detalle"),
fotos: m === "nada" ? 0 : Number(f.get("fotos")), medio: m === "nada" ? (reto.medio ?? "foto") : m, dificultad: Number(f.get("dificultad")) });
await actualizar();
avisar("Reto guardado");
volver();
} catch (err) {
error.textContent = err.message;
boton.disabled = false;
}
};
return h("form", { class: "hoja formulario", onsubmit: enviar },
encabezado(`Reto ${estado.retos.indexOf(reto) + 1}`, volver),
h("label", {}, "Título", h("input", { name: "titulo", value: reto.titulo, maxlength: 60, required: !reto.titulo, placeholder: "Ej: Bañarse en el lago" })),
h("label", {}, "Qué hay que hacer", h("textarea", { name: "detalle", maxlength: 300, rows: 3, placeholder: "Opcional" }, reto.detalle)),
h("label", {}, "Dificultad (los puntos que da)", h("select", { name: "dificultad" },
[1, 2, 3].map((n) => h("option", { value: n, selected: n === (reto.dificultad ?? 1) }, `${"★".repeat(n)} ${DIFICULTAD[n]} · ${n} ${n > 1 ? "puntos" : "punto"}`)))),
h("label", {}, "Qué hay que subir", h("select", { name: "medio", onchange: (e) => { cuantas.style.display = e.target.value === "nada" ? "none" : ""; } },
[["foto", "📷 Foto"], ["video", "🎥 Video"], ["cualquiera", "📷🎥 Foto o video"], ["nada", "✔️ Nada: basta con marcarlo"]]
.map(([v, t]) => h("option", { value: v, selected: v === medioDe(reto) }, t)))),
cuantas,
reto.titulo && h("p", { class: "nota" }, "Si borras el título, el reto vuelve a “Por definir” (solo si nadie ha subido nada)."),
error, boton,
h("button", { type: "button", class: "enlace peligro", onclick: eliminar }, "Eliminar este reto"));
}

function hojaJugador(id) {
const j = ranking(estado).find((x) => x.id === id);
if (!j) return null;
const items = eventos(id).reverse(); // su viaje, en orden
return h("div", { class: "hoja" },
encabezado(j.nombre),
cifras(estadisticas(j)),
h("h3", {}, "Su viaje"),
items.length ? h("div", { class: "eventos" }, diasCon(items, (x) => tarjetaEvento(x, "hoja", () => hojaJugador(id))))
: h("p", {}, "Todavía no sube nada."));
}

/* ---------- Fotos ---------- */

/** Achica la foto antes de subirla. De paso elimina la ubicación GPS y convierte HEIC a JPEG. */
async function achicar(file) {
const url = URL.createObjectURL(file);
try {
const img = new Image();
img.src = url;
await img.decode();
const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
const c = h("canvas", { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82));
if (!blob) throw new Error();
return blob;
} finally {
URL.revokeObjectURL(url);
}
}

// crypto.randomUUID no existe en http fuera de localhost (por ejemplo, probando por wifi).
const uuid = () => {
const b = crypto.getRandomValues(new Uint8Array(16));
b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
return [...b].map((x, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + x.toString(16).padStart(2, "0")).join("");
};

// Selectores fijos, fuera de lo que se redibuja: si el ranking cambia con la cámara abierta, la foto no se pierde.
const $archivo = h("input", { type: "file", accept: "image/*", hidden: true });
const $camara = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true }); // abre la cámara directo
document.body.append($archivo, $camara);
/** destino: { tipo: "reto" | "momento", ref: id } */
function pedirFotos(destino, max, camara = false, medioR = "foto") {
const input = camara ? $camara : $archivo;
input.value = "";
input.accept = medioR === "video" ? "video/*" : medioR === "cualquiera" ? "image/*,video/*" : "image/*";
input.multiple = max > 1;
input.onchange = () => elegir(destino, [...input.files].slice(0, max), medioR);
input.click();
}

/* ---------- Cámara propia (momentos) ---------- */
// La cámara del sistema muestra la selfie en espejo pero la guarda sin espejo, y la foto sale "al revés".
// Aquí lo que se ve es exactamente lo que se guarda, con cambio entre frontal y trasera.
const $camaraVista = h("dialog", { class: "camara" });
document.body.append($camaraVista);
let flujo = null;
const apagarCamara = () => { flujo?.getTracks().forEach((t) => t.stop()); flujo = null; };
$camaraVista.addEventListener("close", apagarCamara);

function abrirCamara(destino) {
if (!navigator.mediaDevices?.getUserMedia) return pedirFotos(destino, 1, true);
let frente = leer("bingo-frente") ?? true; // como BeReal, parte con la selfie
const video = h("video", { playsinline: true, autoplay: true, muted: true });
video.muted = true;
const foto = h("img", { alt: "Tu foto", hidden: true });
const visor = h("div", { class: "visor" }, video, foto);
const error = h("p", { class: "camara-error", hidden: true });
const controles = h("div", { class: "controles" });
let blob = null;

async function encender() {
apagarCamara();
error.hidden = true;
visor.classList.toggle("espejo", frente);
try {
flujo = await navigator.mediaDevices.getUserMedia({
audio: false,
video: { facingMode: frente ? "user" : "environment", width: { ideal: 1920 }, height: { ideal: 1920 } },
});
if (!$camaraVista.open) return apagarCamara();
video.srcObject = flujo;
await video.play().catch(() => {});
modoDisparo();
} catch {
error.hidden = false;
error.textContent = "No se pudo abrir la cámara aquí. Usa la del teléfono.";
controles.replaceChildren(
h("button", { class: "boton", onclick: () => { $camaraVista.close(); pedirFotos(destino, 1, true); } }, "Abrir la cámara del teléfono"),
);
}
}

function disparar() {
const w = video.videoWidth, alto = video.videoHeight;
if (!w || !alto) return;
// Mismo recorte vertical 3:4 que muestra el visor.
let cw = w, ch = Math.round(w * 4 / 3);
if (ch > alto) { ch = alto; cw = Math.round(alto * 3 / 4); }
const k = Math.min(1, 1600 / ch);
const c = h("canvas", { width: Math.round(cw * k), height: Math.round(ch * k) });
const ctx = c.getContext("2d");
if (frente) { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
ctx.drawImage(video, (w - cw) / 2, (alto - ch) / 2, cw, ch, 0, 0, c.width, c.height);
c.toBlob((b) => {
if (!b) return;
blob = b;
apagarCamara();
foto.src = URL.createObjectURL(b);
foto.hidden = false; video.hidden = true;
visor.classList.remove("espejo"); // la foto ya quedó como se vio
controles.replaceChildren(
h("button", { class: "boton secundario", onclick: otraVez }, "Otra vez"),
h("button", { class: "boton", onclick: usar }, "Usar esta"),
);
}, "image/jpeg", 0.85);
}

function modoDisparo() {
controles.replaceChildren(
h("button", { class: "girar", "aria-label": "Cambiar de cámara", onclick: () => { frente = !frente; anotar("bingo-frente", frente); encender(); } }, "⟲"),
h("button", { class: "obturador", "aria-label": "Sacar foto", onclick: disparar }),
h("span"),
);
}

function otraVez() {
URL.revokeObjectURL(foto.src);
blob = null; foto.hidden = true; video.hidden = false;
encender();
}

async function usar() {
if (!blob) return;
const b = blob;
blob = null;
URL.revokeObjectURL(foto.src);
$camaraVista.close();
await agregarCosas(destino, [{ clase: "foto", blob: b }]);
}

$camaraVista.replaceChildren(
h("div", { class: "camara-cuerpo" },
h("header", {},
h("strong", {}, "📸 Momento"),
h("button", { class: "cerrar", "aria-label": "Cerrar", onclick: () => $camaraVista.close() }, "✕")),
visor, error, controles),
);
$camaraVista.showModal();
encender();
}

const MIME_VIDEO = { "video/mp4": "video/mp4", "video/quicktime": "video/quicktime", "video/webm": "video/webm" };
const MAX_VIDEO = 50 * 1024 * 1024;

async function elegir(destino, files, medioR = "foto") {
if (!files.length) return;
errorSubida = "";
const cosas = [];
const malas = [];
for (const f of files) {
const tipo = String(f.type).split(";")[0].trim().toLowerCase();
const esVideo = tipo.startsWith("video/") || /\.(mov|mp4|m4v|webm)$/i.test(f.name);
if (esVideo && medioR === "foto") { malas.push(`${f.name} (este reto pide foto)`); continue; }
if (!esVideo && medioR === "video") { malas.push(`${f.name || "eso"} (este reto pide video)`); continue; }
if (esVideo) {
if (f.size > MAX_VIDEO) { malas.push(`${f.name} (pesa más de 50 MB: grábalo más corto)`); continue; }
const mime = MIME_VIDEO[tipo] ?? (/\.webm$/i.test(f.name) ? "video/webm" : /\.mov$/i.test(f.name) ? "video/quicktime" : "video/mp4");
cosas.push({ clase: "video", blob: f, mime });
} else {
try { cosas.push({ clase: "foto", blob: await achicar(f) }); } catch { malas.push(f.name); }
}
}
if (malas.length) errorSubida = `No se pudo usar ${malas.join(", ")}.`;
if (cosas.length) await agregarCosas(destino, cosas);
else dibujar();
}

/** Guarda en la cola (en el teléfono) y la muestra al tiro como hecha; después intenta subirla. */
async function agregarCosas(destino, cosas) {
const yo = () => ranking(estado).find((j) => j.id === sesion.jugador.id);
const antes = yo();
const ahoraIso = new Date(ahoraReal()).toISOString();
for (const c of cosas) {
const x = { id: uuid(), jugador: sesion.jugador.id, ...destino, ...c, cuando: ahoraIso };
if (x.blob) urls.set(x.id, URL.createObjectURL(x.blob));
pendientes.push(x);
await cola.poner(x);
}
refrescar();
const despues = yo();
const sinSenal = !navigator.onLine || sinRed;
const luego = sinSenal ? " Se sube solo cuando vuelva la señal." : "";
if (destino.tipo === "reto" && antes && despues && despues.bingos > antes.bingos) avisar(`¡BINGO! Completaste una línea.${luego}`);
else if (destino.tipo === "reto" && antes && despues && despues.total > antes.total) avisar(`¡Reto completado!${luego}`);
else if (sinSenal) avisar(destino.tipo === "momento" ? "Foto guardada: se manda sola cuando vuelva la señal." : "Guardado: se sube solo cuando vuelva la señal.");
subir();
}

const sacarDeCola = (x) => { pendientes = pendientes.filter((y) => y !== x); cola.quitar(x.id); };
const pintarAvance = () => document.querySelectorAll("[data-subiendo]").forEach((el) => { el.textContent = subiendo ?? ""; });

async function subirUno(x, jugador) {
const cuando = encodeURIComponent(x.cuando);
if (x.tipo === "momento") return api("POST", `mfoto?id=${x.id}&jugador=${jugador}&momento=${x.ref}&cuando=${cuando}`, x.blob);
if (x.clase === "marca") return api("POST", `marca?id=${x.id}&jugador=${jugador}&reto=${x.ref}&cuando=${cuando}`);
if (x.clase === "foto") return api("POST", `foto?id=${x.id}&jugador=${jugador}&reto=${x.ref}&cuando=${cuando}`, x.blob);
const publicar = () => api("POST", "rvideo", { id: x.id, jugador, reto: x.ref, mime: x.mime, cuando: x.cuando });
if (x.listo) { // el archivo ya había subido: falta solo publicarlo
try { return await publicar(); } catch (e) { if (e.status !== 400) throw e; }
}
const { url } = await api("POST", "subida", { id: x.id, jugador, mime: x.mime });
await subirArchivo(url, x.blob, x.mime, (k) => { subiendo = `Subiendo video ${Math.round(k * 100)}%`; pintarAvance(); }, false);
x.listo = true;
cola.poner(x);
return publicar();
}

/** Sube la cola en orden. Sin señal se detiene sin perder nada: reintenta sola al volver la señal. */
async function subir() {
if (trabajando || !sesion) return;
trabajando = true;
const jugador = sesion.jugador.id;
let momentoListo = false, alguno = false;
try {
for (;;) {
const mias = pendientes.filter((x) => x.jugador === jugador);
const x = mias[0];
if (!x) break;
subiendo = mias.length > 1 ? `Subiendo… (faltan ${mias.length})` : "Subiendo…";
pintarAvance();
try {
await subirUno(x, jugador);
alguno = true;
errorSubida = "";
if (x.tipo === "momento") momentoListo = true;
// Queda a la vista mientras llega la próxima actualización.
const subida = { id: x.id, jugador, creada: x.cuando, tipo: x.clase };
if (crudo) crudo = x.tipo === "momento" ? { ...crudo, momentoFotos: [...(crudo.momentoFotos ?? []), { ...subida, momento: x.ref }] }
: { ...crudo, fotos: [...crudo.fotos, { ...subida, reto: x.ref }] };
sacarDeCola(x);
} catch (e) {
if (e.red || e.name === "AbortError") break; // sin señal: queda guardado
if (e.status === 401 || e.status >= 500) { errorSubida = e.message; break; } // se reintenta más tarde
errorSubida = e.message; // reintentar no serviría
sacarDeCola(x);
}
}
} finally {
trabajando = false;
subiendo = null;
}
if (!sesion) return;
if (momentoListo) avisar("¡Foto enviada!");
if (alguno) await actualizar();
refrescar();
}

async function borrar(f, tipo = "reto") {
const enCola = pendientes.find((x) => x.id === f.id);
const pregunta = tipo === "momento" ? "¿Borrar tu foto de este momento? Puedes subir otra, pero quedará como atrasada."
: f.tipo === "marca" ? "¿Desmarcar este reto?"
: enCola ? "¿Quitar esto? Todavía no se ha subido."
: `¿Borrar ${f.tipo === "video" ? "este video" : "esta foto"}? Si el reto queda incompleto, deja de contar.`;
if (!confirm(pregunta)) return;
if (enCola) {
sacarDeCola(enCola);
if (tipo === "momento") $hoja.close();
return refrescar();
}
try {
await api("DELETE", `${tipo === "momento" ? "mfoto" : "foto"}?id=${f.id}&jugador=${sesion.jugador.id}`);
if (tipo === "momento") $hoja.close();
await actualizar();
} catch (e) {
avisar(e.message);
}
}

/* ---------- Momentos ---------- */

const fmtHora = (iso) => new Date(iso).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" });
const fmtDia = (iso) => new Date(iso).toLocaleDateString("es-CL", { weekday: "long", day: "numeric", month: "long" });
const finDe = (m) => Date.parse(m.inicio) + (estado?.ventana ?? 3) * 60e3;
const fotoDe = (m, jugador) => (estado.momentoFotos ?? []).find((f) => f.momento === m.id && f.jugador === jugador);
const minutosTarde = (m, f) => Math.ceil((Date.parse(f.creada) - finDe(m)) / 60e3);
const momentoActivo = () => (estado?.momentos ?? []).filter((m) => ahoraReal() < finDe(m)).at(-1);
const restante = (fin) => {
const s = Math.max(0, Math.ceil((fin - ahoraReal()) / 1000));
return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function vistaMomentos(yo) {
const activo = momentoActivo();
const nodos = activo ? [tarjetaActivo(activo, yo), tarjetaAvisos()] : [tarjetaAvisos()];
if (soyAdmin()) nodos.push(tarjetaAgenda(activo));
if (errorSubida && !vista) nodos.push(h("p", { class: "error", role: "alert" }, errorSubida));
nodos.push(h("div", { class: "seccion-fila" }, h("h2", { class: "seccion" }, "Timeline"),
h("button", { class: "agregar", onclick: abrirRecuerdo }, "＋ Recuerdo")));
const items = [...(estado.momentos ?? []).map((m) => ({ cuando: m.inicio, m })), ...eventos()]
.sort((a, b) => b.cuando.localeCompare(a.cuando));
if (!items.length) nodos.push(h("p", { class: "nota" }, "Todavía no hay nada. Aquí van a aparecer los momentos, los retos que se cumplan y los recuerdos (fotos, videos y audios) con su hora."));
nodos.push(...diasCon(items, (x) => (x.m ? tarjetaMomento(x.m, yo) : tarjetaEvento(x, "timeline"))));
return nodos;
}

/** Inserta el título del día cada vez que cambia. */
function diasCon(items, tarjeta) {
const nodos = [];
let dia = "";
for (const x of items) {
if (fmtDia(x.cuando) !== dia) { dia = fmtDia(x.cuando); nodos.push(h("h3", { class: "dia" }, dia)); }
nodos.push(tarjeta(x));
}
return nodos;
}

/**
* Lo que va al timeline además de los momentos: cada foto de reto (a la hora en que se subió) y cada recuerdo.
* Con `jugador`, solo lo suyo e incluye sus fotos de momentos. Del más nuevo al más viejo.
*/
function eventos(jugador) {
const items = [];
for (const r of estado.retos) {
for (const j of estado.jugadores) {
if (jugador && j.id !== jugador) continue;
fotosDe(estado, j.id, r.id).forEach((f, i) => items.push({ cuando: f.creada, j, reto: r, foto: f, n: i + 1 }));
}
}
for (const x of estado.extras ?? []) {
if (jugador && x.jugador !== jugador) continue;
const j = estado.jugadores.find((y) => y.id === x.jugador);
if (j) items.push({ cuando: x.creada, j, extra: x });
}
if (jugador) {
for (const f of estado.momentoFotos ?? []) {
const m = estado.momentos.find((y) => y.id === f.momento);
const j = estado.jugadores.find((y) => y.id === f.jugador);
if (f.jugador === jugador && m && j) items.push({ cuando: f.creada, j, momento: m, foto: f });
}
}
return items.sort((a, b) => b.cuando.localeCompare(a.cuando));
}

const ICONO = { foto: "📷", video: "🎥", audio: "🎙️" };

function tarjetaEvento(x, ctx, volver) {
const yo = sesion.jugador.id;
const quien = x.j.id === yo ? "Tú" : x.j.nombre;
let que, cuerpo = null, borrarlo = null;
if (x.reto) {
const n = pide(x.reto);
const nombre = x.foto.tipo === "video" ? "Video" : "Foto";
que = x.foto.tipo === "marca" ? `🎯 Marcó “${x.reto.titulo}”`
: x.n === n ? `🎯 Completó “${x.reto.titulo}”` : `🎯 ${nombre} ${x.n} de ${n} para “${x.reto.titulo}”`;
if (x.foto.pendiente) que += " · ⏳ por subir";
cuerpo = x.foto.tipo === "marca" ? null
: x.foto.tipo === "video" ? medio({ id: x.foto.id, tipo: "video" }, `${ctx}:reto`)
: h("button", { class: "marco", "aria-label": `Ver foto: ${x.reto.titulo}`,
onclick: () => abrir(() => hojaFoto(x.foto.id, `${x.j.nombre} · ${x.reto.titulo}`, volver)) },
imagen(x.foto.id, ""));
} else if (x.momento) {
// Como en el timeline: la foto de un momento se ve si ya subiste la tuya o pasó una hora.
const abierto = x.j.id === yo || fotoDe(x.momento, yo) || ahoraReal() - Date.parse(x.momento.inicio) > 3600e3;
const tarde = minutosTarde(x.momento, x.foto);
que = `📸 Momento de las ${fmtHora(x.momento.inicio)}${tarde > 0 ? ` (${tarde} min tarde)` : ""}`;
cuerpo = abierto ? h("button", { class: "marco", "aria-label": "Ver la foto", onclick: () => abrir(() => hojaFotoMomento(x.momento.id, x.foto.id)) }, imagen(x.foto.id, ""))
: h("div", { class: "marco oculto", "aria-label": "foto oculta" }, "🙈");
} else {
const e = x.extra;
que = `${ICONO[e.tipo]} ${e.tipo === "audio" ? "Audio" : e.tipo === "video" ? "Video" : "Foto"}`;
cuerpo = medio(e, ctx);
if (e.jugador === yo || soyAdmin()) borrarlo = h("button", { class: "enlace", onclick: () => borrarExtra(e) }, "Borrar");
}
return h("article", { class: `evento${x.extra ? ` ${x.extra.tipo}` : ""}` },
h("header", {}, h("span", {}, h("strong", {}, quien), " ", h("span", { class: "que" }, que)), h("span", { class: "hora" }, fmtHora(x.cuando))),
x.extra?.texto && h("p", { class: "texto" }, x.extra.texto),
cuerpo, borrarlo);
}

// Videos y audios se reutilizan entre redibujos: así no se cortan si llega algo nuevo mientras suenan.
const medios = new Map();
function medio(e, ctx) {
const url = urls.get(e.id);
if (!url) return h("div", { class: "cargando" }, "Cargando…");
if (e.tipo === "foto") {
return h("button", { class: "marco ancho", "aria-label": "Ver foto", onclick: () => abrir(() => hojaFoto(e.id, e.texto || "Recuerdo")) }, imagen(e.id, ""));
}
const clave = `${ctx}:${e.id}`;
const ya = medios.get(clave);
if (ya?.dataset.url === url) return ya;
const el = e.tipo === "video"
? h("video", { src: url, controls: true, playsinline: true, preload: "metadata", class: "clip", "data-url": url })
: h("audio", { src: url, controls: true, preload: "metadata", "data-url": url });
el.addEventListener("error", () => { if (urls.get(e.id) === url) urls.delete(e.id); medios.delete(clave); });
medios.set(clave, el);
return el;
}

async function borrarExtra(e) {
if (!confirm(`¿Borrar ${e.tipo === "audio" ? "este audio" : e.tipo === "video" ? "este video" : "esta foto"} del timeline?`)) return;
try {
await api("DELETE", `extra?id=${e.id}&jugador=${sesion.jugador.id}`);
await actualizar();
if (vista) dibujarHoja();
} catch (err) {
avisar(err.message);
}
}

function botonMomento(m, texto) {
return h("button", { class: "boton", onclick: () => abrirCamara({ tipo: "momento", ref: m.id }) }, texto);
}

function tarjetaActivo(m, yo) {
return h("section", { class: "activo" },
h("p", { class: "activo-titulo" }, "📸 ¡Momento!"),
fotoDe(m, yo.id)?.pendiente ? h("p", { "data-subiendo": "" }, subiendo ?? "⏳ Tu foto quedó guardada: se manda sola apenas haya señal.")
: fotoDe(m, yo.id) ? h("p", {}, "Listo, tu foto ya está. Mira la del resto aquí abajo.")
: [h("p", { class: "cuenta" }, "Quedan ", h("strong", { "data-hasta": finDe(m) }, restante(finDe(m)))), botonMomento(m, "Sacar foto")]);
}

function tarjetaMomento(m, yo) {
const mia = fotoDe(m, yo.id);
// Como en BeReal: ves las fotos del resto cuando subes la tuya, o una hora después.
const abierto = mia || ahoraReal() - Date.parse(m.inicio) > 3600e3;
const enCurso = ahoraReal() < finDe(m);
const cuantas = estado.jugadores.filter((j) => fotoDe(m, j.id)).length;
return h("article", { class: "momento" },
h("header", {}, h("span", { class: "hora" }, fmtHora(m.inicio)), h("span", { class: "cuantas" }, `${cuantas} de ${estado.jugadores.length}`)),
h("div", { class: "tira" }, estado.jugadores.map((j) => {
const f = fotoDe(m, j.id);
const pie = j.id === yo.id ? "Tú" : j.nombre;
if (!f) return h("figure", {}, h("div", { class: "marco vacio", "aria-label": "sin foto" }, "—"), h("figcaption", {}, pie));
if (!abierto) return h("figure", {}, h("div", { class: "marco oculto", "aria-label": "foto oculta" }, "🙈"), h("figcaption", {}, pie));
const tarde = minutosTarde(m, f);
return h("figure", {},
h("button", { class: "marco", "aria-label": `Ver la foto de ${pie}`, onclick: () => abrir(() => hojaFotoMomento(m.id, f.id)) }, imagen(f.id, "")),
h("figcaption", {}, pie, tarde > 0 && h("small", {}, `${tarde} min tarde`)));
})),
!mia && !abierto && h("p", { class: "nota" }, "Sube la tuya para ver las del resto."),
!mia && !enCurso && botonMomento(m, "Subir la mía (atrasada)"));
}

function hojaFotoMomento(momentoId, fotoId) {
const m = estado.momentos.find((x) => x.id === momentoId);
const f = (estado.momentoFotos ?? []).find((x) => x.id === fotoId);
if (!m || !f) { $hoja.close(); return null; }
const j = estado.jugadores.find((x) => x.id === f.jugador);
return h("div", { class: "hoja" },
encabezado(`${j?.nombre ?? ""} · ${fmtHora(m.inicio)}`),
imagen(f.id, "", "grande") ?? h("p", {}, "Cargando la foto…"),
f.jugador === sesion.jugador.id && h("button", { class: "enlace", onclick: () => borrar(f, "momento") }, f.pendiente ? "Quitar (no se ha subido)" : "Borrar mi foto"));
}

/* ---------- Resumen ---------- */

const horaChile = (iso) => Number(new Intl.DateTimeFormat("es-CL", { hour: "numeric", hourCycle: "h23", timeZone: "America/Santiago" }).format(new Date(iso)));

function estadisticas(j) {
const mias = (estado.momentoFotos ?? []).filter((f) => f.jugador === j.id);
const aTiempo = mias.filter((f) => {
const m = estado.momentos.find((x) => x.id === f.momento);
return m && minutosTarde(m, f) <= 0;
}).length;
const extras = (estado.extras ?? []).filter((x) => x.jugador === j.id);
const cuantos = (t) => extras.filter((x) => x.tipo === t).length;
const deRetos = estado.fotos.filter((f) => f.jugador === j.id);
const fotosReto = deRetos.filter((f) => (f.tipo ?? "foto") === "foto");
const videosReto = deRetos.filter((f) => f.tipo === "video").length;
const actividad = [...deRetos, ...mias, ...extras].map((x) => x.creada);
return {
j, puntos: j.puntos, retos: j.total, bingos: j.bingos,
momentos: mias.length, aTiempo, totalMomentos: (estado.momentos ?? []).length,
fotos: fotosReto.length + mias.length + cuantos("foto"), videos: cuantos("video") + videosReto, audios: cuantos("audio"),
noche: actividad.filter((c) => horaChile(c) < 5).length,
};
}

const cifras = (e) => h("dl", { class: "cifras" },
[["Puntos", e.puntos], ["Retos", `${e.retos}/${estado.retos.length}`], ["Líneas", e.bingos],
["Momentos", e.totalMomentos ? `${e.momentos}/${e.totalMomentos}` : "—"], ["A tiempo", e.aTiempo],
["Fotos", e.fotos], ["Videos", e.videos], ["Audios", e.audios], ["De noche", e.noche]]
.map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, String(v)))));

function vistaResumen(tabla) {
const todas = tabla.map(estadisticas);
return [
h("h2", { class: "seccion primera" }, "Cada uno"),
...todas.map((e) => h("button", { class: "persona", onclick: () => abrir(() => hojaJugador(e.j.id)), "aria-label": `Ver el resumen de ${e.j.nombre}` },
h("span", { class: "persona-nombre" }, e.j.nombre, h("span", { class: "ver" }, "Ver su viaje →")), cifras(e))),
soyAdmin() && h("button", { class: "boton claro", onclick: abrirRespaldo }, "⬇️ Descargar todo el viaje"),
];
}

/* ---------- Respaldo: todo el viaje en un .zip (admin) ---------- */

const MAX_PARTE = 400e6; // sobre esto se corta en partes, para no ahogar la memoria del teléfono

function abrirRespaldo() {
let hecho = null; // se arma una vez: redibujar cortaría la descarga
abrir(() => hecho ? null : (hecho = hojaRespaldo()));
}

function hojaRespaldo() {
const texto = h("p", {}, "Junta todas las fotos, videos y audios en un .zip, ordenados en carpetas: Retos, Momentos y Recuerdos. Cada archivo lleva la fecha, la hora y quién lo subió.");
const barra = h("progress", { class: "avance", max: 1, value: 0, hidden: true });
const listos = h("div", { class: "partes" });
const nota = h("p", { class: "nota" }, "Con muchos videos puede pesar harto: mejor con wifi y con esta hoja abierta hasta que termine. Si pasa de 400 MB, se divide en partes.");
const boton = h("button", { class: "boton", onclick: empezar }, "Preparar la descarga");

const enlace = (blob, nombre) => h("a", { class: "boton", href: URL.createObjectURL(blob), download: nombre },
`⬇️ Guardar ${nombre} (${blob.size < 1e6 ? "menos de 1" : Math.round(blob.size / 1e6)} MB)`);

async function empezar() {
boton.disabled = true;
boton.textContent = "Buscando los archivos…";
let archivos;
try {
({ archivos } = await api("POST", "respaldo", { jugador: sesion.jugador.id }));
} catch (e) {
texto.textContent = e.message;
boton.disabled = false;
boton.textContent = "Intentar de nuevo";
return;
}
if (!archivos.length) {
texto.textContent = "Todavía no hay nada subido.";
boton.hidden = true;
return;
}
barra.hidden = false;
barra.max = archivos.length;
const fallidos = [];
let zip = new Zip();
let parte = 1;
let hechos = 0;
const cerrar = (ultima) => {
const nombre = `bingo-con-los-panas${parte > 1 || !ultima ? `-parte-${parte}` : ""}.zip`;
listos.append(enlace(zip.blob(), nombre));
parte++;
zip = new Zip();
};
// Se bajan de a 3 a la vez, pero se agregan al .zip de a uno (el orden de los bytes importa).
let cola = Promise.resolve();
const sumar = (ruta, blob, fecha) => (cola = cola.then(async () => {
await zip.agregar(ruta, blob, fecha);
if (zip.tamano > MAX_PARTE) cerrar(false);
}));
let siguiente = 0;
const trabajador = async () => {
while (siguiente < archivos.length) {
const a = archivos[siguiente++];
try {
const r = await fetch(a.url);
if (!r.ok) throw new Error(r.status);
await sumar(a.ruta, await r.blob(), a.creada);
} catch {
fallidos.push(a.ruta);
}
barra.value = ++hechos;
boton.textContent = `Bajando ${hechos} de ${archivos.length}…`;
}
};
await Promise.all([trabajador(), trabajador(), trabajador()]);
await cola;
const leeme = [
`Bingo con los panas: respaldo del ${new Date().toLocaleString("es-CL")}`,
`${archivos.length - fallidos.length} archivos.`, "",
...archivos.filter((a) => !fallidos.includes(a.ruta)).map((a) => (a.texto ? `${a.ruta}  —  "${a.texto}"` : a.ruta)),
...(fallidos.length ? ["", "No se pudieron bajar:", ...fallidos] : []),
].join("\n");
await zip.agregar("LEEME.txt", new Blob([leeme], { type: "text/plain" }));
cerrar(true);
barra.hidden = true;
boton.hidden = true;
texto.textContent = fallidos.length
? `Listo, pero ${fallidos.length} ${fallidos.length === 1 ? "archivo no se pudo bajar" : "archivos no se pudieron bajar"} (están anotados en LEEME.txt). Toca para guardar:`
: `Listo: ${archivos.length} archivos. Toca para guardar${parte > 2 ? " cada parte" : ""}:`;
nota.textContent = "En iPhone queda en la app Archivos (Descargas). En Android, en Descargas.";
}

return h("div", { class: "hoja" }, encabezado("Descargar todo el viaje"), texto, barra, listos, boton, nota);
}

/* ---------- Recuerdos: foto, video o audio para el timeline ---------- */

const MAX_EXTRA = 50 * 1024 * 1024; // límite del almacenamiento (plan gratis)
const tipoBase = (t) => String(t ?? "").split(";")[0].trim().toLowerCase();
const $recuerdo = h("dialog", { class: "recuerdo", "aria-labelledby": "recuerdo-titulo" });
const $extra = h("input", { type: "file", hidden: true });
document.body.append($recuerdo, $extra);
let alCerrarRecuerdo = [];
$recuerdo.addEventListener("close", () => { alCerrarRecuerdo.forEach((f) => f()); alCerrarRecuerdo = []; document.body.append($aviso); });
$recuerdo.addEventListener("click", (e) => { if (e.target === $recuerdo) $recuerdo.close(); });

/** Sube directo al almacenamiento con avance (fetch no informa el avance de una subida). */
function subirArchivo(url, blob, tipo, alAvanzar, cancelable = true) {
return new Promise((ok, mal) => {
const x = new XMLHttpRequest();
if (cancelable) alCerrarRecuerdo.push(() => x.abort());
x.open("PUT", url.startsWith("/") ? location.origin + url : url);
x.setRequestHeader("content-type", tipo);
x.setRequestHeader("x-upsert", "true");
x.upload.onprogress = (e) => e.lengthComputable && alAvanzar(e.loaded / e.total);
x.onload = () => (x.status < 300 ? ok()
: mal(new Error(x.status === 413 || /exceeded|too large/i.test(x.responseText) ? "El archivo pesa demasiado (máximo 50 MB)." : "No se pudo subir el archivo. Prueba de nuevo.")));
x.onerror = x.ontimeout = () => mal(Object.assign(new Error("No hay señal. Prueba de nuevo en un rato."), { red: true }));
x.onabort = () => mal(Object.assign(new Error("Cancelado"), { name: "AbortError" }));
x.timeout = 15 * 60e3;
x.send(blob);
});
}

function abrirRecuerdo() {
const cuerpo = h("div", { class: "hoja" });
const pintar = (...hijos) => cuerpo.replaceChildren(
h("header", {}, h("h2", { id: "recuerdo-titulo" }, "Nuevo recuerdo"), h("button", { class: "cerrar", onclick: () => $recuerdo.close() }, "Cerrar")),
...hijos, ...($recuerdo.contains($aviso) ? [$aviso] : []));

function elegirTipo() {
pintar(
h("p", { class: "nota" }, "Va al timeline con tu nombre y la hora en que lo subes."),
h("div", { class: "tipos" },
h("button", { onclick: () => pedirArchivo("image/*", "foto") }, h("span", { class: "icono" }, "📷"), "Foto"),
h("button", { onclick: () => pedirArchivo("video/*", "video") }, h("span", { class: "icono" }, "🎥"), "Video"),
h("button", { onclick: grabar }, h("span", { class: "icono" }, "🎙️"), "Audio")),
h("p", { class: "nota" }, "Videos de hasta 50 MB: más o menos 1 minuto grabado normal."));
}

function pedirArchivo(accept, tipo) {
$extra.accept = accept;
$extra.value = "";
$extra.onchange = async () => {
const f = $extra.files[0];
if (!f) return;
if (tipo === "foto") {
try { return listo({ tipo, blob: await achicar(f), mime: "image/jpeg" }); } catch { return avisar("No se pudo abrir esa foto."); }
}
const mime = tipoBase(f.type) || (/\.mov$/i.test(f.name) ? "video/quicktime" : /\.m4a$/i.test(f.name) ? "audio/mp4" : "");
if (!mime.startsWith(`${tipo}/`)) return avisar("Ese archivo no sirve. Elige otro.");
if (f.size > MAX_EXTRA) return avisar(`Pesa ${Math.round(f.size / 1e6)} MB y el máximo es 50. Prueba con uno más corto.`);
listo({ tipo, blob: f, mime });
};
$extra.click();
}

async function grabar() {
if (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) return pedirArchivo("audio/*", "audio");
let flujoAudio;
try {
flujoAudio = await navigator.mediaDevices.getUserMedia({ audio: true });
} catch {
return pintar(h("p", { class: "error" }, "No se pudo usar el micrófono. Revisa que el navegador tenga permiso."),
h("button", { class: "boton", onclick: elegirTipo }, "Volver"));
}
if (!$recuerdo.open) return flujoAudio.getTracks().forEach((t) => t.stop());
// iPhone graba en mp4 y Android en webm; se usa el primero que el teléfono sepa hacer.
const pedido = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
const rec = new MediaRecorder(flujoAudio, pedido ? { mimeType: pedido } : undefined);
const partes = [];
const inicio = Date.now();
const reloj = h("strong", { class: "reloj" }, "0:00");
const timer = setInterval(() => {
const seg = Math.floor((Date.now() - inicio) / 1000);
reloj.textContent = `${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, "0")}`;
if (seg >= 180) rec.stop();
}, 250);
const detener = () => { if (rec.state !== "inactive") rec.stop(); };
alCerrarRecuerdo.push(detener);
rec.ondataavailable = (e) => { if (e.data.size) partes.push(e.data); };
rec.onstop = () => {
clearInterval(timer);
flujoAudio.getTracks().forEach((t) => t.stop());
if (!$recuerdo.open) return;
const mime = tipoBase(rec.mimeType || pedido) || "audio/mp4";
listo({ tipo: "audio", blob: new Blob(partes, { type: mime }), mime });
};
rec.start(1000);
pintar(
h("p", { class: "grabando" }, h("span", { class: "punto" }), " Grabando ", reloj),
h("button", { class: "boton", onclick: detener }, "Terminar"),
h("p", { class: "nota" }, "Hasta 3 minutos."));
}

function listo(m) {
const id = uuid(); // el mismo en los reintentos: si el archivo ya llegó, se reemplaza
const url = URL.createObjectURL(m.blob);
const vistaPrevia = m.tipo === "foto" ? h("img", { src: url, class: "grande", alt: "Tu foto" })
: m.tipo === "video" ? h("video", { src: url, class: "grande", controls: true, playsinline: true })
: h("audio", { src: url, controls: true });
const texto = h("textarea", { maxlength: 200, rows: 2, placeholder: "Cuenta qué pasó (opcional)" });
const boton = h("button", { class: "boton", onclick: enviar }, "Subir al timeline");
const error = h("p", { class: "error", role: "alert" });
const otro = h("button", { class: "enlace", onclick: () => { URL.revokeObjectURL(url); elegirTipo(); } }, "Elegir otro");
async function enviar() {
boton.disabled = true; otro.hidden = true;
error.textContent = "";
try {
const { url: destino } = await api("POST", "subida", { id, jugador: sesion.jugador.id, mime: m.mime });
boton.textContent = "Subiendo…";
await subirArchivo(destino, m.blob, m.mime, (p) => { boton.textContent = `Subiendo ${Math.round(p * 100)}%`; });
boton.textContent = "Publicando…";
await api("POST", "extra", { id, jugador: sesion.jugador.id, mime: m.mime, texto: texto.value });
urls.set(id, url); // se ve al tiro, sin descargarlo de vuelta
$recuerdo.close();
cambiar("momentos");
avisar("¡Recuerdo en el timeline!");
await actualizar();
} catch (e) {
if (e.name === "AbortError") return;
error.textContent = e.message;
boton.disabled = false; otro.hidden = false;
boton.textContent = "Reintentar";
}
}
pintar(vistaPrevia, h("label", { class: "campo" }, "Texto", texto), error, boton, otro);
}

$recuerdo.replaceChildren(cuerpo);
elegirTipo();
$recuerdo.showModal();
}

/* ---------- Horario de los momentos (admin) ---------- */

const aHora = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const aMinutos = (hhmm) => { const [hh, mm] = hhmm.split(":").map(Number); return hh * 60 + mm; };
const fmtFecha = (f) => new Date(`${f}T12:00:00`).toLocaleDateString("es-CL", { day: "numeric", month: "short" });

function resumenAgenda() {
const a = estado.agenda;
if (!a?.desde) return "Apagados. Pon las fechas del viaje para que empiecen solos.";
const dias = a.desde === a.hasta ? `El ${fmtFecha(a.desde)}` : `Del ${fmtFecha(a.desde)} al ${fmtFecha(a.hasta)}`;
return `${dias} · ${a.por_dia} al día entre las ${aHora(a.hora_inicio)} y las ${aHora(a.hora_fin)} · ${estado.ventana} min para responder.`;
}

function tarjetaAgenda(activo) {
return h("section", { class: "agenda" },
h("h3", {}, "⚙️ Momentos automáticos"),
h("p", { class: "nota" }, resumenAgenda()),
h("div", { class: "agenda-botones" },
h("button", { class: "boton claro", onclick: editarAgenda }, "Ajustar"),
h("button", { class: "boton", disabled: !!activo, onclick: lanzarMomento }, activo ? "Hay uno abierto" : "📸 Lanzar uno ahora")));
}

async function lanzarMomento() {
if (!confirm("¿Lanzar un momento ahora? A todos les llega el aviso al tiro.")) return;
try {
await api("POST", "momento", { jugador: sesion.jugador.id });
await actualizar();
} catch (e) {
avisar(e.message);
}
}

function editarAgenda() {
let hecho = null;
abrir(() => hecho ? null : (hecho = formAgenda()));
}

function formAgenda() {
const a = estado.agenda ?? {};
const error = h("p", { class: "error", role: "alert" });
const boton = h("button", { class: "boton" }, "Guardar");
const guardar = async (cambios) => {
boton.disabled = true;
error.textContent = "";
try {
await api("POST", "agenda", { jugador: sesion.jugador.id, ...cambios });
await actualizar();
avisar("Momentos actualizados");
$hoja.close();
} catch (err) {
error.textContent = err.message;
boton.disabled = false;
}
};
const leerForm = (f) => {
const inicio = aMinutos(f.get("inicio"));
let fin = aMinutos(f.get("fin"));
if (fin <= inicio) fin += 1440; // termina al día siguiente (madrugada)
return {
desde: f.get("desde"), hasta: f.get("hasta"), por_dia: Number(f.get("por_dia")),
hora_inicio: inicio, hora_fin: fin, ventana: Number(f.get("ventana")),
};
};
const opciones = (valores, actual, texto) => valores.map((v) => h("option", { value: v, selected: v === actual }, texto(v)));
return h("form", { class: "hoja formulario", onsubmit: (e) => { e.preventDefault(); guardar(leerForm(new FormData(e.target))); } },
encabezado("Momentos automáticos"),
h("p", { class: "nota" }, "Sonarán a horas sorpresa dentro del horario, con al menos un rato entre uno y otro. Si cambias algo hoy, los que faltan de hoy se vuelven a sortear."),
h("div", { class: "dos" },
h("label", {}, "Primer día", h("input", { type: "date", name: "desde", value: a.desde ?? "" })),
h("label", {}, "Último día", h("input", { type: "date", name: "hasta", value: a.hasta ?? "" }))),
h("label", {}, "Momentos por día", h("select", { name: "por_dia" },
opciones([1, 2, 3, 4, 5, 6, 8, 10, 12], a.por_dia ?? 4, (n) => (n === 1 ? "1 al día" : `${n} al día`)))),
h("div", { class: "dos" },
h("label", {}, "Desde las", h("input", { type: "time", name: "inicio", value: aHora(a.hora_inicio ?? 660), required: true })),
h("label", {}, "Hasta las", h("input", { type: "time", name: "fin", value: aHora(a.hora_fin ?? 1560), required: true }))),
h("p", { class: "nota" }, "Si “hasta” es más temprano que “desde”, es de madrugada del día siguiente (máximo hasta las 4:00)."),
h("label", {}, "Tiempo para sacar la foto", h("select", { name: "ventana" },
opciones([1, 2, 3, 5, 10, 15, 20, 30, 45, 60], estado.ventana ?? 5, (n) => (n === 1 ? "1 minuto" : `${n} minutos`)))),
error, boton,
a.desde && h("button", { type: "button", class: "enlace peligro", onclick: () => {
const f = leerForm(new FormData(boton.form));
guardar({ ...f, desde: "", hasta: "" });
} }, "Apagar los automáticos"));
}

/* ---------- Avisos push ---------- */

const esAndroid = /Android/i.test(navigator.userAgent);
const esIOS = !esAndroid && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
// Navegador interno de WhatsApp, Instagram, Facebook, etc.: ahí no llegan los avisos.
const enOtraApp = esAndroid && /; wv\)|FBAN|FBAV|Instagram|Line\//.test(navigator.userAgent);
const instalada = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const base64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));

function estadoAvisos() {
// En iPhone los avisos solo llegan a la app agregada a la pantalla de inicio.
if (esIOS && !instalada) return "instalar";
if (enOtraApp) return "chrome";
if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "no";
if (Notification.permission === "denied") return "bloqueado";
if (Notification.permission === "granted" && leer("bingo-avisos") === sesion.jugador.id) return "ok";
return "pedir";
}

function tarjetaAvisos() {
switch (estadoAvisos()) {
case "ok": return h("div", {},
h("p", { class: "avisos-ok" }, "🔔 Avisos activados en este teléfono."),
esAndroid && !instalada && consejoAndroid());
case "instalar": return h("section", { class: "avisos" },
h("h3", {}, "Para que te lleguen los avisos"),
h("ol", {},
h("li", {}, "Abre esta página en Safari."),
h("li", {}, "Toca Compartir y después “Agregar a pantalla de inicio”."),
h("li", {}, "Abre la app desde el ícono nuevo: entra sola con tu nombre."),
h("li", {}, "Ahí, en Momentos, toca “Activar avisos”.")),
h("p", { class: "nota" }, "En iPhone los avisos solo llegan a la app instalada, no a una pestaña del navegador."));
case "chrome": return h("section", { class: "avisos" },
h("h3", {}, "Ábrela en Chrome"),
h("p", {}, "Estás dentro de otra app (WhatsApp, Instagram…) y ahí no llegan los avisos."),
h("ol", {},
h("li", {}, "Toca ⋮ (arriba a la derecha) y elige “Abrir en Chrome”."),
h("li", {}, "En Chrome, entra a Momentos y toca “Activar avisos”.")));
case "bloqueado": return esAndroid
? h("section", { class: "avisos" },
h("h3", {}, "Los avisos están bloqueados"),
h("ol", {},
h("li", {}, "En Chrome, toca el ícono a la izquierda de la dirección → Permisos → Notificaciones → Permitir."),
h("li", {}, "O en Ajustes del teléfono → Apps → Chrome → Notificaciones, actívalas."),
h("li", {}, "Vuelve a abrir la app.")),
h("p", { class: "nota" }, "Si tienes ahorro de batería fuerte, sácale la restricción a Chrome para que lleguen a tiempo."))
: h("section", { class: "avisos" },
h("p", {}, "Los avisos están bloqueados para esta página. Actívalos en los ajustes de notificaciones del teléfono y vuelve a abrir la app."));
case "no": return h("section", { class: "avisos" },
h("p", {}, "Este navegador no puede recibir avisos. En Android usa Chrome; en iPhone, agrégala a la pantalla de inicio desde Safari."));
default: return h("section", { class: "avisos" },
h("p", {}, "Activa los avisos para enterarte al tiro cuando llegue un momento."),
h("button", { class: "boton", onclick: activarAvisos }, "Activar avisos"),
esAndroid && h("p", { class: "nota" }, "Cuando Chrome pregunte, toca “Permitir”."),
esAndroid && !instalada && consejoAndroid());
}
}

/** En Android los avisos llegan igual en Chrome; instalarla solo deja un ícono que entra directo. */
function consejoAndroid() {
return h("details", { class: "consejo" },
h("summary", {}, "Dejarla como app en tu teléfono"),
h("ol", {},
h("li", {}, "En Chrome toca ⋮ (arriba a la derecha)."),
h("li", {}, "Elige “Agregar a la pantalla principal” o “Instalar app”."),
h("li", {}, "Ábrela desde el ícono “Ombligo”: entra sola con tu nombre.")));
}

let registroSW = null; // se guarda al cargar: en el toque no puede haber esperas antes de suscribirse

async function suscribir(reg) {
const sub = (await reg.pushManager.getSubscription())
?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64url(estado.vapid) }));
await api("POST", "suscribir", { jugador: sesion.jugador.id, sub: sub.toJSON() });
anotar("bingo-avisos", sesion.jugador.id);
}

async function activarAvisos() {
try {
// Safari solo acepta la suscripción si ocurre justo después del toque: subscribe() va primero
// y es el que muestra la pregunta de permiso (sin requestPermission ni esperas antes).
const reg = registroSW ?? (await navigator.serviceWorker.ready);
const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64url(estado.vapid) });
await api("POST", "suscribir", { jugador: sesion.jugador.id, sub: sub.toJSON() });
anotar("bingo-avisos", sesion.jugador.id);
avisar("Listo, te van a llegar los avisos.");
} catch (e) {
// El detalle técnico ayuda a saber si el problema es del teléfono o del servidor.
avisar(e.status ? e.message : `No se pudieron activar los avisos en este teléfono (${e.name}: ${e.message}).`);
}
dibujar();
}

/** Si ya dio permiso, vuelve a registrar el teléfono (por si cambió de nombre o el servidor lo dio de baja). */
function sincronizarAvisos() {
if (estado?.vapid && "Notification" in window && Notification.permission === "granted" && "serviceWorker" in navigator) {
navigator.serviceWorker.ready.then(suscribir).then(() => dibujar(), () => {});
}
}

if ("serviceWorker" in navigator) {
navigator.serviceWorker.register("/sw.js").then((r) => { registroSW = r; }, () => {});
navigator.serviceWorker.addEventListener("message", (e) => {
if (e.data === "momentos" || e.data === "bingo") { cambiar(e.data); actualizar(); }
});
}

// Cuenta regresiva del momento abierto, sin redibujar todo cada segundo.
setInterval(() => {
for (const el of document.querySelectorAll("[data-hasta]")) {
const fin = Number(el.dataset.hasta);
if (ahoraReal() >= fin) return dibujar();
el.textContent = restante(fin);
}
}, 1000);

if (!sesion && codigoEnlace && jugadorEnlace) {
$app.replaceChildren(h("p", {}, "Entrando…"));
await restaurar();
}
// Estilos de lo nuevo (videos y marcas en los retos, lo que falta por subir).
document.head.append(h("style", {}, `
.casilla video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
.casilla.linea video { inset: 4px; width: calc(100% - 8px); height: calc(100% - 8px); }
.casilla .espera { position: absolute; bottom: 5px; right: 5px; z-index: 2; font-size: 13px; }
.marco video { width: 100%; height: 100%; object-fit: cover; display: block; background: #000; border-radius: 0; max-height: none; }
.marco.marcado { display: grid; place-items: center; font-size: 34px; }
`));

if (!fijarEnlace()) {
dibujar();
actualizar();
}
// Lo que quedó sin subir (aunque se haya cerrado la app) se muestra y se sube apenas haya señal.
cola.todos().then((lista) => {
if (!lista.length) return;
const ya = new Set(pendientes.map((x) => x.id));
for (const x of lista) {
if (ya.has(x.id)) continue;
if (x.blob) urls.set(x.id, URL.createObjectURL(x.blob));
pendientes.push(x);
}
pendientes.sort((a, b) => a.cuando.localeCompare(b.cuando));
if (sesion && crudo) refrescar();
subir();
});
addEventListener("online", () => { subir(); actualizar(); });
setInterval(() => { if (pendientes.length && !trabajando && !document.hidden) subir(); }, 15000);
setInterval(() => { if (!document.hidden && !subiendo) actualizar(); }, CADA_MS);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { actualizar(); subir(); } });
