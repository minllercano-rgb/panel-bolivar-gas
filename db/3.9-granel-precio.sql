-- 3.9  El aviso de precio al cobrar también cubre el granel
-- (las funciones de la 3.8 del agente anterior solo miraban las líneas de recarga)

begin;

create or replace function public.fn_pedido_precios_cambiados(p_pedido_id uuid)
returns jsonb language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_ped public.pedido%rowtype; v_res jsonb; v_hoy date := (now() at time zone 'America/Caracas')::date;
begin
  select * into v_ped from public.pedido p where p.id = p_pedido_id;
  if not found then raise exception 'El pedido % no existe', p_pedido_id using errcode = '23503'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'linea', d.linea,
           'calibre', case when d.tipo = 'recarga' then coalesce(c.codigo, 'Recarga') else 'Granel' end,
           'antes', d.precio_unitario_usd,
           'ahora', x.precio
         ) order by d.linea), '[]'::jsonb)
    into v_res
    from public.pedido_linea d
    left join public.calibre c on c.id = d.calibre_id
    cross join lateral (
      select case when d.tipo = 'recarga'
        then public.fn_tarifa_llenado(d.calibre_id, v_ped.segmento_id, v_hoy)
        else public.fn_tarifa_granel(v_ped.segmento_id, v_hoy) end as precio
    ) x
   where d.pedido_id = p_pedido_id
     and d.precio_unitario_usd is distinct from x.precio;
  return v_res;
end $$;

create or replace function public.fn_pedido_actualizar_precios(p_pedido_id uuid)
returns integer language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_ped public.pedido%rowtype; v_hoy date := (now() at time zone 'America/Caracas')::date; v_n int := 0; v_n2 int := 0;
begin
  select * into v_ped from public.pedido p where p.id = p_pedido_id for update;
  if not found then raise exception 'El pedido % no existe', p_pedido_id using errcode = '23503'; end if;
  perform public.fn_exigir_operacion(v_ped.planta_id);
  if v_ped.estado in ('facturado', 'anulado') then
    raise exception 'El pedido % ya está %: no se le cambian los precios', v_ped.numero_visible, v_ped.estado using errcode = '23514';
  end if;

  update public.pedido_linea d
     set precio_unitario_usd = public.fn_tarifa_llenado(d.calibre_id, v_ped.segmento_id, v_hoy),
         subtotal_usd = round(public.fn_tarifa_llenado(d.calibre_id, v_ped.segmento_id, v_hoy) * d.cantidad, 2)
   where d.pedido_id = p_pedido_id and d.tipo = 'recarga'
     and d.precio_unitario_usd is distinct from public.fn_tarifa_llenado(d.calibre_id, v_ped.segmento_id, v_hoy);
  get diagnostics v_n = row_count;

  update public.pedido_linea d
     set precio_unitario_usd = public.fn_tarifa_granel(v_ped.segmento_id, v_hoy),
         subtotal_usd = round(public.fn_tarifa_granel(v_ped.segmento_id, v_hoy) * d.litros, 2)
   where d.pedido_id = p_pedido_id and d.tipo = 'granel'
     and d.precio_unitario_usd is distinct from public.fn_tarifa_granel(v_ped.segmento_id, v_hoy);
  get diagnostics v_n2 = row_count;

  update public.pedido p
     set monto_usd = (select coalesce(sum(subtotal_usd), 0) from public.pedido_linea l where l.pedido_id = p.id)
   where p.id = p_pedido_id;

  return v_n + v_n2;
end $$;

commit;
