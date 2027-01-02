-- 3.39 · Anular una devolución y verlas en la caja
-- La devolución anulada deja de restar del esperado y sale del TXT bancario.
alter table public.devolucion
  add column if not exists estado public.estado_documento not null default 'activo',
  add column if not exists anulado_por uuid references public.usuario(id),
  add column if not exists anulado_en timestamp with time zone,
  add column if not exists motivo_anulacion text;

do $$
declare v_def text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'fn_cerrar_planta';
  v_new := replace(v_def, 'and dv.metodo = ''efectivo''', 'and dv.metodo = ''efectivo'' and dv.estado = ''activo''');
  if v_new = v_def then
    raise exception 'No encontré el filtro de devoluciones en fn_cerrar_planta';
  end if;
  execute v_new;
end $$;

create or replace function public.fn_anular_devolucion(p_devolucion_id uuid, p_motivo text)
returns void language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_uid uuid; v_dev public.devolucion%rowtype;
begin
  select * into v_dev from public.devolucion d where d.id = p_devolucion_id for update;
  if not found then raise exception 'La devolución % no existe', p_devolucion_id; end if;
  v_uid := public.fn_exigir_operacion(v_dev.planta_id);
  if v_dev.estado = 'anulado' then
    raise exception 'La devolución % ya está anulada', p_devolucion_id using errcode = '23514';
  end if;
  if p_motivo is null or length(btrim(p_motivo)) < 5 then
    raise exception 'La anulación requiere un motivo' using errcode = '23514';
  end if;
  -- Una devolución de una línea PH devolvió el gas al tanque: no se anula sola.
  if v_dev.detalle_id is not null then
    raise exception 'Esta devolución devolvió el gas de una línea PH y no se anula por acá' using errcode = '23514';
  end if;
  update public.devolucion
     set estado = 'anulado', anulado_por = v_uid, anulado_en = now(), motivo_anulacion = p_motivo
   where id = p_devolucion_id;
end $function$;

create or replace function public.fn_devoluciones_txt(p_fecha date)
returns text language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
select coalesce(string_agg(
  to_char(d.fecha_negocio, 'DD/MM/YYYY') || E'\t' ||
  coalesce(dv.numero_visible, '') || E'\t' ||
  coalesce(d.motivo, '') || E'\t' ||
  round(d.monto_ves, 2)::text, E'\n' order by d.fecha), '')
from public.devolucion d
left join public.venta dv on dv.id = d.venta_id
where d.fecha_negocio = p_fecha and d.estado = 'activo'
$function$;

create or replace function public.fn_devoluciones_txt(p_fecha date) returns text
language sql stable security definer set search_path = public, pg_temp as $$
with d as (
  select dv.fecha, dv.monto_ves, v.numero_visible, c.nombre as cliente,
         coalesce(nullif(c.rif, ''), nullif(c.cedula, ''), '') as documento,
         coalesce(p.referencia, '') as referencia,
         coalesce(p.banco, '') as banco,
         (select df.numero_documento::text from public.documento_fiscal df where df.venta_id = dv.venta_id and df.tipo = 'factura' order by df.creado_en limit 1) as factura,
         (select df.numero_documento::text from public.documento_fiscal df where df.venta_id = dv.venta_id and df.tipo = 'nota_credito' order by df.creado_en desc limit 1) as nota
    from public.devolucion dv
    join public.venta v on v.id = dv.venta_id
    join public.cliente c on c.id = v.cliente_id
    left join public.pago p on p.venta_id = dv.venta_id and p.estado = 'activo'
   where dv.fecha_negocio = p_fecha and dv.metodo <> 'efectivo' and dv.estado = 'activo'
)
select coalesce(string_agg(
  to_char(fecha, 'DD/MM/YYYY') || '|' || referencia || '|' || round(monto_ves, 2)::text || '|' ||
  cliente || '|' || documento || '|' || banco || '|' || coalesce(factura, '') || '|' || coalesce(nota, ''), chr(10) order by fecha), '')
from d
$$;
