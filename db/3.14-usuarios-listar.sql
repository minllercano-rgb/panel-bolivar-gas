-- 3.14 - Lista de usuarios con su rol y su planta.
-- El panel no podía leer el rol de las otras cuentas (RLS de usuario_rol), y la lista
-- mostraba "null · Planta Caicara". Esta función resuelve la lista del lado de la base:
-- devuelve nombre, correo, estado y los roles/plantas de cada cuenta.
-- Un administrador de planta (rango 60) o superior ve todas las cuentas; cualquiera se ve a sí mismo.

create or replace function public.fn_usuarios_listar()
returns table(id uuid, nombre text, correo text, activo boolean, roles jsonb, plantas jsonb)
language sql security definer set search_path = public as $$
  select u.id, u.nombre, u.correo, u.activo,
    coalesce((select jsonb_agg(jsonb_build_object('codigo', r.codigo, 'nombre', r.nombre) order by r.codigo)
              from public.usuario_rol ur join public.rol r on r.id = ur.rol_id
              where ur.usuario_id = u.id), '[]'::jsonb),
    coalesce((select jsonb_agg(distinct p.nombre)
              from public.usuario_rol ur join public.planta p on p.id = ur.planta_id
              where ur.usuario_id = u.id), '[]'::jsonb)
  from public.usuario u
  where public.fn_mi_rango() >= 60 or u.id = auth.uid()
  order by u.nombre;
$$;

grant execute on function public.fn_usuarios_listar() to authenticated;
