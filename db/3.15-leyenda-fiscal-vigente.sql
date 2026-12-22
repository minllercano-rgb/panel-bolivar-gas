-- 3.15 - Leyenda y autorizacion de imprenta con fecha de corte.
-- El pie del comprobante no lleva el texto fijo: la base guarda que texto rige en cada tramo
-- y el comprobante toma el que corresponde a la fecha de emision.
--   Desde el 19/12/2024 hasta el 18/04/2027: imprenta SNAT/2024/000102; dos monedas, articulo 13
--   numeral 14 de la SNAT/2011/00071, con Ley del BCV art. 128, Ley de IVA art. 25 y Reglamento art. 38.
--   Desde el 19/04/2027: SNAT/2026/00093 (Gaceta 43.484 del 21/10/2026), articulo 8 numeral 12 y articulo 19.
create table if not exists public.leyenda_fiscal (
  id uuid primary key default gen_random_uuid(),
  vigente_desde date not null,
  vigente_hasta date,
  autorizacion_imprenta text not null,
  leyenda_moneda text not null,
  notas text,
  creado_en timestamptz not null default now()
);
alter table public.leyenda_fiscal enable row level security;
create policy leyenda_fiscal_lectura on public.leyenda_fiscal for select to authenticated using (true);
grant select on public.leyenda_fiscal to authenticated;

insert into public.leyenda_fiscal (vigente_desde, vigente_hasta, autorizacion_imprenta, leyenda_moneda, notas)
select '2024-12-19', '2027-04-18',
 'Documento emitido por imprenta digital autorizada según Providencia Administrativa SNAT/2024/000102 (Gaceta Oficial N° 43.032 del 19/12/2024).',
 'Este documento se expresa en Bolívares con su equivalente en Dólares Americanos al tipo de cambio corriente del mercado a la fecha de su emisión, según lo establecido en el artículo 13 numeral 14 de la Providencia Administrativa SNAT/2011/00071 en concordancia con el artículo 128 de la Ley del Banco Central de Venezuela (BCV), artículo 25 de la Ley que establece el Impuesto al Valor Agregado (IVA) y 38 del Reglamento General de la Ley que establece el Impuesto al Valor Agregado (RLIVA).',
 'Vigente hasta el 18/04/2027.'
where not exists (select 1 from public.leyenda_fiscal where vigente_desde = '2024-12-19');

insert into public.leyenda_fiscal (vigente_desde, vigente_hasta, autorizacion_imprenta, leyenda_moneda, notas)
select '2027-04-19', null,
 'Documento emitido conforme a la Providencia Administrativa SNAT/2026/00093 (Gaceta Oficial N° 43.484 del 21/10/2026), artículo 19.',
 'Este documento se expresa en Bolívares con su equivalente en Dólares Americanos al tipo de cambio corriente del mercado a la fecha de su emisión, según lo establecido en el artículo 8 numeral 12 de la Providencia Administrativa SNAT/2026/00093 en concordancia con el artículo 128 de la Ley del Banco Central de Venezuela (BCV), artículo 25 de la Ley que establece el Impuesto al Valor Agregado (IVA) y 38 del Reglamento General de la Ley que establece el Impuesto al Valor Agregado (RLIVA).',
 'Desde el 19/04/2027: deroga la SNAT/2024/000102 y la SNAT/2011/00071.'
where not exists (select 1 from public.leyenda_fiscal where vigente_desde = '2027-04-19');

create or replace function public.fn_leyenda_fiscal(p_fecha date default null)
returns table(vigente_desde date, vigente_hasta date, autorizacion_imprenta text, leyenda_moneda text)
language sql stable security definer set search_path = public as $$
  select l.vigente_desde, l.vigente_hasta, l.autorizacion_imprenta, l.leyenda_moneda
  from public.leyenda_fiscal l
  where coalesce(p_fecha, current_date) >= l.vigente_desde
    and (l.vigente_hasta is null or coalesce(p_fecha, current_date) <= l.vigente_hasta)
  order by l.vigente_desde desc
  limit 1;
$$;
grant execute on function public.fn_leyenda_fiscal(date) to authenticated;
