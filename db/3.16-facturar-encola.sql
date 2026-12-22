alter function public.fn_facturar_pedido(uuid, timestamptz) rename to fn_facturar_pedido_base;

create or replace function public.fn_facturar_pedido(p_pedido_id uuid, p_fecha timestamptz default now())
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_venta_id uuid;
  v_total numeric(14,2);
  v_tasa numeric(16,4);
  v_fecha_neg date;
  v_uid uuid;
  v_planta uuid;
begin
  v_venta_id := public.fn_facturar_pedido_base(p_pedido_id, p_fecha);
  select v.monto_usd, v.tasa_cambio, v.fecha_negocio, v.planta_id
    into v_total, v_tasa, v_fecha_neg, v_planta
    from public.venta v where v.id = v_venta_id;
  v_uid := public.fn_exigir_operacion(v_planta);

  -- La venta y su documento fiscal son el mismo acto: si la venta existe, el documento existe.
  -- Sólo se encola en el ambiente de prueba; producción sigue dependiendo de abrir el candado a mano.
  if exists (select 1 from public.fiscal_config f where f.ambiente = 'prueba' and f.en_uso) then
    insert into public.documento_fiscal
      (venta_id, tipo, ambiente, estado, monto_usd, monto_ves, tasa_cambio, fecha_negocio, transaccion_id, creado_por)
    values
      (v_venta_id, 'factura', 'prueba', 'pendiente', v_total, round(v_total * v_tasa, 2), v_tasa, v_fecha_neg, gen_random_uuid(), v_uid);
  end if;

  return v_venta_id;
end $$;

grant execute on function public.fn_facturar_pedido(uuid, timestamptz) to authenticated;
select 'ok facturar' as info;
