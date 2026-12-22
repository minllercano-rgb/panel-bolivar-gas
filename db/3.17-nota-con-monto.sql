drop function if exists public.fn_fiscal_nota(uuid, public.fiscal_tipo_documento, text);

create or replace function public.fn_fiscal_nota(
  p_venta_id uuid,
  p_tipo public.fiscal_tipo_documento,
  p_motivo text,
  p_monto_usd numeric default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_ambiente public.fiscal_ambiente;
  v_factura public.documento_fiscal%rowtype;
  v_venta public.venta%rowtype;
  v_numero text;
  v_id uuid;
  v_monto numeric(14,2);
  v_ya numeric(14,2);
  v_resto numeric(14,2);
begin
  if v_uid is null then raise exception 'Se requiere un usuario autenticado.' using errcode = '42501'; end if;
  if p_tipo not in ('nota_credito', 'nota_debito') then
    raise exception 'Solo se emiten notas de crédito o de débito.' using errcode = '23514';
  end if;
  if p_motivo is null or length(btrim(p_motivo)) < 5 then
    raise exception 'La nota necesita un motivo.' using errcode = '23514';
  end if;

  select * into v_factura from public.documento_fiscal d where d.venta_id = p_venta_id and d.tipo = 'factura';
  if not found then raise exception 'La venta no tiene factura emitida: no se puede hacer una nota.' using errcode = '23514'; end if;
  if v_factura.estado <> 'enviado' then raise exception 'La factura todavía no está enviada: no se puede hacer una nota.' using errcode = '23514'; end if;

  select * into v_venta from public.venta v where v.id = p_venta_id;

  -- Lo ya acreditado: notas de crédito vivas (pendientes o enviadas) sobre esta venta.
  select coalesce(sum(d.monto_usd), 0) into v_ya
    from public.documento_fiscal d
   where d.venta_id = p_venta_id and d.tipo = 'nota_credito' and d.estado <> 'anulado';
  v_resto := greatest(v_venta.monto_usd - v_ya, 0);

  v_monto := coalesce(p_monto_usd, v_resto);
  if v_monto <= 0 then
    raise exception 'La venta ya está acreditada por completo.' using errcode = '23514';
  end if;
  if v_monto > v_resto + 0.005 then
    raise exception 'La nota no puede superar lo que queda por acreditar (% USD).', round(v_resto, 2) using errcode = '23514';
  end if;

  v_ambiente := public.fn_fiscal_ambiente();
  v_numero := public.fn_fiscal_siguiente_documento(v_ambiente, '');

  insert into public.documento_fiscal
    (venta_id, documento_origen_id, tipo, ambiente, estado, numero_documento, fecha_negocio,
     monto_usd, monto_ves, tasa_cambio, proximo_intento, motivo_anulacion, creado_por)
  values
    (p_venta_id, v_factura.id, p_tipo, v_ambiente, 'pendiente', v_numero::bigint, v_venta.fecha_negocio,
     v_monto, round(v_monto * v_venta.tasa_cambio, 2), v_venta.tasa_cambio, now(), p_motivo, v_uid)
  returning id into v_id;

  insert into public.documento_fiscal_evento (documento_id, intento, accion, resultado, mensaje)
  values (v_id, 0, 'encolar_nota', 'ok',
    'Nota ' || p_tipo || ' por ' || round(v_monto, 2) || ' USD sobre la factura ' || coalesce(v_factura.numero_documento::text, '?')
    || case when abs(v_monto - v_resto) < 0.005 then ' (total: anula la venta y devuelve el gas)' else ' (parcial)' end);

  return v_id;
end $$;

grant execute on function public.fn_fiscal_nota(uuid, public.fiscal_tipo_documento, text, numeric) to authenticated;
select 'nota ok' as info;
