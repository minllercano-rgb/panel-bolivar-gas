-- 3.20 Cierre de huecos de permisos (aplicado el 23/12/2026 13:14 -04).
-- 1) fn_fiscal_encolar y fn_fiscal_nota exigen operar la planta de la venta.
-- 2) fn_fiscal_reintentar pasa de 'ver' a 'operar' la planta.
-- 3) fn_cliente_validar: el credito no se puede autoaprobar; el aprobador debe ser otro y de rango >= 60.
-- 4) fn_usuarios_listar: rango < 80 solo ve su planta.

-- 3.20 Cierre de huecos de permisos (parte 1: fiscal, credito y lista de usuarios)
do $m1$
declare d text;
begin
  select pg_get_functiondef('public.fn_fiscal_encolar'::regproc) into d;
  if position('fn_exigir_operacion(v_venta.planta_id)' in d) = 0 then
    d := replace(d,
      'select * into v_venta from public.venta v where v.id = p_venta_id;',
      'select * into v_venta from public.venta v where v.id = p_venta_id;' || chr(10) ||
      '  perform public.fn_exigir_operacion(v_venta.planta_id);');
  end if;
  execute d;
end $m1$;

do $m2$
declare d text;
begin
  select pg_get_functiondef('public.fn_fiscal_nota'::regproc) into d;
  if position('fn_exigir_operacion(v_venta.planta_id)' in d) = 0 then
    d := replace(d,
      'select * into v_venta from public.venta v where v.id = p_venta_id;',
      'select * into v_venta from public.venta v where v.id = p_venta_id;' || chr(10) ||
      '  perform public.fn_exigir_operacion(v_venta.planta_id);');
  end if;
  execute d;
end $m2$;

do $m3$
declare d text;
begin
  select pg_get_functiondef('public.fn_fiscal_reintentar'::regproc) into d;
  if position('fn_exigir_operacion(v_venta.planta_id)' in d) = 0 then
    d := replace(d,
      'if v_venta.id is null or not public.fn_puede_ver_planta(v_venta.planta_id) then',
      'perform public.fn_exigir_operacion(v_venta.planta_id); if v_venta.id is null then');
  end if;
  execute d;
end $m3$;

create or replace function public.fn_cliente_validar()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_comercial boolean;
  v_comunal boolean;
  v_num int;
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

  if new.es_credito
     and coalesce(public.fn_mi_rango(), 0) < 60
     and (new.credito_aprobado_por is null
          or new.credito_aprobado_por = auth.uid()
          or coalesce(public.fn_rango_usuario(new.credito_aprobado_por), 0) < 60) then
    raise exception 'El credito lo aprueba un administrador.' using errcode = '42501';
  end if;

  return new;
end $$;

do $m5$
declare d text;
begin
  select pg_get_functiondef('public.fn_usuarios_listar'::regproc) into d;
  if position('ur2.planta_id' in d) = 0 then
    d := replace(d,
      'where public.fn_mi_rango() >= 60 or u.id = auth.uid()',
      'where public.fn_mi_rango() >= 80 or u.id = auth.uid() or exists (select 1 from public.usuario_rol ur2 where ur2.usuario_id = u.id and ur2.planta_id = any (public.fn_mis_plantas()))');
  end if;
  execute d;
end $m5$;
