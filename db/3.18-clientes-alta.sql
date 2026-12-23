create sequence if not exists public.seq_cliente_codigo;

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

  if new.es_credito and coalesce(public.fn_mi_rango(), 0) < 60 and new.credito_aprobado_por is null then
    raise exception 'El credito lo aprueba un administrador.' using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists tr_cliente_validar on public.cliente;
create trigger tr_cliente_validar before insert or update on public.cliente
for each row execute function public.fn_cliente_validar();

drop policy if exists cliente_escritura on public.cliente;
create policy cliente_escritura on public.cliente for all to authenticated
using (
  public.fn_es_admin_general()
  or (public.fn_tiene_rol('administrador_planta') and (planta_id is null or planta_id = any (public.fn_mis_plantas())))
  or (public.fn_tiene_rol('usuario_planta') and planta_id = any (public.fn_mis_plantas()))
)
with check (
  public.fn_es_admin_general()
  or (public.fn_tiene_rol('administrador_planta') and (planta_id is null or planta_id = any (public.fn_mis_plantas())))
  or (public.fn_tiene_rol('usuario_planta') and planta_id = any (public.fn_mis_plantas()))
);

select setval('public.seq_cliente_codigo', 1, false);
select 'clientes ok' as info;
