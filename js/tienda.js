/* ============================================================
   Lixus Company · Tienda web
   Catálogo en vivo (Supabase, función catalogo_publico) + pedido
   por WhatsApp. Sin frameworks ni paso de build.
   ============================================================ */
(function () {
  "use strict";

  var C = window.LIXUS || {};

  /* ---------- Datos de configuración ("PENDIENTE" = se esconde) ---------- */
  function pendiente(v) {
    return v == null || String(v).trim() === "" || String(v).trim().toUpperCase() === "PENDIENTE";
  }
  function dato(clave) { return pendiente(C[clave]) ? null : String(C[clave]).trim(); }
  var WHATSAPP = dato("WHATSAPP_NUMERO");
  var POR_PAGINA = Number(C.POR_PAGINA) > 0 ? Number(C.POR_PAGINA) : 24;
  var MAX_UNIDADES = 20;

  /* ---------- Lógica reutilizada de la app de inventario ---------- */
  // Búsqueda sin tildes (lixus-inventario.html, filtro de productos)
  function sinTildes(x) { return String(x || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }

  // garantia_dias -> texto (lixus-inventario.html, GARANTIAS y textoGarantia)
  var GARANTIAS = [
    { dias: 0, texto: "Sin garantía" }, { dias: 15, texto: "15 días" }, { dias: 30, texto: "1 mes" },
    { dias: 90, texto: "3 meses" }, { dias: 180, texto: "6 meses" }, { dias: 365, texto: "1 año" }, { dias: 730, texto: "2 años" }
  ];
  function textoGarantia(dias) {
    dias = Number(dias) || 0;
    if (dias <= 0) return "";
    var fija = GARANTIAS.find(function (g) { return g.dias === dias; });
    if (fija) return fija.texto;
    if (dias % 365 === 0) return (dias / 365) + " años";
    if (dias % 30 === 0) return (dias / 30) + " meses";
    return dias + " días";
  }

  /* ---------- Formatos ---------- */
  function fmtPrecio(n) {
    var v = Math.round(Number(n) || 0);
    return "$ " + String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function ic(nombre, clase) {
    return '<svg class="ic' + (clase ? " " + clase : "") + '" aria-hidden="true"><use href="#i-' + nombre + '"/></svg>';
  }
  function $(id) { return document.getElementById(id); }
  function reducirMovimiento() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /* ---------- WhatsApp ---------- */
  function enlaceWhatsApp(texto) {
    if (!WHATSAPP) return null;
    return "https://wa.me/" + WHATSAPP + (texto ? "?text=" + encodeURIComponent(texto) : "");
  }
  function textoAvisarme(nombre) {
    return "Hola, Lixus Company. Quiero que me avisen cuando llegue: " + String(nombre).trim().replace(/\.+$/, "") + ".";
  }
  // Referencia: 4 caracteres al azar, sin O, 0, I ni 1.
  var ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  function referencia() {
    var a = new Uint32Array(4);
    window.crypto.getRandomValues(a);
    return "WEB-" + Array.prototype.map.call(a, function (n) { return ALFABETO[n % ALFABETO.length]; }).join("");
  }
  function unaLinea(t) { return String(t || "").replace(/\s+/g, " ").trim(); }

  function construirMensaje(d) {
    var total = 0;
    var filas = d.lineas.map(function (l) {
      var sub = l.cantidad * l.precio;
      total += sub;
      return l.cantidad + " × " + unaLinea(l.nombre) + " · " + fmtPrecio(sub);
    });
    return [
      "Hola, Lixus Company. Quiero hacer este pedido (ref. " + d.ref + "):",
      ""
    ].concat(filas, [
      "",
      "Total productos: " + fmtPrecio(total),
      "El envío lo pago yo según mi ciudad.",
      "",
      "Nombre: " + unaLinea(d.nombre),
      "Ciudad: " + unaLinea(d.ciudad),
      "Cómo lo recibo: " + d.entrega,
      "Cómo pago: " + d.pago,
      "Instalación de cámaras: " + d.instalacion,
      "Nota: " + (unaLinea(d.nota) || "—"),
      "",
      "Quedo atento a la confirmación y la factura."
    ]).join("\n");
  }

  /* ---------- Grupos de categorías (chips) ---------- */
  var GRUPOS = (C.GRUPOS || []).map(function (g, i) {
    return {
      clave: "g" + i,
      nombre: g.nombre,
      porDefecto: !!g.porDefecto,
      orden: (g.categorias || []).map(function (c) { return sinTildes(c).trim(); }),
      categorias: new Set((g.categorias || []).map(function (c) { return sinTildes(c).trim(); }))
    };
  });
  var GRUPO_DEFECTO = GRUPOS.find(function (g) { return g.porDefecto; }) || null;
  var CATEGORIAS_INSTALACION = new Set((C.INSTALACION_CATEGORIAS || []).map(function (c) { return sinTildes(c).trim(); }));
  function grupoDe(categoria) {
    var c = sinTildes(categoria).trim();
    return GRUPOS.find(function (g) { return g.categorias.has(c); }) || GRUPO_DEFECTO;
  }

  /* ---------- Estado ---------- */
  var estado = {
    productos: [],
    porId: new Map(),
    grupo: "todos",
    busqueda: "",
    visibles: POR_PAGINA,
    cargado: false,
    ultimaCarga: 0,
    grupoBanner: null,
    vista: "lista"
  };

  /* ---------- Pedido en localStorage (con respaldo en memoria) ---------- */
  var CLAVE_PEDIDO = "lixus.tienda.pedido.v1";
  var pedido = leerPedido();

  function leerPedido() {
    var crudo = null;
    try { crudo = window.localStorage.getItem(CLAVE_PEDIDO); } catch (e) { return []; }
    if (!crudo) return [];
    try {
      var arr = JSON.parse(crudo);
      if (!Array.isArray(arr)) return [];
      return arr.filter(function (l) {
        return l && typeof l.id === "string" && Number(l.cantidad) > 0 && typeof l.nombre === "string";
      }).map(function (l) {
        return {
          id: l.id, nombre: l.nombre, precio: Number(l.precio) || 0, foto: l.foto || null,
          instalacion: !!l.instalacion, cantidad: Math.min(MAX_UNIDADES, Math.floor(Number(l.cantidad))), estado: "ok"
        };
      });
    } catch (e) { return []; }
  }
  function guardarPedido() {
    try {
      window.localStorage.setItem(CLAVE_PEDIDO, JSON.stringify(pedido.map(function (l) {
        return { id: l.id, nombre: l.nombre, precio: l.precio, foto: l.foto, instalacion: l.instalacion, cantidad: l.cantidad };
      })));
    } catch (e) { /* Sin localStorage: el pedido vive solo mientras la página esté abierta. */ }
  }
  function lineasValidas() { return pedido.filter(function (l) { return l.estado === "ok"; }); }
  function totalPedido() { return lineasValidas().reduce(function (s, l) { return s + l.cantidad * l.precio; }, 0); }
  function unidades() { return lineasValidas().reduce(function (s, l) { return s + l.cantidad; }, 0); }
  function hayCamara() { return lineasValidas().some(function (l) { return l.instalacion; }); }

  // Con el catálogo cargado, precios y nombres salen del inventario, no de lo guardado.
  function conciliarPedido() {
    if (!estado.cargado) return;
    pedido.forEach(function (l) {
      var p = estado.porId.get(l.id);
      if (!p) { l.estado = "retirado"; return; }
      l.nombre = p.nombre; l.precio = p.precio; l.foto = p.foto; l.instalacion = p.instalacion;
      l.estado = p.disponible ? "ok" : "agotado";
    });
  }

  function agregar(id) {
    var p = estado.porId.get(id);
    if (!p || !p.disponible) return;
    var l = pedido.find(function (x) { return x.id === id; });
    if (l) {
      if (l.cantidad >= MAX_UNIDADES) { mostrarNota("Para más de " + MAX_UNIDADES + " unidades, escríbenos por WhatsApp."); return; }
      l.cantidad += 1;
    } else {
      pedido.push({ id: p.id, nombre: p.nombre, precio: p.precio, foto: p.foto, instalacion: p.instalacion, cantidad: 1, estado: "ok" });
    }
    guardarPedido();
    actualizarContador();
    if ($("carrito").open) pintarPedido();
    mostrarNota("Agregado a tu pedido: " + p.nombre);
  }
  function cambiarCantidad(id, delta) {
    var l = pedido.find(function (x) { return x.id === id; });
    if (!l) return;
    l.cantidad = Math.max(1, Math.min(MAX_UNIDADES, l.cantidad + delta));
    guardarPedido();
  }
  function quitar(id) {
    pedido = pedido.filter(function (x) { return x.id !== id; });
    guardarPedido();
  }

  /* ---------- Catálogo ---------- */
  var cliente = null;
  function obtenerCliente() {
    if (cliente) return cliente;
    if (!window.supabase || !window.supabase.createClient) throw new Error("No cargó la librería de Supabase");
    cliente = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    return cliente;
  }

  function normalizar(fila) {
    var grupo = grupoDe(fila.categoria);
    return {
      id: String(fila.id),
      nombre: String(fila.nombre || "").trim(),
      precio: Number(fila.precio_venta) || 0,
      categoria: fila.categoria || "",
      grupo: grupo,
      foto: fila.imagen_url && /^https?:\/\//i.test(fila.imagen_url) ? fila.imagen_url : null,
      garantia: Number(fila.garantia_dias) || 0,
      descripcion: fila.descripcion ? String(fila.descripcion).trim() : "",
      disponible: fila.disponible === true,
      instalacion: CATEGORIAS_INSTALACION.has(sinTildes(fila.categoria).trim()),
      busqueda: sinTildes([fila.nombre, fila.categoria, grupo ? grupo.nombre : ""].join(" "))
    };
  }
  function ordenGrupo(g) { var i = GRUPOS.indexOf(g); return i < 0 ? GRUPOS.length : i; }
  // Dentro de un chip, las categorías van en el orden de config.js.
  function ordenCategoria(p) {
    if (!p.grupo) return 0;
    var i = p.grupo.orden.indexOf(sinTildes(p.categoria).trim());
    return i < 0 ? p.grupo.orden.length : i;
  }

  function cargarCatalogo(silencioso) {
    if (!silencioso) pintarEsqueletos();
    var promesa;
    try {
      promesa = obtenerCliente().rpc("catalogo_publico");
    } catch (e) {
      promesa = Promise.reject(e);
    }
    return Promise.resolve(promesa).then(function (r) {
      if (r.error) throw r.error;
      var lista = (r.data || []).map(normalizar).filter(function (p) { return p.nombre && p.precio > 0; });
      lista.sort(function (a, b) {
        return (ordenGrupo(a.grupo) - ordenGrupo(b.grupo)) ||
          (ordenCategoria(a) - ordenCategoria(b)) ||
          String(a.categoria).localeCompare(String(b.categoria), "es") ||
          a.nombre.localeCompare(b.nombre, "es");
      });
      estado.productos = lista;
      estado.porId = new Map(lista.map(function (p) { return [p.id, p]; }));
      estado.cargado = true;
      estado.ultimaCarga = Date.now();
      if (estado.grupo !== "todos" && !lista.some(function (p) { return p.grupo && p.grupo.clave === estado.grupo; })) estado.grupo = "todos";
      conciliarPedido();
      guardarPedido();
      pintarChips();
      pintarCatalogo();
      actualizarContador();
      aplicarFotoBanner();
      if ($("carrito").open) pintarPedido();
    }).catch(function (e) {
      console.warn("Catálogo no disponible:", e && e.message ? e.message : e);
      if (!silencioso || !estado.cargado) pintarError();
    });
  }

  /* ---------- Textos editables desde la app (función contenido_tienda) ----------
     Banner, aviso y horario de atención. Si un texto está vacío o la función
     no responde, la página se queda con su texto de siempre. Todo se pinta con
     textContent: nunca como HTML. El WhatsApp y las redes no vienen de aquí. */
  var contenido = {};
  function textoContenido(clave) {
    var v = contenido[clave];
    return typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : "";
  }

  function cargarContenido() {
    var promesa;
    try { promesa = obtenerCliente().rpc("contenido_tienda"); } catch (e) { return Promise.resolve(); }
    return Promise.resolve(promesa).then(function (r) {
      if (r.error) throw r.error;
      contenido = r.data && typeof r.data === "object" && !Array.isArray(r.data) ? r.data : {};
      aplicarContenido();
    }).catch(function (e) {
      console.warn("Textos de la tienda no disponibles:", e && e.message ? e.message : e);
    });
  }

  // El banner puede llevar a un chip ("Audio") o a una categoría de la app ("Parlantes").
  function grupoDelBanner(nombre) {
    var s = sinTildes(nombre).trim();
    if (!s) return null;
    for (var i = 0; i < GRUPOS.length; i++) {
      if (sinTildes(GRUPOS[i].nombre).trim() === s || GRUPOS[i].categorias.has(s)) return GRUPOS[i].clave;
    }
    return null;
  }

  function aplicarContenido() {
    var aviso = textoContenido("aviso");
    if (aviso) { $("avisoTexto").textContent = aviso; $("avisoTienda").hidden = false; }

    var horario = textoContenido("horario_whatsapp");
    if (horario) {
      document.querySelectorAll('[data-config="HORARIO"]').forEach(function (el) { el.textContent = horario; });
      document.querySelectorAll('[data-requiere="HORARIO"]').forEach(function (el) { el.hidden = false; });
    }

    var titulo = textoContenido("banner_titulo");
    if (titulo) {
      var h1 = $("tituloPortada");
      h1.textContent = titulo;
      var cursiva = textoContenido("banner_cursiva");
      if (cursiva) {
        h1.appendChild(document.createTextNode(" "));
        var em = document.createElement("em");
        em.textContent = cursiva;
        h1.appendChild(em);
      }
      var texto = textoContenido("banner_texto");
      if (texto) $("portadaTexto").textContent = texto;
      var boton = textoContenido("banner_boton");
      if (boton) $("portadaBoton").textContent = boton;
      estado.grupoBanner = grupoDelBanner(textoContenido("banner_grupo"));
    }
    aplicarFotoBanner();
  }

  // La foto solo sale si el producto está en el catálogo público y tiene foto.
  function aplicarFotoBanner() {
    var id = textoContenido("banner_producto");
    if (!textoContenido("banner_titulo") || !id || !estado.cargado) return;
    var p = estado.porId.get(id);
    if (!p || !p.foto) return;
    var img = $("portadaImagen");
    img.src = p.foto;
    img.alt = p.nombre;
    img.onerror = function () { $("portadaFoto").hidden = true; $("portada").classList.remove("con-foto"); };
    $("portadaFoto").hidden = false;
    $("portada").classList.add("con-foto");
  }

  function filtrados() {
    var terminos = sinTildes(estado.busqueda).split(/\s+/).filter(Boolean);
    return estado.productos.filter(function (p) {
      if (estado.grupo !== "todos" && (!p.grupo || p.grupo.clave !== estado.grupo)) return false;
      return terminos.every(function (t) { return p.busqueda.indexOf(t) !== -1; });
    });
  }

  /* ---------- Pintar catálogo ---------- */
  function fotoHtml(p, clases) {
    var agotado = !p.disponible ? '<span class="etiqueta etiqueta-agotado">Agotado</span>' : "";
    if (p.foto) {
      return '<div class="foto ' + (clases || "") + '">' +
        '<img src="' + esc(p.foto) + '" alt="' + esc(p.nombre) + '" loading="lazy" decoding="async" width="600" height="600">' +
        agotado + "</div>";
    }
    return '<div class="foto foto-vacia ' + (clases || "") + '">' + agotado + "</div>";
  }
  function selloHtml(dias) {
    var t = textoGarantia(dias);
    return t ? '<span class="sello">Garantía ' + esc(t) + "</span>"
             : '<span class="sello sello-neutro">Pregunta por la garantía</span>';
  }
  function accionHtml(p, enFicha) {
    if (p.disponible) {
      return enFicha
        ? '<button type="button" class="boton boton-primario" data-accion="agregar" data-id="' + esc(p.id) + '">' + ic("mas") + "Agregar al pedido</button>"
        : '<button type="button" class="boton boton-secundario" data-accion="agregar" data-id="' + esc(p.id) + '" aria-label="Agregar ' + esc(p.nombre) + ' a tu pedido">' + ic("mas") + "Agregar</button>";
    }
    var url = enlaceWhatsApp(textoAvisarme(p.nombre));
    if (!url) return "";
    return '<a class="boton boton-secundario" href="' + esc(url) + '" target="_blank" rel="noopener"' +
      (enFicha ? "" : ' aria-label="Avisarme cuando llegue ' + esc(p.nombre) + '"') + ">" +
      ic("campana") + (enFicha ? "Avisarme cuando llegue" : "Avisarme") + "</a>";
  }
  function tarjetaHtml(p) {
    return '<article class="tarjeta">' +
      '<div class="tarjeta-foto" data-accion="abrir" data-id="' + esc(p.id) + '">' + fotoHtml(p) + "</div>" +
      '<h3 class="tarjeta-nombre"><button type="button" class="tarjeta-abrir" data-accion="abrir" data-id="' + esc(p.id) + '" aria-haspopup="dialog">' + esc(p.nombre) + "</button></h3>" +
      '<div class="tarjeta-pie">' +
        '<span class="precio">' + fmtPrecio(p.precio) + "</span>" +
        selloHtml(p.garantia) +
        accionHtml(p, false) +
      "</div></article>";
  }

  function pintarEsqueletos() {
    var r = $("rejilla");
    r.setAttribute("aria-busy", "true");
    $("estadoCatalogo").textContent = "Cargando productos…";
    $("verMas").hidden = true;
    var una = '<div class="tarjeta esqueleto" aria-hidden="true"><div class="foto"></div>' +
      '<div class="barra"></div><div class="barra barra-corta"></div><div class="barra barra-boton"></div></div>';
    r.innerHTML = new Array(8).join(una) + una;
  }
  function pintarError() {
    var r = $("rejilla");
    r.setAttribute("aria-busy", "false");
    $("estadoCatalogo").textContent = "";
    $("verMas").hidden = true;
    var wa = enlaceWhatsApp("Hola, Lixus Company.");
    r.innerHTML = '<div class="rejilla-mensaje"><p>No pudimos cargar los productos. Revisa tu conexión e intenta de nuevo.</p>' +
      '<div class="acciones"><button type="button" class="boton boton-secundario" data-accion="reintentar">' + ic("recargar") + "Intentar de nuevo</button>" +
      (wa ? '<a class="boton boton-secundario" href="' + esc(wa) + '" target="_blank" rel="noopener">' + ic("mensaje") + "Escríbenos por WhatsApp</a>" : "") +
      "</div></div>";
  }

  function pintarChips() {
    var conteo = {};
    estado.productos.forEach(function (p) { if (p.grupo) conteo[p.grupo.clave] = (conteo[p.grupo.clave] || 0) + 1; });
    var chips = [{ clave: "todos", nombre: "Todos" }].concat(GRUPOS.filter(function (g) { return conteo[g.clave]; }));
    $("chips").innerHTML = chips.map(function (g) {
      return '<button type="button" class="chip" data-grupo="' + g.clave + '" aria-pressed="' + (estado.grupo === g.clave) + '">' + esc(g.nombre) + "</button>";
    }).join("");
  }

  function pintarCatalogo(enfocarDesde) {
    var r = $("rejilla");
    r.setAttribute("aria-busy", "false");
    var lista = filtrados();
    var q = estado.busqueda.trim();
    var n = lista.length;
    $("estadoCatalogo").textContent = q
      ? n + (n === 1 ? " resultado" : " resultados") + " para «" + q + "»"
      : n + (n === 1 ? " producto" : " productos");

    if (!n) {
      var wa = enlaceWhatsApp("Hola, Lixus Company.");
      r.innerHTML = '<div class="rejilla-mensaje"><p>' +
        (q ? "No encontramos productos con «" + esc(q) + "». Prueba con otra palabra o pregúntanos por WhatsApp."
           : "No hay productos en esta categoría por ahora.") + "</p>" +
        '<div class="acciones"><button type="button" class="boton boton-secundario" data-accion="ver-todo">Ver todos los productos</button>' +
        (wa ? '<a class="boton boton-secundario" href="' + esc(wa) + '" target="_blank" rel="noopener">' + ic("mensaje") + "Escríbenos por WhatsApp</a>" : "") +
        "</div></div>";
      $("verMas").hidden = true;
      return;
    }
    var visibles = lista.slice(0, estado.visibles);
    r.innerHTML = visibles.map(tarjetaHtml).join("");
    var quedan = n - visibles.length;
    var mas = $("verMas");
    mas.hidden = quedan <= 0;
    mas.textContent = "Ver más productos (" + quedan + ")";
    if (typeof enfocarDesde === "number") {
      var botones = r.querySelectorAll(".tarjeta-abrir");
      if (botones[enfocarDesde]) botones[enfocarDesde].focus();
    }
  }

  /* ---------- Ficha del producto ---------- */
  var regresoFoco = null;
  function abrirFicha(id) {
    var p = estado.porId.get(id);
    if (!p) return;
    var info =
      '<div class="ficha-info">' +
        (p.grupo ? '<p class="pequeno ficha-categoria">' + esc(p.grupo.nombre) + "</p>" : "") +
        '<h2 class="titulo" id="fichaNombre">' + esc(p.nombre) + "</h2>" +
        '<p class="precio">' + fmtPrecio(p.precio) + "</p>" +
        selloHtml(p.garantia) +
        '<p class="pequeno ficha-ayuda">' + (p.garantia > 0
          ? "La garantía va escrita en tu factura, con la fecha hasta la que vale."
          : "Escríbenos y te decimos cuánto dura la garantía de este producto.") + "</p>" +
        (p.disponible
          ? '<p class="ficha-estado ficha-estado-disponible">Disponible</p>'
          : '<p class="ficha-estado"><span class="etiqueta etiqueta-agotado">Agotado</span></p>') +
        (p.descripcion ? '<p class="ficha-descripcion">' + esc(p.descripcion) + "</p>" : "") +
        (p.instalacion ? '<p class="ficha-nota">' + ic("llave", "ic-acento") + "<span>En Bogotá te la dejamos instalada.</span></p>" : "") +
        accionHtml(p, true) +
      "</div>";
    var foto = p.foto
      ? '<div class="foto"><img src="' + esc(p.foto) + '" alt="' + esc(p.nombre) + '" loading="lazy" decoding="async" width="600" height="600"></div>'
      : '<div class="foto foto-vacia"></div>';
    $("fichaContenido").innerHTML = foto + info;
    regresoFoco = document.activeElement;
    var d = $("ficha");
    if (!d.open) d.showModal();
    d.scrollTop = 0;
    d.querySelector(".ventana-cerrar").focus();
  }

  /* ---------- Pedido (panel) ---------- */
  function actualizarContador() {
    var n = unidades();
    var c = $("contadorCarrito");
    c.textContent = String(n);
    c.hidden = n === 0;
    $("abrirCarrito").setAttribute("aria-label", "Ver tu pedido. " + n + (n === 1 ? " producto" : " productos"));
  }

  function lineaHtml(l) {
    var aviso = "";
    if (l.estado === "agotado") aviso = '<p class="linea-aviso"><span class="etiqueta etiqueta-agotado">Agotado</span>No se incluye en el total.</p>';
    if (l.estado === "retirado") aviso = '<p class="linea-aviso">Ya no está en el catálogo. No se incluye en el total.</p>';
    var foto = l.foto
      ? '<div class="foto"><img src="' + esc(l.foto) + '" alt="' + esc(l.nombre) + '" loading="lazy" decoding="async" width="128" height="128"></div>'
      : '<div class="foto foto-vacia"></div>';
    var id = esc(l.id), nom = esc(l.nombre);
    return '<li class="linea" data-id="' + id + '">' + foto + "<div>" +
      '<p class="linea-nombre">' + nom + "</p>" +
      '<p class="linea-unitario">' + fmtPrecio(l.precio) + " cada uno</p>" + aviso +
      '<div class="linea-controles">' +
        (l.estado === "ok"
          ? '<div class="cantidad" role="group" aria-label="Cantidad de ' + nom + '">' +
              '<button type="button" data-accion="restar" data-id="' + id + '" aria-label="Quitar una unidad de ' + nom + '"' + (l.cantidad <= 1 ? " disabled" : "") + ">" + ic("menos") + "</button>" +
              "<output>" + l.cantidad + "</output>" +
              '<button type="button" data-accion="sumar" data-id="' + id + '" aria-label="Agregar una unidad de ' + nom + '"' + (l.cantidad >= MAX_UNIDADES ? " disabled" : "") + ">" + ic("mas") + "</button>" +
            "</div>"
          : "<span></span>") +
        '<div class="linea-derecha">' +
          (l.estado === "ok" ? '<span class="linea-subtotal">' + fmtPrecio(l.cantidad * l.precio) + "</span>" : "") +
          '<button type="button" class="boton-icono" data-accion="quitar" data-id="' + id + '" aria-label="Quitar ' + nom + ' del pedido">' + ic("basura") + "</button>" +
        "</div>" +
      "</div></div></li>";
  }

  function pintarPedido(foco) {
    var vacio = pedido.length === 0;
    var enFormulario = estado.vista === "formulario" && !vacio && lineasValidas().length > 0;
    if (!enFormulario) estado.vista = "lista";

    $("carritoTitulo").textContent = enFormulario ? "Enviar pedido" : "Tu pedido";
    $("volverLista").hidden = !enFormulario;
    $("vistaLista").hidden = enFormulario;
    $("formPedido").hidden = !enFormulario;
    $("carritoVacio").hidden = !vacio;
    $("lineas").innerHTML = pedido.map(lineaHtml).join("");
    $("carritoPie").hidden = vacio;

    $("totalCarrito").textContent = fmtPrecio(totalPedido());
    $("continuar").hidden = enFormulario;
    $("continuar").disabled = lineasValidas().length === 0;
    $("vaciar").hidden = enFormulario;
    $("confirmarVaciar").hidden = true;
    $("enviarPedido").hidden = !enFormulario || !WHATSAPP;
    $("sinWhatsapp").hidden = !enFormulario || !!WHATSAPP;
    if (!enFormulario) $("confirmacion").hidden = true;
    if (enFormulario) actualizarFormulario();

    if (foco) {
      var el = foco.id && document.querySelector('#lineas [data-accion="' + foco.accion + '"][data-id="' + CSS.escape(foco.id) + '"]');
      if (el && !el.disabled) el.focus();
      else if (foco.accion === "restar" && foco.id) {
        var s = document.querySelector('#lineas [data-accion="sumar"][data-id="' + CSS.escape(foco.id) + '"]');
        if (s) s.focus();
      } else {
        var q = document.querySelector('#lineas [data-accion="quitar"]');
        (q || document.querySelector("#carrito [data-cerrar]")).focus();
      }
    }
  }

  function abrirPedido() {
    regresoFoco = document.activeElement;
    estado.vista = "lista";
    pintarPedido();
    var d = $("carrito");
    if (!d.open) d.showModal();
    d.querySelector("[data-cerrar]").focus();
  }

  /* ---------- Formulario del pedido ---------- */
  function valorRadio(nombre) {
    var r = document.querySelector('#formPedido input[name="' + nombre + '"]:checked');
    return r ? r.value : "";
  }
  function esBogota(ciudad) { return /\bbogota\b/.test(sinTildes(ciudad)); }

  function actualizarFormulario() {
    var entrega = valorRadio("entrega");
    var conEnvio = entrega === "Domicilio en Bogotá" || entrega === "Envío a otra ciudad";
    var contra = $("opcionContraentrega");
    contra.hidden = !conEnvio;
    if (!conEnvio) contra.querySelector("input").checked = false;

    var ciudad = $("campoCiudad").value;
    var instalar = hayCamara() && entrega !== "Envío a otra ciudad" &&
      (entrega === "Domicilio en Bogotá" || esBogota(ciudad));
    $("campoInstalacion").hidden = !instalar;
  }

  function marcarError(campo, error, malo) {
    $(error).hidden = !malo;
    if (campo) {
      if (malo) campo.setAttribute("aria-invalid", "true");
      else campo.removeAttribute("aria-invalid");
    }
    return malo;
  }

  function enviarPedido(ev) {
    ev.preventDefault();
    if (!WHATSAPP) return;
    var nombre = $("campoNombre"), ciudad = $("campoCiudad");
    var entrega = valorRadio("entrega"), pago = valorRadio("pago");
    var errores = [];
    if (marcarError(nombre, "errorNombre", !unaLinea(nombre.value))) errores.push(nombre);
    if (marcarError(ciudad, "errorCiudad", !unaLinea(ciudad.value))) errores.push(ciudad);
    if (marcarError(null, "errorEntrega", !entrega)) errores.push(document.querySelector('#formPedido input[name="entrega"]'));
    if (marcarError(null, "errorPago", !pago)) errores.push(document.querySelector('#formPedido input[name="pago"]'));
    if (errores.length) { errores[0].focus(); return; }

    var lineas = lineasValidas();
    if (!lineas.length) return;
    var ref = referencia();
    var mensaje = construirMensaje({
      ref: ref,
      lineas: lineas,
      nombre: nombre.value,
      ciudad: ciudad.value,
      entrega: entrega,
      pago: pago,
      instalacion: $("campoInstalacion").hidden ? "No aplica" : (valorRadio("instalacion") || "No"),
      nota: $("campoNota").value
    });
    var url = enlaceWhatsApp(mensaje);
    var conf = $("confirmacion");
    conf.innerHTML = "Te abrimos WhatsApp con tu pedido (ref. " + esc(ref) + "). Si no se abrió, " +
      '<a href="' + esc(url) + '" target="_blank" rel="noopener">toca aquí para enviarlo</a>.';
    conf.hidden = false;
    var w = window.open(url, "_blank");
    if (w) { try { w.opener = null; } catch (e) { /* nada */ } }
    else { window.location.href = url; }
  }

  /* ---------- Mensaje flotante ---------- */
  var temporizadorNota = 0;
  function mostrarNota(texto) {
    var n = $("notaFlotante");
    n.textContent = texto;
    n.classList.add("visible");
    clearTimeout(temporizadorNota);
    temporizadorNota = setTimeout(function () { n.classList.remove("visible"); }, 2600);
  }

  /* ---------- Datos fijos de la página ---------- */
  function aplicarConfiguracion() {
    document.querySelectorAll("[data-config]").forEach(function (el) {
      var v = dato(el.getAttribute("data-config"));
      if (v) el.textContent = v;
    });
    document.querySelectorAll("[data-requiere]").forEach(function (el) {
      if (!dato(el.getAttribute("data-requiere"))) el.hidden = true;
    });
    var saludo = enlaceWhatsApp("Hola, Lixus Company.");
    document.querySelectorAll("[data-wa]").forEach(function (a) {
      if (saludo) a.href = saludo; else a.hidden = true;
    });
    var dir = dato("DIRECCION");
    var mapa = $("enlaceMapa");
    if (dir) mapa.href = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(dir);
    else mapa.hidden = true;

    var nombres = { tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook" };
    var redes = C.REDES || {};
    $("redes").innerHTML = Object.keys(nombres).filter(function (k) {
      return redes[k] && !pendiente(redes[k].url);
    }).map(function (k) {
      return '<li><a href="' + esc(redes[k].url) + '" target="_blank" rel="noopener">' + nombres[k] +
        (pendiente(redes[k].usuario) ? "" : ' <span class="red">' + esc(redes[k].usuario) + "</span>") + "</a></li>";
    }).join("");

    // Datos estructurados (Store). Teléfono solo si no está pendiente. El horario
    // configurado es de atención por WhatsApp, no del local, así que no se publica aquí.
    var ld = {
      "@context": "https://schema.org",
      "@type": "Store",
      name: "Lixus Company",
      slogan: "Tecnología y estilo, con garantía.",
      url: location.origin + location.pathname,
      image: new URL("img/lixus-perfil.png", location.href).href,
      logo: new URL("img/lixus-perfil.png", location.href).href,
      address: { "@type": "PostalAddress", streetAddress: dir || "", addressLocality: "Bogotá", addressCountry: "CO" },
      areaServed: "CO",
      sameAs: Object.keys(redes).map(function (k) { return redes[k] && redes[k].url; }).filter(function (u) { return u && !pendiente(u); })
    };
    if (WHATSAPP) ld.telephone = "+" + WHATSAPP;
    var s = document.createElement("script");
    s.type = "application/ld+json";
    s.textContent = JSON.stringify(ld);
    document.head.appendChild(s);
  }

  /* ---------- Eventos ---------- */
  function irAlCatalogo() {
    var cat = $("catalogo");
    cat.scrollIntoView({ behavior: reducirMovimiento() ? "auto" : "smooth", block: "start" });
  }

  function iniciar() {
    aplicarConfiguracion();
    actualizarContador();

    // Buscador
    var buscar = $("buscar"), tBuscar = 0;
    buscar.addEventListener("input", function () {
      clearTimeout(tBuscar);
      tBuscar = setTimeout(function () {
        estado.busqueda = buscar.value;
        estado.visibles = POR_PAGINA;
        if (estado.cargado) pintarCatalogo();
        var top = $("catalogo").getBoundingClientRect().top;
        if (top > window.innerHeight * 0.6) irAlCatalogo();
      }, 150);
    });
    $("formBuscar").addEventListener("submit", function (e) {
      e.preventDefault();
      buscar.blur();
      irAlCatalogo();
    });

    // Chips
    $("chips").addEventListener("click", function (e) {
      var b = e.target.closest(".chip");
      if (!b) return;
      estado.grupo = b.getAttribute("data-grupo");
      estado.visibles = POR_PAGINA;
      document.querySelectorAll(".chip").forEach(function (c) { c.setAttribute("aria-pressed", String(c === b)); });
      pintarCatalogo();
    });

    // Rejilla (delegación)
    var rejilla = $("rejilla");
    rejilla.addEventListener("click", function (e) {
      var el = e.target.closest("[data-accion]");
      if (!el) return;
      var accion = el.getAttribute("data-accion"), id = el.getAttribute("data-id");
      if (accion === "abrir") abrirFicha(id);
      else if (accion === "agregar") agregar(id);
      else if (accion === "reintentar") cargarCatalogo(false);
      else if (accion === "ver-todo") {
        estado.grupo = "todos"; estado.busqueda = ""; buscar.value = ""; estado.visibles = POR_PAGINA;
        pintarChips(); pintarCatalogo();
      }
    });
    // Foto que no carga: se cambia por el fondo con el león.
    document.addEventListener("error", function (e) {
      var img = e.target;
      if (img && img.tagName === "IMG" && img.parentElement && img.parentElement.classList.contains("foto")) {
        img.parentElement.classList.add("foto-vacia");
        img.remove();
      }
    }, true);

    $("verMas").addEventListener("click", function () {
      var desde = estado.visibles;
      estado.visibles += POR_PAGINA;
      pintarCatalogo(desde);
    });

    // Ficha
    var ficha = $("ficha");
    ficha.addEventListener("click", function (e) {
      if (e.target === ficha) { ficha.close(); return; }
      var el = e.target.closest("[data-accion='agregar']");
      if (el) { agregar(el.getAttribute("data-id")); ficha.close(); }
    });

    // Pedido
    var carrito = $("carrito");
    $("abrirCarrito").addEventListener("click", abrirPedido);
    carrito.addEventListener("click", function (e) {
      if (e.target === carrito) { carrito.close(); return; }
      var el = e.target.closest("[data-accion]");
      if (!el || el.disabled) return;
      var accion = el.getAttribute("data-accion"), id = el.getAttribute("data-id");
      if (accion === "sumar") cambiarCantidad(id, 1);
      else if (accion === "restar") cambiarCantidad(id, -1);
      else if (accion === "quitar") quitar(id);
      else return;
      actualizarContador();
      pintarPedido({ accion: accion, id: accion === "quitar" ? null : id });
    });
    $("continuar").addEventListener("click", function () {
      estado.vista = "formulario";
      pintarPedido();
      $("campoNombre").focus();
    });
    $("volverLista").addEventListener("click", function () {
      estado.vista = "lista";
      pintarPedido();
      $("continuar").focus();
    });
    $("vaciar").addEventListener("click", function () {
      $("confirmarVaciar").hidden = false;
      $("vaciarNo").focus();
    });
    $("vaciarNo").addEventListener("click", function () {
      $("confirmarVaciar").hidden = true;
      $("vaciar").focus();
    });
    $("vaciarSi").addEventListener("click", function () {
      pedido = [];
      guardarPedido();
      actualizarContador();
      pintarPedido();
      carrito.querySelector("[data-cerrar]").focus();
    });
    var form = $("formPedido");
    form.addEventListener("change", actualizarFormulario);
    $("campoCiudad").addEventListener("input", actualizarFormulario);
    form.querySelectorAll('input[name="entrega"]').forEach(function (r) {
      r.addEventListener("change", function () {
        if (r.checked && r.value === "Domicilio en Bogotá" && !$("campoCiudad").value.trim()) $("campoCiudad").value = "Bogotá";
        actualizarFormulario();
      });
    });
    form.addEventListener("submit", enviarPedido);
    document.querySelectorAll("[data-ir-catalogo]").forEach(function (b) {
      b.addEventListener("click", function () { carrito.close(); irAlCatalogo(); $("catalogo").focus({ preventScroll: true }); });
    });

    // Cerrar ventanas
    document.querySelectorAll("dialog [data-cerrar]").forEach(function (b) {
      b.addEventListener("click", function () { b.closest("dialog").close(); });
    });
    [ficha, carrito].forEach(function (d) {
      d.addEventListener("close", function () {
        if (regresoFoco && document.contains(regresoFoco) && regresoFoco.focus) regresoFoco.focus();
        regresoFoco = null;
      });
    });

    // Otra pestaña cambió el pedido
    window.addEventListener("storage", function (e) {
      if (e.key !== CLAVE_PEDIDO) return;
      pedido = leerPedido();
      conciliarPedido();
      actualizarContador();
      if (carrito.open) pintarPedido();
    });

    // Catálogo en vivo: al volver a la pestaña después de 5 minutos, se actualiza.
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible" && estado.cargado && Date.now() - estado.ultimaCarga > 5 * 60 * 1000) {
        cargarCatalogo(true);
      }
    });

    // Botón del banner: si lleva a una categoría con productos, deja ese chip elegido.
    $("portadaBoton").addEventListener("click", function () {
      var g = estado.grupoBanner;
      if (!g || !estado.productos.some(function (p) { return p.grupo && p.grupo.clave === g; })) return;
      estado.grupo = g;
      estado.busqueda = ""; buscar.value = "";
      estado.visibles = POR_PAGINA;
      pintarChips();
      pintarCatalogo();
    });

    cargarCatalogo(false);
    cargarContenido();
  }

  // Para las pruebas automáticas.
  window.LixusTienda = {
    construirMensaje: construirMensaje, fmtPrecio: fmtPrecio, textoGarantia: textoGarantia,
    sinTildes: sinTildes, referencia: referencia, textoAvisarme: textoAvisarme
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar);
  else iniciar();
})();
