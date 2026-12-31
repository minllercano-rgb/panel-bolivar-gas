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

-- El despacho de retiro no tiene prestador ni chofer: se sueltan esas columnas
-- y se exige lo que corresponde a cada tipo de entrega.
alter table public.despacho alter column prestador_id drop not null;
alter table public.despacho alter column chofer_id drop not null;
alter table public.despacho drop constraint if exists despacho_entrega_chk;
alter table public.despacho add constraint despacho_entrega_chk check (
  (tipo_entrega = 'retiro'
     and retirado_por_nombre is not null and length(btrim(retirado_por_nombre)) >= 3
     and retirado_por_documento is not null and length(btrim(retirado_por_documento)) >= 5)
  or (tipo_entrega = 'domicilio' and prestador_id is not null and chofer_id is not null)
);

-- La comisión es del chofer: en un retiro no hay chofer ni comisión.
create or replace function public.fn_despacho_comision() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_chofer public.chofer%rowtype; v_prestador public.prestador%rowtype; v_monto numeric(14,2);
begin
  if new.tipo_entrega = 'retiro' then
    new.comision_pct := 0;
    new.comision_usd := 0;
    return new;
  end if;
  select * into v_chofer from public.chofer c where c.id = new.chofer_id;
  if not found then raise exception 'El chofer % no existe', new.chofer_id; end if;
  select * into v_prestador from public.prestador p where p.id = new.prestador_id;
  if not found then raise exception 'El prestador % no existe', new.prestador_id; end if;
  if v_chofer.prestador_id is not null and v_chofer.prestador_id <> new.prestador_id then
    raise exception 'El chofer % no pertenece al prestador %', v_chofer.nombre, v_prestador.nombre using errcode = '23514';
  end if;
  if v_prestador.tipo = 'propio' then
    new.comision_pct := 0;
  elsif new.comision_pct is null then
    new.comision_pct := v_chofer.comision_pct;
  end if;
  select v.monto_usd into v_monto from public.venta v where v.id = new.venta_id;
  new.comision_usd := round(coalesce(v_monto, 0) * new.comision_pct / 100.0, 2);
  return new;
end $function$;

-- El crédito deja de estar atado al segmento también en la validación general
-- del cliente; se mantiene que lo apruebe un administrador.
create or replace function public.fn_cliente_validar() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_comercial boolean; v_comunal boolean; v_num int;
begin
  select (codigo = 'comercial') into v_comercial from public.segmento where id = new.segmento_id;
  select (codigo = 'comunal') into v_comunal from public.segmento where id = new.segmento_id;
  if new.codigo is null or btrim(new.codigo) = '' then
    v_num := nextval('public.seq_cliente_codigo')::int;
    new.codigo := 'CL-' || lpad(v_num::text, 4, '0');
  end if;
  if coalesce(v_comercial, false) and (new.rif is null or length(btrim(new.rif)) < 6) then
    raise exception 'Un cliente comercial necesita RIF.' using errcode = '23514';
  end if;
  if new.es_credito and coalesce(public.fn_mi_rango(), 0) < 60
     and (new.credito_aprobado_por is null or new.credito_aprobado_por = auth.uid()
          or coalesce(public.fn_rango_usuario(new.credito_aprobado_por), 0) < 60) then
    raise exception 'El credito lo aprueba un administrador.' using errcode = '42501';
  end if;
  return new;
end $function$;
