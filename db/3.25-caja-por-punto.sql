-- 3.25 · Caja por punto de cobro
-- Cada oficina abre su propia caja: la apertura es unica por planta + punto + dia.
-- El cierre funciona por punto (cierra la caja de esa oficina) o por planta
-- (suma todas las aperturas del dia, que es el cierre que ya conoce el usuario).
-- El dia queda cerrado cuando cierra la planta entera o el cierre general.
-- Aplicado y probado el 23/12: dos puntos abiertos y cerrados por punto, y el
-- cierre de la planta sumando las dos aperturas (esperado 150 = 100 + 50).
-- k1
alter table public.cierre_planta add column if not exists punto_cobro_id uuid references public.punto_cobro(id);

do $do$ begin
  begin alter table public.caja_apertura drop constraint if exists caja_apertura_planta_id_fecha_key; exception when others then null; end;
  begin drop index if exists public.caja_apertura_planta_id_fecha_key; exception when others then null; end;
  begin alter table public.cierre_planta drop constraint if exists cierre_planta_planta_id_fecha_key; exception when others then null; end;
  begin drop index if exists public.cierre_planta_planta_id_fecha_key; exception when others then null; end;
end $do$;

create unique index if not exists caja_apertura_planta_punto_fecha_key
  on public.caja_apertura (planta_id, punto_cobro_id, fecha) nulls not distinct;
create unique index if not exists cierre_planta_planta_punto_fecha_key
  on public.cierre_planta (planta_id, punto_cobro_id, fecha) nulls not distinct;

-- k2
create or replace function public.fn_abrir_caja(p_planta_id uuid, p_fecha date, p_monto_inicial_ves numeric default 0,
  p_observaciones text default null, p_punto_cobro_id uuid default null)
returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $function$
declare v_uid uuid := public.fn_exigir_operacion(p_planta_id); v_id uuid; v_punto public.punto_cobro%rowtype;
begin
  if p_punto_cobro_id is not null then
    select * into v_punto from public.punto_cobro pc where pc.id = p_punto_cobro_id;
    if v_punto.id is null then raise exception 'El punto de cobro no existe' using errcode='P0002'; end if;
    if v_punto.planta_id <> p_planta_id then raise exception 'El punto de cobro es de otra planta' using errcode='23514'; end if;
    if not v_punto.activo then raise exception 'El punto de cobro esta inactivo' using errcode='23514'; end if;
    if coalesce(public.fn_rango_usuario(v_uid),0) < 80
       and not exists (select 1 from public.usuario_punto_cobro upc
                        where upc.usuario_id = v_uid and upc.punto_cobro_id = p_punto_cobro_id) then
      raise exception 'No tienes asignado ese punto de cobro' using errcode='42501';
    end if;
  end if;
  if exists (select 1 from public.caja_apertura c
              where c.planta_id = p_planta_id and c.fecha = p_fecha
                and c.punto_cobro_id is not distinct from p_punto_cobro_id) then
    raise exception 'La caja ya esta abierta para esa planta y ese punto el %', p_fecha using errcode = '23505';
  end if;
  if exists (select 1 from public.cierre_planta c
              where c.planta_id = p_planta_id and c.fecha = p_fecha and c.punto_cobro_id is null) then
    raise exception 'La planta % ya cerro el %', p_planta_id, p_fecha using errcode = '23505';
  end if;
  insert into public.caja_apertura (planta_id, punto_cobro_id, fecha, monto_inicial_ves, abierta_por, observaciones)
  values (p_planta_id, p_punto_cobro_id, p_fecha, coalesce(p_monto_inicial_ves, 0), v_uid, p_observaciones)
  returning id into v_id;
  return v_id;
end; $function$;

-- k3
create or replace function public.fn_cerrar_planta(p_planta_id uuid, p_fecha date, p_efectivo_contado_ves numeric,
  p_justificacion text default null, p_punto_cobro_id uuid default null)
returns table(cierre_id uuid, estado_cierre public.estado_cierre, diferencia numeric, efectivo_esperado numeric, efectivo_contado numeric)
language plpgsql security definer set search_path to 'public','pg_temp' as $function$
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
  v_esperado numeric(16,2);
  v_diferencia numeric(16,2);
  v_estado public.estado_cierre;
  v_cierre uuid;
  v_existente public.cierre_planta%rowtype;
begin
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
      from public.caja_apertura c where c.planta_id = p_planta_id and c.fecha = p_fecha;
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

  select coalesce(sum(r.monto_entregado_ves), 0) into v_rendido
    from public.rendicion r
   where r.planta_id = p_planta_id and r.fecha = p_fecha and r.estado = 'activo';

  v_esperado := v_inicial + v_efectivo_caja + v_rendido;
  v_diferencia := round(coalesce(p_efectivo_contado_ves, 0) - v_esperado, 2);
  if v_diferencia = 0 then
    v_estado := 'cerrado';
  elsif p_justificacion is not null and length(btrim(p_justificacion)) >= 10 then
    v_estado := 'cerrado';
  else
    v_estado := 'abierto';
  end if;

  insert into public.cierre_planta (planta_id, punto_cobro_id, fecha, apertura_id, total_ventas_usd, total_ventas_ves,
    total_contado_ves, total_credito_usd, total_efectivo_caja_ves, total_rendido_ves, total_efectivo_esperado_ves,
    total_efectivo_contado_ves, justificacion, estado, cerrado_por, cerrado_en)
  values (p_planta_id, p_punto_cobro_id, p_fecha, v_apertura_id, v_total_usd, v_total_ves,
    v_contado_ves, v_credito_usd, v_efectivo_caja, v_rendido, v_esperado,
    coalesce(p_efectivo_contado_ves, 0), p_justificacion, v_estado,
    case when v_estado = 'cerrado' then v_uid end, case when v_estado = 'cerrado' then now() end)
  on conflict (planta_id, punto_cobro_id, fecha) do update set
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
    cerrado_en = excluded.cerrado_en
  returning id into v_cierre;

  if p_punto_cobro_id is null then
    update public.rendicion r set cierre_planta_id = v_cierre
     where r.planta_id = p_planta_id and r.fecha = p_fecha and r.cierre_planta_id is null;
  end if;

  cierre_id := v_cierre;
  estado_cierre := v_estado;
  diferencia := v_diferencia;
  efectivo_esperado := v_esperado;
  efectivo_contado := coalesce(p_efectivo_contado_ves, 0);
  return next;
end; $function$;

-- k4
create or replace function public.fn_dia_cerrado(p_planta_id uuid, p_fecha date) returns boolean
language sql stable security definer set search_path to 'public','pg_temp' as $function$
  -- El dia queda cerrado cuando cierra la planta entera (sin punto) o el cierre general.
  select exists (select 1 from public.cierre_planta c
                  where c.planta_id = p_planta_id and c.fecha = p_fecha
                    and c.estado = 'cerrado' and c.punto_cobro_id is null)
      or exists (select 1 from public.cierre_general g where g.fecha = p_fecha and g.estado = 'cerrado');
$function$;
