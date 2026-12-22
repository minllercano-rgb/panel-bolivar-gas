create or replace function public.fn_fiscal_worker()
returns text
language plpgsql
security definer
set search_path = public, net, vault
as $$
declare
  v_url text := 'https://demoemisionv2.thefactoryhka.com.ve';
  v_tok public.fiscal_token%rowtype;
  v_doc record;
  v_resp jsonb;
  v_id bigint;
  v_user text;
  v_pass text;
  v_num int;
  v_venta record;
  v_items jsonb;
  v_body jsonb;
  v_total numeric;
  v_base numeric;
  v_iva numeric;
  v_tasa numeric;
  v_comercial boolean;
  v_hecho text := '';
  v_origen public.documento_fiscal%rowtype;
  v_tipo_doc text;
begin
  select * into v_tok from public.fiscal_token where ambiente = 'prueba';
  if v_tok.solicitud_id is not null then
    select content::jsonb into v_resp from net._http_response where id = v_tok.solicitud_id;
    if v_resp is not null then
      if coalesce(v_resp->>'codigo','') = '200' then
        update public.fiscal_token set token = v_resp->>'token', expira_en = (v_resp->>'expiracion')::timestamptz,
               solicitud_id = null, actualizado_en = now() where ambiente = 'prueba';
        v_hecho := v_hecho || 'token ok; ';
      else
        update public.fiscal_token set solicitud_id = null, actualizado_en = now() where ambiente = 'prueba';
        v_hecho := v_hecho || 'token rechazado; ';
      end if;
    end if;
    select * into v_tok from public.fiscal_token where ambiente = 'prueba';
  end if;

  if v_tok.solicitud_id is null and (v_tok.token is null or v_tok.token = '' or v_tok.expira_en is null or v_tok.expira_en < now() + interval '10 minutes') then
    select decrypted_secret into v_user from vault.decrypted_secrets where name = 'tfhka_usuario';
    select decrypted_secret into v_pass from vault.decrypted_secrets where name = 'tfhka_clave';
    if v_user is null or v_pass is null then
      return v_hecho || 'faltan las credenciales en el Vault (tfhka_usuario, tfhka_clave)';
    end if;
    v_id := net.http_post(url := v_url || '/api/Autenticacion',
      body := jsonb_build_object('usuario', v_user, 'clave', v_pass),
      headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 20000);
    update public.fiscal_token set solicitud_id = v_id, actualizado_en = now() where ambiente = 'prueba';
    return v_hecho || 'token pedido';
  end if;

  for v_doc in select * from public.documento_fiscal where solicitud_id is not null loop
    select content::jsonb into v_resp from net._http_response where id = v_doc.solicitud_id;
    if v_resp is not null then
      if coalesce(v_resp->>'codigo','') = '200' and (v_resp->'resultado') is not null then
        update public.documento_fiscal set estado = 'enviado',
               numero_documento = (v_resp->'resultado'->>'numeroDocumento')::int,
               numero_control = v_resp->'resultado'->>'numeroControl',
               transaccion_id = nullif(v_resp->'resultado'->>'transaccionId','')::uuid,
               respuesta = v_resp, mensaje_proveedor = v_resp->>'mensaje', codigo_proveedor = v_resp->>'codigo',
               emitido_en = now(), fecha_emision = now(), solicitud_id = null, proximo_intento = null,
               ultimo_error = null, actualizado_en = now()
         where id = v_doc.id;
        insert into public.documento_fiscal_evento (documento_id, intento, accion, resultado, codigo, mensaje)
        values (v_doc.id, v_doc.intentos + 1, 'emision', 'ok', v_resp->>'codigo', v_resp->>'mensaje');
        -- Nota de crédito por el total: anula la venta y devuelve el gas en el mismo acto.
        if v_doc.tipo = 'nota_credito' then
          declare
            v_fact numeric(14,2); v_notas numeric(14,2); v_pago record;
          begin
            select coalesce(sum(x.monto_usd), 0) into v_notas from public.documento_fiscal x
             where x.venta_id = v_doc.venta_id and x.tipo = 'nota_credito' and x.estado = 'enviado';
            select x.monto_usd into v_fact from public.documento_fiscal x
             where x.venta_id = v_doc.venta_id and x.tipo = 'factura';
            if v_fact is not null and v_notas >= v_fact - 0.005 then
              -- Se opera como el usuario que encoló la nota, para que los candados de planta se cumplan.
              perform set_config('request.jwt.claims',
                json_build_object('sub', coalesce(v_doc.creado_por, (select registrada_por from public.venta where id = v_doc.venta_id))::text, 'role', 'authenticated')::text, true);
              for v_pago in select id from public.pago where venta_id = v_doc.venta_id and estado = 'activo' loop
                perform public.fn_anular_pago(v_pago.id, 'Anulación por nota de crédito total');
              end loop;
              perform public.fn_anular_venta(v_doc.venta_id, coalesce(v_doc.motivo_anulacion, 'Nota de crédito por el total de la factura'));
              insert into public.documento_fiscal_evento (documento_id, intento, accion, resultado, mensaje)
              values (v_doc.id, v_doc.intentos + 1, 'anular_venta', 'ok', 'Nota por el total: venta anulada y gas devuelto al tanque');
            else
              insert into public.documento_fiscal_evento (documento_id, intento, accion, resultado, mensaje)
              values (v_doc.id, v_doc.intentos + 1, 'anular_venta', 'parcial', 'Nota parcial: la venta sigue viva y el gas no se toca');
            end if;
          exception when others then
            insert into public.documento_fiscal_evento (documento_id, intento, accion, resultado, mensaje)
            values (v_doc.id, v_doc.intentos + 1, 'anular_venta', 'error', left(SQLERRM, 300));
          end;
        end if;

        -- Se piden el PDF y el XML para guardarlos en la base.
        update public.documento_fiscal set
          solicitud_pdf_id = net.http_post(
            url := v_url || '/api/DescargaArchivo',
            body := jsonb_build_object('serie','','tipoDocumento', case when v_doc.tipo = 'nota_credito' then '02' else '01' end,
                                       'numeroDocumento', (v_resp->'resultado'->>'numeroDocumento'), 'tipoArchivo','pdf'),
            headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || v_tok.token),
            timeout_milliseconds := 25000),
          solicitud_xml_id = net.http_post(
            url := v_url || '/api/DescargaArchivo',
            body := jsonb_build_object('serie','','tipoDocumento', case when v_doc.tipo = 'nota_credito' then '02' else '01' end,
                                       'numeroDocumento', (v_resp->'resultado'->>'numeroDocumento'), 'tipoArchivo','xml'),
            headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || v_tok.token),
            timeout_milliseconds := 25000)
         where id = v_doc.id;
        v_hecho := v_hecho || 'emitido ' || (v_resp->'resultado'->>'numeroDocumento') || '; ';
      else
        update public.documento_fiscal set
               estado = (case when intentos + 1 >= 8 then 'contingencia' else 'pendiente' end)::public.fiscal_estado,
               intentos = intentos + 1, solicitud_id = null,
               respuesta = v_resp, codigo_proveedor = v_resp->>'codigo',
               mensaje_proveedor = coalesce(v_resp->>'mensaje','error'),
               ultimo_error = left(coalesce(v_resp::text,'sin respuesta'), 900),
               proximo_intento = case when intentos + 1 >= 8 then null
                                      else now() + (least(power(2, intentos + 1), 60) * interval '1 minute') end,
               actualizado_en = now()
         where id = v_doc.id;
        insert into public.documento_fiscal_evento (documento_id, intento, accion, resultado, codigo, mensaje)
        values (v_doc.id, v_doc.intentos + 1, 'emision', 'error', v_resp->>'codigo', left(coalesce(v_resp::text,''), 500));
        v_hecho := v_hecho || 'fallo doc ' || v_doc.numero_documento || '; ';
      end if;
    end if;
  end loop;

  -- ---------- 3b) guardar PDF y XML descargados ----------
  for v_doc in select * from public.documento_fiscal where solicitud_pdf_id is not null or solicitud_xml_id is not null loop
    if v_doc.solicitud_pdf_id is not null then
      select content::jsonb into v_resp from net._http_response where id = v_doc.solicitud_pdf_id;
      if v_resp is not null then
        update public.documento_fiscal set archivo_pdf = v_resp->>'archivo', solicitud_pdf_id = null, actualizado_en = now()
         where id = v_doc.id;
      end if;
    end if;
    if v_doc.solicitud_xml_id is not null then
      select content::jsonb into v_resp from net._http_response where id = v_doc.solicitud_xml_id;
      if v_resp is not null then
        update public.documento_fiscal set archivo_xml = v_resp->>'archivo', solicitud_xml_id = null, actualizado_en = now()
         where id = v_doc.id;
      end if;
    end if;
  end loop;

  for v_doc in
    select d.* from public.documento_fiscal d
     where d.estado = 'pendiente' and d.ambiente = 'prueba' and d.solicitud_id is null
       and coalesce(d.proximo_intento, now()) <= now() and d.tipo in ('factura','nota_credito')
     order by d.creado_en limit 5
  loop
    select * into v_venta from public.venta where id = v_doc.venta_id;
    if not found then continue; end if;
    if v_doc.numero_documento is null then
      update public.fiscal_contador set ultimo = ultimo + 1, actualizado_en = now()
       where ambiente = 'prueba' and serie = '' returning ultimo into v_num;
      if v_num is null then
        insert into public.fiscal_contador (ambiente, serie, ultimo, actualizado_en)
        values ('prueba', '', 1, now()) returning ultimo into v_num;
      end if;
      update public.documento_fiscal set numero_documento = v_num where id = v_doc.id;
      v_doc.numero_documento := v_num;
    end if;

    v_tipo_doc := case when v_doc.tipo = 'nota_credito' then '02' else '01' end;
    if v_doc.documento_origen_id is not null then
      select * into v_origen from public.documento_fiscal where id = v_doc.documento_origen_id;
    end if;
    v_tasa := coalesce(v_venta.tasa_cambio, 1);
    select coalesce(c.segmento_id = '00000000-0000-0000-0000-000000000302', false) into v_comercial
      from public.cliente c where c.id = v_venta.cliente_id;

    select jsonb_agg(jsonb_build_object(
             'numeroLinea', l.linea::text,
             'descripcion', case when l.tipo = 'granel' then 'Granel ' || coalesce(l.litros,0)::text || ' L'
                                 else 'Recarga ' || coalesce((select nombre from public.calibre where id = l.calibre_id),'18 kg') end,
             'cantidad', case when l.tipo = 'granel' then to_char(coalesce(l.litros,0),'FM9999990.000')
                             else coalesce(l.cantidad,1)::text end,
             'unidadMedida', 'UN',
             'precioUnitario', to_char((coalesce(l.subtotal_usd,0) * v_tasa / (case when v_comercial then 1.16 else 1 end))
                 / greatest(case when l.tipo = 'granel' then coalesce(l.litros,1) else coalesce(l.cantidad,1) end, 0.001), 'FM999999990.00'),
             'precioItem', to_char(coalesce(l.subtotal_usd,0) * v_tasa / (case when v_comercial then 1.16 else 1 end), 'FM999999990.00'),
             'codigoImpuesto', case when v_comercial then 'G' else 'E' end,
             'tasaIVA', case when v_comercial then '16.00' else '0.00' end,
             'valorIVA', to_char(coalesce(l.subtotal_usd,0) * v_tasa
                 - coalesce(l.subtotal_usd,0) * v_tasa / (case when v_comercial then 1.16 else 1 end), 'FM999999990.00'),
             'valorTotalItem', to_char(coalesce(l.subtotal_usd,0) * v_tasa, 'FM999999990.00')
           ) order by l.linea)
      into v_items from public.venta_detalle l where l.venta_id = v_venta.id;
    if v_items is null then continue; end if;

    select coalesce(sum(l.subtotal_usd), 0) * v_tasa into v_total from public.venta_detalle l where l.venta_id = v_venta.id;
    v_base  := case when v_comercial then v_total / 1.16 else v_total end;
    v_iva   := v_total - v_base;

    v_body := jsonb_build_object('documentoElectronico', jsonb_build_object(
      'encabezado', jsonb_build_object(
        'identificacionDocumento', jsonb_build_object(
          'tipoDocumento', v_tipo_doc, 'serie', '',
          'numeroDocumento', lpad(v_doc.numero_documento::text, 8, '0'),
          'fechaEmision', to_char(coalesce(v_venta.fecha_negocio, current_date), 'DD/MM/YYYY'),
          'horaEmision', to_char(now() at time zone 'America/Caracas', 'HH12:MI:SS am'),
          'moneda', 'VES', 'tipoDeVenta', '01',
          'transaccionId', replace(coalesce(v_doc.transaccion_id, gen_random_uuid())::text, '-', ''),
          'serieFacturaAfectada', '',
          'numeroFacturaAfectada', case when v_tipo_doc = '02' then lpad(coalesce(v_origen.numero_documento,0)::text, 8, '0') else null end,
          'fechaFacturaAfectada', case when v_tipo_doc = '02' then to_char(v_origen.fecha_negocio, 'DD/MM/YYYY') else null end,
          'montoFacturaAfectada', case when v_tipo_doc = '02' then to_char(v_origen.monto_ves, 'FM999999990.00') else null end,
          'comentarioFacturaAfectada', case when v_tipo_doc = '02' then left(coalesce(v_doc.motivo_anulacion, v_doc.mensaje_proveedor, 'Nota sobre la factura'), 200) else null end),
        'vendedor', jsonb_build_object('nombre', 'Bolivar Gas'),
        'comprador', jsonb_build_object(
          'tipoIdentificacion', 'V', 'numeroIdentificacion', '24880428',
          'razonSocial', left(coalesce((select nombre from public.cliente where id = v_venta.cliente_id), 'CONSUMIDOR'), 60),
          'direccion', left(coalesce((select direccion from public.cliente where id = v_venta.cliente_id), 'Zona Industrial Lunares, calle Tunapuy'), 80),
          'pais', 'VE'),
        'totales', jsonb_build_object(
          'nroItems', jsonb_array_length(v_items)::text,
          'montoExentoTotal', to_char(case when v_comercial then 0 else v_total end, 'FM999999990.00'),
          'montoGravadoTotal', to_char(case when v_comercial then v_base else 0 end, 'FM999999990.00'),
          'subtotal', to_char(v_base, 'FM999999990.00'),
          'totalIVA', to_char(v_iva, 'FM999999990.00'),
          'montoTotalConIVA', to_char(v_total, 'FM999999990.00'),
          'totalAPagar', to_char(v_total, 'FM999999990.00'),
          'montoEnLetras', 'MONTO TOTAL ' || to_char(v_total, 'FM999999990.00') || ' BOLIVARES',
          'impuestosSubtotal', jsonb_build_array(jsonb_build_object(
            'codigoTotalImp', case when v_comercial then 'G' else 'E' end,
            'alicuotaImp', case when v_comercial then '16.00' else '0.00' end,
            'baseImponibleImp', to_char(v_base, 'FM999999990.00'),
            'valorTotalImp', to_char(v_iva, 'FM999999990.00'))),
          'formasPago', jsonb_build_array(jsonb_build_object(
            'forma', '01', 'moneda', 'VES', 'monto', to_char(v_total, 'FM999999990.00'),
            'tipoCambio', to_char(v_tasa, 'FM9999990.0000'))))),
      'detallesItems', v_items));

    v_id := net.http_post(url := v_url || '/api/Emision', body := v_body,
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || v_tok.token),
      timeout_milliseconds := 25000);
    update public.documento_fiscal set solicitud_id = v_id, actualizado_en = now() where id = v_doc.id;
    insert into public.documento_fiscal_evento (documento_id, intento, accion, resultado, codigo, mensaje)
    values (v_doc.id, v_doc.intentos + 1, 'emision', 'enviado', null, 'enviado al proveedor, numero ' || v_doc.numero_documento);
    v_hecho := v_hecho || 'enviado ' || v_doc.numero_documento || '; ';
  end loop;

  return coalesce(nullif(v_hecho,''), 'sin novedades');
end;
$$;
select 'funcion creada' as info;
