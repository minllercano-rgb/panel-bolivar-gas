# Datos de prueba — estado al 22/12/2026, 17:00 (hora de Caracas)

La base quedó **en blanco** dos veces hoy: la primera a las 16:12 y la segunda a las 16:57, después de las pruebas de la cola fiscal. No hay datos transaccionales que limpiar.

## Respaldos (no borrar)

- `/downloads/bolivar-gas-respaldo-2026-12-22.json` — 5.696.533 bytes, 10.656 filas, antes del primer blanqueo.
- `/downloads/bolivar-gas-respaldo-2026-12-22-1700.json` — 713.563 bytes, 172 filas, antes del segundo blanqueo.

## Lo que queda cargado (a propósito)

Empresa con RIF G-20016161-2 y domicilio fiscal; 4 plantas; tarifas de llenado (10) y granel (4); 15 tasas BCV; 5 usuarios (Master, administrador general, Reynier Lunar y dos cuentas llamadas "usuario de ejemplo"); 6 roles; 4 choferes; 3 prestadores; 8 cuentas de cobro; 7 parámetros; leyenda fiscal con sus dos tramos; configuración fiscal. Contador fiscal en 14 (no se toca: los números de control los lleva la imprenta).

## Pendiente de decisión del usuario

- Las dos cuentas "usuario de ejemplo" (motomania.ca@gmail.com, usuario de planta de Unare; suscripciones015@gmail.com, administrador por planta de Unare). No se borraron porque los correos parecen reales.
- La cuenta de acceso del chofer de prueba (d123456789@choferes.bolivargas.app); la fila del chofer quedó porque mañana hace falta para despachar.

## Números de control consumidos en el proveedor (no se pueden devolver)

Ambiente demo de The Factory HKA:

| Documento | Control | Qué fue |
|---|---|---|
| 00000009 | 00-00000004 | Factura sin IVA (defecto corregido). Basura. |
| 00000010 | 00-00000005 | Factura con IVA correcta. |
| 00000011 | 00-00000006 | Nota de crédito por el total de la 10. |
| 00000012 | — | Factura con IVA correcta. |
| 00000013 | — | Nota de crédito parcial de 5,00 USD. |
| 00000014 | — | Nota de crédito por el saldo de 18,00 USD (anuló la venta y devolvió el gas). |

Los números de control del 12 en adelante no se anotaron uno por uno.

## Pruebas hechas y su resultado

- Ciclo completo por el panel: cliente, pedido, despacho, entrega, facturación. El documento fiscal entra a la cola solo al facturar.
- El worker emitió factura y notas de crédito por la cola, con número y número de control reales del demo, y guardó el PDF y el XML en la base.
- Nota parcial: la venta sigue viva y el gas no se mueve. Nota por el total: la venta queda anulada y el tanque vuelve exacto al nivel anterior (9.834,310 L).
- Queda por revalidar que la anulación automática desde el worker funcione sola: la lógica se probó llamando a las mismas funciones, y el error que tuvo ya está corregido.
