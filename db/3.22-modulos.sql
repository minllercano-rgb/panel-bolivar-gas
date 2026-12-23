-- 3.22 · Modulos por usuario
-- Cada usuario ve solo los modulos que tiene. El candado de "anulaciones"
-- (anular venta y emitir nota) vive en la base, no en el menu.

do $e$ begin
  if not exists (select 1 from pg_type where typname='modulo') then
    create type public.modulo as enum ('usuarios','plantas','salidas','cisternas','tarifas','clientes',
      'pedidos','choferes','despachos','ventas','fiscal','cobros','caja','rendiciones','reportes','anulaciones');
  end if;
end $e$;

create table if not exists public.usuario_modulo (
  usuario_id uuid not null references public.usuario(id) on delete cascade,
  modulo public.modulo not null,
  otorgado_por uuid,
  otorgado_en timestamptz not null default now(),
  primary key (usuario_id, modulo)
);

alter table public.usuario_modulo enable row level security;
drop policy if exists usuario_modulo_lectura on public.usuario_modulo;
create policy usuario_modulo_lectura on public.usuario_modulo
  for select to authenticated
  using (usuario_id = auth.uid() or coalesce(public.fn_mi_rango(),0) >= 60);
grant select on public.usuario_modulo to authenticated;

create or replace function public.fn_tiene_modulo(p_modulo public.modulo) returns boolean
language sql stable security definer set search_path to 'public','pg_temp' as $f$
  select case
    when auth.uid() is null then false
    when coalesce(public.fn_rango_usuario(auth.uid()),0) >= 80 then true
    else exists (select 1 from public.usuario_modulo um where um.usuario_id = auth.uid() and um.modulo = p_modulo)
  end;
$f$;

create or replace function public.fn_exigir_modulo(p_modulo public.modulo) returns void
language plpgsql stable security definer set search_path to 'public','pg_temp' as $f$
begin
  if not public.fn_tiene_modulo(p_modulo) then
    raise exception 'Tu usuario no tiene el módulo "%"', p_modulo using errcode='42501';
  end if;
end $f$;

create or replace function public.fn_mis_modulos() returns public.modulo[]
language sql stable security definer set search_path to 'public','pg_temp' as $f$
  select case when auth.uid() is null then array[]::public.modulo[]
    when coalesce(public.fn_rango_usuario(auth.uid()),0) >= 80 then enum_range(null::public.modulo)
    else coalesce(array(select um.modulo from public.usuario_modulo um where um.usuario_id = auth.uid()), array[]::public.modulo[])
  end;
$f$;

create or replace function public.fn_usuario_modulos(p_usuario_id uuid) returns public.modulo[]
language sql stable security definer set search_path to 'public','pg_temp' as $f$
  select coalesce(array(select um.modulo from public.usuario_modulo um where um.usuario_id = p_usuario_id), array[]::public.modulo[]);
$f$;

-- Un administrador general o el Master marca los modulos de un usuario.
create or replace function public.fn_modulos_asignar(p_usuario_id uuid, p_modulos public.modulo[]) returns void
language plpgsql security definer set search_path to 'public','pg_temp' as $f$
declare v_uid uuid; v_rango int; v_objetivo int;
begin
  v_uid := auth.uid();
  if v_uid is null then raise exception 'Sesión no válida' using errcode='42501'; end if;
  if v_uid = p_usuario_id then raise exception 'Nadie cambia sus propios módulos' using errcode='42501'; end if;
  v_rango := coalesce(public.fn_rango_usuario(v_uid),0);
  v_objetivo := coalesce(public.fn_rango_usuario(p_usuario_id),0);
  if v_rango < 80 then raise exception 'Solo un administrador general asigna módulos' using errcode='42501'; end if;
  if v_objetivo >= v_rango then raise exception 'No puedes cambiar los módulos de alguien de tu mismo rango o mayor' using errcode='42501'; end if;
  delete from public.usuario_modulo where usuario_id = p_usuario_id;
  insert into public.usuario_modulo(usuario_id, modulo, otorgado_por)
  select p_usuario_id, m, v_uid from unnest(coalesce(p_modulos, array[]::public.modulo[])) as m
  on conflict do nothing;
end $f$;

-- Semilla por rol:
--   master y administrador general: todos
--   administrador de planta: todos menos usuarios, tarifas y anulaciones
--   usuario de planta: plantas, salidas, cisternas, clientes, pedidos,
--     despachos, ventas, fiscal, cobros, caja y reportes (sin usuarios,
--     tarifas, choferes, rendiciones ni anulaciones)
--   gerencia: todos, en solo lectura por su rol

insert into public.usuario_modulo(usuario_id, modulo)
select u.id, m.modulo
from public.usuario u
join public.usuario_rol ur on ur.usuario_id = u.id
join public.rol r on r.id = ur.rol_id
cross join unnest(enum_range(null::public.modulo)) as m(modulo)
where r.codigo in ('master','administrador_general','gerencia')
   or (r.codigo = 'administrador_planta' and m.modulo not in ('usuarios','tarifas','anulaciones'))
   or (r.codigo = 'usuario_planta' and m.modulo in ('clientes','pedidos','despachos','ventas','cobros','caja','reportes','salidas'))
on conflict do nothing;

delete from public.rol where codigo = 'presidencia'
  and not exists (select 1 from public.usuario_rol ur where ur.rol_id = public.rol.id);

select r.codigo||': '||count(*)::text as info from public.usuario_modulo um
  join public.usuario_rol ur on ur.usuario_id = um.usuario_id
  join public.rol r on r.id = ur.rol_id
 group by r.codigo order by r.codigo;

-- Se quita el rol presidencia (sin usuarios).

-- Candado en las funciones de anular venta y emitir nota:
do $do$
declare r record; v_def text; v_new text; v_pos int;
begin
  for r in select p.proname, pg_get_functiondef(p.oid) as def
           from pg_proc p join pg_namespace n on n.oid=p.pronamespace
           where n.nspname='public' and p.proname in ('fn_anular_venta','fn_fiscal_nota')
  loop
    v_def := r.def;
    if position('fn_exigir_modulo' in v_def) > 0 then continue; end if;
    v_pos := position(E'\nbegin\n' in v_def);
    if v_pos = 0 then raise exception 'sin begin en %', r.proname; end if;
    v_new := overlay(v_def placing E'\nbegin\n  perform public.fn_exigir_modulo(''anulaciones'');\n' from v_pos for length(E'\nbegin\n'));
    execute v_new;
  end loop;
end $do$;

select case when position('fn_exigir_modulo' in pg_get_functiondef(p.oid)) > 0 then 'CON CANDADO' else 'SIN CANDADO' end as info
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in ('fn_anular_venta','fn_fiscal_nota');

insert into public.usuario_modulo(usuario_id, modulo)
select u.id, m.modulo
from public.usuario u
join public.usuario_rol ur on ur.usuario_id = u.id
join public.rol r on r.id = ur.rol_id
cross join unnest(enum_range(null::public.modulo)) as m(modulo)
where r.codigo = 'usuario_planta'
  and m.modulo in ('plantas','cisternas','fiscal')
on conflict do nothing;

select r.codigo||' '||u.nombre||': '||count(*)::text as info
from public.usuario_modulo um
join public.usuario u on u.id = um.usuario_id
join public.usuario_rol ur on ur.usuario_id = u.id
join public.rol r on r.id = ur.rol_id
group by r.codigo, u.nombre order by r.codigo, u.nombre;
