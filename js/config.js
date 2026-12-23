/* ============================================================
   Lixus Company · Tienda web · Configuración
   Todo lo que cambia el negocio está aquí, en un solo lugar.

   - Si un dato todavía no se tiene, escribe "PENDIENTE":
     la página lo esconde en lugar de mostrar texto falso.
   - La clave de Supabase es la pública (la misma que ya usa
     la app de inventario). La tienda solo llama a la función
     catalogo_publico(), que nunca devuelve datos internos.
   ============================================================ */
window.LIXUS = {
  SUPABASE_URL: "https://uiksakereonrtmhdvwyy.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_ZJf_FSKX0LQJErBV5ZnRvQ_a3a7LPgD",

  // Número de WhatsApp: indicativo 57 + número, sin "+" ni espacios.
  WHATSAPP_NUMERO: "573012521698",

  DIRECCION: "Centro Comercial Roncador y Quitasueño, local 103 (San Andresito de la 38), Bogotá",

  // Horario de atención por WhatsApp (no es el horario del local).
  HORARIO: "de 9 a. m. a 7 p. m.",

  REDES: {
    tiktok:    { usuario: "@lixuscompany",   url: "https://www.tiktok.com/@lixuscompany" },
    instagram: { usuario: "@lixuscompany21", url: "https://www.instagram.com/lixuscompany21/" },
    facebook:  { usuario: "Lixus Company",   url: "https://www.facebook.com/share/1D63kqAMn5/" }
  },

  /* Categorías de la app que se instalan en Bogotá (solo cámaras de seguridad).
     A estos productos la ficha les dice "En Bogotá te la dejamos instalada"
     y el pedido pregunta por la instalación. */
  INSTALACION_CATEGORIAS: ["Cámaras de seguridad"],

  // Productos por tanda antes del botón "Ver más".
  POR_PAGINA: 24,

  /* Chips y cuadros de categoría. "icono" es el nombre de un ícono del
     sprite de index.html (sin "i-"). Cada chip agrupa una o varias categorías
     de la app de inventario (se comparan sin tildes ni mayúsculas).
     Una categoría nueva que no esté en ninguna lista cae en
     "Más accesorios" hasta que la agregues aquí. */
  GRUPOS: [
    { nombre: "Cámaras", icono: "camara",
      categorias: ["Cámaras de seguridad", "Cámaras"] },
    { nombre: "Audio", icono: "audifonos",
      categorias: ["Audífonos", "Audífonos de cable", "Parlantes", "Micrófonos"] },
    { nombre: "Accesorios para celular", icono: "celular",
      categorias: ["Cables de carga", "Cargadores de carro", "Cargadores de celulares", "Power Bank", "Trípodes", "GPS"] },
    { nombre: "Relojes y smartwatch", icono: "reloj-pulso",
      categorias: ["Relojería", "Smart Watch"] },
    { nombre: "Hogar", icono: "casa",
      categorias: ["Hogar", "Ventiladores"] },
    { nombre: "Belleza", icono: "brillo",
      categorias: ["Belleza", "Máquinas de afeitar", "Planchas de cabello", "Secadores de cabello"] },
    { nombre: "Juguetería", icono: "juguete",
      categorias: ["Juguetería", "Astronauta luces"] },
    { nombre: "Camisas deportivas", icono: "camisa",
      categorias: ["Camisas deportivas", "Camisetas deportivas"] },
    { nombre: "Gorras y ropa", icono: "camisa",
      categorias: ["Gorras"] },
    { nombre: "Para tu computador", icono: "teclado",
      categorias: ["Teclados"] },
    { nombre: "Más accesorios", icono: "paquete", porDefecto: true,
      categorias: ["Defensa personal", "Otros accesorios"] }
  ]
};
