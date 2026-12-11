-- ============================================================
-- Lixus Company · Tienda web · Textos editables desde la app
--
-- Qué hace:
--   1. Crea la tabla tienda_contenido: los textos de la tienda que el
--      administrador cambia desde la app de inventario (banner, aviso
--      y horario de atención).
--   2. Crea contenido_tienda(): la tienda la usa para leer esos textos.
--   3. Crea guardar_contenido_tienda(): la app la usa para guardarlos.
--      Comprueba la contraseña de administrador en el servidor, no en
--      el navegador.
--
-- Seguridad:
--   - Nadie puede leer ni escribir la tabla directamente: solo por las
--     dos funciones.
--   - Solo se aceptan las claves de la lista y textos cortos.
--   - El número de WhatsApp y las redes NO están aquí: siguen en
--     js/config.js, que solo se cambia entrando a GitHub.
--   - Esta protección vale lo que vale la contraseña de administrador.
--     Si todavía es la inicial, cámbiala antes (sql/cambiar-claves.sql,
--     que está fuera del repositorio).
--
-- Cómo usarlo: en Supabase abre "SQL Editor", pega todo este archivo
-- y presiona "Run". Se puede correr varias veces sin problema.
-- No borra datos y no cambia ninguna política de la app de inventario.
-- ============================================================


-- ------------------------------------------------------------
-- 1. Tabla de textos
-- ------------------------------------------------------------
create table if not exists public.tienda_contenido (
  clave       text primary key,
  valor       text not null,
  actualizado timestamptz not null default now()
);

comment on table public.tienda_contenido is
  'Textos de la tienda web editables desde la app. Solo se usa por contenido_tienda() y guardar_contenido_tienda().';

-- RLS encendido y sin políticas: nadie entra directo a la tabla.
alter table public.tienda_contenido enable row level security;
revoke all on table public.tienda_contenido from anon, authenticated;


-- ------------------------------------------------------------
-- 2. Lista de textos permitidos y su largo máximo
--    Para agregar un texto nuevo hay que cambiar esta función.
-- ------------------------------------------------------------
create or replace function public.tienda_contenido_limite(p_clave text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_clave
    when 'banner_titulo'    then 60    -- "Cámaras"
    when 'banner_cursiva'   then 40    -- "con instalación" (va en cursiva azul)
    when 'banner_texto'     then 160   -- frase de apoyo
    when 'banner_boton'     then 30    -- "Ver cámaras"
    when 'banner_grupo'     then 40    -- chip al que lleva el botón
    when 'banner_producto'  then 36    -- id del producto cuya foto se muestra
    when 'aviso'            then 140   -- aviso corto arriba de la página
    when 'horario_whatsapp' then 60    -- "de 9 a. m. a 7 p. m."
  end;
$$;

revoke all on function public.tienda_contenido_limite(text) from public;


-- ------------------------------------------------------------
-- 3. Leer los textos (la tienda)
--    Devuelve un objeto { "clave": "valor", ... }. Vacío si no hay nada.
-- ------------------------------------------------------------
create or replace function public.contenido_tienda()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(t.clave, t.valor), '{}'::jsonb)
  from public.tienda_contenido t
  where public.tienda_contenido_limite(t.clave) is not null;
$$;

revoke all on function public.contenido_tienda() from public;
grant execute on function public.contenido_tienda() to anon, authenticated;


-- ------------------------------------------------------------
-- 4. Guardar los textos (la app de inventario)
--    p_clave_admin: la contraseña de administrador, tal como se
--      escribe al entrar a la app.
--    p_contenido: { "banner_titulo": "...", "aviso": "", ... }
--      Un texto vacío borra esa clave y la tienda vuelve a su texto
--      de siempre. Las claves que no vienen no se tocan.
-- ------------------------------------------------------------
create or replace function public.guardar_contenido_tienda(p_clave_admin text, p_contenido jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_hash   text;
  v_clave  text;
  v_valor  text;
  v_limite integer;
begin
  select c.value into v_hash from public.config c where c.key = 'admin_password_hash';

  if v_hash is null
     or p_clave_admin is null
     or encode(sha256(convert_to(p_clave_admin, 'UTF8')), 'hex') <> v_hash then
    perform pg_sleep(1);   -- frena a quien pruebe contraseñas al azar
    raise exception 'Contraseña de administrador incorrecta.' using errcode = '28P01';
  end if;

  if p_contenido is null or jsonb_typeof(p_contenido) <> 'object' then
    raise exception 'El contenido debe ser un objeto con claves y textos.' using errcode = '22023';
  end if;

  for v_clave, v_valor in select * from jsonb_each_text(p_contenido) loop
    v_limite := public.tienda_contenido_limite(v_clave);
    if v_limite is null then
      raise exception 'Texto no permitido: %', v_clave using errcode = '22023';
    end if;

    -- Quita saltos de línea y caracteres de control, y espacios repetidos.
    v_valor := btrim(regexp_replace(coalesce(v_valor, ''), '[[:cntrl:][:space:]]+', ' ', 'g'));

    if v_valor = '' then
      delete from public.tienda_contenido where clave = v_clave;
    elsif char_length(v_valor) > v_limite then
      raise exception 'El texto % pasa de % caracteres.', v_clave, v_limite using errcode = '22001';
    else
      insert into public.tienda_contenido (clave, valor, actualizado)
      values (v_clave, v_valor, now())
      on conflict (clave) do update set valor = excluded.valor, actualizado = now();
    end if;
  end loop;

  return public.contenido_tienda();
end;
$$;

revoke all on function public.guardar_contenido_tienda(text, jsonb) from public;
grant execute on function public.guardar_contenido_tienda(text, jsonb) to anon, authenticated;


-- ============================================================
-- Comprobación (solo lectura). Al correr el archivo debe salir "{}"
-- la primera vez, o los textos que ya hayas guardado.
-- ============================================================
select public.contenido_tienda();
