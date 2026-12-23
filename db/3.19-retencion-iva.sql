-- 3.19 Retención de IVA: cliente agente de retención.
-- Aplicado en la base el 23/12/2026. El porcentaje vive en la ficha del cliente
-- y cada venta guarda el que se le aplicó. La llamada al proveedor fiscal
-- (/api/AplicarRetencion) queda pendiente a propósito: producción apagada.

-- 3.19 Retención de IVA (parte 1: columnas, tabla y funciones)
begin;

alter table public.cliente
  add column if not exists agente_retencion_iva boolean not null default false,
  add column if not exists retencion_iva_pct numeric(5,2) not null default 0;

alter table public.cliente drop constraint if exists cliente_retencion_pct_rango;
alter table public.cliente add constraint cliente_retencion_pct_rango
  check (retencion_iva_pct >= 0 and retencion_iva_pct <= 100);

alter table public.cliente drop constraint if exists cliente_retencion_sin_agente;
alter table public.cliente add constraint cliente_retencion_sin_agente
  check (agente_retencion_iva or retencion_iva_pct = 0);

alter table public.venta
  add column if not exists retencion_pct numeric(5,2) not null default 0,
  add column if not exists retencion_iva_usd numeric(14,2) not null default 0,
  add column if not exists retencion_iva_ves numeric(16,2) not null default 0;

alter table public.cuenta_por_cobrar
  add column if not exists retencion_usd numeric(14,2) not null default 0;

create table if not exists public.retencion_iva (
  id uuid primary key default gen_random_uuid(),
  venta_id uuid not null unique references public.venta(id) on delete cascade,
  cliente_id uuid not null references public.cliente(id),
  planta_id uuid not null references public.planta(id),
  porcentaje numeric(5,2) not null check (porcentaje >= 0 and porcentaje <= 100),
  base_usd numeric(14,2) not null check (base_usd >= 0),
  iva_usd numeric(14,2) not null check (iva_usd >= 0),
  monto_usd numeric(14,2) not null check (monto_usd >= 0),
  monto_ves numeric(16,2) not null check (monto_ves >= 0),
  tasa_cambio numeric(16,4) not null,
  fecha date not null,
  comprobante_numero text,
  estado public.estado_documento not null default 'activo',
  creado_en timestamptz not null default now(),
  creado_por uuid
);

alter table public.retencion_iva enable row level security;
drop policy if exists retencion_iva_lectura on public.retencion_iva;
create policy retencion_iva_lectura on public.retencion_iva
  for select to authenticated using (public.fn_puede_ver_planta(planta_id));
grant select on public.retencion_iva to authenticated;

commit;
-- 3.19 parte 2: cálculo de la retención en la venta y en la cuenta por cobrar
create or replace function public.fn_venta_retencion_aplicar() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_temp' as $fn$
declare
  v_cliente public.cliente%rowtype;
  v_comercial boolean;
  v_iva numeric(14,2) := 0;
  v_pct numeric(5,2) := 0;
  v_ret numeric(14,2) := 0;
  v_ves numeric(16,2) := 0;
begin
  if new.estado <> 'emitida' then
    update public.retencion_iva set estado = 'anulado'
     where venta_id = new.id and estado = 'activo';
    return null;
  end if;

  select * into v_cliente from public.cliente c where c.id = new.cliente_id;
  v_comercial := new.segmento_id = '00000000-0000-0000-0000-000000000302';

  if v_cliente.id is not null and v_cliente.agente_retencion_iva and v_comercial
     and coalesce(new.monto_usd, 0) > 0 then
    v_pct := v_cliente.retencion_iva_pct;
    v_iva := round(new.monto_usd - new.monto_usd / 1.16, 2);
    v_ret := round(v_iva * v_pct / 100, 2);
    v_ves := round(v_ret * coalesce(new.tasa_cambio, 1), 2);
  end if;

  if new.retencion_pct is distinct from v_pct
     or new.retencion_iva_usd is distinct from v_ret
     or new.retencion_iva_ves is distinct from v_ves then
    update public.venta
       set retencion_pct = v_pct, retencion_iva_usd = v_ret, retencion_iva_ves = v_ves
     where id = new.id;
  end if;

  if v_ret > 0 then
    insert into public.retencion_iva (venta_id, cliente_id, planta_id, porcentaje, base_usd, iva_usd,
                                      monto_usd, monto_ves, tasa_cambio, fecha, creado_por)
    values (new.id, new.cliente_id, new.planta_id, v_pct, round(new.monto_usd - v_iva, 2), v_iva,
            v_ret, v_ves, coalesce(new.tasa_cambio, 1), new.fecha_negocio, new.registrada_por)
    on conflict (venta_id) do update
      set porcentaje = excluded.porcentaje, base_usd = excluded.base_usd, iva_usd = excluded.iva_usd,
          monto_usd = excluded.monto_usd, monto_ves = excluded.monto_ves, tasa_cambio = excluded.tasa_cambio,
          estado = 'activo'
      where public.retencion_iva.estado = 'activo';
  else
    delete from public.retencion_iva where venta_id = new.id and estado = 'activo';
  end if;
  return null;
end; $fn$;

drop trigger if exists tr_venta_retencion on public.venta;
create trigger tr_venta_retencion after insert or update on public.venta
  for each row execute function public.fn_venta_retencion_aplicar();

create or replace function public.fn_cxc_retencion_aplicar() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_temp' as $fn$
declare v_ret numeric(14,2) := 0;
begin
  select coalesce(v.retencion_iva_usd, 0) into v_ret from public.venta v where v.id = new.venta_id;
  if coalesce(v_ret, 0) > 0 then
    new.retencion_usd := v_ret;
    new.monto_usd := greatest(new.monto_usd - v_ret, 0);
    new.saldo_usd := greatest(new.saldo_usd - v_ret, 0);
  end if;
  return new;
end; $fn$;

drop trigger if exists tr_cxc_retencion on public.cuenta_por_cobrar;
create trigger tr_cxc_retencion before insert on public.cuenta_por_cobrar
  for each row execute function public.fn_cxc_retencion_aplicar();

-- El contado nace pagado por el neto: al cliente se le descuenta el IVA retenido.
do $patch$
declare d text;
begin
  select pg_get_functiondef('public.fn_facturar_pedido_base'::regproc) into d;
  if position('round((v_total - coalesce((select v.retencion_iva_usd' in d) = 0 then
    d := replace(d,
      'round(v_total * v_tasa, 2)',
      'round((v_total - coalesce((select v.retencion_iva_usd from public.venta v where v.id = v_venta_id), 0)) * v_tasa, 2)');
  end if;
  execute d;
end $patch$;
-- 3.19 parte 3: comprobante, vistas y reportes
create or replace function public.fn_retencion_comprobante(p_retencion_id uuid, p_numero text) returns void
language plpgsql security definer set search_path to 'public', 'pg_temp' as $fn$
declare v public.retencion_iva%rowtype;
begin
  select * into v from public.retencion_iva r where r.id = p_retencion_id for update;
  if not found then raise exception 'La retención % no existe', p_retencion_id using errcode = 'P0002'; end if;
  perform public.fn_exigir_operacion(v.planta_id);
  if v.estado <> 'activo' then raise exception 'La retención está anulada' using errcode = '23514'; end if;
  update public.retencion_iva
     set comprobante_numero = nullif(btrim(coalesce(p_numero, '')), '')
   where id = p_retencion_id;
end; $fn$;
grant execute on function public.fn_retencion_comprobante(uuid, text) to authenticated;

create or replace view public.v_ventas_periodo as
select v.id, v.numero_visible as numero, v.fecha_negocio, p.nombre as planta,
       cl.codigo as cliente_codigo, cl.nombre as cliente, s.nombre as segmento,
       v.tipo, v.condicion_pago, v.tasa_cambio, v.monto_usd, v.monto_ves, v.estado,
       coalesce(sum(d.litros), 0::numeric) as litros, pr.nombre as prestador, dsp.comision_usd,
       v.retencion_pct, v.retencion_iva_usd, v.retencion_iva_ves,
       (select r.comprobante_numero from public.retencion_iva r
         where r.venta_id = v.id and r.estado = 'activo') as retencion_comprobante
  from public.venta v
  join public.planta p on p.id = v.planta_id
  join public.cliente cl on cl.id = v.cliente_id
  join public.segmento s on s.id = v.segmento_id
  left join public.venta_detalle d on d.venta_id = v.id
  left join public.despacho dsp on dsp.venta_id = v.id
  left join public.prestador pr on pr.id = dsp.prestador_id
 group by v.id, v.numero_visible, v.fecha_negocio, p.nombre, cl.codigo, cl.nombre, s.nombre,
          v.tipo, v.condicion_pago, v.tasa_cambio, v.monto_usd, v.monto_ves, v.estado,
          pr.nombre, dsp.comision_usd, v.retencion_pct, v.retencion_iva_usd, v.retencion_iva_ves;

create or replace view public.v_retenciones_periodo as
select r.id, r.fecha as fecha_negocio, p.nombre as planta, cl.codigo as cliente_codigo, cl.nombre as cliente,
       v.numero_visible as factura, v.condicion_pago, r.porcentaje, r.base_usd, r.iva_usd,
       r.monto_usd, r.monto_ves, r.tasa_cambio, r.comprobante_numero,
       (r.comprobante_numero is null) as sin_comprobante, r.estado
  from public.retencion_iva r
  join public.venta v on v.id = r.venta_id
  join public.planta p on p.id = r.planta_id
  join public.cliente cl on cl.id = r.cliente_id;

create or replace view public.v_cierre_diario_resumen as
select c.fecha, p.nombre as planta, c.total_ventas_usd, c.total_ventas_ves, c.total_contado_ves,
       c.total_credito_usd, c.total_efectivo_caja_ves, c.total_rendido_ves,
       c.total_efectivo_esperado_ves, c.total_efectivo_contado_ves, c.diferencia_ves,
       c.estado, c.justificacion,
       coalesce((select sum(v.retencion_iva_usd) from public.venta v
                  where v.planta_id = c.planta_id and v.fecha_negocio = c.fecha and v.estado = 'emitida'), 0) as total_retencion_usd,
       coalesce((select sum(v.retencion_iva_ves) from public.venta v
                  where v.planta_id = c.planta_id and v.fecha_negocio = c.fecha and v.estado = 'emitida'), 0) as total_retencion_ves
  from public.cierre_planta c
  join public.planta p on p.id = c.planta_id;

grant select on public.v_ventas_periodo to authenticated;
grant select on public.v_retenciones_periodo to authenticated;
grant select on public.v_cierre_diario_resumen to authenticated;
-- 3.19 parte 4: congelar la retención una vez facturada la venta
create or replace function public.fn_venta_retencion_aplicar() returns trigger
language plpgsql security definer set search_path to 'public', 'pg_temp' as $fn$
declare
  v_cliente public.cliente%rowtype;
  v_comercial boolean;
  v_facturada boolean;
  v_iva numeric(14,2) := 0;
  v_pct numeric(5,2) := 0;
  v_ret numeric(14,2) := 0;
  v_ves numeric(16,2) := 0;
begin
  if new.estado <> 'emitida' then
    update public.retencion_iva set estado = 'anulado'
     where venta_id = new.id and estado = 'activo';
    return null;
  end if;

  select exists (select 1 from public.pago p where p.venta_id = new.id)
      or exists (select 1 from public.cuenta_por_cobrar c where c.venta_id = new.id)
    into v_facturada;
  if v_facturada then
    return null;
  end if;

  select * into v_cliente from public.cliente c where c.id = new.cliente_id;
  v_comercial := new.segmento_id = '00000000-0000-0000-0000-000000000302';

  if v_cliente.id is not null and v_cliente.agente_retencion_iva and v_comercial
     and coalesce(new.monto_usd, 0) > 0 then
    v_pct := v_cliente.retencion_iva_pct;
    v_iva := round(new.monto_usd - new.monto_usd / 1.16, 2);
    v_ret := round(v_iva * v_pct / 100, 2);
    v_ves := round(v_ret * coalesce(new.tasa_cambio, 1), 2);
  end if;

  if new.retencion_pct is distinct from v_pct
     or new.retencion_iva_usd is distinct from v_ret
     or new.retencion_iva_ves is distinct from v_ves then
    update public.venta
       set retencion_pct = v_pct, retencion_iva_usd = v_ret, retencion_iva_ves = v_ves
     where id = new.id;
  end if;

  if v_ret > 0 then
    insert into public.retencion_iva (venta_id, cliente_id, planta_id, porcentaje, base_usd, iva_usd,
                                      monto_usd, monto_ves, tasa_cambio, fecha, creado_por)
    values (new.id, new.cliente_id, new.planta_id, v_pct, round(new.monto_usd - v_iva, 2), v_iva,
            v_ret, v_ves, coalesce(new.tasa_cambio, 1), new.fecha_negocio, new.registrada_por)
    on conflict (venta_id) do update
      set porcentaje = excluded.porcentaje, base_usd = excluded.base_usd, iva_usd = excluded.iva_usd,
          monto_usd = excluded.monto_usd, monto_ves = excluded.monto_ves, tasa_cambio = excluded.tasa_cambio,
          estado = 'activo'
      where public.retencion_iva.estado = 'activo';
  else
    delete from public.retencion_iva where venta_id = new.id and estado = 'activo';
  end if;
  return null;
end; $fn$;

drop view if exists public.v_retenciones_periodo;
create view public.v_retenciones_periodo as
select r.id, r.fecha as fecha_negocio, p.nombre as planta, cl.codigo as cliente_codigo, cl.nombre as cliente,
       v.numero_visible as factura, v.condicion_pago, r.porcentaje, r.base_usd, r.iva_usd,
       r.monto_usd, r.monto_ves, r.tasa_cambio, r.comprobante_numero,
       (r.comprobante_numero is null) as sin_comprobante,
       case when r.comprobante_numero is null then 'Falta cargar' else 'Cargado' end as comprobante_estado,
       r.estado
  from public.retencion_iva r
  join public.venta v on v.id = r.venta_id
  join public.planta p on p.id = r.planta_id
  join public.cliente cl on cl.id = r.cliente_id;

grant select on public.v_retenciones_periodo to authenticated;
