-- Reverso de 3.21 (no borra datos de otros modulos)
drop view if exists public.v_salidas_sin_factura;
drop function if exists public.fn_salida_anular(uuid, text);
drop function if exists public.fn_salida_autorizar(uuid);
drop function if exists public.fn_salida_registrar(uuid, text, public.motivo_salida, text, text, numeric, uuid, numeric, text, text, uuid, timestamptz);
alter table public.kardex_tanque drop column if exists salida_id;
-- kardex_tanque_validar y fn_kardex_fecha_documento quedan con la rama de salidas:
-- es inocua sin la tabla, pero se dejan como estan para no perder el resto del cambio.
drop table if exists public.salida_sin_factura;
drop type if exists public.motivo_salida;
