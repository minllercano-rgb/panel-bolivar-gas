-- Rollback de 3.12b (permisos por tipo de usuario)
-- Nota: el valor 'master' del tipo rol_codigo no se puede quitar de un enum en Postgres;
-- queda en el tipo sin uso, sin fila en public.rol y sin nadie que lo tenga.
begin;

drop trigger if exists tr_usuario_exige_rol on public.usuario;
drop trigger if exists tr_usuario_rol_guardas on public.usuario_rol;
drop trigger if exists tr_usuario_guardas on public.usuario;
drop function if exists public.fn_usuario_exige_rol();
drop function if exists public.fn_usuario_rol_guardas();
drop function if exists public.fn_usuario_guardas();
drop function if exists public.fn_usuario_activar(uuid, boolean);
drop function if exists public.fn_usuario_rol_cambiar(uuid, text, uuid);
drop function if exists public.fn_usuario_crear(uuid, text, text, text, uuid);
drop function if exists public.fn_puede_gestionar_usuario(uuid);
drop function if exists public.fn_puede_crear_usuario(text);
drop function if exists public.fn_es_master();
drop function if exists public.fn_mi_rango();
drop function if exists public.fn_rango_usuario(uuid);

delete from public.usuario_rol where rol_id in (select id from public.rol where codigo = 'master');
delete from public.rol where codigo = 'master';

-- fn_es_admin_general vuelve a mirar sólo administrador_general
create or replace function public.fn_es_admin_general()
returns boolean language sql stable security definer set search_path to 'public','pg_temp' as $$
  select public.fn_tiene_rol('administrador_general');
$$;

commit;
