// Supabase simulado en memoria: la página nunca sale a internet durante las pruebas.
import { readFileSync } from "node:fs";

const FOTO = readFileSync(new URL("../img/lixus-perfil.png", import.meta.url));
// Mismo archivo que sirve jsDelivr (el hash SRI coincide).
const SUPABASE_JS = readFileSync(new URL("./node_modules/@supabase/supabase-js/dist/umd/supabase.js", import.meta.url));
const FOTO_URL = (n) => `https://uiksakereonrtmhdvwyy.supabase.co/storage/v1/object/public/archivos/productos/${n}.jpg`;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

// Productos ficticios: con foto, sin foto, agotados, sin garantía, con tildes y ñ.
export const PRODUCTOS = [
  { id: id(1), nombre: "Cámara WiFi 2K", precio_venta: 189000, categoria: "Cámaras de seguridad", imagen_url: FOTO_URL("camara"), garantia_dias: 365, descripcion: "La ves desde el celular, de día y de noche.", disponible: true },
  { id: id(2), nombre: "Audífonos inalámbricos", precio_venta: 120000, categoria: "Audífonos", imagen_url: FOTO_URL("audifonos"), garantia_dias: 180, descripcion: null, disponible: true },
  { id: id(3), nombre: "Parlante de mesa", precio_venta: 85000, categoria: "Parlantes", imagen_url: null, garantia_dias: 90, descripcion: null, disponible: true },
  { id: id(4), nombre: "Reloj inteligente deportivo", precio_venta: 150000, categoria: "Smart Watch", imagen_url: FOTO_URL("reloj"), garantia_dias: 180, descripcion: null, disponible: false },
  { id: id(5), nombre: "Piñata musical para niños", precio_venta: 45000, categoria: "Jugueteria", imagen_url: FOTO_URL("pinata"), garantia_dias: 0, descripcion: null, disponible: true },
  { id: id(6), nombre: "Cámara deportiva 4K", precio_venta: 140000, categoria: "Cámaras", imagen_url: null, garantia_dias: 30, descripcion: null, disponible: true },
  { id: id(7), nombre: "Gorra béisbolera negra", precio_venta: 35000, categoria: "Gorras", imagen_url: FOTO_URL("gorra"), garantia_dias: 0, descripcion: null, disponible: false },
  { id: id(8), nombre: "Teclado mecánico RGB", precio_venta: 160000, categoria: "Teclados", imagen_url: FOTO_URL("teclado"), garantia_dias: 730, descripcion: null, disponible: true },
  ...Array.from({ length: 30 }, (_, i) => ({
    id: id(100 + i), nombre: `Cable de carga tipo C ${i + 1}`, precio_venta: 15000 + i * 500, categoria: "Cables de carga",
    imagen_url: i % 3 ? FOTO_URL(`cable-${i}`) : null, garantia_dias: 15, descripcion: null, disponible: i % 7 !== 3
  }))
];

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS" };

export async function simularSupabase(page, { productos = PRODUCTOS, falla = false, contenido = {}, fallaContenido = false } = {}) {
  const externas = [];
  // Cualquier otra salida a internet se bloquea y se anota.
  await page.route(/^https?:\/\/(?!localhost)/, (r) => { externas.push(r.request().url()); return r.abort(); });
  await page.route(/fonts\.googleapis\.com/, (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\.120\.0\/dist\/umd\/supabase\.js/, (r) =>
    r.fulfill({ status: 200, contentType: "text/javascript", headers: CORS, body: SUPABASE_JS }));
  await page.route(/\/storage\/v1\/object\/public\//, (r) => r.fulfill({ status: 200, contentType: "image/png", headers: CORS, body: FOTO }));
  await page.route(/\/rest\/v1\/rpc\/catalogo_publico/, (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: CORS });
    if (falla) return r.fulfill({ status: 500, contentType: "application/json", headers: CORS, body: '{"message":"fallo simulado"}' });
    return r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(productos) });
  });
  // Pedidos y contadores anónimos (sql/tienda-pedidos.sql): se guardan para revisarlos.
  externas.pedidos = [];
  externas.eventos = [];
  await page.route(/\/rest\/v1\/rpc\/(registrar_pedido_web|registrar_eventos_tienda)/, (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: CORS });
    const cuerpo = JSON.parse(r.request().postData() || "{}");
    if (/registrar_pedido_web/.test(r.request().url())) externas.pedidos.push(cuerpo.p_pedido);
    else externas.eventos.push(...(cuerpo.p_eventos || []));
    return r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: '{"ok":true}' });
  });
  // Textos editables desde la app (banner, aviso, horario).
  await page.route(/\/rest\/v1\/rpc\/contenido_tienda/, (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: CORS });
    if (fallaContenido) return r.fulfill({ status: 404, contentType: "application/json", headers: CORS, body: '{"code":"PGRST202","message":"no existe"}' });
    return r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(contenido) });
  });
  return externas;
}
