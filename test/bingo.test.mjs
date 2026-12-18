import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { manejar } from "../supabase/functions/bingo/api.js";
import { RETOS_INICIALES as RETOS } from "../supabase/functions/bingo/retos.js";
import { storeLocal } from "../dev/store-local.mjs";
import { ranking, LADO } from "../web/logica.js";
import { jornadaDe, instante, planear } from "../supabase/functions/bingo/tiempo.js";

const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const [SUNRISE, PERRO, BAILE] = ["r1", "r2", "r3"];
async function cliente(config = {}) {
  const store = await storeLocal(await mkdtemp(join(tmpdir(), "bingo-")), { codigo: "Cabaña 7", admin: "clave-admin", admins: ["Tomás"], vapid_publica: "pub", vapid_privada: "priv", ...config });
  // Las pruebas parten con tres retos definidos; el resto queda "por definir".
  for (const [id, titulo, fotos] of [[SUNRISE, "sunrise", 1], [PERRO, "perro", 1], [BAILE, "baile", 3]]) await store.guardarReto({ id, titulo, detalle: "", fotos });
  const api = async (method, ruta, body, codigo = "cabana 7", opciones = {}, headers = {}) => {
    const r = await manejar(
      new Request(`http://x/functions/v1/bingo/${ruta}`, {
        method, headers: { "x-codigo": encodeURIComponent(codigo), ...headers },
        body: body instanceof Uint8Array ? body : body && JSON.stringify(body),
      }), store, { enviar: async () => {}, ...opciones });
    return { status: r.status, ...(await r.json()) };
  };
  api.store = store;
  return api;
}
const entrar = async (api, nombre) => (await api("POST", "entrar", { nombre })).jugador.id;
const subir = (api, jugador, reto, id = randomUUID(), b = JPG) => api("POST", `foto?id=${id}&jugador=${jugador}&reto=${reto}`, b);

test("el cartón es 4x4 con ids únicos", () => {
  assert.equal(RETOS.length, LADO * LADO);
  assert.equal(new Set(RETOS.map((r) => r.id)).size, RETOS.length);
});

test("un reto por definir no acepta fotos", async () => {
  const api = await cliente();
  const a = await entrar(api, "A");
  assert.equal((await subir(api, a, "r16")).status, 409);
  assert.equal((await subir(api, a, "r99")).status, 400);
});

test("sin el código no se ve nada", async () => {
  const api = await cliente();
  assert.equal((await api("GET", "estado", undefined, "otro")).status, 401);
  assert.equal((await api("GET", "estado", undefined, "")).status, 401);
  assert.equal((await api("GET", "estado", undefined, "CABAÑA 7")).status, 200);
  assert.equal((await api("GET", "estado", undefined, "Cabaña’7")).status, 200); // teclado del iPhone
  assert.equal((await api("GET", "estado", undefined, "- -")).status, 401);
  assert.equal((await api("GET", "estado", undefined, "cabana 8")).status, 401);
});

test("volver a entrar no duplica, y hay máximo 6", async () => {
  const api = await cliente();
  const a = await entrar(api, "Tomás");
  assert.equal(await entrar(api, " tomas "), a);
  for (const n of ["B", "C", "D", "E", "F"]) await entrar(api, n);
  assert.equal((await api("POST", "entrar", { nombre: "G" })).status, 409);
  assert.equal(await entrar(api, "TOMÁS"), a);
});

test("un reto de 3 fotos cuenta solo con las 3", async () => {
  const api = await cliente();
  const a = await entrar(api, "A");
  const total = async () => ranking(await api("GET", "estado"))[0].total;
  await subir(api, a, BAILE);
  const id = randomUUID();
  await subir(api, a, BAILE, id);
  assert.equal((await subir(api, a, BAILE, id)).status, 200); // reintento
  assert.equal(await total(), 0);
  await subir(api, a, BAILE);
  assert.equal(await total(), 1);
  assert.equal((await subir(api, a, BAILE)).status, 409);
  await api("DELETE", `foto?id=${id}&jugador=${a}`);
  assert.equal(await total(), 0);
});

test("rechaza lo que no es foto y no deja borrar fotos ajenas", async () => {
  const api = await cliente();
  const [a, b] = [await entrar(api, "A"), await entrar(api, "B")];
  assert.equal((await subir(api, a, PERRO, randomUUID(), new Uint8Array([1, 2]))).status, 415);
  assert.equal((await subir(api, randomUUID(), PERRO)).status, 400);
  const id = randomUUID();
  await subir(api, a, PERRO, id);
  await api("DELETE", `foto?id=${id}&jugador=${b}`);
  assert.equal((await api("GET", "estado")).fotos.length, 1);
});

test("ranking: más retos gana, el empate es de quien llegó antes, y detecta bingo", () => {
  const retos = RETOS.map((r) => ({ ...r, fotos: 1 }));
  const f = (jugador, i, creada) => ({ id: randomUUID(), jugador, reto: retos[i].id, creada });
  const r = ranking({
    retos, jugadores: ["a", "b", "c"].map((id) => ({ id, nombre: id })),
    fotos: [f("a", 0, "5"), f("b", 1, "4"), ...[3, 6, 9, 12].map((i) => f("c", i, "9"))],
  });
  assert.deepEqual(r.map((x) => x.id), ["c", "b", "a"]);
  assert.equal(r[0].bingos, 1);
  assert.equal(r[1].bingos, 0);
});

/* ---------- Momentos ---------- */

const admin = (api, ruta, opciones) => api("POST", ruta, {}, "", opciones, { "x-admin": "clave-admin" });
const sub = (endpoint = "https://fcm.googleapis.com/fcm/send/abc") => ({ endpoint, keys: { p256dh: "k", auth: "a" } });

test("la jornada va de 4:00 a 4:00 en hora de Chile, también con horario de verano", () => {
  assert.equal(jornadaDe(new Date("2026-12-21T05:30:00Z")), "2026-12-20"); // 02:30 del 21 en Chile: sigue siendo la noche del 20
  assert.equal(jornadaDe(new Date("2026-12-21T06:59:00Z")), "2026-12-20"); // 03:59
  assert.equal(jornadaDe(new Date("2026-12-21T07:00:00Z")), "2026-12-21"); // 04:00
  assert.equal(jornadaDe(new Date("2026-07-21T07:30:00Z")), "2026-07-20"); // invierno (UTC-4): 03:30
  assert.equal(instante("2026-12-20", 11 * 60).toISOString(), "2026-12-20T14:00:00.000Z"); // verano: UTC-3
  assert.equal(instante("2026-07-20", 11 * 60).toISOString(), "2026-07-20T15:00:00.000Z"); // invierno: UTC-4
  assert.equal(instante("2026-12-20", 26 * 60).toISOString(), "2026-12-21T05:00:00.000Z"); // 02:00 del día siguiente
});

test("planear reparte los momentos dentro del horario y omite los que ya pasaron", () => {
  const cfg = { por_dia: 4, hora_inicio: 660, hora_fin: 1560 };
  const todos = planear("2026-12-20", cfg, new Date(0));
  assert.equal(todos.length, 4);
  const [desde, hasta] = [instante("2026-12-20", 660), instante("2026-12-20", 1560)];
  todos.forEach((t, i) => { assert.ok(t > desde && t < hasta); if (i) assert.ok(t - todos[i - 1] > 30 * 60e3); });
  // El último cae como muy tarde en 660 + 225·3,85 ≈ 1527 (01:27): después de eso no queda ninguno.
  assert.equal(planear("2026-12-20", cfg, instante("2026-12-20", 1530)).length, 0);
  assert.equal(planear("2026-12-20", cfg, instante("2026-12-20", 1360)).length, 1);
});

test("el reloj solo arma momentos en las fechas del viaje, y avisa una vez cada uno", async () => {
  const api = await cliente({ desde: "2026-12-20", hasta: "2026-12-21" });
  const a = await entrar(api, "A");
  await api("POST", "suscribir", { jugador: a, sub: sub() });
  const enviados = [];
  const opciones = (iso) => ({ ahora: new Date(iso), enviar: async (s, cuerpo) => enviados.push(JSON.parse(cuerpo)) });
  await admin(api, "tick", opciones("2026-12-19T15:00:00Z"));
  assert.equal((await api.store.momentos()).length, 0); // antes del viaje
  await admin(api, "tick", opciones("2026-12-20T08:00:00Z")); // 5:00 en Chile: arma el día
  const plan = await api.store.momentos();
  assert.equal(plan.length, 4);
  await admin(api, "tick", opciones("2026-12-20T09:00:00Z"));
  assert.equal((await api.store.momentos()).length, 4); // no se arma dos veces
  const primero = new Date(plan[0].inicio);
  const visibles = (iso) => api("GET", "estado", undefined, "cabana 7", { ahora: new Date(iso) }).then((e) => e.momentos.length);
  assert.equal(await visibles(new Date(primero - 1000).toISOString()), 0); // sorpresa: no se ve antes
  await admin(api, "tick", opciones(new Date(+primero + 20e3).toISOString()));
  await admin(api, "tick", opciones(new Date(+primero + 40e3).toISOString()));
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].cuerpo, /5 minutos/);
  assert.equal(await visibles(new Date(+primero + 1000).toISOString()), 1);
});

test("si el reloj se atrasa, un momento vencido no se avisa tarde", async () => {
  const api = await cliente();
  const a = await entrar(api, "A");
  await api("POST", "suscribir", { jugador: a, sub: sub() });
  await api.store.crearMomento({ id: randomUUID(), inicio: "2026-12-20T15:00:00Z", jornada: "2026-12-20" });
  let enviados = 0;
  await admin(api, "tick", { ahora: new Date("2026-12-20T15:10:00Z"), enviar: async () => enviados++ });
  assert.equal(enviados, 0);
});

test("lanzar a mano pide la clave y borra teléfonos dados de baja", async () => {
  const api = await cliente();
  const a = await entrar(api, "A");
  assert.equal((await api("POST", "lanzar", {}, "cabana 7")).status, 401);
  assert.equal((await api("POST", "lanzar", {}, "", {}, { "x-admin": "otra" })).status, 401);
  await api("POST", "suscribir", { jugador: a, sub: sub("https://fcm.googleapis.com/fcm/send/vivo") });
  await api("POST", "suscribir", { jugador: a, sub: sub("https://web.push.apple.com/muerto") });
  const r = await admin(api, "lanzar", {
    enviar: async (s) => { if (s.endpoint.includes("muerto")) throw Object.assign(new Error("Gone"), { statusCode: 410 }); },
  });
  assert.deepEqual([r.enviados, r.fallidos], [1, 1]);
  assert.deepEqual((await api.store.suscripciones()).map((s) => s.endpoint), ["https://fcm.googleapis.com/fcm/send/vivo"]);
});

test("solo acepta suscripciones de servicios de push reales", async () => {
  const api = await cliente();
  const a = await entrar(api, "A");
  for (const e of ["https://evil.com/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.com/x", "nada"]) {
    assert.equal((await api("POST", "suscribir", { jugador: a, sub: sub(e) })).status, 400, e);
  }
  assert.equal((await api("POST", "suscribir", { jugador: randomUUID(), sub: sub() })).status, 400);
});

test("una foto por persona en cada momento, con reintento y borrado", async () => {
  const api = await cliente();
  const [a, b] = [await entrar(api, "A"), await entrar(api, "B")];
  const { momento } = await admin(api, "lanzar");
  const mfoto = (j, id = randomUUID(), m = momento) => api("POST", `mfoto?id=${id}&jugador=${j}&momento=${m}`, JPG);
  const id = randomUUID();
  assert.equal((await mfoto(a, id)).status, 200);
  assert.equal((await mfoto(a, id)).status, 200); // reintento
  assert.equal((await mfoto(a)).status, 409);
  assert.equal((await mfoto(a, randomUUID(), randomUUID())).status, 400);
  await api("DELETE", `mfoto?id=${id}&jugador=${b}`); // ajena: no se borra
  assert.equal((await api("GET", "estado")).momentoFotos.length, 1);
  await api("DELETE", `mfoto?id=${id}&jugador=${a}`);
  assert.equal((await mfoto(a)).status, 200);
});

test("no se puede subir a un momento que todavía no llega", async () => {
  const api = await cliente();
  const a = await entrar(api, "A");
  const futuro = randomUUID();
  await api.store.crearMomento({ id: futuro, inicio: new Date(Date.now() + 3600e3).toISOString(), jornada: null });
  assert.equal((await api("POST", `mfoto?id=${randomUUID()}&jugador=${a}&momento=${futuro}`, JPG)).status, 400);
});

/* ---------- Admin y recuerdos ---------- */

test("solo el admin edita los retos, y un reto con fotos no se puede vaciar", async () => {
  const api = await cliente();
  const [tomas, b] = [await entrar(api, "tomas"), await entrar(api, "B")];
  const editar = (jugador, cambios) => api("POST", "reto", { jugador, id: "r16", titulo: "Nadar en el lago", detalle: "Con agua al cuello", fotos: 2, ...cambios });
  assert.equal((await editar(b)).status, 403);
  assert.equal((await editar(randomUUID())).status, 403);
  assert.equal((await editar(tomas, { fotos: 9 })).status, 400);
  assert.equal((await editar(tomas, { titulo: "x".repeat(61) })).status, 400);
  assert.equal((await editar(tomas)).status, 200);
  const e = await api("GET", "estado");
  assert.deepEqual(e.retos.at(-1), { id: "r16", orden: 15, titulo: "Nadar en el lago", detalle: "Con agua al cuello", fotos: 2, dificultad: 1 });
  assert.equal((await editar(tomas, { dificultad: 4 })).status, 400);
  assert.equal((await editar(tomas, { dificultad: 3 })).status, 200);
  assert.equal((await api("GET", "estado")).retos.at(-1).dificultad, 3);
  assert.equal(e.jugadores.find((j) => j.id === tomas).admin, true);
  assert.equal(e.jugadores.find((j) => j.id === b).admin, false);
  assert.equal((await subir(api, b, "r16")).status, 200); // ya acepta fotos
  assert.equal((await editar(tomas, { titulo: "" })).status, 409);
  assert.equal((await editar(tomas, { fotos: 1 })).status, 200);
  assert.equal(ranking(await api("GET", "estado")).find((j) => j.id === b).total, 1);
});

test("un recuerdo se publica solo cuando el archivo ya subió, y solo lo borra su dueño o el admin", async () => {
  const api = await cliente();
  const [tomas, a, b] = [await entrar(api, "Tomás"), await entrar(api, "A"), await entrar(api, "B")];
  const id = randomUUID();
  assert.equal((await api("POST", "subida", { id, jugador: a, mime: "application/pdf" })).status, 415);
  assert.equal((await api("POST", "subida", { id, jugador: randomUUID(), mime: "video/mp4" })).status, 400);
  const { url } = await api("POST", "subida", { id, jugador: a, mime: "audio/webm;codecs=opus" });
  assert.equal(url, `/subidas/${id}.weba`);
  const publicar = () => api("POST", "extra", { id, jugador: a, mime: "audio/webm", texto: "  la guitarra de la noche " });
  assert.equal((await publicar()).status, 400); // el archivo no llegó
  await api.store.guardarArchivo(`${id}.weba`, new Uint8Array([1, 2, 3]));
  assert.equal((await publicar()).status, 200);
  assert.equal((await publicar()).status, 200); // reintento
  assert.equal((await api("POST", "subida", { id, jugador: a, mime: "audio/webm" })).status, 409);
  let e = await api("GET", "estado");
  assert.equal(e.extras.length, 1);
  assert.deepEqual([e.extras[0].tipo, e.extras[0].texto], ["audio", "la guitarra de la noche"]);
  assert.equal((await api("POST", "urls", { ids: [id] })).urls[id], `/fotos/${id}.weba`);
  await api("DELETE", `extra?id=${id}&jugador=${b}`); // ajeno: no se borra
  assert.equal((await api("GET", "estado")).extras.length, 1);
  await api("DELETE", `extra?id=${id}&jugador=${tomas}`); // el admin sí
  assert.equal((await api("GET", "estado")).extras.length, 0);
});

test("puntos: cada reto vale su dificultad y cada línea completa suma el bonus", () => {
  const retos = RETOS.map((r, i) => ({ ...r, titulo: `r${i}`, dificultad: i === 0 ? 3 : 1 }));
  const f = (jugador, i) => ({ id: randomUUID(), jugador, reto: retos[i].id, creada: "1" });
  const estado = {
    retos, bonus: 3, jugadores: ["a", "b"].map((id) => ({ id, nombre: id })),
    // a: la primera fila (4 retos, uno difícil) = 3+1+1+1 + bonus 3. b: 5 retos sueltos sin línea.
    fotos: [...[0, 1, 2, 3].map((i) => f("a", i)), ...[4, 6, 9, 11, 13].map((i) => f("b", i))],
  };
  const [a, b] = ranking(estado);
  assert.deepEqual([a.id, a.puntos, a.bonus, a.total], ["a", 9, 3, 4]);
  assert.deepEqual([b.id, b.puntos, b.bingos], ["b", 5, 0]);
});

test("el admin cambia el tamaño, el bonus y el orden del cartón; lo que queda fuera no cuenta", async () => {
  const api = await cliente();
  const [tomas, b] = [await entrar(api, "Tomás"), await entrar(api, "B")];
  const carton = (cambios, jugador = tomas) => api("POST", "carton", { jugador, ...cambios });
  assert.equal((await carton({ lado: 5 }, b)).status, 403);
  assert.equal((await carton({ lado: 7 })).status, 400);
  assert.equal((await carton({ bonus: 11 })).status, 400);
  assert.equal((await carton({ lado: 5, bonus: 5 })).status, 200);
  let e = await api("GET", "estado");
  assert.deepEqual([e.lado, e.bonus, e.retos.length], [5, 5, 25]); // se agregan casillas por definir
  // Mover "baile" (posición 3) a la primera casilla: intercambio.
  const orden = e.retos.map((r) => r.id);
  [orden[0], orden[2]] = [orden[2], orden[0]];
  assert.equal((await carton({ orden: orden.slice(1) })).status, 409); // incompleto: no se pierde ninguno
  assert.equal((await carton({ orden })).status, 200);
  e = await api("GET", "estado");
  assert.deepEqual(e.retos.slice(0, 3).map((r) => r.id), [BAILE, PERRO, SUNRISE]);
  // Achicar a 3x3: los retos 10 en adelante quedan fuera y no aceptan fotos.
  await subir(api, b, SUNRISE);
  assert.equal((await carton({ lado: 3 })).status, 200);
  e = await api("GET", "estado");
  assert.equal(e.retos.length, 25); // no se borra nada
  const afuera = e.retos[9].id;
  await api("POST", "reto", { jugador: tomas, id: afuera, titulo: "Afuera", detalle: "", fotos: 1 });
  assert.equal((await subir(api, b, afuera)).status, 409);
  assert.equal(ranking(e).find((j) => j.id === b).total, 1);
});

test("el admin agrega retos y elimina los que no tienen fotos; el hueco del cartón queda por definir", async () => {
  const api = await cliente();
  const [tomas, b] = [await entrar(api, "Tomás"), await entrar(api, "B")];
  assert.equal((await api("POST", "agregar", { jugador: b })).status, 403);
  const { id } = await api("POST", "agregar", { jugador: tomas });
  let e = await api("GET", "estado");
  assert.equal(e.retos.at(-1).id, id);
  assert.equal(e.retos.length, 17);
  await api("DELETE", `reto?id=${id}&jugador=${tomas}`);
  assert.equal((await api("GET", "estado")).retos.length, 16);
  await subir(api, b, SUNRISE);
  assert.equal((await api("DELETE", `reto?id=${SUNRISE}&jugador=${tomas}`)).status, 409);
  assert.equal((await api("DELETE", `reto?id=${PERRO}&jugador=${b}`)).status, 403);
  assert.equal((await api("DELETE", `reto?id=${PERRO}&jugador=${tomas}`)).status, 200);
  e = await api("GET", "estado");
  assert.equal(e.retos.length, 16);
  assert.equal(e.retos[1].titulo, ""); // su lugar queda vacío, el resto no se corre
  assert.equal(e.retos[2].id, BAILE);
});

test("completar un reto avisa al resto, y cerrar una línea manda un aviso distinto", async () => {
  const api = await cliente();
  const [a, b] = [await entrar(api, "Ana"), await entrar(api, "B")];
  await api.store.guardarReto({ id: "r4", titulo: "Masaje", detalle: "", fotos: 1, dificultad: 2 });
  await api("POST", "suscribir", { jugador: a, sub: sub("https://fcm.googleapis.com/fcm/send/ana") });
  await api("POST", "suscribir", { jugador: b, sub: sub("https://fcm.googleapis.com/fcm/send/b") });
  let avisos = [];
  const enviar = async (s, cuerpo) => avisos.push({ a: s.endpoint.split("/").pop(), ...JSON.parse(cuerpo) });
  const foto = (reto, id = randomUUID()) => api("POST", `foto?id=${id}&jugador=${a}&reto=${reto}`, JPG, "cabana 7", { enviar });

  await foto(SUNRISE);
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].a, "b"); // a Ana no le llega su propio aviso
  assert.match(avisos[0].tag, /^reto-/);
  assert.equal(avisos[0].ver, "bingo");
  assert.match(avisos[0].titulo + avisos[0].cuerpo, /Ana/);
  assert.match(avisos[0].cuerpo, /sunrise/);

  avisos = [];
  await foto(BAILE); // 1 de 3: todavía no completa nada
  assert.equal(avisos.length, 0);

  await foto(PERRO);
  avisos = [];
  await foto(BAILE); await foto(BAILE);
  assert.equal(avisos.length, 1);
  assert.match(avisos[0].tag, /^reto-/);

  avisos = [];
  await foto("r4"); // cierra la primera fila: 2 de dificultad + 3 de bonus
  assert.equal(avisos.length, 1);
  assert.match(avisos[0].tag, /^linea-/);
  assert.match(avisos[0].cuerpo, /5 puntos/);
});

test("el respaldo es solo del admin y trae cada archivo con un nombre ordenado", async () => {
  const api = await cliente();
  const [tomas, b] = [await entrar(api, "Tomás"), await entrar(api, "B/C")];
  assert.equal((await api("POST", "respaldo", { jugador: b })).status, 403);
  await api.store.guardarReto({ id: SUNRISE, titulo: "Foto: sunrise?", detalle: "", fotos: 1 });
  const f1 = randomUUID();
  await subir(api, b, SUNRISE, f1);
  await subir(api, b, BAILE);
  const { momento } = await admin(api, "lanzar");
  await api("POST", `mfoto?id=${randomUUID()}&jugador=${tomas}&momento=${momento}`, JPG);
  const x = randomUUID();
  await api("POST", "subida", { id: x, jugador: tomas, mime: "video/quicktime" });
  await api.store.guardarArchivo(`${x}.mov`, new Uint8Array([1]));
  await api("POST", "extra", { id: x, jugador: tomas, mime: "video/quicktime", texto: "el / asado" });
  const { archivos } = await api("POST", "respaldo", { jugador: tomas });
  assert.equal(archivos.length, 4);
  const rutas = archivos.map((a) => a.ruta);
  assert.match(rutas[0], /^Retos\/01 Foto sunrise\/\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d B C\.jpg$/);
  assert.ok(rutas.some((r) => /^Retos\/03 baile\//.test(r)));
  assert.ok(rutas.some((r) => /^Momentos\/[^/]+\/Tomás\.jpg$/.test(r)));
  assert.ok(rutas.some((r) => /^Recuerdos\/.* Tomás - el asado\.mov$/.test(r)));
  assert.equal(archivos[0].url, `/fotos/${f1}.jpg`);
});

test("el admin cambia el horario de los momentos y hoy se vuelve a sortear", async () => {
  const api = await cliente({ desde: "2026-12-20", hasta: "2026-12-22" });
  const [tomas, b] = [await entrar(api, "Tomás"), await entrar(api, "B")];
  const opciones = { ahora: new Date("2026-12-20T15:00:00Z") }; // 12:00 en Chile
  await admin(api, "tick", opciones); // arma el día con la regla vieja (4 entre 11:00 y 02:00)
  const avisado = (await api.store.momentos()).find((m) => new Date(m.inicio) > new Date("2026-12-20T15:00:00Z"));
  await api.store.reclamarAviso(avisado.id); // simula que uno ya sonó
  const agenda = (cambios, jugador = tomas) =>
    api("POST", "agenda", { jugador, desde: "2026-12-20", hasta: "2026-12-22", por_dia: 3, hora_inicio: 13 * 60, hora_fin: 22 * 60, ventana: 3, ...cambios }, "cabana 7", opciones);
  assert.equal((await agenda({}, b)).status, 403);
  assert.equal((await agenda({ hasta: "" })).status, 400);
  assert.equal((await agenda({ desde: "2026-12-23" })).status, 400);
  assert.equal((await agenda({ hora_inicio: 60 })).status, 400);
  assert.equal((await agenda({ ventana: 0 })).status, 400);
  assert.equal((await agenda({})).status, 200);
  const e = await api("GET", "estado", undefined, "cabana 7", opciones);
  assert.deepEqual(e.agenda, { desde: "2026-12-20", hasta: "2026-12-22", por_dia: 3, hora_inicio: 780, hora_fin: 1320 });
  assert.equal(e.ventana, 3);
  const hoy = (await api.store.momentos()).filter((m) => m.jornada === "2026-12-20");
  assert.ok(hoy.some((m) => m.id === avisado.id)); // el que ya sonó se queda
  const nuevos = hoy.filter((m) => !m.avisado);
  assert.ok(nuevos.length <= 2); // 3 al día menos el que ya sonó
  for (const m of nuevos) assert.ok(new Date(m.inicio) >= new Date("2026-12-20T16:00:00Z") && new Date(m.inicio) <= new Date("2026-12-21T01:00:00Z"));
  // Apagar: sin fechas no quedan momentos pendientes de hoy.
  assert.equal((await agenda({ desde: "", hasta: "" })).status, 200);
  assert.equal((await api.store.momentos()).filter((m) => !m.avisado).length, 0);
});

test("el admin lanza un momento desde la app, pero no dos a la vez", async () => {
  const api = await cliente();
  const [tomas, b] = [await entrar(api, "Tomás"), await entrar(api, "B")];
  await api("POST", "suscribir", { jugador: b, sub: sub() });
  let enviados = 0;
  const lanzar = (jugador) => api("POST", "momento", { jugador }, "cabana 7", { enviar: async () => enviados++ });
  assert.equal((await lanzar(b)).status, 403);
  assert.equal((await lanzar(tomas)).status, 200);
  assert.equal(enviados, 1);
  assert.equal((await lanzar(tomas)).status, 409);
  assert.equal((await api("GET", "estado")).momentos.length, 1);
});
