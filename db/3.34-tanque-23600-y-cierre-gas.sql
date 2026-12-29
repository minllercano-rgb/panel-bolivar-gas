-- 3.34 · Un solo tanque por planta con la capacidad de los tres y lectura física en el cierre
-- El tanque de la planta representa los dos fijos más el del camión: 13.000 + 6.500 + 4.100 = 23.600 galones.
-- El cierre de planta pide la lectura física del tanque y calcula faltante o sobrante contra el teórico.

alter table public.cierre_planta
  add column if not exists nivel_teorico_litros numeric(14,3),
  add column if not exists lectura_fisica_litros numeric(14,3),
  add column if not exists diferencia_litros numeric(14,3),
  add column if not exists justificacion_tanque text;

drop function if exists public.fn_cerrar_planta(uuid, date, numeric, text, uuid);

create or replace function public.fn_cerrar_planta(
  p_planta_id uuid,
  p_fecha date,
  p_efectivo_contado_ves numeric,
  p_justificacion text default null,
  p_punto_cobro_id uuid default null,
  p_lectura_fisica_litros numeric default null,
  p_justificacion_tanque text default null
) returns table(
  cierre_id uuid, estado_cierre estado_cierre, diferencia numeric,
  efectivo_esperado numeric, efectivo_contado numeric,
  nivel_teorico numeric, lectura_fisica numeric, diferencia_litros numeric
) language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  v_uid uuid := public.fn_exigir_operacion(p_planta_id);
  v_apertura public.caja_apertura%rowtype;
  v_aperturas int;
  v_inicial numeric(16,2);
  v_apertura_id uuid;
  v_total_usd numeric(14,2);
  v_total_ves numeric(16,2);
  v_contado_ves numeric(16,2);
  v_credito_usd numeric(14,2);
  v_efectivo_caja numeric(16,2);
  v_rendido numeric(16,2);
  v_devuelto numeric(16,2);
  v_esperado numeric(16,2);
  v_diferencia numeric(16,2);
  v_estado public.estado_cierre;
  v_cierre uuid;
  v_existente public.cierre_planta%rowtype;
  v_teorico numeric(14,3);
  v_dif_litros numeric(14,3);
begin
  if p_lectura_fisica_litros is not null and p_lectura_fisica_litros < 0 then
    raise exception 'La lectura fisica del tanque no puede ser negativa' using errcode = '23514';
  end if;

  if p_punto_cobro_id is not null then
    select * into v_apertura from public.caja_apertura c
     where c.planta_id = p_planta_id and c.fecha = p_fecha and c.punto_cobro_id = p_punto_cobro_id;
    if not found then
      raise exception 'No hay apertura de caja para ese punto el %', p_fecha using errcode = 'P0002';
    end if;
    v_aperturas := 1;
    v_inicial := v_apertura.monto_inicial_ves;
    v_apertura_id := v_apertura.id;
  else
    select count(*), coalesce(sum(c.monto_inicial_ves), 0), (array_agg(c.id))[1]
      into v_aperturas, v_inicial, v_apertura_id
      from public.caja_apertura c
     where c.planta_id = p_planta_id and c.fecha = p_fecha;
    if v_aperturas = 0 then
      raise exception 'No hay apertura de caja para la planta % el %', p_planta_id, p_fecha using errcode = 'P0002';
    end if;
  end if;

  select * into v_existente from public.cierre_planta c
   where c.planta_id = p_planta_id and c.fecha = p_fecha
     and c.punto_cobro_id is not distinct from p_punto_cobro_id;
  if found and v_existente.estado = 'cerrado' then
    raise exception 'Ese cierre ya esta cerrado para el %', p_fecha using errcode = '23514';
  end if;

  select coalesce(sum(v.monto_usd), 0), coalesce(sum(v.monto_ves), 0)
    into v_total_usd, v_total_ves
    from public.venta v
   where v.planta_id = p_planta_id and v.fecha_negocio = p_fecha and v.estado = 'emitida';

  select coalesce(sum(v.monto_usd), 0) into v_credito_usd
    from public.venta v
   where v.planta_id = p_planta_id and v.fecha_negocio = p_fecha and v.estado = 'emitida' and v.condicion_pago = 'credito';

  select coalesce(sum(v.monto_ves), 0) into v_contado_ves
    from public.venta v
   where v.planta_id = p_planta_id and v.fecha_negocio = p_fecha and v.estado = 'emitida' and v.condicion_pago = 'contado';

  select coalesce(sum(p.monto_ves), 0) into v_efectivo_caja
    from public.pago p
   where p.planta_id = p_planta_id and p.fecha_negocio = p_fecha and p.estado = 'activo'
     and p.metodo = 'efectivo' and p.origen = 'caja'
     and (p_punto_cobro_id is null or p.punto_cobro_id = p_punto_cobro_id);

  select coalesce(sum(dv.monto_ves), 0) into v_devuelto
    from public.devolucion dv
   where dv.planta_id = p_planta_id and dv.fecha_negocio = p_fecha and dv.metodo = 'efectivo'
     and (p_punto_cobro_id is null or dv.punto_cobro_id = p_punto_cobro_id);

  select coalesce(sum(r.monto_entregado_ves), 0) into v_rendido
    from public.rendicion r
   where r.planta_id = p_planta_id and r.fecha = p_fecha and r.estado = 'activo'
     and (p_punto_cobro_id is null or r.punto_cobro_id = p_punto_cobro_id);

  v_esperado := v_inicial + v_efectivo_caja - v_devuelto + v_rendido;
  v_diferencia := round(coalesce(p_efectivo_contado_ves, 0) - v_esperado, 2);

  if v_diferencia = 0 then
    v_estado := 'cerrado';
  elsif p_justificacion is not null and length(btrim(p_justificacion)) >= 10 then
    v_estado := 'cerrado';
  else
    v_estado := 'abierto';
  end if;

  -- Gas: solo en el cierre de la planta (el punto de cobro no tiene tanque).
  if p_punto_cobro_id is null then
    select coalesce(sum(t.nivel_litros), 0) into v_teorico
      from public.tanque t where t.planta_id = p_planta_id and t.activo;
    if p_lectura_fisica_litros is not null then
      v_dif_litros := round(p_lectura_fisica_litros - v_teorico, 3);
      if v_dif_litros <> 0
         and (p_justificacion_tanque is null or length(btrim(p_justificacion_tanque)) < 10) then
        v_estado := 'abierto';
      end if;
    end if;
  end if;

  insert into public.cierre_planta (
    planta_id, punto_cobro_id, fecha, apertura_id, total_ventas_usd, total_ventas_ves,
    total_contado_ves, total_credito_usd, total_efectivo_caja_ves, total_rendido_ves,
    total_efectivo_esperado_ves, total_efectivo_contado_ves, justificacion, estado,
    cerrado_por, cerrado_en, nivel_teorico_litros, lectura_fisica_litros,
    diferencia_litros, justificacion_tanque
  ) values (
    p_planta_id, p_punto_cobro_id, p_fecha, v_apertura_id, v_total_usd, v_total_ves,
    v_contado_ves, v_credito_usd, v_efectivo_caja, v_rendido,
    v_esperado, coalesce(p_efectivo_contado_ves, 0), p_justificacion, v_estado,
    case when v_estado = 'cerrado' then v_uid end, case when v_estado = 'cerrado' then now() end,
    v_teorico, p_lectura_fisica_litros, v_dif_litros, p_justificacion_tanque
  ) on conflict (planta_id, punto_cobro_id, fecha) do update set
    total_ventas_usd = excluded.total_ventas_usd,
    total_ventas_ves = excluded.total_ventas_ves,
    total_contado_ves = excluded.total_contado_ves,
    total_credito_usd = excluded.total_credito_usd,
    total_efectivo_caja_ves = excluded.total_efectivo_caja_ves,
    total_rendido_ves = excluded.total_rendido_ves,
    total_efectivo_esperado_ves = excluded.total_efectivo_esperado_ves,
    total_efectivo_contado_ves = excluded.total_efectivo_contado_ves,
    justificacion = excluded.justificacion,
    estado = excluded.estado,
    cerrado_por = excluded.cerrado_por,
    cerrado_en = excluded.cerrado_en,
    nivel_teorico_litros = excluded.nivel_teorico_litros,
    lectura_fisica_litros = excluded.lectura_fisica_litros,
    diferencia_litros = excluded.diferencia_litros,
    justificacion_tanque = excluded.justificacion_tanque
  returning id into v_cierre;

  if p_punto_cobro_id is null then
    update public.rendicion r set cierre_planta_id = v_cierre
     where r.planta_id = p_planta_id and r.fecha = p_fecha and r.cierre_planta_id is null;
  else
    update public.rendicion r set cierre_planta_id = v_cierre
     where r.planta_id = p_planta_id and r.fecha = p_fecha
       and r.punto_cobro_id = p_punto_cobro_id and r.cierre_planta_id is null;
  end if;

  cierre_id := v_cierre;
  estado_cierre := v_estado;
  diferencia := v_diferencia;
  efectivo_esperado := v_esperado;
  efectivo_contado := coalesce(p_efectivo_contado_ves, 0);
  nivel_teorico := v_teorico;
  lectura_fisica := p_lectura_fisica_litros;
  diferencia_litros := v_dif_litros;
  return next;
end;
$function$;
