// Pruebas de la tienda web de Lixus Company (Playwright + Supabase simulado).
import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { simularSupabase, PRODUCTOS } from "./simulador.mjs";

const WA = "https://wa.me/573012521698?text=";

/** Abre la tienda con el simulador, junta errores de consola y captura window.open. */
async function abrir(page, { tema = "dark", falla = false, sinStorage = false, ancho = 1280, alto = 900, todo = true, contenido = {}, fallaContenido = false } = {}) {
  await page.setViewportSize({ width: ancho, height: alto });
  await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
  const externas = await simularSupabase(page, { falla, contenido, fallaContenido });
  const errores = [];
  page.on("console", (m) => { if (m.type() === "error") errores.push(m.text()); });
  page.on("pageerror", (e) => errores.push(String(e)));
  await page.addInitScript(() => {
    window.__abiertos = [];
    window.open = (u) => { window.__abiertos.push(u); return { opener: null }; };
  });
  if (sinStorage) {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Bloqueado", "SecurityError"); } });
    });
  }
  await page.goto("/");
  if (!falla) await expect(page.locator(".tarjeta:not(.esqueleto)").first()).toBeVisible();
  // Con 38 productos ficticios, el resto aparece con "Ver más".
  if (!falla && todo && await page.locator("#verMas").isVisible()) {
    await page.locator("#verMas").click();
    await expect(page.locator("#verMas")).toBeHidden();
  }
  return { errores, externas };
}

const tarjeta = (page, nombre) => page.locator(".tarjeta", { has: page.getByRole("button", { name: nombre, exact: true }) });
async function agregar(page, nombre) {
  await tarjeta(page, nombre).getByRole("button", { name: `Agregar ${nombre} a tu pedido` }).click();
}
async function buscar(page, texto) {
  await page.fill("#buscar", texto);
  await page.waitForTimeout(250);
}
const total = (page) => page.locator("#totalCarrito");

/* ---------- Catálogo ---------- */

test("carga el catálogo sin errores de consola y sin salir a internet", async ({ page }) => {
  const { errores, externas } = await abrir(page, { todo: false });
  await expect(page.locator("#estadoCatalogo")).toHaveText(`${PRODUCTOS.length} productos`);
  // Sin filtros: una fila por categoría, con hasta 8 productos cada una.
  await expect(page.locator(".fila")).toHaveCount(7);
  const cables = page.locator(".fila", { has: page.getByRole("heading", { name: "Accesorios para celular" }) });
  await expect(cables.locator(".tarjeta")).toHaveCount(8);
  await cables.getByRole("button", { name: /Ver todo en Accesorios para celular, 30 productos/ }).click();
  await expect(page.getByRole("button", { name: "Accesorios para celular", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".tarjeta")).toHaveCount(24);
  await page.locator("#verMas").click();
  await expect(page.locator(".tarjeta")).toHaveCount(30);
  await expect(page.locator("#verMas")).toBeHidden();
  await page.getByRole("button", { name: "Todos", exact: true }).click();
  // Recorrido completo: ficha, pedido, formulario.
  await page.getByRole("button", { name: "Cámara WiFi 2K", exact: true }).click();
  await page.keyboard.press("Escape");
  await agregar(page, "Cámara WiFi 2K");
  await page.locator("#abrirCarrito").click();
  await page.locator("#continuar").click();
  await page.keyboard.press("Escape");
  expect(errores).toEqual([]);
  expect([...externas]).toEqual([]);
});

test("cada imagen es perezosa, asíncrona y con proporción 1:1", async ({ page }) => {
  await abrir(page);
  const imgs = await page.locator("#rejilla img").evaluateAll((els) => els.map((i) => ({
    loading: i.loading, decoding: i.decoding, alt: i.alt, w: i.parentElement.getBoundingClientRect().width, h: i.parentElement.getBoundingClientRect().height
  })));
  expect(imgs.length).toBeGreaterThan(0);
  for (const i of imgs) {
    expect(i.loading).toBe("lazy");
    expect(i.decoding).toBe("async");
    expect(i.alt.length).toBeGreaterThan(0);
    expect(Math.abs(i.w - i.h)).toBeLessThan(1);
  }
});

test("tarjetas: garantía, sin foto, agotado con Avisarme", async ({ page }) => {
  await abrir(page);
  await expect(tarjeta(page, "Cámara WiFi 2K").locator(".sello")).toHaveText("Garantía 1 año");
  await expect(tarjeta(page, "Audífonos inalámbricos").locator(".sello")).toHaveText("Garantía 6 meses");
  await expect(tarjeta(page, "Teclado mecánico RGB").locator(".sello")).toHaveText("Garantía 2 años");
  await expect(tarjeta(page, "Piñata musical para niños").locator(".sello-neutro")).toHaveText("Pregunta por la garantía");
  await expect(tarjeta(page, "Cámara WiFi 2K").locator(".precio")).toHaveText("$ 189.000");

  const sinFoto = tarjeta(page, "Parlante de mesa");
  await expect(sinFoto.locator(".foto-vacia")).toHaveCount(1);
  await expect(sinFoto.locator("img")).toHaveCount(0);

  const agotado = tarjeta(page, "Reloj inteligente deportivo");
  await expect(agotado.locator(".etiqueta-agotado")).toHaveText("Agotado");
  await expect(agotado.getByRole("button", { name: /Agregar/ })).toHaveCount(0);
  const avisar = agotado.getByRole("link", { name: "Avisarme cuando llegue Reloj inteligente deportivo" });
  await expect(avisar).toHaveText("Avisarme");
  const href = await avisar.getAttribute("href");
  expect(href.startsWith(WA)).toBe(true);
  expect(decodeURIComponent(href.slice(WA.length))).toBe("Hola, Lixus Company. Quiero que me avisen cuando llegue: Reloj inteligente deportivo.");
});

test("búsqueda sin tildes ni mayúsculas", async ({ page }) => {
  await abrir(page);
  await buscar(page, "camara");
  await expect(page.locator(".tarjeta-abrir")).toHaveText(["Cámara WiFi 2K", "Cámara deportiva 4K"]);
  await buscar(page, "PIÑATA");
  await expect(page.locator(".tarjeta-abrir")).toHaveText(["Piñata musical para niños"]);
  await buscar(page, "pinata");
  await expect(page.locator(".tarjeta-abrir")).toHaveText(["Piñata musical para niños"]);
  await buscar(page, "beisbolera");
  await expect(page.locator(".tarjeta-abrir")).toHaveText(["Gorra béisbolera negra"]);
  await buscar(page, "zzzz");
  await expect(page.locator(".rejilla-mensaje")).toContainText("No encontramos «zzzz»");
});

test("chips filtran por grupo", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Para tu computador", exact: true }).click();
  await expect(page.getByRole("button", { name: "Para tu computador", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".tarjeta-abrir")).toHaveText(["Teclado mecánico RGB"]);
  await page.getByRole("button", { name: "Cámaras", exact: true }).click();
  await expect(page.locator(".tarjeta-abrir")).toHaveText(["Cámara WiFi 2K", "Cámara deportiva 4K"]);
});

test("ficha: instalación solo en cámaras de seguridad", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Cámara WiFi 2K", exact: true }).click();
  const ficha = page.locator("#ficha");
  await expect(ficha).toBeVisible();
  await expect(ficha).toContainText("En Bogotá te la dejamos instalada.");
  await expect(ficha).toContainText("La ves desde el celular, de día y de noche.");
  await expect(ficha.getByRole("button", { name: "Agregar al pedido" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Cámara WiFi 2K", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Cámara deportiva 4K", exact: true }).click();
  await expect(ficha).not.toContainText("te la dejamos instalada");
});

test("si Supabase falla, avisa y deja reintentar", async ({ page }) => {
  await abrir(page, { falla: true });
  await expect(page.locator(".rejilla-mensaje")).toContainText("No pudimos cargar los productos");
  await expect(page.getByRole("button", { name: "Intentar de nuevo" })).toBeVisible();
});

/* ---------- Textos editables desde la app ---------- */

const BANNER = {
  banner_titulo: "Cámaras",
  banner_cursiva: "con instalación",
  banner_texto: "En Bogotá te la dejamos funcionando.",
  banner_boton: "Ver cámaras",
  banner_grupo: "Cámaras de seguridad",
  banner_producto: PRODUCTOS[0].id,
  aviso: "El 24 y 31 de diciembre abrimos hasta la 1 p. m.",
  horario_whatsapp: "de 8 a. m. a 6 p. m."
};

test("sin textos guardados, la portada queda como siempre", async ({ page }) => {
  const { errores } = await abrir(page, { todo: false });
  await expect(page.locator("#tituloPortada")).toHaveText("Tecnología y estilo, con garantía.");
  await expect(page.locator("#portadaBoton")).toHaveText("Ver productos");
  await expect(page.locator("#avisoTienda")).toBeHidden();
  await expect(page.locator("#portadaFoto")).toBeHidden();
  await expect(page.locator(".visitanos-horario")).toContainText("de 9 a. m. a 7 p. m.");
  expect(errores).toEqual([]);
});

test("muestra el banner, el aviso y el horario guardados en la app", async ({ page }) => {
  const { errores } = await abrir(page, { contenido: BANNER, todo: false });
  await expect(page.locator("#tituloPortada")).toHaveText("Cámaras con instalación");
  await expect(page.locator("#tituloPortada em")).toHaveText("con instalación");
  await expect(page.locator("#portadaTexto")).toHaveText("En Bogotá te la dejamos funcionando.");
  await expect(page.locator("#portadaBoton")).toHaveText("Ver cámaras");
  await expect(page.locator("#avisoTexto")).toHaveText("El 24 y 31 de diciembre abrimos hasta la 1 p. m.");
  await expect(page.locator("#avisoTienda")).toBeVisible();
  await expect(page.locator(".visitanos-horario")).toContainText("de 8 a. m. a 6 p. m.");
  await expect(page.locator("#portadaFoto")).toBeVisible();
  await expect(page.locator("#portadaImagen")).toHaveAttribute("alt", "Cámara WiFi 2K");
  // El botón lleva al chip de la categoría
  await page.locator("#portadaBoton").click();
  await expect(page.getByRole("button", { name: "Cámaras", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".tarjeta-abrir")).toHaveText(["Cámara WiFi 2K", "Cámara deportiva 4K"]);
  // Sigue habiendo un solo relleno azul en la portada
  expect(await page.locator("#portada .boton-primario").count()).toBe(1);
  expect(errores).toEqual([]);
});

test("los textos de la app nunca se pintan como HTML", async ({ page }) => {
  await abrir(page, { todo: false, contenido: {
    banner_titulo: '<img src=x onerror="window.__xss=1">Hola',
    aviso: "<b>negrita</b>",
    horario_whatsapp: "<script>window.__xss=1</script>"
  } });
  await expect(page.locator("#tituloPortada")).toHaveText('<img src=x onerror="window.__xss=1">Hola');
  await expect(page.locator("#avisoTexto")).toHaveText("<b>negrita</b>");
  expect(await page.locator("#portada img:not(#portadaImagen), #avisoTienda b").count()).toBe(0);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
});

test("sin foto si el producto del banner no está en el catálogo público", async ({ page }) => {
  await abrir(page, { todo: false, contenido: { banner_titulo: "Audio", banner_producto: "00000000-0000-4000-8000-999999999999", banner_grupo: "no existe" } });
  await expect(page.locator("#tituloPortada")).toHaveText("Audio");
  await expect(page.locator("#portadaFoto")).toBeHidden();
  // Un grupo que no existe no rompe el botón: deja todos los productos
  await page.locator("#portadaBoton").click();
  await expect(page.getByRole("button", { name: "Todos" })).toHaveAttribute("aria-pressed", "true");
});

test("si la función de textos no existe, la tienda sigue normal", async ({ page }) => {
  await abrir(page, { todo: false, fallaContenido: true });
  await expect(page.locator("#tituloPortada")).toHaveText("Tecnología y estilo, con garantía.");
  await expect(page.locator(".tarjeta").first()).toBeVisible();
  await agregar(page, "Cámara WiFi 2K");
  await expect(page.locator("#contadorCarrito")).toHaveText("1");
});

for (const ancho of [360, 1440]) {
  test(`banner con foto sin scroll horizontal a ${ancho}px`, async ({ page }) => {
    await abrir(page, { ancho, alto: 800, contenido: BANNER, todo: false });
    await expect(page.locator("#portadaFoto")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

/* ---------- Rediseño: buscar, filtrar, compartir ---------- */

test("el buscador entiende sinónimos, plurales y frases", async ({ page }) => {
  await abrir(page);
  for (const [texto, esperado] of [
    ["bafle", ["Parlante de mesa"]],
    ["parlantes", ["Parlante de mesa"]],
    ["reloj inteligente", ["Reloj inteligente deportivo"]],
    ["audifonos bluetooth", ["Audífonos inalámbricos"]],
    ["camaras de seguridad", ["Cámara WiFi 2K"]]
  ]) {
    await buscar(page, texto);
    await expect(page.locator("#rejilla .tarjeta-abrir"), texto).toHaveText(esperado);
  }
  // Varias palabras sin coincidencia exacta: muestra los parecidos y lo dice.
  await buscar(page, "teclado rosado");
  await expect(page.locator("#estadoCatalogo")).toContainText("Nada exacto para «teclado rosado»");
  await expect(page.locator("#rejilla .tarjeta-abrir")).toHaveText(["Teclado mecánico RGB"]);
});

test("sin resultados: sugiere categorías y pregunta por WhatsApp con lo buscado", async ({ page }) => {
  await abrir(page);
  await buscar(page, "patineta");
  const msg = page.locator(".rejilla-mensaje");
  await expect(msg).toContainText("No encontramos «patineta»");
  const wa = await msg.getByRole("link", { name: "Pregúntanos por WhatsApp" }).getAttribute("href");
  expect(decodeURIComponent(wa.slice(WA.length))).toBe("Hola, Lixus Company. ¿Tienen patineta?");
  await msg.getByRole("button", { name: "Audio" }).click();
  await expect(page.getByRole("button", { name: "Audio", exact: true }).first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#buscar")).toHaveValue("");
});

test("sugerencias del buscador con teclado", async ({ page }) => {
  await abrir(page);
  await page.locator("#buscar").click();
  await page.keyboard.type("cam");
  const lista = page.locator("#sugerencias");
  await expect(lista).toBeVisible();
  await expect(page.locator("#buscar")).toHaveAttribute("aria-expanded", "true");
  await expect(lista.getByRole("option")).toContainText(["Ver Cámaras", "Cámara WiFi 2K", "Cámara deportiva 4K"]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#buscar")).toHaveAttribute("aria-activedescendant", "sug-1");
  await page.keyboard.press("Enter");
  await expect(page.locator("#ficha")).toBeVisible();
  await expect(page.locator("#fichaNombre")).toHaveText("Cámara WiFi 2K");
  await expect(lista).toBeHidden();
});

test("ordenar por precio y solo disponibles", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Accesorios para celular", exact: true }).click();
  await page.selectOption("#orden", "mayor");
  const precios = async () => (await page.locator("#rejilla .tarjeta .precio").allTextContents()).map((s) => Number(s.replace(/\D/g, "")));
  const disponibles = PRODUCTOS.filter((p) => p.categoria === "Cables de carga" && p.disponible).length;
  let p = await precios();
  const primeros = p.slice(0, disponibles > 24 ? 24 : disponibles);
  expect(primeros).toEqual([...primeros].sort((a, b) => b - a));
  await page.selectOption("#orden", "menor");
  p = await precios();
  expect(p.slice(0, 5)).toEqual([...p.slice(0, 5)].sort((a, b) => a - b));
  await page.getByLabel("Solo disponibles").check();
  await expect(page.locator("#estadoCatalogo")).toHaveText(`${disponibles} productos`);
  await expect(page.locator("#rejilla .etiqueta-agotado")).toHaveCount(0);
});

test("los agotados van al final de cada fila", async ({ page }) => {
  await abrir(page);
  const fila = page.locator(".fila", { has: page.getByRole("heading", { name: "Accesorios para celular" }) });
  const agotados = await fila.locator(".tarjeta").evaluateAll((els) => els.map((e) => !!e.querySelector(".etiqueta-agotado")));
  expect(agotados).toEqual([...agotados].sort());
});

test("cuadros de categoría llevan al catálogo filtrado", async ({ page }) => {
  await abrir(page);
  const cuadro = page.locator("#cuadros").getByRole("button", { name: /Relojes y smartwatch/ });
  await expect(cuadro).toContainText("1 producto");
  await cuadro.click();
  await expect(page.getByRole("button", { name: "Relojes y smartwatch", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#rejilla .tarjeta-abrir")).toHaveText(["Reloj inteligente deportivo"]);
  expect(page.url()).toContain("#c=relojes-y-smartwatch");
});

test("enlaces para compartir: categoría, búsqueda y producto", async ({ page }) => {
  await simularSupabase(page);
  await page.goto("/#c=audio");
  await expect(page.getByRole("button", { name: "Audio", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#rejilla .tarjeta-abrir")).toHaveText(["Audífonos inalámbricos", "Parlante de mesa"]);
  await page.goto("/#q=pi%C3%B1ata"); await page.reload();
  await expect(page.locator("#buscar")).toHaveValue("piñata");
  await expect(page.locator("#rejilla .tarjeta-abrir")).toHaveText(["Piñata musical para niños"]);
  await page.goto("/#p=" + PRODUCTOS[0].id); await page.reload();
  await expect(page.locator("#ficha")).toBeVisible();
  await expect(page.locator("#fichaNombre")).toHaveText("Cámara WiFi 2K");
});

test("en celular, el botón atrás cierra la ficha y no sale de la tienda", async ({ page }) => {
  await abrir(page, { ancho: 390, alto: 844 });
  await page.getByRole("button", { name: "Cámara WiFi 2K", exact: true }).click();
  await expect(page.locator("#ficha")).toBeVisible();
  expect(page.url()).toContain("#p=" + PRODUCTOS[0].id);
  await page.goBack();
  await expect(page.locator("#ficha")).toBeHidden();
  expect(page.url()).toContain("localhost");
  expect(page.url()).not.toContain("#p=");
});

test("compartir un producto copia su enlace", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await abrir(page);
  await page.evaluate(() => { delete Navigator.prototype.share; });
  await page.getByRole("button", { name: "Cámara WiFi 2K", exact: true }).click();
  await page.getByRole("button", { name: "Compartir este producto" }).click();
  await expect(page.locator("#notaFlotante")).toHaveText("Copiamos el enlace del producto.");
  const copiado = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiado).toMatch(new RegExp("#p=" + PRODUCTOS[0].id + "$"));
});

test("barra fija del pedido en celular, oculta en computador", async ({ page }) => {
  await abrir(page, { ancho: 390, alto: 844 });
  await expect(page.locator("#barraPedido")).toBeHidden();
  await agregar(page, "Cámara WiFi 2K");
  await agregar(page, "Audífonos inalámbricos");
  const barra = page.locator("#barraPedido");
  await expect(barra).toBeVisible();
  await expect(page.locator("#barraPedidoResumen")).toHaveText("2 productos · $ 309.000");
  // No es azul: el único relleno azul de la pantalla sigue siendo la acción principal.
  const fondo = await page.locator("#barraPedidoBoton").evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(fondo).not.toBe("rgb(41, 98, 240)");
  await page.locator("#barraPedidoBoton").click();
  await expect(page.locator("#carrito")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(barra).toBeHidden();
});

/* ---------- Pedidos web y contadores anónimos ---------- */

test("al enviar el pedido, se guarda con nombre y ciudad, sin la nota", async ({ page }) => {
  const { externas } = await abrir(page);
  await agregar(page, "Cámara WiFi 2K");
  await agregar(page, "Audífonos inalámbricos");
  await agregar(page, "Audífonos inalámbricos");
  await page.locator("#abrirCarrito").click();
  await page.locator("#continuar").click();
  await expect(page.locator(".aviso-datos")).toContainText("Guardamos tu nombre, tu ciudad y los productos");
  await page.fill("#campoNombre", "Ana María Peña");
  await page.fill("#campoCiudad", "Medellín");
  await page.getByLabel("Envío a otra ciudad").check();
  await page.getByLabel(/Contraentrega/).check();
  await page.fill("#campoNota", "Llamar antes");
  await page.locator("#enviarPedido").click();
  await expect.poll(() => externas.pedidos.length).toBe(1);
  const p = externas.pedidos[0];
  const abierto = await page.evaluate(() => window.__abiertos[0]);
  const ref = decodeURIComponent(abierto).match(/ref\. (WEB-[A-Z2-9]{4})/)[1];
  expect(p).toEqual({
    ref, nombre: "Ana María Peña", ciudad: "Medellín", entrega: "Envío a otra ciudad", pago: "Contraentrega", instalacion: "No aplica",
    lineas: [{ id: PRODUCTOS[0].id, cantidad: 1 }, { id: PRODUCTOS[1].id, cantidad: 2 }]
  });
  expect(JSON.stringify(p)).not.toContain("Llamar antes");
  // WhatsApp se abrió igual (el registro no lo frena).
  expect(abierto.startsWith(WA)).toBe(true);
});

test("si guardar el pedido falla, WhatsApp abre igual", async ({ page }) => {
  await abrir(page);
  await page.route(/registrar_pedido_web/, (r) => r.fulfill({ status: 500, body: "{}" }));
  await agregar(page, "Cámara WiFi 2K");
  await page.locator("#abrirCarrito").click();
  await page.locator("#continuar").click();
  await page.fill("#campoNombre", "Ana");
  await page.fill("#campoCiudad", "Cali");
  await page.getByLabel("Envío a otra ciudad").check();
  await page.getByLabel("Nequi").check();
  await page.locator("#enviarPedido").click();
  await expect.poll(() => page.evaluate(() => window.__abiertos.length)).toBe(1);
  await expect(page.locator("#confirmacion")).toBeVisible();
});

test("contadores anónimos: visita, ficha, agregar, carrito, formulario y búsqueda sin resultado", async ({ page }) => {
  const { externas } = await abrir(page);
  await page.getByRole("button", { name: "Cámara WiFi 2K", exact: true }).click();
  await page.keyboard.press("Escape");
  await agregar(page, "Cámara WiFi 2K");
  await agregar(page, "Audífonos inalámbricos");
  await page.fill("#buscar", "patineta");
  await page.waitForTimeout(1800);
  await page.locator("#abrirCarrito").click();
  await page.locator("#continuar").click();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await expect.poll(() => externas.eventos.length).toBeGreaterThan(5);
  const tipos = externas.eventos.map((e) => e.t + (e.c ? ":" + e.c : ""));
  expect(tipos).toEqual([
    "visita", "ficha:" + PRODUCTOS[0].id, "agregar:" + PRODUCTOS[0].id, "carrito", "agregar:" + PRODUCTOS[1].id, "busqueda:patineta", "formulario"
  ]);
  // Nada de datos de personas en los contadores.
  expect(JSON.stringify(externas.eventos)).not.toMatch(/Ana|Medell|573/);
});

test("si el navegador pide no ser rastreado, no se cuenta nada", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true }));
  const { externas } = await abrir(page);
  await agregar(page, "Cámara WiFi 2K");
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await page.waitForTimeout(500);
  expect(externas.eventos).toEqual([]);
});

/* ---------- Pedido ---------- */

test("el total cuadra al sumar, restar y quitar", async ({ page }) => {
  await abrir(page);
  await agregar(page, "Cámara WiFi 2K");
  await agregar(page, "Audífonos inalámbricos");
  await page.locator("#abrirCarrito").click();
  await expect(total(page)).toHaveText("$ 309.000");
  await page.getByRole("button", { name: "Agregar una unidad de Audífonos inalámbricos" }).click();
  await expect(total(page)).toHaveText("$ 429.000");
  await expect(page.locator("#contadorCarrito")).toHaveText("3");
  await page.getByRole("button", { name: "Quitar una unidad de Audífonos inalámbricos" }).click();
  await expect(total(page)).toHaveText("$ 309.000");
  await page.getByRole("button", { name: "Quitar Cámara WiFi 2K del pedido" }).click();
  await expect(total(page)).toHaveText("$ 120.000");
  await expect(page.locator("#contadorCarrito")).toHaveText("1");
  await page.getByRole("button", { name: "Quitar Audífonos inalámbricos del pedido" }).click();
  await expect(page.locator("#carritoVacio")).toBeVisible();
  await expect(page.locator("#contadorCarrito")).toBeHidden();
});

test("el pedido sobrevive a una recarga", async ({ page }) => {
  await abrir(page);
  await agregar(page, "Piñata musical para niños");
  await agregar(page, "Piñata musical para niños");
  await page.reload();
  await expect(page.locator(".tarjeta:not(.esqueleto)").first()).toBeVisible();
  await expect(page.locator("#contadorCarrito")).toHaveText("2");
  await page.locator("#abrirCarrito").click();
  await expect(total(page)).toHaveText("$ 90.000");
  // Vaciar pide confirmación.
  await page.locator("#vaciar").click();
  await page.locator("#vaciarSi").click();
  await expect(page.locator("#carritoVacio")).toBeVisible();
});

test("funciona aunque localStorage falle", async ({ page }) => {
  const { errores } = await abrir(page, { sinStorage: true });
  await agregar(page, "Audífonos inalámbricos");
  await expect(page.locator("#contadorCarrito")).toHaveText("1");
  await page.locator("#abrirCarrito").click();
  await expect(total(page)).toHaveText("$ 120.000");
  expect(errores).toEqual([]);
});

test("contraentrega e instalación aparecen solo cuando corresponde", async ({ page }) => {
  await abrir(page);
  const contra = page.locator("#opcionContraentrega");
  const inst = page.locator("#campoInstalacion");
  const entrega = (v) => page.locator(`#formPedido input[name="entrega"][value="${v}"]`).check();

  // Sin cámaras: nunca hay instalación.
  await agregar(page, "Audífonos inalámbricos");
  await page.locator("#abrirCarrito").click();
  await page.locator("#continuar").click();
  await expect(contra).toBeHidden();
  await entrega("Recojo en el local");
  await expect(contra).toBeHidden();
  await entrega("Domicilio en Bogotá");
  await expect(contra).toBeVisible();
  await expect(inst).toBeHidden();
  await entrega("Envío a otra ciudad");
  await expect(contra).toBeVisible();
  // Si elige contraentrega y luego recoge en el local, se desmarca.
  await page.locator('#formPedido input[value="Contraentrega"]').check();
  await entrega("Recojo en el local");
  await expect(contra).toBeHidden();
  await expect(page.locator('#formPedido input[value="Contraentrega"]')).not.toBeChecked();
  await page.keyboard.press("Escape");

  // Cámara de seguridad: instalación solo en Bogotá.
  await agregar(page, "Cámara WiFi 2K");
  await page.locator("#abrirCarrito").click();
  await page.locator("#continuar").click();
  await page.fill("#campoCiudad", "Medellín");
  await entrega("Recojo en el local");
  await expect(inst).toBeHidden();
  await page.fill("#campoCiudad", "bogota");
  await expect(inst).toBeVisible();
  await page.fill("#campoCiudad", "Cali");
  await entrega("Domicilio en Bogotá");
  await expect(inst).toBeVisible();
  await entrega("Envío a otra ciudad");
  await expect(inst).toBeHidden();
  await page.keyboard.press("Escape");

  // Cámara deportiva (no es de seguridad): sin instalación.
  await page.locator("#abrirCarrito").click();
  await page.getByRole("button", { name: "Quitar Cámara WiFi 2K del pedido" }).click();
  await page.keyboard.press("Escape");
  await agregar(page, "Cámara deportiva 4K");
  await page.locator("#abrirCarrito").click();
  await page.locator("#continuar").click();
  await entrega("Domicilio en Bogotá");
  await expect(inst).toBeHidden();
});

test("el mensaje de WhatsApp sale idéntico al formato, con tildes y ñ bien codificadas", async ({ page }) => {
  await abrir(page);
  await agregar(page, "Cámara WiFi 2K");
  await agregar(page, "Piñata musical para niños");
  await page.locator("#abrirCarrito").click();
  await page.getByRole("button", { name: "Agregar una unidad de Piñata musical para niños" }).click();
  await page.locator("#continuar").click();

  // Sin datos: no envía y marca los campos.
  await page.locator("#enviarPedido").click();
  await expect(page.locator("#errorNombre")).toBeVisible();
  await expect(page.locator("#campoNombre")).toBeFocused();
  expect(await page.evaluate(() => window.__abiertos.length)).toBe(0);

  await page.fill("#campoNombre", "Ana María Núñez");
  await page.locator('#formPedido input[value="Domicilio en Bogotá"]').check();
  await expect(page.locator("#campoCiudad")).toHaveValue("Bogotá");
  await page.locator('#formPedido input[value="Contraentrega"]').check();
  await page.locator('#formPedido input[name="instalacion"][value="Sí"]').check();
  await page.fill("#campoNota", "Llamar antes de subir, por favor.");
  await page.locator("#enviarPedido").click();

  const url = await page.evaluate(() => window.__abiertos[0]);
  expect(url.startsWith(WA)).toBe(true);
  const crudo = url.slice(WA.length);
  expect(crudo).toContain("%C3%B1");   // ñ
  expect(crudo).toContain("%C3%A1");   // á
  expect(crudo).toContain("%C3%97");   // ×
  const texto = decodeURIComponent(crudo);
  const ref = texto.match(/\(ref\. (WEB-[A-Z0-9]{4})\)/)[1];
  expect(ref).toMatch(/^WEB-[A-HJ-NP-Z2-9]{4}$/);
  expect(texto).toBe([
    `Hola, Lixus Company. Quiero hacer este pedido (ref. ${ref}):`,
    "",
    "1 × Cámara WiFi 2K · $ 189.000",
    "2 × Piñata musical para niños · $ 90.000",
    "",
    "Total productos: $ 279.000",
    "El envío lo pago yo según mi ciudad.",
    "",
    "Nombre: Ana María Núñez",
    "Ciudad: Bogotá",
    "Cómo lo recibo: Domicilio en Bogotá",
    "Cómo pago: Contraentrega",
    "Instalación de cámaras: Sí",
    "Nota: Llamar antes de subir, por favor.",
    "",
    "Quedo atento a la confirmación y la factura."
  ].join("\n"));
  // Sin emojis.
  expect(texto).not.toMatch(/\p{Extended_Pictographic}/u);
  // El pedido se conserva después de enviar.
  await expect(page.locator("#confirmacion")).toContainText(ref);
  await expect(page.locator("#contadorCarrito")).toHaveText("3");
});

test("el formato del mensaje coincide con el ejemplo del encargo", async ({ page }) => {
  await abrir(page);
  const texto = await page.evaluate(() => window.LixusTienda.construirMensaje({
    ref: "WEB-7K2P",
    lineas: [{ cantidad: 1, nombre: "Cámara WiFi 2K", precio: 189000 }, { cantidad: 2, nombre: "Audífonos inalámbricos", precio: 120000 }],
    nombre: "Ana", ciudad: "Medellín", entrega: "Envío a otra ciudad", pago: "Contraentrega", instalacion: "No aplica", nota: ""
  }));
  expect(texto).toBe(`Hola, Lixus Company. Quiero hacer este pedido (ref. WEB-7K2P):

1 × Cámara WiFi 2K · $ 189.000
2 × Audífonos inalámbricos · $ 240.000

Total productos: $ 429.000
El envío lo pago yo según mi ciudad.

Nombre: Ana
Ciudad: Medellín
Cómo lo recibo: Envío a otra ciudad
Cómo pago: Contraentrega
Instalación de cámaras: No aplica
Nota: —

Quedo atento a la confirmación y la factura.`);
  const refs = await page.evaluate(() => Array.from({ length: 500 }, () => window.LixusTienda.referencia()));
  for (const r of refs) expect(r).toMatch(/^WEB-[A-HJ-NP-Z2-9]{4}$/);
});

/* ---------- Diseño y accesibilidad ---------- */

for (const ancho of [360, 390, 768, 1024, 1440]) {
  test(`sin scroll horizontal a ${ancho}px`, async ({ page }) => {
    await abrir(page, { ancho, alto: 800 });
    const sobra = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(await sobra()).toBeLessThanOrEqual(0);
    await agregar(page, "Piñata musical para niños");
    await page.locator("#abrirCarrito").click();
    expect(await sobra()).toBeLessThanOrEqual(0);
    const panel = await page.locator("#carrito").evaluate((d) => d.scrollWidth - d.clientWidth);
    expect(panel).toBeLessThanOrEqual(0);
  });
}

for (const tema of ["dark", "light"]) {
  test(`contraste mínimo en el tema ${tema === "dark" ? "oscuro" : "claro"}`, async ({ page }) => {
    await abrir(page, { tema });
    await agregar(page, "Cámara WiFi 2K");
    const revisar = () => page.evaluate(() => {
      const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
      const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
      const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const fondo = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0.5) return c; } return parse(getComputedStyle(document.body).backgroundColor); };
      const visible = (el) => { const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) === 0) return false; } return true; };
      const fallas = [];
      // Texto
      document.querySelectorAll("body *:not(svg):not(svg *):not(script):not(style)").forEach((el) => {
        const propio = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (!propio || !visible(el)) return;
        const s = getComputedStyle(el);
        const tam = parseFloat(s.fontSize), peso = Number(s.fontWeight);
        const minimo = tam >= 24 || (tam >= 18.66 && peso >= 700) ? 3 : 4.5;
        const r = ratio(parse(s.color), fondo(el));
        if (r < minimo) fallas.push(`texto ${el.tagName}.${el.className} "${el.textContent.trim().slice(0, 30)}" ${r.toFixed(2)} < ${minimo}`);
      });
      // Bordes de controles e íconos: 3:1
      document.querySelectorAll(".boton-secundario, .chip, .boton-icono, .boton-carrito, .buscador input, .cantidad").forEach((el) => {
        if (!visible(el)) return;
        const r = ratio(parse(getComputedStyle(el).borderTopColor), fondo(el.parentElement));
        if (r < 3) fallas.push(`borde ${el.className} ${r.toFixed(2)} < 3`);
      });
      document.querySelectorAll("svg.ic").forEach((el) => {
        if (!visible(el)) return;
        const r = ratio(parse(getComputedStyle(el).color), fondo(el));
        if (r < 3) fallas.push(`ícono ${el.parentElement.className} ${r.toFixed(2)} < 3`);
      });
      return fallas;
    });
    expect(await revisar()).toEqual([]);
    await page.locator("#abrirCarrito").click();
    await page.locator("#continuar").click();
    await page.locator('#formPedido input[value="Domicilio en Bogotá"]').check();
    expect(await revisar()).toEqual([]);
  });
}

test("el foco se ve en cada control y las áreas de toque miden 44px o más", async ({ page }) => {
  await abrir(page, { ancho: 1440 });
  const vistos = new Set();
  const fallas = [];
  for (let i = 0; i < 160; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      // Una casilla dentro de su etiqueta se toca en toda la etiqueta.
      const caja = (el.type === "checkbox" || el.type === "radio") && el.closest("label") ? el.closest("label") : el;
      const r = caja.getBoundingClientRect();
      const clave = el.id || ["data-id", "data-accion", "data-grupo"].map((a) => el.getAttribute(a)).filter(Boolean).join("|") || el.textContent.trim().slice(0, 40) || el.tagName;
      return { clave, tag: el.tagName, cls: el.className, outline: s.outlineStyle, ancho: parseFloat(s.outlineWidth), alto: r.height, anchoCaja: r.width, texto: el.textContent.trim().slice(0, 30) };
    });
    if (!info) continue;
    if (vistos.has(info.clave)) continue;
    vistos.add(info.clave);
    if (info.outline === "none" || info.ancho < 2) fallas.push(`sin foco visible: ${info.tag}.${info.cls} "${info.texto}"`);
    const objetivo = info.cls.includes("tarjeta-abrir") || info.cls.includes("saltar") ? 0 : 44;
    if (info.alto < objetivo) fallas.push(`área de toque ${Math.round(info.alto)}px: ${info.tag}.${info.cls} "${info.texto}"`);
  }
  expect(vistos.size).toBeGreaterThan(30);
  expect(fallas).toEqual([]);
});

test("todo el pedido se puede hacer con teclado", async ({ page }) => {
  await abrir(page);
  await page.getByRole("button", { name: "Cámara WiFi 2K", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#ficha")).toBeVisible();
  await page.getByRole("button", { name: "Agregar al pedido" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#ficha")).toBeHidden();
  await page.locator("#abrirCarrito").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#carrito")).toBeVisible();
  await page.locator("#continuar").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#campoNombre")).toBeFocused();
  await page.keyboard.type("Luis");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Tunja");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowDown"); // Domicilio en Bogotá
  await page.keyboard.press("ArrowDown"); // Envío a otra ciudad
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowDown"); // segunda forma de pago
  await page.locator("#enviarPedido").focus();
  await page.keyboard.press("Enter");
  const url = await page.evaluate(() => window.__abiertos[0]);
  const texto = decodeURIComponent(url.slice(WA.length));
  expect(texto).toContain("Cómo lo recibo: Envío a otra ciudad");
  expect(texto).toContain("Instalación de cámaras: No aplica");
  await page.keyboard.press("Escape");
  await expect(page.locator("#carrito")).toBeHidden();
});

/* ---------- Capturas ---------- */

for (const ancho of [390, 1440]) {
  for (const tema of ["dark", "light"]) {
    test(`captura ${ancho}px tema ${tema === "dark" ? "oscuro" : "claro"}`, async ({ page }) => {
      mkdirSync(new URL("./capturas/", import.meta.url), { recursive: true });
      const nombre = `tienda-${ancho}-${tema === "dark" ? "oscuro" : "claro"}`;
      await abrir(page, { ancho, alto: ancho === 390 ? 844 : 900, tema });
      // Recorre la página para que carguen las fotos perezosas, y deja el
      // encabezado en su sitio solo para la captura de página completa.
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 30)); }
        window.scrollTo(0, 0);
      });
      await page.waitForLoadState("networkidle");
      await page.waitForFunction(() => [...document.images].filter((i) => i.offsetParent).every((i) => i.complete));
      const fijo = await page.addStyleTag({ content: ".encabezado{position:relative !important}" });
      await page.screenshot({ path: fileURLToPath(new URL(`./capturas/${nombre}.png`, import.meta.url)), fullPage: true });
      await fijo.evaluate((s) => s.remove());
      await agregar(page, "Cámara WiFi 2K");
      await agregar(page, "Piñata musical para niños");
      await page.locator("#abrirCarrito").click();
      await page.screenshot({ path: fileURLToPath(new URL(`./capturas/${nombre}-pedido.png`, import.meta.url)) });
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Cámara WiFi 2K", exact: true }).click();
      await page.screenshot({ path: fileURLToPath(new URL(`./capturas/${nombre}-ficha.png`, import.meta.url)) });
    });
  }
}

for (const ancho of [390, 1440]) {
  test(`captura del banner editable a ${ancho}px`, async ({ page }) => {
    mkdirSync(new URL("./capturas/", import.meta.url), { recursive: true });
    await abrir(page, { ancho, alto: ancho === 390 ? 844 : 900, contenido: BANNER, todo: false });
    await page.waitForFunction(() => document.getElementById("portadaImagen").complete);
    await page.screenshot({ path: fileURLToPath(new URL(`./capturas/tienda-${ancho}-banner.png`, import.meta.url)) });
  });
}
