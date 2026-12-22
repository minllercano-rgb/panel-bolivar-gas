-- 3.10  El disparador del precio valida solo al crear la línea
-- Motivo: al cobrar, fn_pedido_actualizar_precios pone la tarifa de hoy; si el pedido
-- es de un día anterior, la validación contra la fecha de negocio del pedido lo rechazaba.
-- Rollback: 3.10-trigger-precio-rollback.sql

begin;

create or replace function public.fn_pedido_linea_validar_precio()
returns trigger language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_segmento uuid; v_fecha date; v_tarifa numeric(12,4); v_esperado numeric(14,2);
begin
  -- El precio de una línea se valida cuando se crea. Al cobrar, el precio lo pone
  -- fn_pedido_actualizar_precios con la tarifa del día, que puede no ser la del pedido.
  if tg_op <> 'INSERT' then
    return new;
  end if;

  select c.segmento_id, p.fecha_negocio into v_segmento, v_fecha
    from public.pedido p join public.cliente c on c.id = p.cliente_id
   where p.id = new.pedido_id;
  if v_segmento is null then
    raise exception 'No se pudo leer el segmento del cliente del pedido %.', new.pedido_id using errcode = '23514';
  end if;
  if new.tipo = 'recarga' then
    v_tarifa := public.fn_tarifa_llenado(new.calibre_id, v_segmento, v_fecha);
  else
    v_tarifa := public.fn_tarifa_granel(v_segmento, v_fecha);
  end if;
  if v_tarifa is null then
    raise exception 'No hay tarifa de % vigente para el segmento del cliente en la fecha %.', new.tipo, v_fecha using errcode = '23514';
  end if;
  if abs(new.precio_unitario_usd - v_tarifa) > 0.0001 then
    raise exception 'El precio de la línea (%) no es la tarifa del segmento (% para % al %).', new.precio_unitario_usd, v_tarifa, new.tipo, v_fecha using errcode = '23514';
  end if;
  v_esperado := round(v_tarifa * case when new.tipo = 'recarga' then new.cantidad else new.litros end, 2);
  if abs(new.subtotal_usd - v_esperado) > 0.01 then
    raise exception 'El subtotal de la línea (%) no cuadra con la tarifa: se esperaba %.', new.subtotal_usd, v_esperado using errcode = '23514';
  end if;
  return new;
end $$;

commit;
