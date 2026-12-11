# Lixus Company · Página web

## Marca

Toda pieza de Lixus Company (textos, diseño, páginas, mensajes de WhatsApp, imágenes) sigue `docs/marca/LIXUS-manual-de-marca-contexto.md`. Si un pedido choca con el manual, gana el manual y se avisa antes de hacer la pieza.

El manual tiene datos internos del negocio y este repositorio es público, así que el archivo no se sube aquí: se pide al dueño o se lee de su copia local.

Lo que más se rompe:

- Tokens CSS `--lx-*` del manual, sin colores sueltos.
- Un solo azul por pantalla: solo la acción principal lleva relleno azul.
- Playfair Display solo en títulos de 24px o más, máximo dos tamaños por pantalla; precios en Montserrat.
- Sin emojis en la interfaz ni en los mensajes a clientes.
- Nunca "envío gratis", urgencias falsas, reseñas, testimonios ni cifras inventadas.
- Cada producto muestra su garantía, o "Pregunta por la garantía" si no la tiene.

## La tienda no expone datos internos

- La tienda es pública. Solo lee dos funciones de Supabase y escribe con otras dos:
  - `catalogo_publico()` (`sql/tienda-catalogo.sql`): id, nombre, precio de venta, categoría, foto, garantía, descripción pública y `disponible` (sí o no).
  - `contenido_tienda()` (`sql/tienda-contenido.sql`): banner, aviso y horario de atención que el administrador escribe en la app (sección "Tienda web"). Se guardan con `guardar_contenido_tienda()`, que comprueba la contraseña de administrador en el servidor. Se pintan siempre como texto, nunca como HTML.
- Escribe solo con `sql/tienda-pedidos.sql`:
  - `registrar_pedido_web()`: guarda el pedido enviado (referencia, nombre, ciudad, cómo lo recibe, cómo paga, instalación, productos y cantidades). Nombre y precio de cada producto los toma el servidor del inventario. La nota del cliente no se guarda.
  - `registrar_eventos_tienda()`: contadores anónimos por día (visitas, fichas vistas, agregados, carritos, formularios, búsquedas sin resultado). Sin IP, cookies ni identificadores. No cuenta nada si el navegador pide no ser rastreado.
  - Las tablas `pedidos_web` y `tienda_estadisticas` están cerradas al público. La app las lee con la contraseña del rol, comprobada en el servidor (pedidos: admin, vendedor y socio; cambiar estado: admin y vendedor; estadísticas: admin y socio).
- El número de WhatsApp y las redes viven solo en `js/config.js`: no se pasan al panel de la app, para que nadie pueda desviar los pedidos.
- Nunca leer, pedir ni mostrar costo, proveedor, stock exacto, ventas, clientes, usuarios, contraseñas ni ninguna otra tabla de la app de inventario.
- Datos del cliente: el dueño aprobó guardar nombre, ciudad y pedido para hacer seguimiento a la entrega. Nada más: ni teléfono, ni dirección, ni documento, ni la nota. El formulario lo avisa. El carrito vive en `localStorage`.
- No cambiar políticas de Supabase que usa la app de inventario sin aprobación del dueño.

## Cómo está hecha

- Sin paso de build: `index.html`, `css/tienda.css`, `js/config.js`, `js/tienda.js` e `img/`. Se publica tal cual en GitHub Pages.
- Toda la configuración del negocio está en `js/config.js`. Un dato que falta se escribe `"PENDIENTE"` y la página lo esconde.
- Única librería: `@supabase/supabase-js@2.120.0` desde jsDelivr, con hash SRI. Ninguna otra dependencia en la página sin aprobación.
- Pruebas: `cd tests`, `npm install`, `npx playwright install chromium`, `npx playwright test`. Usan un Supabase simulado; nunca tocan la base real.
