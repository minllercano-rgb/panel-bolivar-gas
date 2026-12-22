-- Rollback de 3.8 (tarifas: historial de cambios y precio recalculado al cobrar)
-- Deja la base como estaba antes de la migración 3.8.

begin;

drop trigger if exists tr_tarifa_llenado_bitacora on public.tarifa_llenado;
drop trigger if exists tr_tarifa_granel_bitacora on public.tarifa_granel;
drop function if exists public.fn_tarifa_llenado_bitacora();
drop function if exists public.fn_tarifa_granel_bitacora();
drop function if exists public.fn_tarifas_historial(integer);
drop function if exists public.fn_pedido_precios_actuales(uuid);
drop function if exists public.fn_cobrar_pedido(uuid, boolean);
drop table if exists public.tarifa_cambio;

-- fn_tarifa_granel_cambiar vuelve a su versión anterior (sin creado_por)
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
  insert into public.tarifa_granel (segmento_id, precio_usd_litro, vigente_desde, vigente_hasta)
  values (p_segmento_id, p_precio_usd_litro, p_desde, null) returning id into v_id;
  return v_id;
end $$;

commit;
