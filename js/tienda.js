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
      icono: g.icono || "paquete",
      slug: sinTildes(g.nombre).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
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
    orden: "recomendados",
    soloDisponibles: false,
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
    if (!p || !p.disponible || p.tallas) return;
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
      talla: fila.talla ? String(fila.talla).trim() : "",
      grupoTallas: fila.grupo ? String(fila.grupo) : "",
      instalacion: CATEGORIAS_INSTALACION.has(sinTildes(fila.categoria).trim()),
      busqueda: sinTildes([fila.nombre, fila.categoria, grupo ? grupo.nombre : "", fila.descripcion || ""].join(" "))
    };
  }
  /* ---------- Tallas ----------
     Cada talla llega como un producto aparte ("Camisa X · Talla M") con el
     mismo "grupo". Aquí se juntan en una sola tarjeta; al pedido entra la
     talla escogida, con su propio id. */
  var ORDEN_TALLAS = ["XS", "S", "M", "L", "XL", "XXL", "2XL", "3XL", "4XL"];
  function pesoTalla(t) {
    var i = ORDEN_TALLAS.indexOf(String(t).toUpperCase());
    return i >= 0 ? i : 100 + (parseFloat(t) || 0);
  }
  function juntarTallas(lista) {
    var grupos = new Map(), salida = [];
    lista.forEach(function (p) {
      if (!p.talla || !p.grupoTallas) { salida.push(p); return; }
      var g = grupos.get(p.grupoTallas);
      if (!g) {
        var sufijo = " · Talla " + p.talla;
        g = Object.assign({}, p, {
          id: p.grupoTallas, talla: "", tallas: [],
          nombre: p.nombre.slice(-sufijo.length) === sufijo ? p.nombre.slice(0, -sufijo.length) : p.nombre
        });
        grupos.set(p.grupoTallas, g);
        salida.push(g);
      }
      p.padre = g.id;
      g.tallas.push(p);
      g.disponible = g.disponible || p.disponible;
      g.precio = Math.min(g.precio, p.precio);
      g.foto = g.foto || p.foto;
      g.busqueda += " " + p.busqueda;
    });
    grupos.forEach(function (g) {
      g.tallas.sort(function (a, b) { return pesoTalla(a.talla) - pesoTalla(b.talla) || a.talla.localeCompare(b.talla, "es"); });
      g.desde = g.tallas.some(function (t) { return t.precio !== g.precio; });
    });
    return salida;
  }
  function precioHtml(p) { return (p.desde ? "Desde " : "") + fmtPrecio(p.precio); }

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
      var filas = (r.data || []).map(normalizar).filter(function (p) { return p.nombre && p.precio > 0; });
      var lista = juntarTallas(filas);
      lista.sort(function (a, b) {
        return (ordenGrupo(a.grupo) - ordenGrupo(b.grupo)) ||
          (ordenCategoria(a) - ordenCategoria(b)) ||
          String(a.categoria).localeCompare(String(b.categoria), "es") ||
          a.nombre.localeCompare(b.nombre, "es");
      });
      estado.productos = lista;
      // Por id se encuentran la tarjeta (camisa) y cada talla.
      estado.porId = new Map(filas.concat(lista).map(function (p) { return [p.id, p]; }));
      var primera = !estado.cargado;
      estado.cargado = true;
      estado.ultimaCarga = Date.now();
      if (primera) aplicarHash(leerHash());
      if (estado.grupo !== "todos" && !lista.some(function (p) { return p.grupo && p.grupo.clave === estado.grupo; })) estado.grupo = "todos";
      conciliarPedido();
      guardarPedido();
      pintarChips();
      pintarCuadros();
      pintarCatalogo();
      actualizarContador();
      aplicarFotoBanner();
      if (primera) {
        var h = leerHash();
        if (h.p && estado.porId.has(h.p)) abrirFicha(h.p, true);
        else if (h.c || h.q) irAlCatalogo();
      }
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

  /* ---------- Búsqueda ----------
     Sin tildes ni mayúsculas, con plurales y con las palabras que usa la
     gente en el local ("bafle", "reloj inteligente", "micro sd"). */
  var FRASES = [
    [/\brelo(j|jes) inteligentes?\b/g, "smartwatch"],
    [/\bsmart ?watch(es)?\b/g, "smartwatch"],
    [/\bmicro ?sd\b/g, "memoria"],
    [/\bpower ?banks?\b/g, "powerbank"],
    [/\btipo c\b/g, "tipoc"]
  ];
  var SINONIMOS = {
    bafle: ["parlant", "bafle", "cabina", "corneta"],
    cabina: ["parlant", "bafle", "cabina", "corneta"],
    corneta: ["parlant", "bafle", "cabina", "corneta"],
    parlant: ["parlant", "bafle", "cabina", "corneta"],
    parlante: ["parlant", "bafle", "cabina", "corneta"],
    audifono: ["audifono", "auricular", "airpod", "earbud", "diadema"],
    auricular: ["audifono", "auricular", "airpod", "earbud", "diadema"],
    inalambrico: ["inalambric", "bluetooth", "wireless", "tws"],
    inalambrica: ["inalambric", "bluetooth", "wireless", "tws"],
    bluetooth: ["bluetooth", "inalambric", "tws"],
    smartwatch: ["smartwatch", "smart watch", "reloj inteligente"],
    memoria: ["memoria", "micro sd", "microsd"],
    powerbank: ["power bank", "powerbank", "bateria portatil"],
    bateria: ["bateria", "power bank", "powerbank", "pila"],
    tipoc: ["tipo c", "type c", "usb c", "usb-c"],
    afeitadora: ["afeit", "barber", "patillera"],
    secadora: ["secador"],
    juguete: ["juguet"],
    vigilancia: ["camara", "vigilancia", "seguridad"]
  };
  var VACIAS = new Set(["de", "del", "la", "las", "el", "los", "para", "con", "y", "o", "un", "una", "en", "por", "a"]);

  // Cada palabra buscada se vuelve una lista de alternativas: basta con que una aparezca.
  function terminosDe(texto) {
    var s = sinTildes(texto).replace(/[^a-z0-9ñ ]+/g, " ");
    FRASES.forEach(function (f) { s = s.replace(f[0], f[1]); });
    return s.split(/\s+/).filter(function (t) { return t && !VACIAS.has(t); }).map(function (t) {
      var base = t.length > 4 ? t.replace(/(es|s)$/, "") : t;
      if (base.length < 3) base = t;
      return SINONIMOS[t] || SINONIMOS[base] || [base];
    });
  }
  function coincide(p, alternativas) {
    return alternativas.some(function (a) { return p.busqueda.indexOf(a) !== -1; });
  }

  // Sin filtros, el catálogo se muestra por filas, una por categoría.
  function modoFilas() {
    return estado.grupo === "todos" && !estado.busqueda.trim() && estado.orden === "recomendados" && !estado.soloDisponibles;
  }

  // Devuelve la lista y si fue "parecida" (ninguno tenía todas las palabras).
  function filtrados() {
    var terminos = terminosDe(estado.busqueda);
    var base = estado.productos.filter(function (p) {
      if (estado.grupo !== "todos" && (!p.grupo || p.grupo.clave !== estado.grupo)) return false;
      if (estado.soloDisponibles && !p.disponible) return false;
      return true;
    });
    var lista = base.filter(function (p) { return terminos.every(function (t) { return coincide(p, t); }); });
    var parecidos = false;
    if (!lista.length && terminos.length > 1) {
      // Con varias palabras y nada exacto, se muestran los que tienen alguna.
      lista = base.map(function (p) {
        return { p: p, n: terminos.filter(function (t) { return coincide(p, t); }).length };
      }).filter(function (x) { return x.n > 0; })
        .sort(function (a, b) { return b.n - a.n; })
        .map(function (x) { return x.p; });
      parecidos = lista.length > 0;
    }
    lista = ordenar(lista);
    lista.parecidos = parecidos;
    return lista;
  }
  // Los agotados van al final; el resto según el orden elegido.
  function ordenar(lista) {
    var pos = new Map(lista.map(function (p, i) { return [p, i]; }));
    return lista.slice().sort(function (a, b) {
      if (a.disponible !== b.disponible) return a.disponible ? -1 : 1;
      if (estado.orden === "menor") return a.precio - b.precio || pos.get(a) - pos.get(b);
      if (estado.orden === "mayor") return b.precio - a.precio || pos.get(a) - pos.get(b);
      return pos.get(a) - pos.get(b);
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
             : '<span class="sello-neutro">Pregunta por la garantía</span>';
  }
  function accionHtml(p, enFicha) {
    if (p.tallas && p.disponible) {
      return enFicha
        ? '<button type="button" class="boton boton-primario" data-accion="agregar-talla">' + ic("mas") + "Agregar al pedido</button>"
        : '<button type="button" class="boton boton-secundario" data-accion="abrir" data-id="' + esc(p.id) + '" aria-haspopup="dialog" aria-label="Elegir talla de ' + esc(p.nombre) + '">Elegir talla</button>';
    }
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
        '<span class="precio">' + precioHtml(p) + "</span>" +
        selloHtml(p.garantia) +
        accionHtml(p, false) +
      "</div></article>";
  }

  function pintarEsqueletos() {
    var r = $("rejilla");
    r.className = "rejilla";
    r.setAttribute("aria-busy", "true");
    $("estadoCatalogo").textContent = "Cargando productos…";
    $("verMas").hidden = true;
    var una = '<div class="tarjeta esqueleto" aria-hidden="true"><div class="foto"></div>' +
      '<div class="barra"></div><div class="barra barra-corta"></div><div class="barra barra-boton"></div></div>';
    r.innerHTML = new Array(8).join(una) + una;
  }
  function pintarError() {
    var r = $("rejilla");
    r.className = "rejilla";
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

  var POR_FILA = 8;
  function slug(texto) { return sinTildes(texto).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }

  function filasHtml() {
    var porGrupo = new Map();
    estado.productos.forEach(function (p) {
      var g = p.grupo || { clave: "otros", nombre: "Otros" };
      if (!porGrupo.has(g)) porGrupo.set(g, []);
      porGrupo.get(g).push(p);
    });
    var html = "";
    porGrupo.forEach(function (lista, g) {
      var orden = ordenar(lista);
      var id = "fila-" + g.clave;
      html += '<section class="fila" aria-labelledby="' + id + '">' +
        '<div class="fila-cabecera"><h3 class="fila-titulo" id="' + id + '">' + esc(g.nombre) + "</h3>" +
        (lista.length > 1 || orden.length > POR_FILA
          ? '<button type="button" class="ver-todo" data-accion="ver-grupo" data-grupo="' + esc(g.clave) + '" aria-label="Ver todo en ' + esc(g.nombre) + ", " + lista.length + ' productos">Ver todo (' + lista.length + ")" + ic("derecha", "ic-20") + "</button>"
          : "") +
        "</div>" +
        '<div class="fila-lista">' + orden.slice(0, POR_FILA).map(tarjetaHtml).join("") + "</div></section>";
    });
    return html;
  }

  function sinResultadosHtml(q) {
    var wa = enlaceWhatsApp(q ? "Hola, Lixus Company. ¿Tienen " + unaLinea(q).replace(/[?¿.]+$/, "") + "?" : "Hola, Lixus Company.");
    var sugeridos = GRUPOS.filter(function (g) {
      return estado.productos.some(function (p) { return p.grupo === g; });
    }).slice(0, 6);
    return '<div class="rejilla-mensaje">' +
      "<p>" + (q ? "No encontramos «" + esc(q) + "» en el catálogo. A veces lo tenemos en el local: pregúntanos por WhatsApp."
                 : estado.soloDisponibles ? "No hay productos disponibles con estos filtros." : "No hay productos en esta categoría por ahora.") + "</p>" +
      (q ? '<div class="sugeridos"><p class="pequeno texto-suave">Mira por categoría:</p><div class="sugeridos-lista">' +
        sugeridos.map(function (g) {
          return '<button type="button" class="chip" data-accion="ver-grupo" data-grupo="' + esc(g.clave) + '">' + esc(g.nombre) + "</button>";
        }).join("") + "</div></div>" : "") +
      '<div class="acciones">' +
        (wa ? '<a class="boton boton-secundario" href="' + esc(wa) + '" target="_blank" rel="noopener">' + ic("mensaje") + "Pregúntanos por WhatsApp</a>" : "") +
        '<button type="button" class="boton boton-secundario" data-accion="ver-todo">Ver todos los productos</button>' +
      "</div></div>";
  }

  function pintarCatalogo(enfocarDesde) {
    var r = $("rejilla");
    r.setAttribute("aria-busy", "false");
    var mas = $("verMas");
    if (modoFilas()) {
      r.className = "filas";
      r.innerHTML = filasHtml();
      var n0 = estado.productos.length;
      $("estadoCatalogo").textContent = n0 + (n0 === 1 ? " producto" : " productos");
      mas.hidden = true;
      return;
    }
    r.className = "rejilla";
    var lista = filtrados();
    var q = estado.busqueda.trim();
    var n = lista.length;
    $("estadoCatalogo").textContent = q
      ? (lista.parecidos
          ? "Nada exacto para «" + q + "». Estos se parecen (" + n + ")"
          : n + (n === 1 ? " resultado" : " resultados") + " para «" + q + "»")
      : n + (n === 1 ? " producto" : " productos");

    if (!n) {
      r.innerHTML = sinResultadosHtml(q);
      mas.hidden = true;
      return;
    }
    var visibles = lista.slice(0, estado.visibles);
    r.innerHTML = visibles.map(tarjetaHtml).join("");
    var quedan = n - visibles.length;
    mas.hidden = quedan <= 0;
    mas.textContent = "Ver más productos (" + quedan + ")";
    if (typeof enfocarDesde === "number") {
      var botones = r.querySelectorAll(".tarjeta-abrir");
      if (botones[enfocarDesde]) botones[enfocarDesde].focus();
    }
  }

  /* ---------- Ficha del producto ---------- */
  function tallasHtml(p) {
    if (!p.tallas || !p.disponible) return "";
    return '<fieldset class="tallas"><legend>Talla</legend><div class="tallas-lista">' + p.tallas.map(function (t) {
      return '<label class="talla' + (t.disponible ? "" : " talla-agotada") + '"><input type="radio" name="talla" value="' + esc(t.id) + '"' +
        (t.disponible ? "" : " disabled") + "><span>" + esc(t.talla) + (t.disponible ? "" : '<span class="visualmente-oculto"> agotada</span>') + "</span></label>";
    }).join("") + '</div><p class="tallas-error" id="tallasError" role="alert" hidden>Elige tu talla.</p></fieldset>';
  }
  var regresoFoco = null;
  function abrirFicha(id, desdeHistorial) {
    var p = estado.porId.get(id);
    if (p && p.padre) { id = p.padre; p = estado.porId.get(id); }
    if (!p) return;
    if (!desdeHistorial) {
      try { history.pushState({ ficha: id }, "", urlCon({ p: id })); } catch (e) { /* sin historial */ }
    }
    cerrarSugerencias();
    var info =
      '<div class="ficha-info">' +
        (p.grupo ? '<p class="pequeno ficha-categoria">' + esc(p.grupo.nombre) + "</p>" : "") +
        '<h2 class="titulo" id="fichaNombre">' + esc(p.nombre) + "</h2>" +
        '<p class="precio" id="fichaPrecio">' + precioHtml(p) + "</p>" +
        selloHtml(p.garantia) +
        '<p class="pequeno ficha-ayuda">' + (p.garantia > 0
          ? "La garantía va escrita en tu factura, con la fecha hasta la que vale."
          : "Escríbenos y te decimos cuánto dura la garantía de este producto.") + "</p>" +
        (p.disponible
          ? '<p class="ficha-estado ficha-estado-disponible">Disponible</p>'
          : '<p class="ficha-estado"><span class="etiqueta etiqueta-agotado">Agotado</span></p>') +
        (p.descripcion ? '<p class="ficha-descripcion">' + esc(p.descripcion) + "</p>" : "") +
        (p.instalacion ? '<p class="ficha-nota">' + ic("llave", "ic-acento") + "<span>En Bogotá te la dejamos instalada.</span></p>" : "") +
        tallasHtml(p) +
        accionHtml(p, true) +
        '<button type="button" class="boton boton-fantasma boton-compartir" data-accion="compartir" data-id="' + esc(p.id) + '">' + ic("compartir") + "Compartir este producto</button>" +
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
    var barra = $("barraPedido");
    barra.hidden = n === 0;
    document.body.classList.toggle("con-barra", n > 0);
    $("barraPedidoResumen").textContent = n + (n === 1 ? " producto · " : " productos · ") + fmtPrecio(totalPedido());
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

  /* ---------- Cuadros "Compra por categoría" ---------- */
  function pintarCuadros() {
    var conteo = {};
    estado.productos.forEach(function (p) { if (p.grupo) conteo[p.grupo.clave] = (conteo[p.grupo.clave] || 0) + 1; });
    var grupos = GRUPOS.filter(function (g) { return conteo[g.clave]; });
    $("cuadros").innerHTML = grupos.map(function (g) {
      var n = conteo[g.clave];
      return '<li><button type="button" class="cuadro" data-grupo="' + esc(g.clave) + '">' +
        '<span class="cuadro-icono">' + ic(g.icono) + "</span>" +
        '<span class="cuadro-texto"><span class="cuadro-nombre">' + esc(g.nombre) + "</span>" +
        '<span class="cuadro-conteo">' + n + (n === 1 ? " producto" : " productos") + "</span></span>" +
        ic("derecha", "ic-20 cuadro-flecha") + "</button></li>";
    }).join("");
    $("categorias").hidden = grupos.length < 2;
  }

  /* ---------- Enlaces para compartir ----------
     #c=audio (categoría), #q=parlante (búsqueda), #p=<id> (ficha). */
  function leerHash() {
    var h = location.hash.replace(/^#/, "");
    if (h.indexOf("=") === -1) return {};
    var out = {};
    try { new URLSearchParams(h).forEach(function (v, k) { out[k] = v; }); } catch (e) { return {}; }
    return out;
  }
  function urlCon(params) {
    var sp = new URLSearchParams();
    Object.keys(params).forEach(function (k) { if (params[k]) sp.set(k, params[k]); });
    var s = sp.toString();
    return location.pathname + location.search + (s ? "#" + s : "");
  }
  function urlFiltros() {
    var g = GRUPOS.find(function (x) { return x.clave === estado.grupo; });
    return urlCon({ c: g ? g.slug : "", q: estado.busqueda.trim().slice(0, 60) });
  }
  function actualizarUrl() {
    if (history.state && history.state.ficha) return;
    var actual = location.pathname + location.search + location.hash;
    var nueva = urlFiltros();
    // Un enlace normal (#catalogo, #preguntas) se respeta si no hay filtros.
    if (nueva === location.pathname + location.search && location.hash && location.hash.indexOf("=") === -1) return;
    if (nueva !== actual) { try { history.replaceState(null, "", nueva); } catch (e) { /* nada */ } }
  }
  function aplicarHash(h) {
    if (h.c) {
      var g = GRUPOS.find(function (x) { return x.slug === h.c; });
      if (g && estado.productos.some(function (p) { return p.grupo === g; })) estado.grupo = g.clave;
    }
    if (h.q) { estado.busqueda = h.q.slice(0, 60); $("buscar").value = estado.busqueda; }
  }

  function elegirGrupo(clave, desplazar) {
    estado.grupo = clave;
    estado.busqueda = ""; $("buscar").value = "";
    estado.visibles = POR_PAGINA;
    pintarChips();
    pintarCatalogo();
    actualizarUrl();
    if (desplazar) {
      irAlCatalogo();
      var chip = document.querySelector('.chip[data-grupo="' + clave + '"]');
      if (chip) chip.focus({ preventScroll: true });
    }
  }

  function compartir(id) {
    var p = estado.porId.get(id);
    if (!p) return;
    var url = location.origin + urlCon({ p: id });
    var datos = { title: p.nombre + " · Lixus Company", text: p.nombre + " · " + fmtPrecio(p.precio), url: url };
    if (navigator.share) { navigator.share(datos).catch(function () { /* cancelado */ }); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { mostrarNota("Copiamos el enlace del producto."); },
        function () { mostrarNota(url); });
      return;
    }
    mostrarNota(url);
  }

  /* ---------- Sugerencias del buscador (combobox) ---------- */
  var sugerencias = [], sugerenciaActiva = -1;
  function cerrarSugerencias() {
    var lista = $("sugerencias");
    if (!lista) return;
    lista.hidden = true;
    lista.innerHTML = "";
    sugerencias = []; sugerenciaActiva = -1;
    $("buscar").setAttribute("aria-expanded", "false");
    $("buscar").removeAttribute("aria-activedescendant");
  }
  function pintarSugerencias() {
    var q = $("buscar").value.trim();
    if (!estado.cargado || q.length < 2) { cerrarSugerencias(); return; }
    var terminos = terminosDe(q);
    var s = sinTildes(q);
    var grupos = GRUPOS.filter(function (g) {
      return estado.productos.some(function (p) { return p.grupo === g; }) &&
        (sinTildes(g.nombre).indexOf(s) !== -1 || estado.productos.some(function (p) {
          return p.grupo === g && sinTildes(p.categoria).indexOf(s) !== -1;
        }));
    }).slice(0, 2).map(function (g) { return { tipo: "grupo", g: g }; });
    var productos = ordenar(estado.productos.filter(function (p) {
      return terminos.length && terminos.every(function (t) { return coincide(p, t); });
    })).slice(0, 6 - grupos.length).map(function (p) { return { tipo: "producto", p: p }; });
    sugerencias = grupos.concat(productos);
    sugerenciaActiva = -1;
    var lista = $("sugerencias");
    if (!sugerencias.length) { cerrarSugerencias(); return; }
    lista.innerHTML = sugerencias.map(function (x, i) {
      var id = "sug-" + i;
      if (x.tipo === "grupo") {
        return '<li role="option" id="' + id + '" class="sugerencia" data-i="' + i + '" aria-selected="false">' +
          ic(x.g.icono, "ic-20") + '<span class="sugerencia-nombre">Ver ' + esc(x.g.nombre) + '</span><span class="sugerencia-dato">Categoría</span></li>';
      }
      return '<li role="option" id="' + id + '" class="sugerencia" data-i="' + i + '" aria-selected="false">' +
        ic("buscar", "ic-20") + '<span class="sugerencia-nombre">' + esc(x.p.nombre) + "</span>" +
        '<span class="sugerencia-dato">' + (x.p.disponible ? precioHtml(x.p) : "Agotado") + "</span></li>";
    }).join("");
    lista.hidden = false;
    $("buscar").setAttribute("aria-expanded", "true");
  }
  function marcarSugerencia(i) {
    sugerenciaActiva = i;
    var items = document.querySelectorAll("#sugerencias .sugerencia");
    items.forEach(function (el, j) { el.setAttribute("aria-selected", String(j === i)); });
    if (i >= 0 && items[i]) {
      $("buscar").setAttribute("aria-activedescendant", items[i].id);
      items[i].scrollIntoView({ block: "nearest" });
    } else $("buscar").removeAttribute("aria-activedescendant");
  }
  function elegirSugerencia(i) {
    var x = sugerencias[i];
    if (!x) return;
    cerrarSugerencias();
    if (x.tipo === "grupo") elegirGrupo(x.g.clave, true);
    else abrirFicha(x.p.id);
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
        if (estado.cargado) { pintarCatalogo(); pintarSugerencias(); }
        actualizarUrl();
      }, 150);
    });
    buscar.addEventListener("keydown", function (e) {
      var abierta = !$("sugerencias").hidden;
      if (e.key === "ArrowDown" && abierta) { e.preventDefault(); marcarSugerencia(Math.min(sugerencias.length - 1, sugerenciaActiva + 1)); }
      else if (e.key === "ArrowUp" && abierta) { e.preventDefault(); marcarSugerencia(Math.max(-1, sugerenciaActiva - 1)); }
      else if (e.key === "Escape" && abierta) { e.preventDefault(); cerrarSugerencias(); }
      else if (e.key === "Enter" && abierta && sugerenciaActiva >= 0) { e.preventDefault(); elegirSugerencia(sugerenciaActiva); }
    });
    buscar.addEventListener("blur", function () { setTimeout(cerrarSugerencias, 150); });
    buscar.addEventListener("focus", function () { if (buscar.value.trim().length >= 2) pintarSugerencias(); });
    $("sugerencias").addEventListener("mousedown", function (e) { e.preventDefault(); });
    $("sugerencias").addEventListener("click", function (e) {
      var li = e.target.closest(".sugerencia");
      if (li) elegirSugerencia(Number(li.getAttribute("data-i")));
    });
    $("formBuscar").addEventListener("submit", function (e) {
      e.preventDefault();
      clearTimeout(tBuscar);
      estado.busqueda = buscar.value;
      estado.visibles = POR_PAGINA;
      if (estado.cargado) pintarCatalogo();
      actualizarUrl();
      cerrarSugerencias();
      buscar.blur();
      irAlCatalogo();
    });

    // Cuadros, orden y disponibles
    $("cuadros").addEventListener("click", function (e) {
      var b = e.target.closest(".cuadro");
      if (b) elegirGrupo(b.getAttribute("data-grupo"), true);
    });
    $("orden").addEventListener("change", function (e) {
      estado.orden = e.target.value; estado.visibles = POR_PAGINA; pintarCatalogo();
    });
    $("soloDisponibles").addEventListener("change", function (e) {
      estado.soloDisponibles = e.target.checked; estado.visibles = POR_PAGINA; pintarCatalogo();
    });
    $("barraPedidoBoton").addEventListener("click", abrirPedido);

    // Chips
    $("chips").addEventListener("click", function (e) {
      var b = e.target.closest(".chip");
      if (!b) return;
      estado.grupo = b.getAttribute("data-grupo");
      estado.visibles = POR_PAGINA;
      document.querySelectorAll("#chips .chip").forEach(function (c) { c.setAttribute("aria-pressed", String(c === b)); });
      pintarCatalogo();
      actualizarUrl();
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
      else if (accion === "ver-grupo") elegirGrupo(el.getAttribute("data-grupo"), true);
      else if (accion === "ver-todo") {
        estado.soloDisponibles = false; $("soloDisponibles").checked = false;
        elegirGrupo("todos", true);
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
      if (el) { agregar(el.getAttribute("data-id")); ficha.close(); return; }
      if (e.target.closest("[data-accion='agregar-talla']")) {
        var elegida = ficha.querySelector('input[name="talla"]:checked');
        if (!elegida) {
          $("tallasError").hidden = false;
          var primera = ficha.querySelector('input[name="talla"]:not([disabled])');
          if (primera) primera.focus();
          return;
        }
        agregar(elegida.value); ficha.close(); return;
      }
      var c = e.target.closest("[data-accion='compartir']");
      if (c) compartir(c.getAttribute("data-id"));
    });

    ficha.addEventListener("change", function (e) {
      if (e.target.name !== "talla") return;
      $("tallasError").hidden = true;
      var t = estado.porId.get(e.target.value);
      if (t) $("fichaPrecio").textContent = fmtPrecio(t.precio);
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
    // Botón "atrás" del celular: cierra la ficha en vez de salir de la tienda.
    var cierrePorHistorial = false;
    window.addEventListener("popstate", function (e) {
      var st = e.state;
      if (ficha.open && !(st && st.ficha)) { cierrePorHistorial = true; ficha.close(); return; }
      if (st && st.ficha) { abrirFicha(st.ficha, true); return; }
      var h = leerHash();
      if (h.p && estado.porId.has(h.p)) abrirFicha(h.p, true);
    });
    ficha.addEventListener("close", function () {
      if (cierrePorHistorial) { cierrePorHistorial = false; return; }
      if (history.state && history.state.ficha) { try { history.back(); } catch (e) { /* nada */ } }
      else if (leerHash().p) { try { history.replaceState(null, "", urlFiltros()); } catch (e) { /* nada */ } }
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
      elegirGrupo(g, false);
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
