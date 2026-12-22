-- 3.8b  Tarifas: historial de cambios (quién cambió qué y cuándo)
-- Aplicada 22/12/2026 sobre el proyecto vpbbxsawtijryjppcmhw.
-- Sólo queda esto: las funciones de precio al cobrar las puso el agente anterior
-- (fn_pedido_precios_cambiados, fn_pedido_actualizar_precios, fn_pedido_linea_validar_precio).
-- Rollback: 3.8b-tarifas-historial-rollback.sql

begin;

-- 1) Bitácora: quién cambió qué precio, desde cuándo y cuándo.
create table if not exists public.tarifa_cambio (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('llenado','granel')),
  calibre_id uuid references public.calibre(id),
  segmento_id uuid not null references public.segmento(id),
  precio_anterior numeric(14,4),
  precio_nuevo numeric(14,4) not null,
  desde date not null,
  cambiado_por uuid,
  cambiado_en timestamptz not null default now()
);
comment on table public.tarifa_cambio is 'Bitácora de cambios de tarifas: qué precio cambió, de cuánto a cuánto, desde qué fecha, quién y cuándo.';

alter table public.tarifa_cambio enable row level security;
revoke all on public.tarifa_cambio from anon;
grant select on public.tarifa_cambio to authenticated;
drop policy if exists tarifa_cambio_lectura on public.tarifa_cambio;
create policy tarifa_cambio_lectura on public.tarifa_cambio for select using (public.fn_usuario_activo());

-- 2) Disparadores que escriben la bitácora
create or replace function public.fn_tarifa_llenado_bitacora() returns trigger
language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_prev numeric(14,4);
begin
  if tg_op = 'UPDATE' then
    if new.precio_usd is not distinct from old.precio_usd then return new; end if;
    v_prev := old.precio_usd;
  else
    select t.precio_usd into v_prev
      from public.tarifa_llenado t
     where t.calibre_id = new.calibre_id and t.segmento_id = new.segmento_id
       and t.id <> new.id and t.vigente_desde < new.vigente_desde
     order by t.vigente_desde desc limit 1;
  end if;
  insert into public.tarifa_cambio (tipo, calibre_id, segmento_id, precio_anterior, precio_nuevo, desde, cambiado_por)
  values ('llenado', new.calibre_id, new.segmento_id, v_prev, new.precio_usd, new.vigente_desde, coalesce(auth.uid(), new.creado_por));
  return new;
end $$;

create or replace function public.fn_tarifa_granel_bitacora() returns trigger
language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_prev numeric(14,4);
begin
  if tg_op = 'UPDATE' then
    if new.precio_usd_litro is not distinct from old.precio_usd_litro then return new; end if;
    v_prev := old.precio_usd_litro;
  else
    select g.precio_usd_litro into v_prev
      from public.tarifa_granel g
     where g.segmento_id = new.segmento_id
       and g.id <> new.id and g.vigente_desde < new.vigente_desde
     order by g.vigente_desde desc limit 1;
  end if;
  insert into public.tarifa_cambio (tipo, calibre_id, segmento_id, precio_anterior, precio_nuevo, desde, cambiado_por)
  values ('granel', null, new.segmento_id, v_prev, new.precio_usd_litro, new.vigente_desde, coalesce(auth.uid(), new.creado_por));
  return new;
end $$;

drop trigger if exists tr_tarifa_llenado_bitacora on public.tarifa_llenado;
create trigger tr_tarifa_llenado_bitacora after insert or update on public.tarifa_llenado
  for each row execute function public.fn_tarifa_llenado_bitacora();

drop trigger if exists tr_tarifa_granel_bitacora on public.tarifa_granel;
create trigger tr_tarifa_granel_bitacora after insert or update on public.tarifa_granel
  for each row execute function public.fn_tarifa_granel_bitacora();

-- 3) El cambio de granel también deja creado_por
create or replace function public.fn_tarifa_granel_cambiar(p_segmento_id uuid, p_precio_usd_litro numeric, p_desde date)
returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if not public.fn_es_admin_general() then
    raise exception 'Sólo el administrador general cambia las tarifas.' using errcode = '42501';
  end if;
  if p_precio_usd_litro is null or p_precio_usd_litro <= 0 then
    raise exception 'El precio tiene que ser mayor que cero' using errcode = '23514';
  end if;
  if p_desde is null or p_desde < (now() at time zone 'America/Caracas')::date then
    raise exception 'La fecha no puede ser anterior a hoy' using errcode = '23514';
  end if;

  select id into v_id from public.tarifa_granel
   where segmento_id = p_segmento_id and vigente_desde = p_desde limit 1;
  if v_id is not null then
    update public.tarifa_granel set precio_usd_litro = p_precio_usd_litro where id = v_id;
    return v_id;
  end if;

  update public.tarifa_granel set vigente_hasta = p_desde - 1
   where segmento_id = p_segmento_id and vigente_hasta is null;
  insert into public.tarifa_granel (segmento_id, precio_usd_litro, vigente_desde, vigente_hasta, creado_por)
  values (p_segmento_id, p_precio_usd_litro, p_desde, null, v_uid) returning id into v_id;
  return v_id;
end $$;

-- 4) Historial para la pantalla
create or replace function public.fn_tarifas_historial(p_limite integer default 40)
returns table (cambiado_en timestamptz, tipo text, detalle text, precio_anterior numeric, precio_nuevo numeric, desde date, usuario text)
language sql stable security definer set search_path to 'public','pg_temp' as $$
  select c.cambiado_en,
         c.tipo,
         case when c.tipo = 'granel' then coalesce(s.nombre, c.segmento_id::text)
              else coalesce(k.codigo, '—') || coalesce(' · ' || trim(to_char(k.kg, 'FM9999990')) || ' kg', '')
         end as detalle,
         c.precio_anterior, c.precio_nuevo, c.desde,
         coalesce(u.nombre, '—') as usuario
    from public.tarifa_cambio c
    left join public.calibre k on k.id = c.calibre_id
    left join public.segmento s on s.id = c.segmento_id
    left join public.usuario u on u.id = c.cambiado_por
   where public.fn_usuario_activo()
   order by c.cambiado_en desc
   limit greatest(1, least(coalesce(p_limite, 40), 200));
$$;

revoke all on function public.fn_tarifas_historial(integer) from public, anon;
grant execute on function public.fn_tarifas_historial(integer) to authenticated, service_role;
revoke all on function public.fn_pedido_precios_actuales(uuid) from public, anon;
grant execute on function public.fn_pedido_precios_actuales(uuid) to authenticated, service_role;
revoke all on function public.fn_cobrar_pedido(uuid, boolean) from public, anon;
grant execute on function public.fn_cobrar_pedido(uuid, boolean) to authenticated, service_role;

commit;
