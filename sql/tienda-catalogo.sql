-- ============================================================
-- Lixus Company · Tienda web · Catálogo público
--
-- Qué hace:
--   1. Agrega a productos la columna descripcion_publica (texto que
--      verá el cliente en la tienda). No toca ninguna columna existente.
--   2. Crea la función catalogo_publico(): la ÚNICA salida que usa la
--      tienda. Solo devuelve lo que el cliente puede ver: nunca costo,
--      proveedor, stock exacto, notas internas ni ventas.
--
-- Cómo usarlo: en Supabase abre "SQL Editor", pega todo este archivo
-- y presiona "Run". Se puede correr varias veces sin problema.
-- No borra datos y no cambia ninguna política de la app de inventario.
-- ============================================================


-- ------------------------------------------------------------
-- 1. Descripción pública del producto
--    Vacía por defecto. Mientras esté vacía, la ficha del producto
--    no muestra descripción. Se escribe en la app de inventario, en
--    el campo "Descripción para la tienda web" de cada producto.
--    Ojo: NO usamos la columna "notas", porque es de uso interno.
-- ------------------------------------------------------------
alter table public.productos
  add column if not exists descripcion_publica text;

comment on column public.productos.descripcion_publica is
  'Texto que se muestra al cliente en la tienda web. Nada interno aquí.';


-- ------------------------------------------------------------
-- 2. Función catalogo_publico()
--
--    Por qué una función y no una vista:
--    - Devuelve columnas fijas: la tienda no puede pedir costo ni
--      proveedor, ni filtrar por ellos.
--    - Es "security definer": corre con los permisos del dueño de la
--      base. Así sigue funcionando el día que se cierre la tabla
--      productos para el público (ver el análisis de seguridad).
--    - search_path vacío: evita que alguien la engañe con tablas
--      falsas en otro esquema.
--
--    Reglas:
--    - Solo productos con estado = 'activo'.
--    - Solo productos con precio de venta mayor que 0 (para no
--      mostrar "$ 0" por un producto sin precio).
--    - "disponible" es verdadero o falso; nunca sale el número de
--      unidades.
--    - La foto solo sale si es una dirección web (http/https).
-- ------------------------------------------------------------
create or replace function public.catalogo_publico()
returns table (
  id            uuid,
  nombre        text,
  precio_venta  numeric,
  categoria     text,
  imagen_url    text,
  garantia_dias integer,
  descripcion   text,
  disponible    boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.id,
    p.nombre,
    p.precio_venta,
    c.nombre                                        as categoria,
    case when p.imagen_url ~* '^https?://'
         then p.imagen_url end                      as imagen_url,
    coalesce(p.garantia_dias, 0)                    as garantia_dias,
    nullif(btrim(p.descripcion_publica), '')        as descripcion,
    coalesce(p.stock_actual, 0) > 0                 as disponible
  from public.productos p
  left join public.categorias c on c.id = p.categoria_id
  where p.estado = 'activo'
    and coalesce(p.precio_venta, 0) > 0
  order by c.nombre nulls last, p.nombre;
$$;

comment on function public.catalogo_publico() is
  'Catálogo de la tienda web. Solo datos públicos de productos activos.';

-- Permisos: nadie la ejecuta por defecto; solo el público (anon) y
-- los usuarios con sesión (authenticated).
revoke all on function public.catalogo_publico() from public;
grant execute on function public.catalogo_publico() to anon, authenticated;


-- ============================================================
-- Comprobación (solo lectura). Al correr el archivo, el resultado
-- que ves abajo en el SQL Editor es el de esta consulta:
--   - debe listar productos con exactamente 8 columnas;
--   - ninguna se llama costo, proveedor ni stock.
-- ============================================================
select * from public.catalogo_publico() limit 10;
