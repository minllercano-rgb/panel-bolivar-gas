-- Rollback de 3.20: vuelve a dejar los permisos como estaban antes del 23/12/2026 13:14.
do $r1$
declare d text;
begin
  select pg_get_functiondef('public.fn_fiscal_encolar'::regproc) into d;
  d := replace(d, chr(10) || '  perform public.fn_exigir_operacion(v_venta.planta_id);', '');
  execute d;
end $r1$;

do $r2$
declare d text;
begin
  select pg_get_functiondef('public.fn_fiscal_nota'::regproc) into d;
  d := replace(d, chr(10) || '  perform public.fn_exigir_operacion(v_venta.planta_id);', '');
  execute d;
end $r2$;

do $r3$
declare d text;
begin
  select pg_get_functiondef('public.fn_fiscal_reintentar'::regproc) into d;
  d := replace(d,
    'perform public.fn_exigir_operacion(v_venta.planta_id); if v_venta.id is null then',
    'if v_venta.id is null or not public.fn_puede_ver_planta(v_venta.planta_id) then');
  execute d;
end $r3$;

do $r4$
declare d text;
begin
  select pg_get_functiondef('public.fn_usuarios_listar'::regproc) into d;
  d := replace(d,
    'where public.fn_mi_rango() >= 80 or u.id = auth.uid() or exists (select 1 from public.usuario_rol ur2 where ur2.usuario_id = u.id and ur2.planta_id = any (public.fn_mis_plantas()))',
    'where public.fn_mi_rango() >= 60 or u.id = auth.uid()');
  execute d;
end $r4$;

create or replace function public.fn_cliente_validar()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_comercial boolean; v_comunal boolean; v_num int;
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
  if coalesce(v_comunal, false) and new.es_credito then
    raise exception 'Un cliente comunal no puede tener credito.' using errcode = '23514';
  end if;
  if new.es_credito and coalesce(public.fn_mi_rango(), 0) < 60 and new.credito_aprobado_por is null then
    raise exception 'El credito lo aprueba un administrador.' using errcode = '42501';
  end if;
  return new;
end $$;
