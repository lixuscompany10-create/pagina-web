-- ============================================================
-- Lixus Company · Pedidos web y estadísticas de la tienda
--
-- Qué hace:
--   1. Guarda cada pedido que un cliente envía desde la tienda web
--      (referencia, nombre, ciudad, productos, total, cómo lo recibe
--      y cómo paga) para seguirlo en la app de inventario:
--      Nuevo → Confirmado → Enviado → Entregado (o Cancelado).
--   2. Cuenta, de forma anónima y por día, visitas, productos vistos,
--      productos agregados, carritos, búsquedas sin resultado y
--      pedidos. No guarda quién visitó: ni IP, ni cookies, ni
--      identificadores.
--
-- Seguridad:
--   - Las dos tablas están cerradas: el público (anon) no puede
--     leerlas ni escribirlas directo.
--   - La tienda solo puede CREAR pedidos y SUMAR contadores, con
--     funciones que validan todo y toman nombre y precio de cada
--     producto del inventario (no del navegador del cliente).
--   - La app lee los pedidos y las estadísticas con la contraseña
--     del rol, comprobada aquí en el servidor:
--       pedidos:       administrador, vendedor y socio (solo ver)
--       cambiar estado: administrador y vendedor
--       estadísticas:  administrador y socio
--
-- Es idempotente: se puede correr varias veces. No borra datos ni
-- toca las tablas ni las políticas que usa la app de inventario.
-- Se corre una vez en Supabase → SQL Editor.
-- ============================================================


-- ------------------------------------------------------------
-- 1. Tablas
-- ------------------------------------------------------------
create table if not exists public.pedidos_web (
  id              uuid primary key default gen_random_uuid(),
  ref             text        not null,
  creado          timestamptz not null default now(),
  nombre          text        not null,
  ciudad          text        not null,
  entrega         text        not null,
  pago            text        not null,
  instalacion     text        not null default 'No aplica',
  lineas          jsonb       not null,   -- [{id, nombre, cantidad, precio}]
  total           numeric     not null,
  estado          text        not null default 'nuevo',
  actualizado     timestamptz not null default now(),
  actualizado_por text,
  nota_interna    text,
  constraint pedidos_web_estado check (estado in ('nuevo','confirmado','enviado','entregado','cancelado')),
  constraint pedidos_web_ref check (ref ~ '^WEB-[A-HJ-NP-Z2-9]{4}$')
);
create index if not exists pedidos_web_creado_idx on public.pedidos_web (creado desc);
create index if not exists pedidos_web_ref_idx on public.pedidos_web (ref);

comment on table public.pedidos_web is
  'Pedidos enviados desde la tienda web. Cerrada al público: se usa con las funciones de este archivo.';

create table if not exists public.tienda_estadisticas (
  dia    date    not null,
  tipo   text    not null,
  clave  text    not null default '',
  n      integer not null default 0,
  primary key (dia, tipo, clave)
);

comment on table public.tienda_estadisticas is
  'Contadores anónimos por día de la tienda web. Sin datos de personas.';

alter table public.pedidos_web enable row level security;
alter table public.tienda_estadisticas enable row level security;
-- Sin políticas: nadie entra directo. Solo las funciones de abajo.
revoke all on table public.pedidos_web from anon, authenticated;
revoke all on table public.tienda_estadisticas from anon, authenticated;


-- ------------------------------------------------------------
-- 2. Ayudas internas (el público no las puede llamar)
-- ------------------------------------------------------------

-- Día en Bogotá (las estadísticas cortan a medianoche de Colombia).
create or replace function public.tienda_hoy()
returns date
language sql
stable
set search_path = ''
as $$ select (now() at time zone 'America/Bogota')::date $$;

-- Suma 1 a un contador del día.
create or replace function public.tienda_contar(p_tipo text, p_clave text default '')
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.tienda_estadisticas (dia, tipo, clave, n)
  values (public.tienda_hoy(), p_tipo, coalesce(p_clave, ''), 1)
  on conflict (dia, tipo, clave) do update set n = public.tienda_estadisticas.n + 1;
$$;

-- Devuelve el rol de una contraseña ('admin', 'vendedor', 'socio') o null.
create or replace function public.tienda_rol(p_clave text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hash text;
begin
  if p_clave is null or p_clave = '' then return null; end if;
  v_hash := encode(sha256(convert_to(p_clave, 'UTF8')), 'hex');
  if v_hash = (select value from public.config where key = 'admin_password_hash') then return 'admin'; end if;
  if v_hash = (select value from public.config where key = 'vendedor_password_hash') then return 'vendedor'; end if;
  if v_hash = (select value from public.config where key = 'socio_password_hash') then return 'socio'; end if;
  return null;
end;
$$;

-- Exige uno de los roles; si no, espera 1 segundo y rechaza.
create or replace function public.tienda_exigir_rol(p_clave text, p_roles text[])
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rol text := public.tienda_rol(p_clave);
begin
  if v_rol is null then
    perform pg_sleep(1);   -- frena a quien pruebe contraseñas al azar
    raise exception 'Contraseña incorrecta.' using errcode = '28P01';
  end if;
  if not (v_rol = any(p_roles)) then
    raise exception 'Tu rol no tiene permiso para esto.' using errcode = '42501';
  end if;
  return v_rol;
end;
$$;

-- Texto de una línea, sin caracteres de control ni espacios repetidos.
create or replace function public.tienda_texto(p text, p_max integer)
returns text
language sql
immutable
set search_path = ''
as $$ select left(btrim(regexp_replace(coalesce(p, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), p_max) $$;

-- Ojo: Supabase da permiso de ejecutar cada función nueva a anon y
-- authenticated por su cuenta, así que no basta con quitárselo a
-- "public": hay que quitárselo a los dos con nombre propio.
revoke all on function public.tienda_hoy() from public, anon, authenticated;
revoke all on function public.tienda_contar(text, text) from public, anon, authenticated;
revoke all on function public.tienda_rol(text) from public, anon, authenticated;
revoke all on function public.tienda_exigir_rol(text, text[]) from public, anon, authenticated;
revoke all on function public.tienda_texto(text, integer) from public, anon, authenticated;

-- Lo mismo para la ayuda interna de sql/tienda-contenido.sql (solo
-- devuelve el largo máximo de cada texto, pero no tiene por qué ser pública).
do $$
begin
  if to_regprocedure('public.tienda_contenido_limite(text)') is not null then
    revoke all on function public.tienda_contenido_limite(text) from public, anon, authenticated;
  end if;
end $$;


-- ------------------------------------------------------------
-- 3. Tienda: crear un pedido
--    p_pedido: { ref, nombre, ciudad, entrega, pago, instalacion,
--                lineas: [{ id, cantidad }] }
--    Nombre y precio de cada producto salen del inventario.
-- ------------------------------------------------------------
create or replace function public.registrar_pedido_web(p_pedido jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ref     text;
  v_nombre  text;
  v_ciudad  text;
  v_entrega text;
  v_pago    text;
  v_inst    text;
  v_lineas  jsonb;
  v_total   numeric;
  v_id      uuid;
begin
  if p_pedido is null or jsonb_typeof(p_pedido) <> 'object' then
    raise exception 'Pedido inválido.' using errcode = '22023';
  end if;

  v_ref     := upper(public.tienda_texto(p_pedido->>'ref', 8));
  v_nombre  := public.tienda_texto(p_pedido->>'nombre', 80);
  v_ciudad  := public.tienda_texto(p_pedido->>'ciudad', 60);
  v_entrega := p_pedido->>'entrega';
  v_pago    := p_pedido->>'pago';
  v_inst    := coalesce(p_pedido->>'instalacion', 'No aplica');

  if v_ref !~ '^WEB-[A-HJ-NP-Z2-9]{4}$' then raise exception 'Referencia inválida.' using errcode = '22023'; end if;
  if v_nombre = '' or v_ciudad = '' then raise exception 'Faltan el nombre o la ciudad.' using errcode = '22023'; end if;
  if v_entrega is null or v_entrega not in ('Recojo en el local', 'Domicilio en Bogotá', 'Envío a otra ciudad') then
    raise exception 'Forma de entrega inválida.' using errcode = '22023';
  end if;
  if v_pago is null or v_pago not in ('Efectivo en el local', 'Tarjeta en el local', 'Nequi', 'Daviplata', 'Transferencia', 'Contraentrega') then
    raise exception 'Forma de pago inválida.' using errcode = '22023';
  end if;
  if v_inst not in ('Sí', 'No', 'No aplica') then v_inst := 'No aplica'; end if;

  if jsonb_typeof(p_pedido->'lineas') <> 'array'
     or jsonb_array_length(p_pedido->'lineas') = 0
     or jsonb_array_length(p_pedido->'lineas') > 30 then
    raise exception 'El pedido debe tener entre 1 y 30 productos.' using errcode = '22023';
  end if;

  -- El mismo pedido enviado dos veces (doble toque) no se duplica.
  select id into v_id from public.pedidos_web
   where ref = v_ref and nombre = v_nombre and creado > now() - interval '1 day'
   limit 1;
  if v_id is not null then
    return jsonb_build_object('ok', true, 'id', v_id, 'repetido', true);
  end if;

  -- Freno contra relleno masivo: máximo 30 pedidos cada 10 minutos.
  if (select count(*) from public.pedidos_web where creado > now() - interval '10 minutes') >= 30 then
    raise exception 'Demasiados pedidos seguidos. Intenta en unos minutos.' using errcode = '54000';
  end if;

  -- Solo productos activos y con precio; cantidades de 1 a 20.
  with pedidas as (
    select (l->>'id')::uuid as id,
           least(greatest(coalesce((l->>'cantidad')::integer, 0), 0), 20) as cantidad,
           ord
      from jsonb_array_elements(p_pedido->'lineas') with ordinality as x(l, ord)
     where (l->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
  select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'cantidad', d.cantidad, 'precio', p.precio_venta) order by d.ord),
         sum(d.cantidad * p.precio_venta)
    into v_lineas, v_total
    from pedidas d
    join public.productos p on p.id = d.id
   where d.cantidad > 0 and p.estado = 'activo' and coalesce(p.precio_venta, 0) > 0;

  if v_lineas is null then
    raise exception 'Ningún producto del pedido está en el catálogo.' using errcode = '22023';
  end if;

  insert into public.pedidos_web (ref, nombre, ciudad, entrega, pago, instalacion, lineas, total)
  values (v_ref, v_nombre, v_ciudad, v_entrega, v_pago, v_inst, v_lineas, v_total)
  returning id into v_id;

  perform public.tienda_contar('pedido');
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

revoke all on function public.registrar_pedido_web(jsonb) from public;
grant execute on function public.registrar_pedido_web(jsonb) to anon, authenticated;


-- ------------------------------------------------------------
-- 4. Tienda: sumar contadores anónimos
--    p_eventos: [{ t: 'visita' | 'ficha' | 'agregar' | 'carrito' |
--                     'formulario' | 'busqueda', c: '...' }]
--    ficha y agregar llevan el id del producto; busqueda, el texto
--    buscado que no dio resultados. Los demás, nada.
-- ------------------------------------------------------------
create or replace function public.registrar_eventos_tienda(p_eventos jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  e  jsonb;
  t  text;
  c  text;
begin
  if p_eventos is null or jsonb_typeof(p_eventos) <> 'array' then return; end if;

  for e in select value from jsonb_array_elements(p_eventos) limit 30 loop
    t := e->>'t';
    c := '';
    if t in ('ficha', 'agregar') then
      c := lower(coalesce(e->>'c', ''));
      -- Solo productos que existen y están activos.
      if c !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or not exists (select 1 from public.productos where id = c::uuid and estado = 'activo') then
        continue;
      end if;
    elsif t = 'busqueda' then
      c := lower(public.tienda_texto(e->>'c', 40));
      c := regexp_replace(c, '[^a-z0-9ñáéíóúü ]', '', 'g');
      if char_length(c) < 2 then continue; end if;
      -- Freno: máximo 300 búsquedas distintas por día.
      if not exists (select 1 from public.tienda_estadisticas where dia = public.tienda_hoy() and tipo = 'busqueda' and clave = c)
         and (select count(*) from public.tienda_estadisticas where dia = public.tienda_hoy() and tipo = 'busqueda') >= 300 then
        continue;
      end if;
    elsif t not in ('visita', 'carrito', 'formulario') then
      continue;
    end if;
    perform public.tienda_contar(t, c);
  end loop;
end;
$$;

revoke all on function public.registrar_eventos_tienda(jsonb) from public;
grant execute on function public.registrar_eventos_tienda(jsonb) to anon, authenticated;


-- ------------------------------------------------------------
-- 5. App: ver pedidos (administrador, vendedor y socio)
-- ------------------------------------------------------------
create or replace function public.pedidos_web_listar(p_clave text, p_dias integer default 60)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform public.tienda_exigir_rol(p_clave, array['admin', 'vendedor', 'socio']);
  return coalesce((
    select jsonb_agg(to_jsonb(p) order by p.creado desc)
      from public.pedidos_web p
     where p.creado > now() - make_interval(days => least(greatest(coalesce(p_dias, 60), 1), 730))
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.pedidos_web_listar(text, integer) from public;
grant execute on function public.pedidos_web_listar(text, integer) to anon, authenticated;


-- ------------------------------------------------------------
-- 6. App: cambiar el estado de un pedido (administrador y vendedor)
-- ------------------------------------------------------------
create or replace function public.pedidos_web_cambiar(
  p_clave  text,
  p_id     uuid,
  p_estado text,
  p_nota   text default null,
  p_quien  text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rol text;
  v_fila public.pedidos_web;
begin
  v_rol := public.tienda_exigir_rol(p_clave, array['admin', 'vendedor']);
  if p_estado not in ('nuevo', 'confirmado', 'enviado', 'entregado', 'cancelado') then
    raise exception 'Estado inválido.' using errcode = '22023';
  end if;

  update public.pedidos_web
     set estado = p_estado,
         nota_interna = case when p_nota is null then nota_interna else nullif(public.tienda_texto(p_nota, 300), '') end,
         actualizado = now(),
         actualizado_por = coalesce(nullif(public.tienda_texto(p_quien, 60), ''), v_rol)
   where id = p_id
  returning * into v_fila;

  if v_fila.id is null then
    raise exception 'No encontramos ese pedido.' using errcode = 'P0002';
  end if;
  return to_jsonb(v_fila);
end;
$$;

revoke all on function public.pedidos_web_cambiar(text, uuid, text, text, text) from public;
grant execute on function public.pedidos_web_cambiar(text, uuid, text, text, text) to anon, authenticated;


-- ------------------------------------------------------------
-- 7. App: estadísticas (administrador y socio)
--    Devuelve por día: visitas, carritos, formularios y pedidos;
--    y los más vistos, más agregados y búsquedas sin resultado.
-- ------------------------------------------------------------
create or replace function public.estadisticas_tienda(p_clave text, p_dias integer default 30)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_desde date;
begin
  perform public.tienda_exigir_rol(p_clave, array['admin', 'socio']);
  v_desde := public.tienda_hoy() - (least(greatest(coalesce(p_dias, 30), 1), 365) - 1);

  return jsonb_build_object(
    'desde', v_desde,
    'hasta', public.tienda_hoy(),
    'dias', coalesce((
      select jsonb_agg(jsonb_build_object(
               'dia', d::date,
               'visitas',     coalesce((select n from public.tienda_estadisticas where dia = d::date and tipo = 'visita' and clave = ''), 0),
               'carritos',    coalesce((select n from public.tienda_estadisticas where dia = d::date and tipo = 'carrito' and clave = ''), 0),
               'formularios', coalesce((select n from public.tienda_estadisticas where dia = d::date and tipo = 'formulario' and clave = ''), 0),
               'pedidos',     coalesce((select n from public.tienda_estadisticas where dia = d::date and tipo = 'pedido' and clave = ''), 0)
             ) order by d)
        from generate_series(v_desde, public.tienda_hoy(), interval '1 day') as d
    ), '[]'::jsonb),
    'vistos', coalesce((
      select jsonb_agg(x order by x.n desc) from (
        select p.nombre, sum(s.n)::integer as n
          from public.tienda_estadisticas s join public.productos p on p.id = s.clave::uuid
         where s.tipo = 'ficha' and s.dia >= v_desde
         group by p.nombre order by sum(s.n) desc limit 10) x
    ), '[]'::jsonb),
    'agregados', coalesce((
      select jsonb_agg(x order by x.n desc) from (
        select p.nombre, sum(s.n)::integer as n
          from public.tienda_estadisticas s join public.productos p on p.id = s.clave::uuid
         where s.tipo = 'agregar' and s.dia >= v_desde
         group by p.nombre order by sum(s.n) desc limit 10) x
    ), '[]'::jsonb),
    'busquedas', coalesce((
      select jsonb_agg(x order by x.n desc) from (
        select s.clave as texto, sum(s.n)::integer as n
          from public.tienda_estadisticas s
         where s.tipo = 'busqueda' and s.dia >= v_desde
         group by s.clave order by sum(s.n) desc limit 15) x
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.estadisticas_tienda(text, integer) from public;
grant execute on function public.estadisticas_tienda(text, integer) to anon, authenticated;


-- ============================================================
-- Comprobación (solo lectura). Debe salir 0 pedidos la primera vez.
-- ============================================================
select
  (select count(*) from public.pedidos_web)          as pedidos_guardados,
  (select count(*) from public.tienda_estadisticas)  as contadores;
