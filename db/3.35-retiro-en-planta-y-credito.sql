-- 3.35 · Retiro en planta y crédito para cualquier segmento
-- 1) Un pedido se puede entregar en la planta: sin prestador, sin chofer y sin camión.
--    Se registra quién lo retira (nombre y cédula o RIF) y cuándo se entregó.
alter table public.despacho
  add column if not exists tipo_entrega text not null default 'domicilio',
  add column if not exists retirado_por_nombre text,
  add column if not exists retirado_por_documento text,
  add column if not exists retirado_en timestamp with time zone;

alter table public.despacho drop constraint if exists despacho_tipo_entrega_chk;
alter table public.despacho add constraint despacho_tipo_entrega_chk
  check (tipo_entrega in ('domicilio', 'retiro'));

create or replace function public.fn_retirar_pedido(
  p_pedido_id uuid,
  p_nombre text,
  p_documento text,
  p_fecha timestamp with time zone default now()
) returns uuid
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  v_uid uuid;
  v_pedido public.pedido%rowtype;
  v_despacho uuid;
begin
  select * into v_pedido from public.pedido p where p.id = p_pedido_id for update;
  if not found then
    raise exception 'El pedido % no existe', p_pedido_id;
  end if;
  v_uid := public.fn_exigir_operacion(v_pedido.planta_id);
  if v_pedido.estado <> 'pendiente' then
    raise exception 'Sólo un pedido pendiente se entrega en planta (estado: %)', v_pedido.estado using errcode = '23514';
  end if;
  if coalesce(btrim(p_nombre), '') = '' or length(btrim(p_nombre)) < 3 then
    raise exception 'Escribe el nombre de quien retira el pedido' using errcode = '23514';
  end if;
  if coalesce(btrim(p_documento), '') = '' or length(btrim(p_documento)) < 5 then
    raise exception 'Escribe la cédula o el RIF de quien retira' using errcode = '23514';
  end if;
  if exists (select 1 from public.despacho d where d.pedido_id = p_pedido_id and d.estado <> 'anulado') then
    raise exception 'El pedido % ya tiene un despacho', v_pedido.numero_visible using errcode = '23514';
  end if;

  insert into public.despacho (
    pedido_id, planta_id, tipo_entrega, estado, fecha_programada, fecha_entrega,
    retirado_por_nombre, retirado_por_documento, retirado_en, observaciones
  ) values (
    p_pedido_id, v_pedido.planta_id, 'retiro', 'entregado', p_fecha, p_fecha,
    btrim(p_nombre), btrim(p_documento), p_fecha, 'Retiro en planta'
  ) returning id into v_despacho;

  update public.pedido set estado = 'entregado' where id = p_pedido_id;
  return v_despacho;
end;
$function$;

-- 2) El crédito deja de ser exclusivo del segmento comercial: cualquier cliente
--    puede tenerlo con límite y aprobación de un administrador. Un comunal sin
--    crédito sigue siendo sólo de contado.
create or replace function public.fn_cliente_validar_credito() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
begin
  if new.es_credito then
    if coalesce(new.limite_credito_usd, 0) <= 0 then
      raise exception 'Un cliente con crédito necesita un límite mayor que cero' using errcode = '23514';
    end if;
    if (tg_op = 'INSERT' or not coalesce(old.es_credito, false))
       and new.credito_aprobado_por is null then
      raise exception 'El crédito lo tiene que aprobar un administrador' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;
