-- 3.38 · Anular una venta que fue pagada dentro de un abono de varias facturas
-- La venta queda bloqueada mientras tenga un pago activo, venga de la propia
-- venta o de un abono que cubrió varias. Se conserva todo lo demás:
-- envases, gas de los llenados, granel, cuenta por cobrar, despacho y venta.
create or replace function public.fn_anular_venta(p_venta_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  v_uid uuid; v_venta public.venta%rowtype; v_kardex public.kardex_tanque%rowtype;
  v_envase public.envase%rowtype; v_mov public.envase_movimiento%rowtype;
  v_env_id uuid; v_llen_id uuid; v_lineas int := 0;
begin
  perform public.fn_exigir_modulo('anulaciones');
  select * into v_venta from public.venta v where v.id = p_venta_id for update;
  if not found then raise exception 'La venta % no existe', p_venta_id; end if;
  v_uid := public.fn_exigir_operacion(v_venta.planta_id);
  if v_venta.estado = 'anulada' then
    raise exception 'La venta % ya está anulada', v_venta.numero_visible using errcode = '23514';
  end if;
  if p_motivo is null or length(btrim(p_motivo)) < 5 then
    raise exception 'La anulación requiere un motivo' using errcode = '23514';
  end if;
  -- Un pago activo puede venir de la propia venta o de un abono que cubrió
  -- varias facturas: en los dos casos la venta no se anula hasta anular el pago.
  if exists (select 1 from public.pago p where p.venta_id = p_venta_id and p.estado = 'activo')
     or exists (select 1 from public.aplicacion_pago a
                  join public.cuenta_por_cobrar c on c.id = a.cuenta_id
                  join public.pago p on p.id = a.pago_id
                 where c.venta_id = p_venta_id and a.estado = 'activo' and p.estado = 'activo') then
    raise exception 'La venta % tiene pagos activos: anule primero los pagos', v_venta.numero_visible using errcode = '23514';
  end if;
  if v_venta.tipo = 'cilindro_nuevo' then
    raise exception 'La anulación de cilindro nuevo todavía no está implementada' using errcode = '0A000';
  end if;

  -- Envases: si la venta salió con cilindros identificados, vuelven al patio.
  if v_venta.tipo = 'recarga' then
    for v_env_id in select d.envase_id from public.venta_detalle d where d.venta_id = p_venta_id and d.envase_id is not null loop
      select * into v_envase from public.envase e where e.id = v_env_id for update;
      if v_envase.cliente_id <> v_venta.cliente_id or v_envase.ubicacion <> 'poder_cliente' or v_envase.estado <> 'lleno' then
        raise exception 'No se puede anular: el envase % ya no está lleno en poder del cliente (%, %)', v_envase.codigo, v_envase.estado, v_envase.ubicacion using errcode = '23514';
      end if;
      select * into v_mov from public.envase_movimiento m
       where m.venta_id = p_venta_id and m.envase_id = v_envase.id and m.tipo = 'salida_recarga' and m.anula_movimiento_id is null limit 1;
      insert into public.envase_movimiento (envase_id, tipo, estado_nuevo, ubicacion_nueva, planta_id, venta_id, usuario_id, motivo, anula_movimiento_id)
      values (v_envase.id, 'ajuste', 'lleno', 'planta', v_venta.planta_id, p_venta_id, v_uid, p_motivo, v_mov.id);
    end loop;
  end if;

  -- Gas: cada llenado que esta venta descontó vuelve al tanque.
  for v_llen_id in select l.id from public.llenado l where l.venta_id = p_venta_id and l.estado <> 'anulado' order by l.fecha loop
    insert into public.kardex_tanque (tanque_id, tipo, litros, fecha, usuario_id, anula_kardex_id, motivo)
    select k.tanque_id, k.tipo, -k.litros, now(), v_uid, k.id, 'Anulación de la venta ' || v_venta.numero_visible || ': ' || p_motivo
      from public.kardex_tanque k where k.llenado_id = v_llen_id and k.anula_kardex_id is null;
    update public.llenado set estado = 'anulado', anulado_por = v_uid, anulado_en = now(), motivo_anulacion = p_motivo
     where id = v_llen_id;
    v_lineas := v_lineas + 1;
  end loop;

  -- Granel: el kardex de la venta se revierte igual que antes.
  if v_venta.tipo = 'granel' then
    select * into v_kardex from public.kardex_tanque k where k.venta_id = p_venta_id and k.anula_kardex_id is null;
    if found then
      insert into public.kardex_tanque (tanque_id, tipo, litros, fecha, usuario_id, anula_kardex_id, motivo)
      values (v_kardex.tanque_id, v_kardex.tipo, -v_kardex.litros, now(), v_uid, v_kardex.id, p_motivo);
    end if;
  end if;

  update public.cuenta_por_cobrar set estado = 'anulada' where venta_id = p_venta_id and estado in ('pendiente', 'parcial');
  update public.despacho set estado = 'anulado', comision_pct = 0, comision_usd = 0 where venta_id = p_venta_id;
  update public.venta set estado = 'anulada', anulada_por = v_uid, anulada_en = now(), motivo_anulacion = p_motivo where id = p_venta_id;
end;
$function$;
