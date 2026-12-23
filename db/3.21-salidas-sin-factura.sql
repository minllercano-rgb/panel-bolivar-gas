-- 3.21 · Salidas sin factura
-- Gas que sale del tanque sin venta (donacion, institucion sin recursos,
-- perdida autorizada u otro motivo detallado). La registra quien opera la
-- planta y la autoriza un administrador; recien ahi baja el tanque y queda
-- la linea en el kardex. No genera venta, ni caja, ni documento fiscal.

alter type public.tipo_movimiento_tanque add value if not exists 'salida_sin_factura';

do $e$ begin
  if not exists (select 1 from pg_type where typname='motivo_salida') then
    create type public.motivo_salida as enum ('donacion','institucion_sin_recursos','perdida_autorizada','otro');
  end if;
end $e$;

create table if not exists public.salida_sin_factura (
  id uuid primary key default gen_random_uuid(),
  planta_id uuid not null references public.planta(id),
  tanque_id uuid not null references public.tanque(id),
  tipo text not null check (tipo in ('granel','cilindro')),
  calibre_id uuid references public.calibre(id),
  cantidad numeric(12,3),
  litros numeric(12,3) not null check (litros > 0),
  motivo public.motivo_salida not null,
  motivo_detalle text,
  beneficiario_nombre text not null,
  beneficiario_documento text not null,
  observacion text,
  fecha timestamptz not null default now(),
  fecha_negocio date not null default ((now() at time zone 'America/Caracas')::date),
  registrado_por uuid not null,
  autorizado_por uuid,
  autorizado_en timestamptz,
  estado text not null default 'pendiente' check (estado in ('pendiente','autorizada','anulada')),
  anulado_por uuid,
  anulado_en timestamptz,
  motivo_anulacion text,
  kardex_id uuid references public.kardex_tanque(id),
  creado_en timestamptz not null default now(),
  constraint salida_otro_detalle check (motivo <> 'otro' or length(btrim(coalesce(motivo_detalle,''))) >= 5),
  constraint salida_cilindro_calibre check (tipo <> 'cilindro' or (calibre_id is not null and cantidad is not null and cantidad > 0)),
  constraint salida_autorizada_coherente check (
    (estado = 'pendiente' and autorizado_por is null and kardex_id is null)
    or (estado = 'autorizada' and autorizado_por is not null and autorizado_en is not null and kardex_id is not null)
    or (estado = 'anulada')
  )
);

alter table public.salida_sin_factura enable row level security;
drop policy if exists salida_sin_factura_lectura on public.salida_sin_factura;
create policy salida_sin_factura_lectura on public.salida_sin_factura
  for select to authenticated using (public.fn_puede_ver_planta(planta_id));
grant select on public.salida_sin_factura to authenticated;

create or replace function public.fn_salida_registrar(
  p_planta_id uuid, p_tipo text, p_motivo public.motivo_salida,
  p_beneficiario_nombre text, p_beneficiario_documento text,
  p_litros numeric default null, p_calibre_id uuid default null, p_cantidad numeric default null,
  p_motivo_detalle text default null, p_observacion text default null,
  p_tanque_id uuid default null, p_fecha timestamptz default now()
) returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $f$
declare v_uid uuid; v_tanque uuid; v_litros numeric; v_cal public.calibre; v_id uuid;
begin
  v_uid := public.fn_exigir_operacion(p_planta_id);
  if p_tipo is null or p_tipo not in ('granel','cilindro') then
    raise exception 'Indique el tipo de salida: granel o cilindros' using errcode='23514';
  end if;
  if length(btrim(coalesce(p_beneficiario_nombre,''))) < 3 then
    raise exception 'Indique el nombre del beneficiario' using errcode='23514';
  end if;
  if length(btrim(coalesce(p_beneficiario_documento,''))) < 5 then
    raise exception 'Indique la cédula o RIF del beneficiario' using errcode='23514';
  end if;
  if p_motivo is null then raise exception 'Indique el motivo' using errcode='23514'; end if;
  if p_motivo = 'otro' and length(btrim(coalesce(p_motivo_detalle,''))) < 5 then
    raise exception 'Detalle el motivo de la salida' using errcode='23514';
  end if;
  v_tanque := coalesce(p_tanque_id, public.fn_tanque_de_planta(p_planta_id));
  if p_tipo = 'granel' then
    if p_litros is null or p_litros <= 0 then
      raise exception 'Indique los litros que salen' using errcode='23514';
    end if;
    if p_calibre_id is not null or p_cantidad is not null then
      raise exception 'La salida a granel no lleva calibre ni cantidad de cilindros' using errcode='23514';
    end if;
    v_litros := round(p_litros,3);
  else
    if p_calibre_id is null or p_cantidad is null or p_cantidad <= 0 then
      raise exception 'Indique el calibre y la cantidad de cilindros' using errcode='23514';
    end if;
    select * into v_cal from public.calibre where id = p_calibre_id and activo;
    if v_cal.id is null then raise exception 'Calibre no encontrado o inactivo' using errcode='P0002'; end if;
    v_litros := round(p_cantidad * v_cal.litros, 3);
    if p_litros is not null and abs(round(p_litros,3) - v_litros) > 0.01 then
      raise exception 'Los litros no coinciden: % cilindros de % L son % L', p_cantidad, v_cal.litros, v_litros using errcode='23514';
    end if;
  end if;
  insert into public.salida_sin_factura(planta_id, tanque_id, tipo, calibre_id, cantidad, litros, motivo, motivo_detalle,
    beneficiario_nombre, beneficiario_documento, observacion, fecha, fecha_negocio, registrado_por)
  values (p_planta_id, v_tanque, p_tipo, p_calibre_id, p_cantidad, v_litros, p_motivo,
    nullif(btrim(coalesce(p_motivo_detalle,'')),''), btrim(p_beneficiario_nombre), btrim(p_beneficiario_documento),
    nullif(btrim(coalesce(p_observacion,'')),''), p_fecha, public.fn_fecha_negocio(p_fecha), v_uid)
  returning id into v_id;
  return v_id;
end $f$;

create or replace function public.fn_salida_autorizar(p_salida_id uuid) returns uuid
language plpgsql security definer set search_path to 'public','pg_temp' as $f$
declare v_uid uuid; v_rango int; s public.salida_sin_factura; v_nivel numeric; v_llenos int;
        v_cal public.calibre; v_kardex uuid; v_etiqueta text;
begin
  v_uid := auth.uid();
  if v_uid is null then raise exception 'Sesión no válida' using errcode='42501'; end if;
  select * into s from public.salida_sin_factura where id = p_salida_id for update;
  if s.id is null then raise exception 'La salida no existe' using errcode='P0002'; end if;
  if s.estado <> 'pendiente' then
    raise exception 'La salida ya está % y no se puede autorizar', s.estado using errcode='23505';
  end if;
  v_rango := coalesce(public.fn_rango_usuario(v_uid), 0);
  if v_rango < 60 then
    raise exception 'Solo un administrador puede autorizar una salida sin factura' using errcode='42501';
  end if;
  if not public.fn_puede_operar_planta(s.planta_id) then
    raise exception 'No tiene permiso para autorizar salidas en esa planta' using errcode='42501';
  end if;
  select nivel_litros into v_nivel from public.tanque where id = s.tanque_id;
  if v_nivel is null then raise exception 'Tanque no encontrado' using errcode='P0002'; end if;
  if s.litros > v_nivel then
    raise exception 'No hay gas suficiente en el tanque: hay % L y se quieren sacar % L', round(v_nivel,3), s.litros using errcode='23514';
  end if;
  if s.tipo = 'cilindro' then
    select * into v_cal from public.calibre where id = s.calibre_id;
    select count(*) into v_llenos from public.envase e
     where e.planta_id = s.planta_id and e.calibre_id = s.calibre_id
       and e.ubicacion = 'planta' and e.estado = 'lleno';
    if v_llenos < s.cantidad then
      raise exception 'No hay cilindros llenos suficientes del calibre %: hay % y se piden %', coalesce(v_cal.nombre,'?'), v_llenos, s.cantidad using errcode='23514';
    end if;
  end if;
  v_etiqueta := case s.motivo when 'donacion' then 'Donación' when 'institucion_sin_recursos' then 'Institución sin recursos'
                when 'perdida_autorizada' then 'Pérdida autorizada' else coalesce(s.motivo_detalle,'Otro') end;
  insert into public.kardex_tanque(tanque_id, tipo, litros, fecha, usuario_id, motivo)
  values (s.tanque_id, 'salida_sin_factura', -s.litros, now(), v_uid,
          'Salida sin factura (' || v_etiqueta || ') - ' || s.beneficiario_nombre || ' ' || s.beneficiario_documento
          || case when s.tipo='cilindro' then ' - ' || s.cantidad::text || ' cilindros ' || coalesce(v_cal.nombre,'') else ' - ' || s.litros::text || ' L a granel' end)
  returning id into v_kardex;
  update public.salida_sin_factura set estado='autorizada', autorizado_por=v_uid, autorizado_en=now(), kardex_id=v_kardex
   where id = p_salida_id;
  return v_kardex;
end $f$;

create or replace function public.fn_salida_anular(p_salida_id uuid, p_motivo text) returns void
language plpgsql security definer set search_path to 'public','pg_temp' as $f$
declare v_uid uuid; v_rango int; s public.salida_sin_factura;
begin
  v_uid := auth.uid();
  select * into s from public.salida_sin_factura where id = p_salida_id for update;
  if s.id is null then raise exception 'La salida no existe' using errcode='P0002'; end if;
  if s.estado = 'anulada' then raise exception 'La salida ya está anulada' using errcode='23505'; end if;
  v_rango := coalesce(public.fn_rango_usuario(v_uid), 0);
  if v_rango < 60 then raise exception 'Solo un administrador puede anular una salida' using errcode='42501'; end if;
  if not public.fn_puede_operar_planta(s.planta_id) then
    raise exception 'No tiene permiso en esa planta' using errcode='42501';
  end if;
  if length(btrim(coalesce(p_motivo,''))) < 5 then raise exception 'Indique el motivo de la anulación' using errcode='23514'; end if;
  -- Si ya habia salido del tanque, se devuelve con la linea de anulacion del
  -- kardex (anula_kardex_id), que es la via normal para revertir un movimiento.
  if s.estado = 'autorizada' and s.kardex_id is not null then
    insert into public.kardex_tanque(tanque_id, tipo, litros, fecha, usuario_id, anula_kardex_id, motivo)
    values (s.tanque_id, 'salida_sin_factura', s.litros, now(), v_uid, s.kardex_id,
            'Anulacion de la salida sin factura - ' || s.beneficiario_nombre || ' - ' || btrim(p_motivo));
  end if;
  update public.salida_sin_factura set estado='anulada', anulado_por=v_uid, anulado_en=now(), motivo_anulacion=btrim(p_motivo)
   where id = p_salida_id;
end $f$;

create or replace view public.v_salidas_sin_factura as
select s.id, s.planta_id, pl.nombre as planta, s.fecha, s.fecha_negocio, s.tipo,
       s.motivo::text as motivo,
       case s.motivo when 'donacion' then 'Donación' when 'institucion_sin_recursos' then 'Institución sin recursos'
            when 'perdida_autorizada' then 'Pérdida autorizada' else 'Otro' end as motivo_nombre,
       s.motivo_detalle, c.nombre as calibre, s.cantidad as cilindros, s.litros,
       s.beneficiario_nombre, s.beneficiario_documento, s.observacion, s.estado,
       ru.nombre as registrado_por, au.nombre as autorizado_por, s.autorizado_en, s.kardex_id, s.motivo_anulacion
from public.salida_sin_factura s
join public.planta pl on pl.id = s.planta_id
left join public.calibre c on c.id = s.calibre_id
left join public.usuario ru on ru.id = s.registrado_por
left join public.usuario au on au.id = s.autorizado_por;

alter table public.kardex_tanque add column if not exists salida_id uuid references public.salida_sin_factura(id);

create or replace function public.fn_kardex_tanque_validar() returns trigger language plpgsql security definer set search_path to 'public','pg_temp' as $function$
declare v_tanque public.tanque%rowtype; v_original public.kardex_tanque%rowtype; v_saldo numeric(14,3); v_refs int;
begin
  if new.fecha_negocio is null then new.fecha_negocio := public.fn_fecha_negocio(new.fecha); end if;
  v_refs := (case when new.cisterna_id is null then 0 else 1 end)
          + (case when new.llenado_id is null then 0 else 1 end)
          + (case when new.venta_id is null then 0 else 1 end)
          + (case when new.ajuste_id is null then 0 else 1 end)
          + (case when new.salida_id is null then 0 else 1 end);
  if new.anula_kardex_id is not null then
    if v_refs > 0 then raise exception 'Una línea de anulación no lleva referencias propias: sólo anula_kardex_id' using errcode = '23514'; end if;
    select * into v_original from public.kardex_tanque k where k.id = new.anula_kardex_id;
    if not found then raise exception 'La línea original % no existe', new.anula_kardex_id; end if;
    if v_original.anula_kardex_id is not null then raise exception 'La línea % ya es una anulación', new.anula_kardex_id using errcode = '23514'; end if;
    if v_original.tanque_id <> new.tanque_id then raise exception 'La anulación debe ser sobre el mismo tanque' using errcode = '23514'; end if;
    if new.tipo <> v_original.tipo then raise exception 'La anulación debe conservar el tipo %', v_original.tipo using errcode = '23514'; end if;
    if new.litros <> -v_original.litros then raise exception 'La anulación debe revertir exactamente % L (recibido % L)', -v_original.litros, new.litros using errcode = '23514'; end if;
  else
    if v_refs <> 1 then raise exception 'Cada movimiento del tanque debe referenciar exactamente un documento' using errcode = '23514'; end if;
    if (new.tipo = 'ingreso_cisterna' and new.cisterna_id is null)
       or (new.tipo = 'llenado' and new.llenado_id is null)
       or (new.tipo = 'venta_granel' and new.venta_id is null)
       or (new.tipo = 'ajuste_volumetrico' and new.ajuste_id is null)
       or (new.tipo = 'salida_sin_factura' and new.salida_id is null) then
      raise exception 'El movimiento % no corresponde a la referencia indicada', new.tipo using errcode = '23514';
    end if;
    if new.tipo = 'ingreso_cisterna' and new.litros <= 0 then raise exception 'El ingreso de cisterna debe ser positivo' using errcode = '23514'; end if;
    if new.tipo in ('llenado','venta_granel','salida_sin_factura') and new.litros >= 0 then
      raise exception 'El movimiento % es una salida: los litros deben ser negativos', new.tipo using errcode = '23514';
    end if;
    if new.tipo = 'ajuste_volumetrico' and (new.motivo is null or length(btrim(new.motivo)) < 5) then
      raise exception 'Todo ajuste del tanque requiere motivo' using errcode = '23514';
    end if;
    if new.tipo = 'salida_sin_factura' and (new.motivo is null or length(btrim(new.motivo)) < 5) then
      raise exception 'Toda salida sin factura requiere motivo' using errcode = '23514';
    end if;
  end if;
  select * into v_tanque from public.tanque t where t.id = new.tanque_id for update;
  if not found then raise exception 'El tanque % no existe', new.tanque_id; end if;
  v_saldo := v_tanque.nivel_litros + new.litros;
  if v_saldo < 0 then raise exception 'Stock insuficiente en el tanque %: nivel % L, movimiento % L', v_tanque.codigo, v_tanque.nivel_litros, new.litros using errcode = '23514'; end if;
  if v_saldo > v_tanque.capacidad_litros then raise exception 'El movimiento excede la capacidad del tanque %: quedaría en % L de % L', v_tanque.codigo, v_saldo, v_tanque.capacidad_litros using errcode = '23514'; end if;
  new.saldo_litros := v_saldo;
  new.planta_id := v_tanque.planta_id;
  update public.tanque set nivel_litros = v_saldo, actualizado_en = now() where id = new.tanque_id;
  return new;
end; $function$;

create or replace function public.fn_kardex_fecha_documento() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_fecha date;
begin
  if new.llenado_id is not null then select l.fecha_negocio into v_fecha from public.llenado l where l.id = new.llenado_id;
  elsif new.venta_id is not null then select v.fecha_negocio into v_fecha from public.venta v where v.id = new.venta_id;
  elsif new.cisterna_id is not null then select c.fecha_negocio into v_fecha from public.cisterna c where c.id = new.cisterna_id;
  elsif new.ajuste_id is not null then select a.fecha_negocio into v_fecha from public.ajuste_tanque a where a.id = new.ajuste_id;
  elsif new.salida_id is not null then select s.fecha_negocio into v_fecha from public.salida_sin_factura s where s.id = new.salida_id;
  elsif new.anula_kardex_id is not null then select k.fecha_negocio into v_fecha from public.kardex_tanque k where k.id = new.anula_kardex_id;
  end if;
  if v_fecha is not null then new.fecha_negocio := v_fecha; end if;
  return new;
end; $function$;

create or replace function public.fn_salida_autorizar(p_salida_id uuid) returns uuid
language plpgsql security definer set search_path to 'public','pg_temp' as $f$
declare v_uid uuid; v_rango int; s public.salida_sin_factura; v_nivel numeric; v_llenos int;
        v_cal public.calibre; v_kardex uuid; v_etiqueta text;
begin
  v_uid := auth.uid();
  if v_uid is null then raise exception 'Sesión no válida' using errcode='42501'; end if;
  select * into s from public.salida_sin_factura where id = p_salida_id for update;
  if s.id is null then raise exception 'La salida no existe' using errcode='P0002'; end if;
  if s.estado <> 'pendiente' then raise exception 'La salida ya está % y no se puede autorizar', s.estado using errcode='23505'; end if;
  v_rango := coalesce(public.fn_rango_usuario(v_uid), 0);
  if v_rango < 60 then raise exception 'Solo un administrador puede autorizar una salida sin factura' using errcode='42501'; end if;
  if not public.fn_puede_operar_planta(s.planta_id) then raise exception 'No tiene permiso para autorizar salidas en esa planta' using errcode='42501'; end if;
  select nivel_litros into v_nivel from public.tanque where id = s.tanque_id;
  if v_nivel is null then raise exception 'Tanque no encontrado' using errcode='P0002'; end if;
  if s.litros > v_nivel then
    raise exception 'No hay gas suficiente en el tanque: hay % L y se quieren sacar % L', round(v_nivel,3), s.litros using errcode='23514';
  end if;
  if s.tipo = 'cilindro' then
    select * into v_cal from public.calibre where id = s.calibre_id;
    select count(*) into v_llenos from public.envase e
     where e.planta_id = s.planta_id and e.calibre_id = s.calibre_id
       and e.ubicacion = 'planta' and e.estado = 'lleno';
    if v_llenos < s.cantidad then
      raise exception 'No hay cilindros llenos suficientes del calibre %: hay % y se piden %', coalesce(v_cal.nombre,'?'), v_llenos, s.cantidad using errcode='23514';
    end if;
  end if;
  v_etiqueta := case s.motivo when 'donacion' then 'Donación' when 'institucion_sin_recursos' then 'Institución sin recursos'
                when 'perdida_autorizada' then 'Pérdida autorizada' else coalesce(s.motivo_detalle,'Otro') end;
  insert into public.kardex_tanque(tanque_id, tipo, litros, fecha, usuario_id, salida_id, motivo)
  values (s.tanque_id, 'salida_sin_factura', -s.litros, now(), v_uid, s.id,
          'Salida sin factura (' || v_etiqueta || ') - ' || s.beneficiario_nombre || ' ' || s.beneficiario_documento
          || case when s.tipo='cilindro' then ' - ' || s.cantidad::text || ' cilindros ' || coalesce(v_cal.nombre,'') else ' - ' || s.litros::text || ' L a granel' end)
  returning id into v_kardex;
  update public.salida_sin_factura set estado='autorizada', autorizado_por=v_uid, autorizado_en=now(), kardex_id=v_kardex
   where id = p_salida_id;
  return v_kardex;
end $f$;

-- La vista respeta la RLS de la tabla base y se le da lectura a los usuarios
-- con sesión (la política de la tabla filtra por planta).
alter view public.v_salidas_sin_factura set (security_invoker = true);
grant select on public.v_salidas_sin_factura to authenticated;
