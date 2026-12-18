import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, basename } from "node:path";
import { manejar } from "../supabase/functions/bingo/api.js";
import { storeLocal } from "./store-local.mjs";
import webpush from "web-push";

const raiz = join(import.meta.dirname, "..");
const datos = join(raiz, ".datos");
// En local las claves de push se crean al arrancar; la clave de administración es "admin".
const vapid = webpush.generateVAPIDKeys();
const store = await storeLocal(datos, { codigo: process.env.CODIGO ?? "prueba", admin: "admin", admins: (process.env.ADMINS ?? "Probador").split(","), ventana: Number(process.env.VENTANA ?? 5), vapid_publica: vapid.publicKey, vapid_privada: vapid.privateKey });
const TIPOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png",
  ".webmanifest": "application/manifest+json", ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
  ".m4a": "audio/mp4", ".aac": "audio/aac", ".mp3": "audio/mpeg", ".weba": "audio/webm", ".ogg": "audio/ogg", ".wav": "audio/wav",
};

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname.startsWith("/api/")) {
    const partes = [];
    for await (const p of req) partes.push(p);
    const r = await manejar(
      new Request(url, { method: req.method, headers: req.headers, body: partes.length ? Buffer.concat(partes) : undefined }),
      store,
    );
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return res.end(Buffer.from(await r.arrayBuffer()));
  }
  // Imita la URL firmada de Supabase Storage para los recuerdos.
  if (req.method === "PUT" && url.pathname.startsWith("/subidas/")) {
    const archivo = basename(url.pathname);
    if (!/^[0-9a-f-]{36}\.[a-z0-9]{2,4}$/.test(archivo)) return res.writeHead(400).end();
    const partes = [];
    for await (const p of req) partes.push(p);
    await store.guardarArchivo(archivo, Buffer.concat(partes));
    return res.writeHead(200, { "content-type": "application/json" }).end("{}");
  }
  const nombre = basename(url.pathname) || "index.html";
  const archivo = join(url.pathname.startsWith("/fotos/") ? datos : join(raiz, "web"), nombre);
  try {
    const cuerpo = await readFile(archivo);
    res.writeHead(200, { "content-type": TIPOS[extname(archivo)] ?? "application/octet-stream" });
    res.end(cuerpo);
  } catch {
    res.writeHead(404).end();
  }
}).listen(4321, "127.0.0.1", () => console.log("Bingo en http://localhost:4321/#prueba"));
