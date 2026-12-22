# Datos de prueba a limpiar antes de entregar

Rehecho el 22/12/2026 a las 13:40 (hora de Caracas). El listado anterior se perdió con la caja del agente que lo escribió; esto es lo que sé de esta sesión más lo que quedó anotado en el todo.

## De esta sesión (22/12, tarde)

- **Usuario de prueba PRUEBA Usuario Planta Caicara** (prueba.planta@bolivargas.app, rol usuario de planta, Planta Caicara), creado para probar el aislamiento por planta y la desactivación. Se borra antes de entregar (perfil, rol y cuenta de acceso).

- **Cliente PRUEBA COBRO ANTES DE FACTURAR 22/12/2026** (código PR-CLI-T1, comercial, a crédito, límite 5.000, Planta Unare), creado para probar el aviso de pago antes de facturar.
- **Pedido y venta de esa prueba:** venta UNARE-2026-004826 (15,00 USD, 18 kg), su cuenta por cobrar quedó pagada y su pago por transferencia de 14.211,04 Bs (referencia PRUEBA-ANTES-FACTURAR). El aviso de pago quedó confirmado y ligado a ese pago.
- **Venta UNARE-2026-004823** (24,00 USD, 22/12): es de un pedido de prueba y sigue sin cierre del día.

- **Pedido PED-ANGOSTURA-2026-004890** (Bodega La Sabana 01, Planta Angostura, contado, 6,00 USD, pendiente), creado desde la pantalla de Pedidos para probar el alta.
- **Pedido PED-UNARE-2026-004889** (id por confirmar en la base), 100 L de granel comunal, estado `en_despacho`, observaciones "PRUEBA GRANEL 22/12/2026 - prueba del aviso de precio al cobrar". Se creó para probar el aviso de precio del granel.
- **Venta UNARE-2026-004825** (31,00 USD) y su pago en efectivo (29.369,49 Bs), del pedido PED-UNARE-2026-004884, que quedó facturado por la prueba de `fn_cobrar_pedido` (función que ya no existe). Hay que anular la venta o dejar constancia.
- **Historial de tarifas (tabla tarifa_cambio):** tres movimientos de prueba del 22/12, todos firmados por Master: 18 kg comercial 15,00→15,50, 10 kg comercial 6,50→8,00 y 18 kg comercial 15,50→15,00. Antes de entregar hay que dejar la tabla vacía (o sólo con cambios reales).
- **Filas de tarifa extra del 22/12:** 10 kg comercial y 18 kg comercial tienen una fila que empieza el 22/12 con el mismo precio que ya tenían (8,00 y 15,00), con la anterior cerrada el 21/12. No cambian ningún precio; son residuo de las pruebas. Se pueden dejar o consolidar en una sola fila desde el 01/01/2026.
- **Secuencia `seq_pedido_numero`:** estaba en 4.874 mientras el último pedido era el 4.888, así que cualquier pedido nuevo fallaba con clave duplicada. Se corrigió con `setval` a 4.888 (22/12 13:39). No es dato de prueba, es un arreglo; queda anotado para que no se pierda.

## De antes (según el todo del proyecto)

- 17 clientes marcados PRUEBA (código PR-CLI-xx).
- 17 pedidos con "PRUEBA 22/12/2026" en las observaciones.
- 1 ruta del 22/12.
- 4 documentos fiscales de prueba (marcados en el campo respuesta).
- Los IDs exactos estaban en el listado que se perdió; hay que volver a sacarlos con una consulta por las marcas PRUEBA / PR-CLI.
