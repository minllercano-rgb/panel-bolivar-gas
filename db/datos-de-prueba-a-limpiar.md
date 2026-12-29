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

## 23/12/2026 · Retención de IVA (prueba de punta a punta)
- Cliente **PRUEBA RETENCION CA** (CL-GEN-002, RIF J-99999999-9), comercial, planta Angostura del Orinoco, crédito 500 USD, **agente de retención 100%**.
- Pedidos PED-ANGOSTURA-2026-004897 (contado, $30) y PED-ANGOSTURA-2026-004898 (crédito, $15), facturados.
- Ventas **ANGOSTURA-2026-004831** (contado, $30,00; IVA $4,14; retenido $4,14 = Bs 3.922,25) y **ANGOSTURA-2026-004832** (crédito, $15,00; IVA $2,07; retenido $2,07 = Bs 1.961,12).
- Pagos en efectivo: Bs 24.499,84 y Bs 12.249,92 (netos). Cuenta por cobrar de la 004832: pagada, saldo 0.
- Comprobante de retención cargado en la 004831 con el número de prueba **999** (para probar el campo).
- Caja de Angostura del 23/12: apertura Bs 0, cierre con diferencia 0, **reabierta** después de la prueba (estado abierto, día usable).
- Documentos fiscales emitidos al demo del proveedor: facturas 15 y 16 (control 00-00000011 y el siguiente).
- Gas consumido del tanque de Angostura: 106,500 L (3 recargas de 18 kg).
- Cambio de capacidad de tanques (pedido del usuario): los cuatro pasaron de 13.210,040 gal / 50.000 L a **19.500 gal / 73.807,5 L**.

### Anulación (23/12, a pedido del usuario: "elimínalas")
No se borró nada: las dos ventas se anularon por la vía normal, con nota de crédito por el total, emitida en el proveedor.
- Venta ANGOSTURA-2026-004831 → factura **N° 15 / control 00-00000011**; nota de crédito **N° 17 / control 00-00000012**. Venta **anulada**.
- Venta ANGOSTURA-2026-004832 → factura **N° 16 / control 00-00000010**; nota de crédito **N° 18 / control 00-00000013**. Venta **anulada**.
- Pagos anulados (Bs 24.499,84 y Bs 12.249,92), retenciones anuladas (USD 4,14 y 2,07), cuenta por cobrar anulada.
- Tanque de Angostura: volvió a **66.332,125 L** (recuperó los 106,5 L).
- Caja de Angostura del 23/12: cierre recalculado en cero y **reabierto** (estado abierto, día usable; `fn_dia_cerrado` = false).
- Sigue quedando como dato de prueba: el cliente **CL-GEN-002 PRUEBA RETENCION CA** (RIF J-99999999-9) y los pedidos 004897/004898 (quedaron facturados, sus ventas anuladas).

## 23/12/2026 · Cuentas de prueba de permisos
- **prueba.permisos@bolivargas.app** — rol usuario de planta, planta Caicara. Creada desde el panel como Master para probar los candados. Clave generada por el panel (12 caracteres). Se usa para verificar que la base rechaza notas, encolado fiscal, reintentos y crédito fuera de su planta.
- **malisset19@gmail.com** — cuenta de acceso sin perfil, creada por el usuario el 23/12 10:56 a.m. **Eliminada** a pedido del usuario el 23/12 1:16 p.m. (auth, usuario y usuario_rol verificados en cero). Lisset Rodriguez (admonunare@gmail.com) no se tocó.

## 23/12/2026 · Salidas sin factura (prueba de punta a punta)
- **7 salidas** registradas de prueba en la tabla `salida_sin_factura` (2 autorizadas, 5 pendientes). Todas son prueba; no borrar sin avisar, se anulan con `fn_salida_anular`.
  - Unare, granel, 500 L, institución sin recursos, "Ambulatorio Unare" J-30123456-7 — **autorizada** por Master. Tanque Unare: 61.777,125 → 61.277,125 L.
  - Unare, granel, 120 L, donación, "Prueba de la pantalla" V-11111111 — **autorizada** desde la pantalla. Tanque: 61.277,125 → **61.157,125 L**.
  - Unare, 2 cilindros 18 kg (71 L), donación, "Comedor Unare" V-9876543 — **pendiente** (dos veces, una por cada corrida de la prueba).
  - Caicara, granel, 500 L, donación, "Escuela Basica Caicara" V-12345678 — **pendiente** (dos veces; el tanque de Caicara está en 0 L, así que no se puede autorizar).
  - Caicara, granel, 10 L, donación, "Prueba operador" V-22222222 — **pendiente**, registrada desde la cuenta de planta para probar que un operador sí registra.
- Líneas de kardex con tipo **salida_sin_factura**: 2 (las dos autorizadas). Se anulan con su reverso, no se borran.
- No se creó ninguna venta, ni pago, ni documento fiscal con estas salidas (verificado: 0 ventas nuevas en el rango de la prueba).
- Unare, granel, 5 L, pérdida autorizada, "Prueba anulacion" V-33333333 — registrada, **autorizada y anulada** para probar el reverso: el tanque bajó a 61.152,125 L y volvió a **61.157,125 L**.

### Pendiente de prueba (no está hecho)
- **Salida en cilindros de punta a punta.** Hoy no hay ningún envase en planta, así que el candado rechaza correctamente pero el camino completo (descontar los cilindros del conteo y bajar el gas) no se pudo recorrer. Probarlo cuando haya envases en planta.

## 23/12/2026 · Módulos y puntos de cobro
- **usuario_modulo** cargado por rol para los 7 usuarios (master y administrador general 16 módulos; administrador de planta 13; usuario de planta 11; gerencia 16 en solo lectura).
- Rol **presidencia** borrado (no tenía usuarios).
- Puntos de cobro de prueba en Unare: **ADM / Administración** y **COM / Comercio** (activos), y **PRB2 / Prueba admin planta** (inactivo, no borrado). Se pueden renombrar o desactivar desde Plantas y tanques.
- A Lisset Rodriguez le quedó asignado el punto **ADM** de Unare al probar la asignación; se cambia en Usuarios → Módulos.
- Puntos **ATN / Atención al ciudadano** creados al probar permisos: uno en Unare (por el administrador de planta) y otro en Caicara (por el Master). Quedan activos; renombrar o desactivar desde Plantas y tanques.

## 23/12/2026 · Números de control
- Los controles **00-00000001 a 00-00000009 no están en la base** y no son un error: se quemaron en los dos blanqueos del 22/12. El rango autorizado por el proveedor es **00-00000001 a 00-00010000**, uno solo para toda la empresa y para todos los tipos de documento. Por eso el contador sigue en 19 y no se reinicia.
- Serie **GLOBAL** en `fiscal_serie`: prefijo 00-, rango 1 a 10000, siguiente 19, activa, sin planta (es de toda la empresa). Es la que manda para el aviso y el bloqueo.
- Serie de prueba **PRUEBA-RANGO** (rango 1 a 3): quedó **inactiva**; sirvió para probar el bloqueo al agotarse.
- Se creó y borró un documento fiscal de prueba (número 999999) para verificar que el contador se corrige solo cuando el proveedor devuelve otro control. El contador quedó devuelto a 19.
- **Caja de prueba del 30/11/2026** (Unare): dos aperturas, una por punto (ADM con Bs 100 y COM con Bs 50), cerradas por punto y después la planta entera con Bs 150. Esperado 150, contado 150, diferencia 0. Queda en `caja_apertura` y `cierre_planta` de ese día, que no tiene ventas.
- **Caja de Caicara del 23/12**: abierta desde el panel con Bs 0 al probar la apertura. Si queda abierta, se cierra desde Caja con 0 (diferencia 0).
- **Caja de prueba del 28/11/2026** (Unare): abierta desde el panel con el diálogo nuevo, punto **Administracion/ADM**, Bs 0. Queda **abierta**; se cierra desde Caja con 0 (diferencia 0). Ese día no tiene ventas ni tasa de cambio.

## 23/12/2026 · Rendición por punto y reporte de cobros (migración 3.26)
- **Rendición de prueba** del 28/11/2026 en Unare, punto **Administracion/ADM**, Bs 50 entregados, sin chofer, registrada desde el panel. Se puede anular desde Rendiciones cuando ya no haga falta.
- **Cierres de prueba del 28/11/2026 (Unare)**: uno del punto ADM y otro de la planta entera, los dos con contado Bs 50, esperado Bs 50 y diferencia 0. Sirvieron para comprobar que la rendición se cuenta una sola vez en el punto y en la planta. Ese día no tiene ventas.
- Pagos del 23/12 en Unare: quedaron **sin punto** porque se registraron antes del trigger que lo llena. No es un error del sistema; los pagos nuevos llevan punto.

## 23/12/2026 · Cerrar por punto desde el panel y rechazo sin caja
- **Caja abierta del 29/11/2026 (Unare, punto Comercio/COM)**, Bs 0, cerrada desde el panel con contado Bs 0 (diferencia 0) para probar el botón "Cerrar punto". Ese día ya tenía la caja del punto ADM.
- **Caja abierta del 27/11/2026 (Unare, sin punto)**, Bs 0, abierta sólo para probar el rechazo: sin caja en un punto de cobro, el sistema no deja cobrar ("No hay caja abierta en un punto de cobro para quien cobra"). No se registró ningún pago. Se puede cerrar desde Caja con 0.

## 24/12/2026 · Comprobante de exento y cierre general por punto (migraciónes 3.27 y 3.28)
- **segmento.exento**: el segmento comunal quedó marcado como exento, con la condición "Cliente del segmento comunal". La **base legal está vacía a propósito**: falta que el usuario o su contador digan el artículo exacto. Se carga en `segmento.base_legal_exencion` y sale impresa sin tocar código.
- **Cierre general de prueba del 29/11/2026, punto Comercio (COM)**: creado desde el botón nuevo para probar el cierre por punto. Ventas $ 0,00, esperado Bs 0,00, contado Bs 0,00. El cierre general de la empresa del 23/12 no se tocó.

## 26/12/2026 · Limpieza previa a la prueba del día
- **Caja de Unare del 24/12 en el punto ADM** (Bs 0, abierta desde el 23/12 al probar el diálogo, sin ventas ni pagos): cerrada con contado Bs 0, diferencia 0. También se cerró el día de Unare del 24/12 con Bs 0. Las otras plantas nunca abrieron el 24/12, así que ese día no tiene cierre general.
- El 25/12 nunca se abrió. El 26/12 quedó limpio para la prueba.

## 26/12/2026 · Ajuste de apertura del tanque de Unare
- **Ajuste de −29.374,823 litros** en el tanque TQ-UNARE, motivo "ajuste por prueba de hoy", tipo corrección, 10:05 del 26/12. Dejó el tanque en **31.782,302 litros = 8.396 galones**, que es como arrancó el día según el usuario. El kardex del día tiene esa única línea.
- No se borró ni se reescribió ningún movimiento anterior: el ajuste es una línea nueva.

## 26/12/2026 · Rechazo PH (prueba)
- **UNARE-2026-004851** (VILA ROBERT, granel 5 L, $ 0,75): venta de prueba creada, marcada PH, se intentó facturar y la base la rechazó, después anulada con la función nueva. Quedó **anulada**, con el pago de Bs 710,55 **anulado** y el gas devuelto al tanque. No tiene documento fiscal.
- **UNARE-2026-004852** (TRES RAICES, granel 5 L, $ 0,75): segunda prueba, esta desde el panel (botón "Marcar PH" y después "Devolver y anular (PH)"). Quedó **anulada**, sin pago asociado, con el gas devuelto. Tampoco tiene documento fiscal.
- El tanque de Unare quedó igual que antes de las dos pruebas: 2.688,202 litros.

## 26/12/2026 · Cierre del día
- Cierre del día 26/12 hecho: punto ADM de Unare (esperado Bs 1.000,00, contado Bs 1.000,00, diferencia 0), planta Unare (igual), y el cierre general (ventas $ 4.527,00, diferencia Bs 0,00).
- **Angostura, Chirica y el punto ATN de Caicara** no tuvieron movimiento: se abrieron y cerraron con Bs 0 para poder cerrar el día general. Queda el registro de que no tuvieron caja.
- Ese día quedan las dos ventas PH de prueba, anuladas (004851 y 004852).

## 29/12/2026 · Devoluciones y PH por línea
- **UNARE-2026-004855** (TRES RAICES, dos líneas: 10 kg × 2 = $ 16,00 y 18 kg × 1 = $ 14,00): se marcó PH la línea de 10 kg y se devolvió. Quedó **emitida por $ 14,00** con documento fiscal 37 por esa línea. La línea 1 quedó devuelta (reembolso $ 16,00 / Bs 15.158,44) y devolvió 39,2 L al tanque.
- **UNARE-2026-004856** (VILA ROBERT, granel 5 L, $ 0,75 / Bs 710,55): pago en efectivo y **devolución en efectivo por Bs 710,55** con motivo "Devolucion de prueba: PH". Sirvió para probar el cierre con la resta.
- **Caja del 29/12 en Unare, punto ADM**: abierta con Bs 0 y cerrada con contado Bs 0 (esperado Bs 0,00, diferencia 0). La planta y el día general del 29/12 quedaron **sin cerrar**.
- La numeración de ventas se corrigió (estaba en 4854 con una venta 4855).

## 29/12/2026 · Segundo blanqueo total (a pedido del usuario, para otra prueba)
- **Respaldo previo:** `/downloads/respaldo-bolivar-gas-20261229.json` — 298.309 bytes (291 KB), 61 tablas, 667 filas, JSON verificado. Además quedó la copia en la base, tabla `public.respaldo_20261229` (columnas: tabla, datos jsonb, filas). **No borrar ninguna de las dos.**
- **Borrado (todo en 0):** ventas y líneas, pagos y aplicaciones, devoluciones, cajas (aperturas), cierres de planta / general / historial, rendiciones, kardex, ajustes de tanque, llenados, documentos fiscales y sus eventos, retenciones de IVA, salidas sin factura, cuentas por cobrar, saldos a favor, pedidos y líneas, despachos, rutas y paradas, cierres de la app del chofer, intentos de registro, avisos de pago, notas diferenciales.
- **Los 4 tanques quedaron en 0,000 L** con kardex limpio.
- **Se conservó el maestro:** empresa (1), plantas (4), usuarios (8), roles y permisos, clientes (20, incluidos los 11 comunales), segmentos (3), calibres (4), puntos de cobro (5), tarifas de granel (4) y de llenado (10), parámetros (7), cuentas de cobro (8), tasas BCV (15), choferes (10), zonas (4), configuración y leyenda fiscal.
- **No se tocó la numeración:** serie GLOBAL en 33 y la secuencia de ventas en 4856 (la próxima venta será la 004857); la serie PRUEBA-RANGO en 4. Los números de control los lleva la imprenta, un reinicio chocaría.

## 29/12/2026 · Tanque de 23.600 galones y lectura física en el cierre (3.34)
- El tanque de cada planta ahora representa los dos fijos más el del camión: **23.600 galones = 89.326 L** (13.000 + 6.500 + 4.100). El sistema convierte a 3,785 L/gal, así que el equivalente en litros es 89.326, no 89.095,7.
- **Planta Unare** quedó con 31.782,302 L = 8.396 galones, cargados con una línea de ajuste volumétrico, motivo "inventario inicial prueba 29/12". Las otras tres plantas siguen en 0.
- El cierre de planta ahora pide la **lectura física del tanque** y guarda teórico, físico y diferencia (faltante o sobrante). Si la diferencia de gas no es cero y no se justifica, el cierre queda abierto, igual que la caja.
- Prueba hecha: cierre del 27/12 en Unare con lectura igual al teórico (diferencia 0,000 L) y otro con 82,302 L de faltante, que quedó abierto hasta justificarlo. **Los dos cierres de prueba y sus cajas se borraron**; la base quedó sin cierres ni cajas.
- **Ingreso de cisterna del 26/12 registrado el 29/12 a las 11:25:** no fue una anomalía del sistema. Lo registró la cuenta de Lisset Rodríguez (admonunare@gmail.com, usuario de planta de Unare) desde su propio equipo: cisterna placa T13361, guía 111477699, 11.891 galones = 45.007,435 L, con fecha de negocio 26/12. Se borró por error y se volvió a registrar con los mismos datos (guía 111477699, placa T13361, 11.891 gal = 45.007,435 L, fecha de negocio 26/12) a nombre de la misma cuenta. El tanque de Unare quedó en **76.789,737 L (20.288 galones)** y el kardex con dos líneas: el ingreso de cisterna del 26/12 (saldo 45.007,435 L) y el ajuste de inventario inicial del 29/12 (saldo 76.789,737 L).
