import { createClient } from "npm:@supabase/supabase-js@2";
import { manejar } from "./api.js";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const bucket = db.storage.from("bingo-fotos");
const extrasBucket = db.storage.from("bingo-extras");
const ok = <T>({ data, error }: { data: T; error: unknown }) => {
  if (error) throw error;
  return data;
};
const archivo = (id: string) => `${id}.jpg`;
const subir = async (id: string, bytes: Uint8Array) =>
  ok(await bucket.upload(archivo(id), bytes, { contentType: "image/jpeg", upsert: true }));

const store = {
  config: async () => ok(await db.from("bingo_config").select("*").single()),
  jugadores: async () => ok(await db.from("bingo_jugadores").select("id, nombre, admin").order("creado")),
  crearJugador: async (nombre: string, clave: string) =>
    ok(await db.from("bingo_jugadores").upsert({ nombre, clave }, { onConflict: "clave" }).select("id, nombre, admin").single()),

  retos: async () => ok(await db.from("bingo_retos").select("id, orden, titulo, detalle, fotos, dificultad").order("orden")),
  crearReto: async (r: { id: string; orden: number }) => ok(await db.from("bingo_retos").insert(r)),
  borrarReto: async (id: string) => ok(await db.from("bingo_retos").delete().eq("id", id)),
  ordenarRetos: async (ids: string[]) =>
    ok(await db.from("bingo_retos").upsert(ids.map((id, orden) => ({ id, orden })), { onConflict: "id" })),
  guardarConfig: async (c: Record<string, number | string | null>) => ok(await db.from("bingo_config").update(c).eq("unica", true)),
  guardarReto: async ({ id, ...r }: { id: string; titulo: string; detalle: string; fotos: number; dificultad: number }) =>
    ok(await db.from("bingo_retos").update(r).eq("id", id)),

  extras: async () => ok(await db.from("bingo_extras").select("id, jugador, tipo, archivo, texto, creada").order("creada")),
  crearExtra: async (x: { id: string; jugador: string; tipo: string; archivo: string; texto: string }) =>
    ok(await db.from("bingo_extras").upsert(x, { onConflict: "id", ignoreDuplicates: true })),
  borrarExtra: async (x: { id: string; archivo: string }) => {
    ok(await db.from("bingo_extras").delete().eq("id", x.id));
    ok(await extrasBucket.remove([x.archivo]));
  },
  urlSubida: async (archivo: string) => ok(await extrasBucket.createSignedUploadUrl(archivo, { upsert: true })).signedUrl,
  existeArchivo: async (archivo: string) =>
    (ok(await extrasBucket.list("", { search: archivo, limit: 5 })) ?? []).some((o) => o.name === archivo),
  urlsExtras: async (archivos: string[]) => {
    const firmadas = ok(await extrasBucket.createSignedUrls(archivos, 60 * 60 * 24)) ?? [];
    return Object.fromEntries(firmadas.flatMap((f, i) => (f.signedUrl ? [[archivos[i], f.signedUrl]] : [])));
  },

  fotos: async () => ok(await db.from("bingo_fotos").select("id, jugador, reto, creada").order("creada")),
  guardarFoto: async (foto: { id: string; jugador: string; reto: string }, bytes: Uint8Array) => {
    await subir(foto.id, bytes);
    ok(await db.from("bingo_fotos").upsert(foto, { onConflict: "id", ignoreDuplicates: true }));
  },
  borrarFoto: async (id: string) => {
    ok(await db.from("bingo_fotos").delete().eq("id", id));
    ok(await bucket.remove([archivo(id)]));
  },

  momentos: async () => ok(await db.from("bingo_momentos").select("id, inicio, jornada, avisado").order("inicio")),
  borrarMomento: async (id: string) => ok(await db.from("bingo_momentos").delete().eq("id", id)),
  crearMomento: async (m: { id: string; inicio: string; jornada: string | null }) =>
    ok(await db.from("bingo_momentos").insert(m)),
  reclamarAviso: async (id: string) =>
    (ok(await db.from("bingo_momentos").update({ avisado: true }).eq("id", id).eq("avisado", false).select("id")) ?? []).length > 0,
  momentoFotos: async () => ok(await db.from("bingo_momento_fotos").select("id, momento, jugador, creada").order("creada")),
  guardarMomentoFoto: async (foto: { id: string; jugador: string; momento: string }, bytes: Uint8Array) => {
    await subir(foto.id, bytes);
    ok(await db.from("bingo_momento_fotos").upsert(foto, { onConflict: "id", ignoreDuplicates: true }));
  },
  borrarMomentoFoto: async (id: string) => {
    ok(await db.from("bingo_momento_fotos").delete().eq("id", id));
    ok(await bucket.remove([archivo(id)]));
  },

  suscripciones: async () => ok(await db.from("bingo_suscripciones").select("endpoint, jugador, p256dh, auth")),
  guardarSuscripcion: async (s: { endpoint: string; jugador: string; p256dh: string; auth: string }) =>
    ok(await db.from("bingo_suscripciones").upsert(s, { onConflict: "endpoint" })),
  borrarSuscripcion: async (endpoint: string) => ok(await db.from("bingo_suscripciones").delete().eq("endpoint", endpoint)),

  urls: async (ids: string[]) => {
    const firmadas = ok(await bucket.createSignedUrls(ids.map(archivo), 60 * 60 * 24)) ?? [];
    return Object.fromEntries(firmadas.flatMap((f, i) => (f.signedUrl ? [[ids[i], f.signedUrl]] : [])));
  },
};

// waitUntil: los avisos de reto o línea salen después de responder, sin demorar la subida de la foto.
Deno.serve((req) => manejar(req, store, { despues: (tarea: Promise<unknown>) => EdgeRuntime.waitUntil(tarea) }));
