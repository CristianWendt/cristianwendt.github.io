import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { RETOS_INICIALES } from "../supabase/functions/bingo/retos.js";
import { normalizar } from "../supabase/functions/bingo/api.js";

const VACIO = { retos: RETOS_INICIALES, jugadores: [], fotos: [], momentos: [], momentoFotos: [], suscripciones: [], extras: [] };

/** Reemplazo local de Supabase: un JSON y una carpeta de fotos. */
export async function storeLocal(dir, config) {
  await mkdir(dir, { recursive: true });
  const ruta = join(dir, "datos.json");
  const d = { ...structuredClone(VACIO), ...(await readFile(ruta, "utf8").then(JSON.parse, () => ({}))) };
  const guardar = () => writeFile(ruta, JSON.stringify(d, null, 2));
  const agregar = async (lista, item) => { d[lista].push(item); await guardar(); return item; };
  const quitar = async (lista, f) => { d[lista] = d[lista].filter((x) => !f(x)); await guardar(); };
  const { admins = [], ...resto } = config; // nombres con permiso de admin
  const cfg = { lado: 4, bonus_linea: 3, por_dia: 4, ventana: 5, hora_inicio: 660, hora_fin: 1560, desde: null, hasta: null, ...resto, ...d.config };
  const conAdmin = (j) => ({ ...j, admin: admins.map(normalizar).includes(normalizar(j.nombre)) });
  const guardarArchivo = (archivo, bytes) => writeFile(join(dir, archivo), bytes);
  return {
    config: async () => cfg,
    jugadores: async () => d.jugadores.map(conAdmin),
    crearJugador: async (nombre) => conAdmin(await agregar("jugadores", { id: randomUUID(), nombre })),
    retos: async () => d.retos.map((r, i) => ({ dificultad: 1, orden: i, ...r })).sort((a, b) => a.orden - b.orden),
    crearReto: async ({ id, orden }) => { d.retos.push({ id, orden, titulo: "", detalle: "", fotos: 1, dificultad: 1 }); await guardar(); },
    borrarReto: (id) => quitar("retos", (r) => r.id === id),
    ordenarRetos: async (ids) => { d.retos = ids.map((id, orden) => ({ ...d.retos.find((r) => r.id === id), orden })); await guardar(); },
    guardarConfig: async (c) => { Object.assign(cfg, c); d.config = { ...d.config, ...c }; await guardar(); },
    guardarReto: async ({ id, ...r }) => { d.retos = d.retos.map((x) => (x.id === id ? { ...x, ...r } : x)); await guardar(); },
    extras: async () => d.extras,
    crearExtra: (x) => agregar("extras", { ...x, creada: new Date().toISOString() }),
    borrarExtra: async (x) => { await quitar("extras", (e) => e.id === x.id); await rm(join(dir, x.archivo), { force: true }); },
    // En local el teléfono sube el archivo con PUT a /subidas/<archivo> (lo atiende dev/server.mjs).
    urlSubida: async (archivo) => `/subidas/${archivo}`,
    guardarArchivo,
    existeArchivo: (archivo) => readFile(join(dir, archivo)).then(() => true, () => false),
    urlsExtras: async (archivos) => Object.fromEntries(archivos.map((a) => [a, `/fotos/${a}`])),
    fotos: async () => d.fotos,
    guardarFoto: async (foto, bytes) => {
      await writeFile(join(dir, `${foto.id}.jpg`), bytes);
      await agregar("fotos", { ...foto, creada: new Date().toISOString() });
    },
    borrarFoto: async (id) => { await quitar("fotos", (f) => f.id === id); await rm(join(dir, `${id}.jpg`), { force: true }); },
    momentos: async () => [...d.momentos].sort((a, b) => a.inicio.localeCompare(b.inicio)),
    borrarMomento: (id) => quitar("momentos", (m) => m.id === id),
    crearMomento: (m) => agregar("momentos", { ...m, avisado: false }),
    reclamarAviso: async (id) => {
      const m = d.momentos.find((x) => x.id === id && !x.avisado);
      if (m) { m.avisado = true; await guardar(); }
      return !!m;
    },
    momentoFotos: async () => d.momentoFotos,
    guardarMomentoFoto: async (foto, bytes) => {
      await writeFile(join(dir, `${foto.id}.jpg`), bytes);
      await agregar("momentoFotos", { ...foto, creada: new Date().toISOString() });
    },
    borrarMomentoFoto: async (id) => { await quitar("momentoFotos", (f) => f.id === id); await rm(join(dir, `${id}.jpg`), { force: true }); },
    suscripciones: async () => d.suscripciones,
    guardarSuscripcion: async (s) => { await quitar("suscripciones", (x) => x.endpoint === s.endpoint); await agregar("suscripciones", s); },
    borrarSuscripcion: (endpoint) => quitar("suscripciones", (x) => x.endpoint === endpoint),
    urls: async (ids) => Object.fromEntries(ids.map((i) => [i, `/fotos/${i}.jpg`])),
  };
}
