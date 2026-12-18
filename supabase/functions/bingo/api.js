import webpush from "web-push";
import { MAX_JUGADORES } from "./retos.js";
import { jornadaDe, planear } from "./tiempo.js";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, x-codigo",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
};
const MAX_BYTES = 5 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
// Solo se envían avisos a los servicios de push de los navegadores, nunca a una dirección inventada.
const SERVICIOS_PUSH = ["fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"];
const AVISO = { titulo: "📸 ¡Momento Ombligo!", cuerpo: "Saca una foto de lo que estás haciendo. Tienes {min} minutos." };

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" },
  });
const error = (status, mensaje) => json({ error: mensaje }, status);
const esJpeg = (b) => b[0] === 0xff && b[1] === 0xd8;

// Recuerdos: tipo y extensión según el formato que entrega el teléfono.
const MEDIOS = {
  "image/jpeg": ["foto", "jpg"],
  "video/mp4": ["video", "mp4"], "video/quicktime": ["video", "mov"], "video/webm": ["video", "webm"],
  "audio/mp4": ["audio", "m4a"], "audio/x-m4a": ["audio", "m4a"], "audio/aac": ["audio", "aac"], "audio/mpeg": ["audio", "mp3"],
  "audio/webm": ["audio", "weba"], "audio/ogg": ["audio", "ogg"], "audio/wav": ["audio", "wav"], "audio/x-wav": ["audio", "wav"],
};
// Para los nombres de archivo del respaldo: sin caracteres que los sistemas no aceptan, y con hora de Chile.
const limpio = (t) => String(t ?? "").replace(/[\\/:*?"<>|\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
const horaChile = (iso) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}.${p.minute}.${p.second}`;
};
const idReto = () => `r${crypto.randomUUID().slice(0, 8)}`;
const medioDe = (mime) => MEDIOS[String(mime ?? "").split(";")[0].trim().toLowerCase()];

/** "  Tomás " y "tomas" son la misma persona. */
export const normalizar = (s) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").trim().replace(/\s+/g, " ").toLowerCase();

/** Para el código solo cuentan letras y números: el teclado del iPhone a veces cambia el guion o pone mayúscula. */
const soloAlfanumerico = (s) => normalizar(s).replace(/[^a-z0-9]/g, "");

const servicioValido = (endpoint) => {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && SERVICIOS_PUSH.some((s) => u.hostname === s || u.hostname.endsWith(`.${s}`));
  } catch {
    return false;
  }
};

const azar = (lista) => lista[Math.floor(Math.random() * lista.length)];
const pts = (n) => `${n} ${n === 1 ? "punto" : "puntos"}`;

// Avisos cuando alguien completa un reto o una línea. {n} = nombre, {r} = reto, {p} = puntos.
const AVISO_RETO = {
  titulos: ["🎯 {n} completó un reto", "🎯 ¡Cayó uno! {n} suma", "🎯 {n} no vino a jugar"],
  cuerpos: [
    "“{r}”: listo. +{p}. ¿Y tú qué estás haciendo?",
    "“{r}” ya es historia. +{p}. El ranking se mueve.",
    "Hizo “{r}” y sumó {p}. Que no te deje atrás.",
    "“{r}” ✔️ +{p}. Alguien llame a los demás.",
  ],
};
const AVISO_LINEA = {
  titulos: ["🔥 ¡LÍNEA! {n} cerró una", "🚨 ¡{n} HIZO LÍNEA!", "🔥🔥 {n} está on fire"],
  cuerpos: [
    "Con “{r}” completó una línea entera. +{p} con el bonus. Esto se puso serio.",
    "“{r}” cerró la línea. +{p}. Quedan advertidos.",
    "Línea completa con “{r}”: +{p}. ¿Alguien lo va a parar?",
  ],
};
const rellenar = (t, v) => t.replace(/\{(\w)\}/g, (_, k) => v[k] ?? "");

/** Posiciones del cartón que el jugador tiene completas, y cuántas líneas (filas, columnas, diagonales) suman. */
function avance(carton, fotos, jugador, lado) {
  const hechos = new Set(carton.flatMap((r, i) =>
    fotos.filter((f) => f.jugador === jugador && f.reto === r.id).length >= r.fotos ? [i] : []));
  const n = [...Array(lado).keys()];
  const lineas = [
    ...n.map((f) => n.map((c) => f * lado + c)), ...n.map((c) => n.map((f) => f * lado + c)),
    n.map((i) => i * lado + i), n.map((i) => i * lado + lado - 1 - i),
  ].filter((l) => l.every((i) => hechos.has(i))).length;
  return { hechos, lineas };
}

/** Manda un aviso a todos los teléfonos suscritos (menos los de `excepto`); borra los que el navegador ya dio de baja. */
async function avisarTodos(store, cfg, enviar, aviso, excepto) {
  const subs = (await store.suscripciones()).filter((s) => !excepto || s.jugador !== excepto);
  aviso ??= { titulo: AVISO.titulo, cuerpo: AVISO.cuerpo.replace("{min}", cfg.ventana), tag: "momento", ver: "momentos" };
  const cuerpo = JSON.stringify(aviso);
  const res = await Promise.allSettled(subs.map((s) =>
    enviar({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, cuerpo, {
      vapidDetails: { subject: "https://bingo-ombligo.vercel.app", publicKey: cfg.vapid_publica, privateKey: cfg.vapid_privada },
      TTL: aviso.tag === "momento" ? cfg.ventana * 60 : 3600, urgency: aviso.tag === "momento" ? "high" : "normal",
    })));
  let enviados = 0;
  await Promise.all(res.map(async (r, i) => {
    if (r.status === "fulfilled") return enviados++;
    const codigo = r.reason?.statusCode;
    console.error("push", codigo, r.reason?.body ?? r.reason?.message);
    if (codigo === 404 || codigo === 410) await store.borrarSuscripcion(subs[i].endpoint);
  }));
  return { enviados, fallidos: subs.length - enviados };
}

/** Si la foto completó un reto o una línea, avisa al resto de la cabaña (con mensajes distintos). */
async function celebrar(store, cfg, enviar, foto) {
  const [retos, fotos, jugadores] = await Promise.all([store.retos(), store.fotos(), store.jugadores()]);
  const lado = cfg.lado ?? 4;
  const carton = retos.slice(0, lado * lado);
  const pos = carton.findIndex((r) => r.id === foto.reto);
  if (pos < 0) return null;
  const sin = fotos.filter((f) => f.id !== foto.id);
  const con = [...sin, foto];
  const [antes, ahora] = [avance(carton, sin, foto.jugador, lado), avance(carton, con, foto.jugador, lado)];
  if (antes.hechos.has(pos) || !ahora.hechos.has(pos)) return null; // esta foto no completó el reto
  const reto = carton[pos];
  const nuevas = ahora.lineas - antes.lineas;
  const plantilla = nuevas > 0 ? AVISO_LINEA : AVISO_RETO;
  const puntos = (reto.dificultad ?? 1) + nuevas * (cfg.bonus_linea ?? 3);
  const v = { n: jugadores.find((j) => j.id === foto.jugador)?.nombre ?? "Alguien", r: reto.titulo, p: pts(puntos) };
  return avisarTodos(store, cfg, enviar, {
    titulo: rellenar(azar(plantilla.titulos), v), cuerpo: rellenar(azar(plantilla.cuerpos), v),
    tag: `${nuevas > 0 ? "linea" : "reto"}-${foto.id}`, ver: "bingo",
  }, foto.jugador);
}

/**
 * Tras cambiar el horario: los momentos de hoy que aún no se avisan se vuelven a sortear con la regla nueva
 * (descontando los que ya sonaron). Los días que vienen se sortean solos cuando llegan.
 */
async function replanearHoy(store, cfg, ahora) {
  const jornada = jornadaDe(ahora);
  const hoy = (await store.momentos()).filter((m) => m.jornada === jornada);
  for (const m of hoy.filter((x) => !x.avisado)) await store.borrarMomento(m.id);
  if (!cfg.desde || !cfg.hasta || jornada < cfg.desde || jornada > cfg.hasta) return;
  const quedan = cfg.por_dia - hoy.filter((x) => x.avisado).length;
  const futuros = planear(jornada, cfg, ahora);
  for (const inicio of futuros.slice(Math.max(0, futuros.length - quedan))) {
    await store.crearMomento({ id: crypto.randomUUID(), inicio: inicio.toISOString(), jornada });
  }
}

/** Lanza un momento ahora mismo y avisa a todos. */
async function lanzarAhora(store, cfg, ahora, enviar) {
  const id = crypto.randomUUID();
  await store.crearMomento({ id, inicio: ahora.toISOString(), jornada: null });
  await store.reclamarAviso(id);
  return { momento: id, ...(await avisarTodos(store, cfg, enviar)) };
}

/** Corre cada minuto: arma los momentos del día y avisa los que tocan. */
async function tick(store, cfg, ahora, enviar) {
  const jornada = jornadaDe(ahora);
  let momentos = await store.momentos();
  if (cfg.desde && cfg.hasta && jornada >= cfg.desde && jornada <= cfg.hasta && !momentos.some((m) => m.jornada === jornada)) {
    for (const inicio of planear(jornada, cfg, ahora)) await store.crearMomento({ id: crypto.randomUUID(), inicio: inicio.toISOString(), jornada });
    momentos = await store.momentos();
  }
  const avisos = [];
  for (const m of momentos.filter((m) => !m.avisado && new Date(m.inicio) <= ahora)) {
    if (!(await store.reclamarAviso(m.id))) continue; // otro tick ya lo tomó
    // Si el sistema estuvo caído y el momento ya expiró, no se avisa tarde.
    if (ahora - new Date(m.inicio) < cfg.ventana * 60e3) avisos.push(await avisarTodos(store, cfg, enviar));
  }
  return avisos;
}

/** El mismo handler corre en local y en Supabase; solo cambia el `store`. */
export async function manejar(req, store, {
  ahora = new Date(),
  enviar = webpush.sendNotification.bind(webpush),
  despues = (tarea) => tarea, // en Supabase: seguir mandando avisos después de responder
} = {}) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    // Leer el cuerpo antes de cualquier respuesta: si se contesta con la foto aún en camino,
    // Supabase a veces devuelve un 503 vacío o deja la petición colgada.
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return error(413, "La foto pesa demasiado.");
    const bytes = new Uint8Array(await req.arrayBuffer());
    const leerJson = () => { try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; } };

    const url = new URL(req.url);
    const ruta = `${req.method} ${url.pathname.split("/").pop()}`;
    const q = (k) => url.searchParams.get(k) ?? "";
    const cfg = await store.config();

    // Rutas internas (el reloj de cada minuto y el lanzamiento manual): piden la clave de administración.
    if (ruta === "POST tick" || ruta === "POST lanzar") {
      if (!cfg.admin || req.headers.get("x-admin") !== cfg.admin) return error(401, "No autorizado.");
      if (ruta === "POST tick") return json({ avisos: await tick(store, cfg, ahora, enviar) });
      return json(await lanzarAhora(store, cfg, ahora, enviar));
    }

    const codigo = decodeURIComponent(req.headers.get("x-codigo") ?? "");
    if (!soloAlfanumerico(codigo) || soloAlfanumerico(codigo) !== soloAlfanumerico(cfg.codigo)) {
      return error(401, "Ese código no es el de la cabaña.");
    }

    const esAdmin = async (id) => (await store.jugadores()).some((j) => j.id === id && j.admin);

    if (ruta === "GET estado") {
      const [retos, jugadores, fotos, momentos, momentoFotos, extras] = await Promise.all([
        store.retos(), store.jugadores(), store.fotos(), store.momentos(), store.momentoFotos(), store.extras(),
      ]);
      // Los momentos futuros no se muestran: la gracia es que sean sorpresa.
      const pasados = momentos.filter((m) => new Date(m.inicio) <= ahora).map(({ id, inicio }) => ({ id, inicio }));
      const visibles = new Set(pasados.map((m) => m.id));
      return json({
        retos, jugadores, fotos, extras,
        momentos: pasados, momentoFotos: momentoFotos.filter((f) => visibles.has(f.momento)),
        ventana: cfg.ventana, bonus: cfg.bonus_linea ?? 3,
        agenda: { desde: cfg.desde ?? null, hasta: cfg.hasta ?? null, por_dia: cfg.por_dia, hora_inicio: cfg.hora_inicio, hora_fin: cfg.hora_fin }, lado: cfg.lado ?? 4, vapid: cfg.vapid_publica, ahora: ahora.toISOString(),
      });
    }

    if (ruta === "POST entrar") {
      const body = leerJson();
      const nombre = String(body?.nombre ?? "").trim().replace(/\s+/g, " ");
      if (!nombre || nombre.length > 20) return error(400, "Escribe un nombre de hasta 20 letras.");
      const clave = normalizar(nombre);
      const jugadores = await store.jugadores();
      const ya = jugadores.find((j) => normalizar(j.nombre) === clave);
      if (ya) return json({ jugador: ya });
      if (jugadores.length >= MAX_JUGADORES) {
        return error(409, `Ya están los ${MAX_JUGADORES}: ${jugadores.map((j) => j.nombre).join(", ")}. Entra con uno de esos nombres.`);
      }
      return json({ jugador: await store.crearJugador(nombre, clave) });
    }

    if (ruta === "POST urls") {
      const body = leerJson();
      const ids = (Array.isArray(body?.ids) ? body.ids : []).filter((i) => UUID.test(i)).slice(0, 300);
      if (!ids.length) return json({ urls: {} });
      // Los recuerdos están en otro bucket y con su propia extensión.
      const archivoDe = new Map((await store.extras()).map((x) => [x.id, x.archivo]));
      const deExtras = ids.filter((i) => archivoDe.has(i));
      const deFotos = ids.filter((i) => !archivoDe.has(i));
      const [fotos, extras] = await Promise.all([
        deFotos.length ? store.urls(deFotos) : {},
        deExtras.length ? store.urlsExtras(deExtras.map((i) => archivoDe.get(i))) : {},
      ]);
      for (const i of deExtras) if (extras[archivoDe.get(i)]) fotos[i] = extras[archivoDe.get(i)];
      return json({ urls: fotos });
    }

    if (ruta === "POST suscribir") {
      const body = leerJson();
      const { endpoint, keys } = body?.sub ?? {};
      if (!servicioValido(endpoint) || typeof keys?.p256dh !== "string" || typeof keys?.auth !== "string") {
        return error(400, "Este navegador no entregó una suscripción válida.");
      }
      if (!(await store.jugadores()).some((j) => j.id === body.jugador)) return error(400, "Vuelve a entrar con tu nombre.");
      await store.guardarSuscripcion({ endpoint, jugador: body.jugador, p256dh: keys.p256dh, auth: keys.auth });
      return json({ ok: true });
    }

    if (ruta === "POST foto" || ruta === "POST mfoto") {
      if (!UUID.test(q("id"))) return error(400, "Falta el identificador de la foto.");
      if (!(await store.jugadores()).some((j) => j.id === q("jugador"))) return error(400, "Vuelve a entrar con tu nombre.");
      let foto;
      if (ruta === "POST foto") {
        const retos = await store.retos();
        const reto = retos.find((r) => r.id === q("reto"));
        if (!reto) return error(400, "Ese reto no existe.");
        if (retos.indexOf(reto) >= (cfg.lado ?? 4) ** 2) return error(409, "Ese reto está fuera del cartón.");
        if (!reto.titulo) return error(409, "Este reto todavía no está definido.");
        const fotos = await store.fotos();
        if (fotos.some((f) => f.id === q("id"))) return json({ ok: true }); // reintento de una subida que sí llegó
        if (fotos.filter((f) => f.jugador === q("jugador") && f.reto === reto.id).length >= reto.fotos) {
          return error(409, "Ya subiste todas las fotos de este reto.");
        }
        foto = { id: q("id"), jugador: q("jugador"), reto: reto.id };
      } else {
        const momento = (await store.momentos()).find((m) => m.id === q("momento") && new Date(m.inicio) <= ahora);
        if (!momento) return error(400, "Ese momento no existe.");
        const fotos = await store.momentoFotos();
        if (fotos.some((f) => f.id === q("id"))) return json({ ok: true });
        if (fotos.some((f) => f.momento === momento.id && f.jugador === q("jugador"))) {
          return error(409, "Ya mandaste tu foto de este momento.");
        }
        foto = { id: q("id"), jugador: q("jugador"), momento: momento.id };
      }
      if (bytes.length > MAX_BYTES) return error(413, "La foto pesa demasiado.");
      if (!esJpeg(bytes)) return error(415, "Ese archivo no es una foto.");
      await (ruta === "POST foto" ? store.guardarFoto(foto, bytes) : store.guardarMomentoFoto(foto, bytes));
      if (ruta === "POST foto") await despues(celebrar(store, cfg, enviar, foto).catch((e) => console.error("celebrar", e)));
      return json({ ok: true });
    }

    if (ruta === "POST reto") {
      const body = leerJson();
      if (!(await esAdmin(body?.jugador))) return error(403, "Solo el admin puede editar los retos.");
      const reto = (await store.retos()).find((r) => r.id === body.id);
      if (!reto) return error(400, "Ese reto no existe.");
      const titulo = String(body.titulo ?? "").trim().replace(/\s+/g, " ");
      const detalle = String(body.detalle ?? "").trim();
      const fotos = Number(body.fotos);
      const dificultad = Number(body.dificultad ?? reto.dificultad ?? 1);
      if (![1, 2, 3].includes(dificultad)) return error(400, "La dificultad va de 1 a 3.");
      if (titulo.length > 60 || detalle.length > 300) return error(400, "El título va hasta 60 letras y el detalle hasta 300.");
      if (!Number.isInteger(fotos) || fotos < 1 || fotos > 5) return error(400, "Un reto pide de 1 a 5 fotos.");
      if (!titulo && (await store.fotos()).some((f) => f.reto === reto.id)) {
        return error(409, "Este reto ya tiene fotos: cámbiale el nombre en vez de dejarlo vacío.");
      }
      await store.guardarReto({ id: reto.id, titulo, detalle: titulo ? detalle : "", fotos, dificultad });
      return json({ ok: true });
    }

    // Cartón (solo admin): tamaño, bonus por línea y posición de cada reto.
    if (ruta === "POST carton") {
      const body = leerJson();
      if (!(await esAdmin(body?.jugador))) return error(403, "Solo el admin puede editar el cartón.");
      const cambios = {};
      if (body.lado !== undefined) {
        if (![3, 4, 5, 6].includes(body.lado)) return error(400, "El cartón va de 3×3 a 6×6.");
        cambios.lado = body.lado;
      }
      if (body.bonus !== undefined) {
        if (!Number.isInteger(body.bonus) || body.bonus < 0 || body.bonus > 10) return error(400, "El bonus va de 0 a 10 puntos.");
        cambios.bonus_linea = body.bonus;
      }
      let retos = await store.retos();
      if (body.orden !== undefined) {
        const ids = Array.isArray(body.orden) ? body.orden : [];
        // Tiene que venir cada reto exactamente una vez: así nadie pierde uno por un toque cruzado.
        if (ids.length !== retos.length || new Set(ids).size !== ids.length || !ids.every((i) => retos.some((r) => r.id === i))) {
          return error(409, "El cartón cambió mientras lo editabas. Prueba de nuevo.");
        }
        await store.ordenarRetos(ids);
      }
      if (Object.keys(cambios).length) await store.guardarConfig(cambios);
      // Si el cartón creció, se completa con casillas por definir.
      retos = await store.retos();
      for (let i = retos.length; i < (cambios.lado ?? cfg.lado ?? 4) ** 2; i++) await store.crearReto({ id: idReto(), orden: i });
      return json({ ok: true });
    }

    if (ruta === "POST agregar") {
      const body = leerJson();
      if (!(await esAdmin(body?.jugador))) return error(403, "Solo el admin puede agregar retos.");
      const retos = await store.retos();
      if (retos.length >= 60) return error(409, "Ya hay demasiados retos.");
      const id = idReto();
      await store.crearReto({ id, orden: retos.length });
      return json({ id });
    }

    if (ruta === "DELETE reto") {
      if (!(await esAdmin(q("jugador")))) return error(403, "Solo el admin puede eliminar retos.");
      const retos = await store.retos();
      const pos = retos.findIndex((r) => r.id === q("id"));
      if (pos < 0) return json({ ok: true });
      if ((await store.fotos()).some((f) => f.reto === q("id"))) return error(409, "Este reto ya tiene fotos: no se puede eliminar.");
      await store.borrarReto(q("id"));
      // Si estaba en el cartón, su lugar queda por definir (no se corre el resto, para no desarmar las líneas).
      if (pos < (cfg.lado ?? 4) ** 2) await store.crearReto({ id: idReto(), orden: retos[pos].orden });
      return json({ ok: true });
    }

    // Respaldo (solo admin): todos los archivos del viaje con un nombre ordenado y un enlace para bajarlos.
    if (ruta === "POST respaldo") {
      const body = leerJson();
      if (!(await esAdmin(body?.jugador))) return error(403, "Solo el admin puede descargar todo.");
      const [retos, jugadores, fotos, momentos, momentoFotos, extras] = await Promise.all([
        store.retos(), store.jugadores(), store.fotos(), store.momentos(), store.momentoFotos(), store.extras(),
      ]);
      const quien = (id) => limpio(jugadores.find((j) => j.id === id)?.nombre ?? "alguien");
      const archivos = [];
      for (const f of fotos) {
        const i = retos.findIndex((r) => r.id === f.reto);
        const carpeta = `${String(i + 1).padStart(2, "0")} ${limpio(retos[i]?.titulo) || "Reto"}`;
        archivos.push({ id: f.id, ruta: `Retos/${carpeta}/${horaChile(f.creada)} ${quien(f.jugador)}.jpg`, creada: f.creada });
      }
      for (const f of momentoFotos) {
        const m = momentos.find((x) => x.id === f.momento);
        archivos.push({ id: f.id, ruta: `Momentos/${horaChile(m?.inicio ?? f.creada)}/${quien(f.jugador)}.jpg`, creada: f.creada });
      }
      for (const x of extras) {
        const texto = limpio(x.texto);
        archivos.push({
          id: x.id, archivo: x.archivo, texto: x.texto, creada: x.creada,
          ruta: `Recuerdos/${horaChile(x.creada)} ${quien(x.jugador)}${texto ? ` - ${texto}` : ""}.${x.archivo.split(".").pop()}`,
        });
      }
      // Enlaces firmados por tandas (24 h), cada uno desde su bucket.
      const urls = {};
      const deFotos = archivos.filter((a) => !a.archivo).map((a) => a.id);
      const deExtras = archivos.filter((a) => a.archivo).map((a) => a.archivo);
      for (let i = 0; i < deFotos.length; i += 200) Object.assign(urls, await store.urls(deFotos.slice(i, i + 200)));
      for (let i = 0; i < deExtras.length; i += 200) Object.assign(urls, await store.urlsExtras(deExtras.slice(i, i + 200)));
      const usadas = new Set();
      return json({
        archivos: archivos.flatMap((a) => {
          const url = urls[a.archivo ?? a.id];
          if (!url) return [];
          let ruta = a.ruta; // dos fotos en el mismo segundo no se pisan
          for (let n = 2; usadas.has(ruta); n++) ruta = a.ruta.replace(/(\.\w+)$/, ` (${n})$1`);
          usadas.add(ruta);
          return [{ ruta, url, creada: a.creada, texto: a.texto ?? "" }];
        }),
      });
    }

    // Momentos (solo admin): fechas del viaje, cuántos al día, horario y minutos para responder.
    if (ruta === "POST agenda") {
      const body = leerJson();
      if (!(await esAdmin(body?.jugador))) return error(403, "Solo el admin puede cambiar los momentos.");
      const fecha = (f) => (f === null || f === "" ? null : /^\d{4}-\d\d-\d\d$/.test(f) ? f : undefined);
      const [desde, hasta] = [fecha(body.desde), fecha(body.hasta)];
      const { por_dia, hora_inicio, hora_fin, ventana } = body;
      const entero = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
      if (desde === undefined || hasta === undefined || !desde !== !hasta) return error(400, "Pon las dos fechas del viaje, o ninguna para apagarlos.");
      if (desde && desde > hasta) return error(400, "La fecha de inicio va antes que la de término.");
      if (!entero(por_dia, 1, 12)) return error(400, "Pueden ser de 1 a 12 momentos al día.");
      if (!entero(ventana, 1, 60)) return error(400, "El tiempo para responder va de 1 a 60 minutos.");
      // Minutos desde la medianoche; el día del juego va de 4:00 a 4:00, así que el fin puede pasar de 24:00.
      if (!entero(hora_inicio, 240, 1679) || !entero(hora_fin, hora_inicio + por_dia * 10, 1680)) {
        return error(400, "El horario tiene que caber entre las 4:00 y las 4:00 del día siguiente, con espacio para todos los momentos.");
      }
      const cambios = { desde, hasta, por_dia, hora_inicio, hora_fin, ventana };
      await store.guardarConfig(cambios);
      await replanearHoy(store, { ...cfg, ...cambios }, ahora);
      return json({ ok: true });
    }

    if (ruta === "POST momento") {
      const body = leerJson();
      if (!(await esAdmin(body?.jugador))) return error(403, "Solo el admin puede lanzar momentos.");
      const abierto = (await store.momentos()).some((m) => new Date(m.inicio) <= ahora && ahora - new Date(m.inicio) < cfg.ventana * 60e3);
      if (abierto) return error(409, "Ya hay un momento abierto.");
      return json(await lanzarAhora(store, cfg, ahora, enviar));
    }

    // Recuerdo en dos pasos: "subida" entrega una URL firmada para subir el archivo directo al
    // almacenamiento (un video no pasa por la función), y "extra" lo publica cuando ya llegó.
    if (ruta === "POST subida" || ruta === "POST extra") {
      const body = leerJson();
      if (!UUID.test(String(body?.id ?? ""))) return error(400, "Falta el identificador del archivo.");
      const medio = medioDe(body.mime);
      if (!medio) return error(415, "Ese archivo no sirve. Sube una foto, un video o un audio.");
      if (!(await store.jugadores()).some((j) => j.id === body.jugador)) return error(400, "Vuelve a entrar con tu nombre.");
      const archivo = `${body.id}.${medio[1]}`;
      const ya = (await store.extras()).find((x) => x.id === body.id);
      if (ruta === "POST subida") {
        if (ya) return error(409, "Ese recuerdo ya está publicado.");
        return json({ url: await store.urlSubida(archivo) });
      }
      if (ya) return json({ ok: true }); // reintento de una publicación que sí llegó
      if (!(await store.existeArchivo(archivo))) return error(400, "El archivo no alcanzó a subir. Prueba de nuevo.");
      await store.crearExtra({
        id: body.id, jugador: body.jugador, tipo: medio[0], archivo, texto: String(body.texto ?? "").trim().slice(0, 200),
      });
      return json({ ok: true });
    }

    if (ruta === "DELETE extra") {
      const x = (await store.extras()).find((e) => e.id === q("id"));
      if (x && (x.jugador === q("jugador") || (await esAdmin(q("jugador"))))) await store.borrarExtra(x);
      return json({ ok: true });
    }

    if (ruta === "DELETE foto") {
      const foto = (await store.fotos()).find((f) => f.id === q("id") && f.jugador === q("jugador"));
      if (foto) await store.borrarFoto(foto.id);
      return json({ ok: true });
    }

    if (ruta === "DELETE mfoto") {
      const foto = (await store.momentoFotos()).find((f) => f.id === q("id") && f.jugador === q("jugador"));
      if (foto) await store.borrarMomentoFoto(foto.id);
      return json({ ok: true });
    }

    return error(404, "No existe.");
  } catch (e) {
    console.error(e);
    return error(500, "Algo falló. Prueba de nuevo.");
  }
}
