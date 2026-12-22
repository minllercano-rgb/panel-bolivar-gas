# Proveedor fiscal: The Factory HKA (imprenta digital)

Ambiente de prueba: `https://demoemisionv2.thefactoryhka.com.ve` (los documentos NO tienen validez fiscal).
Documentación interactiva: `/swagger/v1/swagger.json` del mismo dominio.

## Flujo probado (22/12/2026)

1. **Autenticación** — `POST /api/Autenticacion` con `{"usuario": "...", "clave": "..."}`.
   Devuelve `{codigo, mensaje, token, expiracion}`. El token va en `Authorization: Bearer <token>`.
   El usuario de integración está en la bóveda: "API Imprenta Digital The Factory HKA (pruebas)".

2. **Numeración** — `POST /api/ConsultaNumeraciones` con `{}`.
   Devuelve el rango asignado a la cuenta: en el demo, serie "NO APLICA", tipoDocumento "TODOS", prefijo "00", desde 1 hasta 10000, con el correlativo usado.
   El número de documento NO lo asigna la API: hay que enviarlo, tomado de ese rango.

3. **Emisión** — `POST /api/Emision` con `{"documentoElectronico": {...}}`.
   Devuelve `resultado` con `numeroDocumento`, `numeroControl`, `rangoAsignado`, `transaccionId` y `urlConsulta`.

4. **Descarga** — `POST /api/DescargaArchivo` con `{serie, tipoDocumento, numeroDocumento, tipoArchivo: "pdf" | "xml"}`.
   Devuelve el archivo en base64 en el campo `archivo`.

## Formatos que exige el validador

| Campo | Formato |
|---|---|
| `identificacionDocumento.horaEmision` | `hh:mm:ss am|pm` en minúsculas y con un solo espacio. Ej. `02:26:00 pm`. Rechaza `14:26:00`, `02:26:00 PM` y `02:26:00 p. m.` |
| `identificacionDocumento.fechaEmision` | `DD/MM/AAAA` |
| `identificacionDocumento.transaccionId` | sólo letras y números, sin guiones: usar `uuid4().hex` |
| `identificacionDocumento.serie` | vacía si la cuenta no maneja series |
| `identificacionDocumento.numeroDocumento` | el siguiente del rango, con ceros a la izquierda (`00000003`) |
| `totales.montoExentoTotal` | obligatorio aunque sea `0.00`, y debe coincidir con la suma de los ítems |
| `tipoDocumento` | catálogo 1: `01` factura, `02` nota de crédito, etc. |

## Pendiente

- El emisor del documento es el que tiene registrado la cuenta en el proveedor. Hoy el demo emite a nombre de **V-24880428-5 (RIF personal)**, no de Bolívar Gas. Producción no se activa hasta que la imprenta registre el RIF de la empresa.
- Falta el worker que tome las filas `documento_fiscal` en estado `pendiente`, llame a `/api/Emision`, guarde `numero_documento`, `numero_control`, `respuesta`, el PDF y el XML, y marque el documento como `enviado`. Dónde corre está por decidir.
