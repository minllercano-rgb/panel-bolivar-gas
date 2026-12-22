// Emision de prueba contra el ambiente demo de The Factory HKA.
// Uso: node emitir-demo.mjs <usuario-file> <clave-file> <numeroDocumento>
// No imprime credenciales. Sirve para probar el flujo mientras se decide donde corre el worker.
import { readFileSync, writeFileSync } from 'node:fs';

const BASE = 'https://demoemisionv2.thefactoryhka.com.ve';
const [usuarioFile, claveFile, numero] = process.argv.slice(2);
const usuario = readFileSync(usuarioFile, 'utf8').trim();
const clave = readFileSync(claveFile, 'utf8').trim();

const post = async (path, body, token) => {
  const r = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body)
  });
  return { status: r.status, json: await r.json() };
};

const p = (n) => String(n).padStart(2, '0');
const hora = () => {
  const d = new Date();
  let h = d.getHours() % 12; if (h === 0) h = 12;
  return `${p(h)}:${p(d.getMinutes())}:${p(d.getSeconds())} ${d.getHours() < 12 ? 'am' : 'pm'}`;
};
const fecha = () => { const d = new Date(); return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`; };

const auth = await post('/api/Autenticacion', { usuario, clave });
if (auth.json.codigo !== 200) { console.error('autenticacion fallida', auth.json.mensaje); process.exit(1); }
const token = auth.json.token;

const documento = {
  documentoElectronico: {
    encabezado: {
      identificacionDocumento: {
        tipoDocumento: '01', serie: '', numeroDocumento: numero,
        fechaEmision: fecha(), horaEmision: hora(),
        moneda: 'VES', tipoDeVenta: '01', transaccionId: crypto.randomUUID().replace(/-/g, '')
      },
      vendedor: { nombre: 'Bolivar Gas' },
      comprador: {
        tipoIdentificacion: 'V', numeroIdentificacion: '24880428',
        razonSocial: 'CLIENTE DE PRUEBA', direccion: 'Zona Industrial Lunares, calle Tunapuy', pais: 'VE'
      },
      totales: {
        nroItems: '1', montoExentoTotal: '0.00', montoGravadoTotal: '12.93',
        subtotal: '12.93', totalIVA: '2.07', montoTotalConIVA: '15.00', totalAPagar: '15.00',
        montoEnLetras: 'QUINCE BOLIVARES CON 00/100',
        impuestosSubtotal: [{ codigoTotalImp: 'G', alicuotaImp: '16.00', baseImponibleImp: '12.93', valorTotalImp: '2.07' }],
        formasPago: [{ forma: '01', moneda: 'VES', monto: '15.00', tipoCambio: '947.4028' }]
      }
    },
    detallesItems: [{
      numeroLinea: '1', descripcion: 'Recarga 18 kg', cantidad: '1', unidadMedida: 'UN',
      precioUnitario: '15.00', precioItem: '15.00', codigoImpuesto: 'G', tasaIVA: '16.00',
      valorIVA: '2.07', valorTotalItem: '15.00'
    }]
  }
};

const emision = await post('/api/Emision', documento, token);
console.log('emision', emision.status, JSON.stringify(emision.json));
if (emision.json.codigo !== 200) process.exit(1);

for (const tipo of ['pdf', 'xml']) {
  const dl = await post('/api/DescargaArchivo', { serie: '', tipoDocumento: '01', numeroDocumento: numero, tipoArchivo: tipo }, token);
  if (dl.json.archivo) {
    const out = `/tmp/factura-${numero}.${tipo}`;
    writeFileSync(out, Buffer.from(dl.json.archivo, 'base64'));
    console.log('guardado', out);
  }
}
