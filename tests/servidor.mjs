// Servidor estático mínimo para revisar la tienda en local (solo desarrollo).
// Uso: node tests/servidor.mjs [puerto]
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = resolve(fileURLToPath(new URL("..", import.meta.url)));
const puerto = Number(process.argv[2] || process.env.PORT || 4173);
const tipos = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8", ".ico": "image/x-icon"
};

createServer(async (req, res) => {
  try {
    const ruta = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let archivo = normalize(join(raiz, ruta));
    if (!archivo.startsWith(raiz)) { res.writeHead(403).end(); return; }
    if ((await stat(archivo).catch(() => null))?.isDirectory()) archivo = join(archivo, "index.html");
    const cuerpo = await readFile(archivo);
    res.writeHead(200, { "Content-Type": tipos[extname(archivo).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(cuerpo);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("No encontrado");
  }
}).listen(puerto, () => console.log(`Tienda en http://localhost:${puerto}`));
