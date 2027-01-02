
-- Una aplicación por pago era la regla vieja: un pago con venta cubre esa
-- factura, un pago sin venta reparte entre varias del mismo cliente.
alter table public.aplicacion_pago drop constraint if exists aplicacion_pago_pago_id_key;

create or replace function public.fn_aplicacion_pago_validar() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_cxc public.cuenta_por_cobrar%rowtype; v_venta_pago uuid; v_cliente_pago uuid;
begin
  select * into v_cxc from public.cuenta_por_cobrar c where c.id = new.cuenta_id for update;
  if not found then raise exception 'La cuenta por cobrar % no existe', new.cuenta_id; end if;
  if v_cxc.estado = 'anulada' then
    raise exception 'La cuenta por cobrar % está anulada', v_cxc.id using errcode = '23514';
  end if;
  select p.venta_id, p.cliente_id into v_venta_pago, v_cliente_pago from public.pago p where p.id = new.pago_id;
  if v_venta_pago is not null then
    if v_venta_pago is distinct from v_cxc.venta_id then
      raise exception 'El pago % es de la venta % y la cuenta es de la venta %: un pago cubre una sola factura', new.pago_id, v_venta_pago, v_cxc.venta_id using errcode = '23514';
    end if;
  elsif v_cliente_pago is distinct from v_cxc.cliente_id then
    raise exception 'La cuenta % no es del cliente del pago %', new.cuenta_id, new.pago_id using errcode = '23514';
  end if;
  if new.monto_usd > v_cxc.saldo_usd then
    raise exception 'El abono de % USD excede el saldo de % USD de la cuenta %', new.monto_usd, v_cxc.saldo_usd, v_cxc.id using errcode = '23514';
  end if;
  return new;
end $function$;
