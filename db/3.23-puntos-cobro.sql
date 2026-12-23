-- 3.23 · Puntos de cobro por planta
-- Cada planta tiene sus oficinas (administracion, comercio, oficina comunal,
-- atencion al ciudadano). El punto dice donde entro la plata: el pago lo
-- guarda como copia y la caja se abre por punto. La numeracion fiscal no
-- cambia: sigue siendo una sola por RIF.
-- Solo el administrador general (o el Master) crea puntos y los asigna.

create table if not exists public.punto_cobro (
  id uuid primary key default gen_random_uuid(),
  planta_id uuid not null references public.planta(id),
  codigo text not null,
  nombre text not null,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  unique (planta_id, codigo)
);

create table if not exists public.usuario_punto_cobro (
  usuario_id uuid not null references public.usuario(id) on delete cascade,
  punto_cobro_id uuid not null references public.punto_cobro(id) on delete cascade,
  primary key (usuario_id, punto_cobro_id)
);

alter table public.punto_cobro enable row level security;
drop policy if exists punto_cobro_lectura on public.punto_cobro;
create policy punto_cobro_lectura on public.punto_cobro
  for select to authenticated using (public.fn_puede_ver_planta(planta_id));
grant select on public.punto_cobro to authenticated;

alter table public.usuario_punto_cobro enable row level security;
drop policy if exists usuario_punto_cobro_lectura on public.usuario_punto_cobro;
create policy usuario_punto_cobro_lectura on public.usuario_punto_cobro
  for select to authenticated
  using (usuario_id = auth.uid() or coalesce(public.fn_mi_rango(),0) >= 60);
grant select on public.usuario_punto_cobro to authenticated;

alter table public.pago add column if not exists punto_cobro_id uuid references public.punto_cobro(id);
alter table public.caja_apertura add column if not exists punto_cobro_id uuid references public.punto_cobro(id);

create or replace function public.fn_punto_cobro_guardar(
  p_planta_id uuid, p_codigo text, p_nombre text, p_id uuid default null, p_activo boolean default true
) returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $f$
declare v_uid uuid; v_id uuid;
begin
  v_uid := auth.uid();
  if v_uid is null then raise exception 'Sesión no válida' using errcode='42501'; end if;
  if coalesce(public.fn_rango_usuario(v_uid),0) < 60 then
    raise exception 'Solo un administrador maneja los puntos de cobro' using errcode='42501';
  end if;
  if not public.fn_puede_operar_planta(p_planta_id) then
    raise exception 'No tiene permiso en esa planta' using errcode='42501';
  end if;
  if length(btrim(coalesce(p_nombre,''))) < 3 then raise exception 'El punto necesita un nombre' using errcode='23514'; end if;
  if length(btrim(coalesce(p_codigo,''))) < 2 then raise exception 'El punto necesita un código' using errcode='23514'; end if;
  if p_id is null then
    insert into public.punto_cobro(planta_id, codigo, nombre, activo)
    values (p_planta_id, upper(btrim(p_codigo)), btrim(p_nombre), coalesce(p_activo,true)) returning id into v_id;
  else
    update public.punto_cobro set codigo = upper(btrim(p_codigo)), nombre = btrim(p_nombre), activo = coalesce(p_activo,true)
     where id = p_id and planta_id = p_planta_id returning id into v_id;
    if v_id is null then raise exception 'El punto no existe en esa planta' using errcode='P0002'; end if;
  end if;
  return v_id;
end $f$;

create or replace function public.fn_puntos_asignar(p_usuario_id uuid, p_puntos uuid[]) returns void
language plpgsql security definer set search_path to 'public','pg_temp' as $f$
declare v_uid uuid; v_rango int; v_objetivo int; v_planta uuid;
begin
  v_uid := auth.uid();
  if v_uid is null then raise exception 'Sesión no válida' using errcode='42501'; end if;
  if v_uid = p_usuario_id then raise exception 'Nadie cambia sus propios puntos' using errcode='42501'; end if;
  v_rango := coalesce(public.fn_rango_usuario(v_uid),0);
  v_objetivo := coalesce(public.fn_rango_usuario(p_usuario_id),0);
  if v_rango < 60 then raise exception 'Solo un administrador asigna puntos de cobro' using errcode='42501'; end if;
  if v_objetivo >= v_rango then raise exception 'No puedes cambiar los puntos de alguien de tu mismo rango o mayor' using errcode='42501'; end if;
  -- el que asigna sólo puede dar puntos de plantas que opera
  if exists (
    select 1 from unnest(coalesce(p_puntos, array[]::uuid[])) as p(id)
    join public.punto_cobro pc on pc.id = p.id
    where not public.fn_puede_operar_planta(pc.planta_id)
  ) then
    raise exception 'Hay puntos de una planta que no operas' using errcode='42501';
  end if;
  delete from public.usuario_punto_cobro where usuario_id = p_usuario_id;
  insert into public.usuario_punto_cobro(usuario_id, punto_cobro_id)
  select p_usuario_id, p.id from unnest(coalesce(p_puntos, array[]::uuid[])) as p(id)
  on conflict do nothing;
end $f$;

create or replace function public.fn_puntos_de_usuario(p_planta_id uuid) returns table(id uuid, nombre text, codigo text)
language sql stable security definer set search_path to 'public','pg_temp' as $f$
  select pc.id, pc.nombre, pc.codigo
  from public.punto_cobro pc
  where pc.planta_id = p_planta_id and pc.activo
    and (coalesce(public.fn_mi_rango(),0) >= 80
         or exists (select 1 from public.usuario_punto_cobro upc
                    where upc.usuario_id = auth.uid() and upc.punto_cobro_id = pc.id))
  order by pc.nombre;
$f$;

create or replace function public.fn_punto_cobro_guardar(
  p_planta_id uuid, p_codigo text, p_nombre text, p_id uuid default null, p_activo boolean default true
) returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $f$
declare v_uid uuid; v_id uuid;
begin
  v_uid := auth.uid();
  if v_uid is null then raise exception 'Sesion no valida' using errcode='42501'; end if;
  if coalesce(public.fn_rango_usuario(v_uid),0) < 80 then
    raise exception 'Solo el administrador general maneja los puntos de cobro' using errcode='42501';
  end if;
  if length(btrim(coalesce(p_nombre,''))) < 3 then raise exception 'El punto necesita un nombre' using errcode='23514'; end if;
  if length(btrim(coalesce(p_codigo,''))) < 2 then raise exception 'El punto necesita un codigo' using errcode='23514'; end if;
  if p_id is null then
    insert into public.punto_cobro(planta_id, codigo, nombre, activo)
    values (p_planta_id, upper(btrim(p_codigo)), btrim(p_nombre), coalesce(p_activo,true)) returning id into v_id;
  else
    update public.punto_cobro set codigo = upper(btrim(p_codigo)), nombre = btrim(p_nombre), activo = coalesce(p_activo,true)
     where id = p_id and planta_id = p_planta_id returning id into v_id;
    if v_id is null then raise exception 'El punto no existe en esa planta' using errcode='P0002'; end if;
  end if;
  return v_id;
end $f$;

create or replace function public.fn_puntos_asignar(p_usuario_id uuid, p_puntos uuid[]) returns void
language plpgsql security definer set search_path to 'public','pg_temp' as $f$
declare v_uid uuid; v_rango int; v_objetivo int;
begin
  v_uid := auth.uid();
  if v_uid is null then raise exception 'Sesion no valida' using errcode='42501'; end if;
  if v_uid = p_usuario_id then raise exception 'Nadie cambia sus propios puntos' using errcode='42501'; end if;
  v_rango := coalesce(public.fn_rango_usuario(v_uid),0);
  v_objetivo := coalesce(public.fn_rango_usuario(p_usuario_id),0);
  if v_rango < 80 then raise exception 'Solo el administrador general asigna puntos de cobro' using errcode='42501'; end if;
  if v_objetivo >= v_rango then raise exception 'No puedes cambiar los puntos de alguien de tu mismo rango o mayor' using errcode='42501'; end if;
  delete from public.usuario_punto_cobro where usuario_id = p_usuario_id;
  insert into public.usuario_punto_cobro(usuario_id, punto_cobro_id)
  select p_usuario_id, p.id from unnest(coalesce(p_puntos, array[]::uuid[])) as p(id)
  on conflict do nothing;
end $f$;
