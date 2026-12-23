-- 3.24 · Rango autorizado de numeros de control (una sola serie para toda la empresa)
-- La imprenta autoriza el talonario por RIF: un solo rango que comparten todas
-- las plantas y todos los tipos de documento. El numero de documento y el de
-- control se reservan en la MISMA transaccion, asi las dos secuencias avanzan
-- juntas y en el mismo orden. Al llegar al final del rango la base rechaza la
-- facturacion. El proveedor manda: si devuelve un control distinto del
-- reservado, el contador se corrige a lo que el devolvio (trigger).

-- g1
alter table public.fiscal_serie alter column planta_id drop not null;

-- m1
alter table public.documento_fiscal add column if not exists control_reservado bigint;
alter table public.documento_fiscal add column if not exists control_serie_id uuid references public.fiscal_serie(id);

create or replace function public.fn_fiscal_serie_de(p_ambiente public.fiscal_ambiente, p_tipo public.fiscal_tipo_documento)
returns public.fiscal_serie language sql stable security definer set search_path to 'public','pg_temp' as $f$
  select s.* from public.fiscal_serie s
   where s.ambiente = p_ambiente and s.tipo_documento = p_tipo and s.activo
   order by s.creado_en desc limit 1;
$f$;

create or replace function public.fn_fiscal_reservar_control(p_ambiente public.fiscal_ambiente, p_tipo public.fiscal_tipo_documento)
returns table(numero bigint, serie_id uuid, prefijo text)
language plpgsql security definer set search_path to 'public','pg_temp' as $f$
declare v_serie public.fiscal_serie;
begin
  select * into v_serie from public.fiscal_serie s
   where s.ambiente = p_ambiente and s.tipo_documento = p_tipo and s.activo
   order by s.creado_en desc limit 1
   for update;
  if v_serie.id is null then
    return;  -- sin serie autorizada cargada: se sigue como antes
  end if;
  if v_serie.siguiente > v_serie.rango_hasta then
    raise exception 'Se agotó el rango de números de control autorizado (% a %). Cargá el siguiente talonario antes de facturar.',
      v_serie.rango_desde, v_serie.rango_hasta using errcode='23514';
  end if;
  update public.fiscal_serie set siguiente = v_serie.siguiente + 1 where id = v_serie.id;
  return query select v_serie.siguiente, v_serie.id, coalesce(v_serie.numero_control_prefijo, '');
end $f$;

-- g2
create or replace function public.fn_fiscal_reservar_control(
  p_ambiente public.fiscal_ambiente, p_tipo public.fiscal_tipo_documento, p_planta_id uuid)
returns table(numero bigint, serie_id uuid, prefijo text)
language plpgsql security definer set search_path to 'public','pg_temp' as $f$
declare v_serie public.fiscal_serie;
begin
  -- Se prefiere la serie del tipo de documento; si no hay, sirve la serie
  -- compartida del ambiente (una sola para facturas y notas, como el proveedor).
  select * into v_serie from public.fiscal_serie s
   where s.ambiente = p_ambiente and s.activo
     and (s.planta_id = p_planta_id or s.planta_id is null)
   order by (s.tipo_documento = p_tipo) desc, (s.planta_id is not null) desc, s.creado_en desc
   limit 1
   for update;
  if v_serie.id is null then return; end if;
  if v_serie.siguiente > v_serie.rango_hasta then
    raise exception 'Se agoto el rango de numeros de control autorizado (% a %). Carga el siguiente talonario antes de facturar.',
      v_serie.rango_desde, v_serie.rango_hasta using errcode='23514';
  end if;
  update public.fiscal_serie set siguiente = v_serie.siguiente + 1 where id = v_serie.id;
  return query select v_serie.siguiente, v_serie.id, coalesce(v_serie.numero_control_prefijo, '');
end $f$;

-- wrap
create or replace function public.fn_fiscal_reservar_control(p_ambiente public.fiscal_ambiente, p_tipo public.fiscal_tipo_documento)
returns table(numero bigint, serie_id uuid, prefijo text)
language sql security definer set search_path to 'public','pg_temp' as $f$
  select * from public.fn_fiscal_reservar_control(p_ambiente, p_tipo, null::uuid);
$f$;

-- m2
create or replace view public.v_fiscal_series as
select s.id, s.ambiente, s.tipo_documento::text as tipo_documento, s.serie,
       coalesce(s.numero_control_prefijo,'') as prefijo,
       s.rango_desde, s.rango_hasta, s.siguiente,
       greatest(s.siguiente - s.rango_desde, 0) as consumidos,
       greatest(s.rango_hasta - s.siguiente + 1, 0) as restantes,
       case
         when s.siguiente > s.rango_hasta then 'agotada'
         when (s.rango_hasta - s.siguiente + 1) <= 100 then 'por_agotarse'
         else 'ok'
       end as estado,
       s.activo
from public.fiscal_serie s;

-- m4
create or replace function public.fn_fiscal_resultado(p_documento_id uuid, p_exito boolean, p_codigo text default null,
  p_mensaje text default null, p_numero_control text default null, p_respuesta jsonb default null)
returns public.fiscal_estado language plpgsql security definer set search_path to 'public','pg_temp' as $function$
declare
  v_doc public.documento_fiscal%rowtype;
  v_estado public.fiscal_estado;
  v_accion text;
  v_recibido bigint;
  v_serie public.fiscal_serie;
begin
  select * into v_doc from public.documento_fiscal d where d.id = p_documento_id for update;
  if not found then raise exception 'El documento fiscal % no existe', p_documento_id using errcode = '23503'; end if;

  if p_exito then
    v_estado := 'enviado';
    if v_doc.control_reservado is not null and p_numero_control is not null then
      v_recibido := nullif(regexp_replace(p_numero_control, '\D', '', 'g'), '')::bigint;
      if v_doc.control_serie_id is not null then
        select * into v_serie from public.fiscal_serie s where s.id = v_doc.control_serie_id;
        if v_recibido is not null and (v_recibido < v_serie.rango_desde or v_recibido > v_serie.rango_hasta) then
          insert into public.documento_fiscal_evento (documento_id, intento, accion, resultado, mensaje)
          values (p_documento_id, v_doc.intentos, 'control_fuera_de_rango', 'error',
            'El proveedor devolvio el control ' || p_numero_control || ', fuera del rango autorizado '
            || v_serie.rango_desde || ' a ' || v_serie.rango_hasta || '.');
        end if;
      end if;
      if v_recibido is not null and v_recibido <> v_doc.control_reservado then
        insert into public.documento_fiscal_evento (documento_id, intento, accion, resultado, mensaje)
        values (p_documento_id, v_doc.intentos, 'control_distinto', 'error',
          'Se reservo el control ' || v_doc.control_reservado || ' y el proveedor devolvio ' || p_numero_control || '.');
      end if;
    end if;
    update public.documento_fiscal set estado = 'enviado',
      numero_control = coalesce(p_numero_control, numero_control), codigo_proveedor = p_codigo,
      mensaje_proveedor = p_mensaje, respuesta = p_respuesta, emitido_en = now(),
      ultimo_error = null, proximo_intento = null, actualizado_en = now()
    where id = p_documento_id;
    v_accion := 'emision';
  elsif p_codigo = '203' then
    v_estado := 'rechazado';
    update public.documento_fiscal set estado = 'rechazado', codigo_proveedor = p_codigo,
      mensaje_proveedor = p_mensaje, respuesta = p_respuesta, ultimo_error = p_mensaje,
      proximo_intento = null, actualizado_en = now()
    where id = p_documento_id;
    v_accion := 'rechazo';
  else
    v_estado := 'pendiente';
    update public.documento_fiscal set estado = 'pendiente', codigo_proveedor = p_codigo,
      mensaje_proveedor = p_mensaje, respuesta = coalesce(p_respuesta, respuesta),
      ultimo_error = coalesce(p_mensaje, 'sin respuesta del proveedor'),
      proximo_intento = now() + public.fn_fiscal_espera(intentos), actualizado_en = now()
    where id = p_documento_id;
    v_accion := case when p_codigo = '99' then 'ya_llego' else 'reintento' end;
  end if;
  insert into public.documento_fiscal_evento (documento_id, intento, accion, resultado, codigo, mensaje)
  values (p_documento_id, v_doc.intentos, v_accion, case when p_exito then 'ok' else 'error' end, p_codigo, p_mensaje);
  return v_estado;
end; $function$;

-- g3
create or replace function public.tr_fiscal_control_corregir() returns trigger
language plpgsql security definer set search_path to 'public','pg_temp' as $t$
declare v_rec bigint;
begin
  if new.numero_control is not null and new.control_serie_id is not null
     and (old.numero_control is distinct from new.numero_control) then
    v_rec := nullif(regexp_replace(new.numero_control, '\D', '', 'g'), '')::bigint;
    if v_rec is not null then
      update public.fiscal_serie
         set siguiente = greatest(siguiente, v_rec + 1)
       where id = new.control_serie_id;
    end if;
  end if;
  return new;
end $t$;

drop trigger if exists tr_fiscal_control_corregir on public.documento_fiscal;
create trigger tr_fiscal_control_corregir
  after update of numero_control on public.documento_fiscal
  for each row execute function public.tr_fiscal_control_corregir();

-- m5b
create or replace function public.fn_fiscal_encolar(p_venta_id uuid, p_tipo public.fiscal_tipo_documento default 'factura')
returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $function$
declare
  v_uid uuid := auth.uid();
  v_ambiente public.fiscal_ambiente;
  v_venta public.venta%rowtype;
  v_numero text;
  v_ctrl record;
  v_id uuid;
begin
  if v_uid is null then raise exception 'Se requiere un usuario autenticado.' using errcode = '42501'; end if;
  select * into v_venta from public.venta v where v.id = p_venta_id;
  perform public.fn_exigir_operacion(v_venta.planta_id);
  if not found then raise exception 'La venta % no existe', p_venta_id using errcode = '23503'; end if;
  if v_venta.estado <> 'emitida' then raise exception 'No se puede facturar una venta anulada.' using errcode = '23514'; end if;
  v_ambiente := public.fn_fiscal_ambiente();
  if v_ambiente is null then raise exception 'No hay ambiente fiscal en uso. Active uno antes de facturar.' using errcode = '23514'; end if;
  v_numero := public.fn_fiscal_siguiente_documento(v_ambiente, '');
  select * into v_ctrl from public.fn_fiscal_reservar_control(v_ambiente, p_tipo, v_venta.planta_id);
  insert into public.documento_fiscal (venta_id, tipo, ambiente, estado, numero_documento,
    control_reservado, control_serie_id, fecha_negocio, monto_usd, monto_ves, tasa_cambio, proximo_intento, creado_por)
  values (p_venta_id, p_tipo, v_ambiente, 'pendiente', v_numero::bigint,
    v_ctrl.numero, v_ctrl.serie_id, v_venta.fecha_negocio, v_venta.monto_usd, v_venta.monto_ves, v_venta.tasa_cambio, now(), v_uid)
  returning id into v_id;
  insert into public.documento_fiscal_evento (documento_id, intento, accion, resultado, mensaje)
  values (v_id, 0, 'encolar', 'ok', 'Documento encolado con el numero ' || v_numero);
  return v_id;
end; $function$;

-- g4
insert into public.fiscal_serie(ambiente, planta_id, tipo_documento, serie, rango_desde, rango_hasta, siguiente, numero_control_prefijo, activo)
select 'prueba', null, 'factura', 'GLOBAL', 1, 10000, 19, '00-', true
where not exists (select 1 from public.fiscal_serie where serie = 'GLOBAL');
