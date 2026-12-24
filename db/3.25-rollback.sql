-- Reverso de 3.25 (deja el sistema como estaba antes de la caja por punto)
drop index if exists public.caja_apertura_planta_punto_fecha_key;
drop index if exists public.cierre_planta_planta_punto_fecha_key;
create unique index if not exists caja_apertura_planta_id_fecha_key on public.caja_apertura (planta_id, fecha);
create unique index if not exists cierre_planta_planta_id_fecha_key on public.cierre_planta (planta_id, fecha);
create or replace function public.fn_dia_cerrado(p_planta_id uuid, p_fecha date) returns boolean
language sql stable security definer set search_path to 'public','pg_temp' as $function$
  select exists (select 1 from public.cierre_planta c where c.planta_id = p_planta_id and c.fecha = p_fecha and c.estado = 'cerrado')
      or exists (select 1 from public.cierre_general g where g.fecha = p_fecha and g.estado = 'cerrado');
$function$;
-- Las funciones de abrir y cerrar se dejan como estan: con punto nulo se
-- comportan como antes, asi que no rompen nada.
