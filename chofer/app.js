/* Bolívar Gas · app del chofer
   Ve solo sus despachos del día y los cierra desde la calle. Los precios los
   pone la base: aquí solo se anota lo entregado y lo cobrado.

   Sin señal: el cierre se guarda en el teléfono con una llave propia y se sube
   solo cuando vuelve la conexión. La misma llave viaja en cada reintento, así
   que la base no aplica dos veces el mismo cierre. */

const CONFIG = {
  url: 'https://vpbbxsawtijryjppcmhw.supabase.co',
  key: 'sb_publishable_QF5CZgIZ6ne7GTN4pHWH5A_hbfQU7TH',
  // La clave de Google Maps vive aquí y solo aquí. Si queda vacía, el chofer
  // igual ve la dirección escrita y puede abrir la ruta con el botón.
  mapsKey: 'AIzaSyDSeTON_LYLAGyetLPnRMX6Vix8z1FMd5Y'
};

const sb = window.supabase.createClient(CONFIG.url, CONFIG.key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'bg-app-chofer' }
});

const $ = (s) => document.querySelector(s);
const plata = (n) => Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// La fecha del día se cuenta en Caracas: después de las 8 de la noche UTC
// todavía es el mismo día aquí, y la cabecera no debe adelantarse.
const hoyCaracas = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas' }).format(new Date());

const fecha = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso.length <= 10 ? iso + 'T12:00:00' : iso);
  if (isNaN(d.getTime())) return '—';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

const CLAVE_COLA = 'bg-chofer-cola';

const estado = {
  despachos: [],
  actual: null,
  entrega: {}     // clave de línea -> cantidad entregada
};

/* ------------------------------------------------------------ utilidades */

let avisoTimer = null;
function aviso(msg, mal) {
  const el = $('#aviso');
  el.textContent = msg;
  el.className = 'aviso' + (mal ? ' mal' : '');
  el.hidden = false;
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => { el.hidden = true; }, 5000);
}

function mostrar(id) {
  for (const s of document.querySelectorAll('.pantalla')) s.hidden = (s.id !== id);
}

function errorDe(e) {
  const m = (e && (e.message || e.hint)) || '';
  if (/Invalid login credentials/i.test(m)) return 'Cédula o clave incorrecta.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Sin conexión. Se guardó y se sube cuando vuelva la señal.';
  return m || 'No se pudo completar. Intenta de nuevo.';
}

function correoDe(documento) {
  const digitos = String(documento || '').replace(/\D/g, '');
  return 'd' + digitos + '@choferes.bolivargas.app';
}

/* ------------------------------------------------------------ cola sin señal */

function leerCola() {
  try { return JSON.parse(localStorage.getItem(CLAVE_COLA) || '[]'); } catch { return []; }
}
function guardarCola(lista) {
  localStorage.setItem(CLAVE_COLA, JSON.stringify(lista));
  pintarCola();
}
function encolar(trabajo) {
  const lista = leerCola();
  lista.push(trabajo);
  guardarCola(lista);
}

function pintarCola() {
  const n = leerCola().length;
  const el = $('#cola-aviso');
  if (!el) return;
  if (!n) { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = n === 1
    ? '1 cierre guardado en el teléfono, esperando señal.'
    : `${n} cierres guardados en el teléfono, esperando señal.`;
}

async function subirCola() {
  let lista = leerCola();
  if (!lista.length) { pintarCola(); return; }

  const quedan = [];
  for (const trabajo of lista) {
    const { error } = await sb.rpc('fn_app_chofer_cerrar', trabajo.parametros);
    if (error) {
      const m = String(error.message || '');
      // Si la base ya lo tenía (reintento) o el despacho ya está cerrado,
      // no tiene sentido seguir guardándolo: se descarta.
      if (/ya está cerrado|no existe|no es tuyo|Sesión no válida/i.test(m)) continue;
      quedan.push(trabajo);
    }
  }
  guardarCola(quedan);
  if (!quedan.length && lista.length) {
    aviso('Cierres subidos.');
    await cargarDespachos();
  }
}

window.addEventListener('online', () => { subirCola(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) subirCola(); });

/* ------------------------------------------------------------ sesión */

async function ruta() {
  const { data } = await sb.auth.getSession();
  if (!data.session) { mostrar('v-entrada'); return; }

  const { data: chofer, error } = await sb.rpc('fn_chofer_actual');
  if (error || !chofer) {
    await sb.auth.signOut();
    mostrar('v-entrada');
    aviso('Tu acceso no está activo. Habla con el administrador.', true);
    return;
  }
  mostrar('v-lista');
  await cargarDespachos();
  subirCola();
}

$('#form-entrada').onsubmit = async (e) => {
  e.preventDefault();
  const btn = $('#en-entrar');
  const err = $('#en-error');
  err.hidden = true;
  btn.disabled = true; btn.textContent = 'Entrando…';

  const { error } = await sb.auth.signInWithPassword({
    email: correoDe($('#en-doc').value),
    password: $('#en-clave').value
  });

  btn.disabled = false; btn.textContent = 'Entrar';
  if (error) { err.textContent = errorDe(error); err.hidden = false; return; }
  await ruta();
};

$('#ap-salir').onclick = async () => { await sb.auth.signOut(); mostrar('v-entrada'); };
$('#det-volver').onclick = () => { mostrar('v-lista'); };
$('#btn-recargar').onclick = () => { cargarDespachos(); subirCola(); };

/* ------------------------------------------------------------ mapas */

let mapasCargados = null;

function cargarMapas() {
  if (!CONFIG.mapsKey) return Promise.reject(new Error('sin clave'));
  if (mapasCargados) return mapasCargados;
  mapasCargados = new Promise((ok, mal) => {
    window.__bgMapas = () => ok(window.google.maps);
    const s = document.createElement('script');
    s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(CONFIG.mapsKey)
          + '&language=es&region=VE&loading=async&callback=__bgMapas';
    s.async = true;
    s.onerror = () => mal(new Error('no cargó'));
    document.head.appendChild(s);
  });
  return mapasCargados;
}

// Solo lectura: el chofer ve el punto, no lo mueve.
let mapaDetalle = null;
async function pintarPunto(punto) {
  const maps = await cargarMapas();
  const lienzo = $('#det-mapa');
  lienzo.hidden = false;
  if (!mapaDetalle) {
    mapaDetalle = new maps.Map(lienzo, {
      center: punto, zoom: 16,
      mapTypeControl: false, streetViewControl: false, fullscreenControl: false,
      clickableIcons: false
    });
    new maps.Marker({ map: mapaDetalle, position: punto, draggable: false });
  } else {
    mapaDetalle.setCenter(punto);
    mapaDetalle.setZoom(16);
  }
}

async function cargarPunto(d) {
  const caja = $('#det-punto');
  const lienzo = $('#det-mapa');
  caja.hidden = true;
  lienzo.hidden = true;
  const { data, error } = await sb.rpc('fn_app_chofer_punto', { p_despacho_id: d.despacho_id });
  const p = !error && data && data[0];
  if (!p || p.lat == null || p.lng == null) return;

  const punto = { lat: Number(p.lat), lng: Number(p.lng) };
  $('#det-ruta').href =
    'https://www.google.com/maps/dir/?api=1&destination=' + punto.lat + ',' + punto.lng;
  caja.hidden = false;
  try {
    await pintarPunto(punto);
  } catch (e) {
    lienzo.hidden = true; // sin clave o sin red: queda el botón de ruta
  }
}

/* ------------------------------------------------------------ ruta del día */

let mapaRuta = null;

async function abrirRuta() {
  mostrar('v-ruta');
  const cont = $('#ruta-paradas');
  const vacio = $('#ruta-vacio');
  cont.innerHTML = '<p class="vacio">Cargando tu ruta…</p>';
  vacio.hidden = true;

  const { data, error } = await sb.rpc('fn_app_chofer_ruta', { p_fecha: null });
  if (error) {
    cont.innerHTML = `<p class="vacio">${errorDe(error)}</p>`;
    return;
  }
  if (!data) {
    cont.innerHTML = '';
    $('#ruta-fecha').textContent = fecha(hoyCaracas());
    vacio.hidden = false;
    vacio.textContent = 'Todavía no te planificaron una ruta para hoy.';
    return;
  }

  $('#ruta-fecha').textContent = fecha(data.fecha);
  const paradas = data.paradas || [];

  if (!paradas.length) {
    cont.innerHTML = '';
    vacio.hidden = false;
    vacio.textContent = 'La ruta de hoy no tiene paradas.';
    return;
  }

  cont.innerHTML = paradas.map(p => `
    <div class="despacho">
      <div class="fila">
        <span class="num">${p.orden}. ${p.numero_visible || ''}</span>
        <span class="monto">${plata(p.monto_usd)} USD</span>
      </div>
      <span class="cliente">${p.cliente || ''}</span>
      <span class="dir">${p.direccion || 'Sin dirección'}</span>
      <div class="fila">
        <span class="det">${p.estado === 'entregado' ? 'Entregado' : 'Pendiente'}</span>
        ${p.lat != null && p.lng != null
          ? `<a class="mini" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}" target="_blank" rel="noopener">Ir</a>`
          : ''}
      </div>
    </div>`).join('');

  pintarMapaRuta(paradas);
}

function pintarMapaRuta(paradas) {
  const el = document.getElementById('ruta-mapa');
  if (!el || typeof L === 'undefined') return;

  if (!mapaRuta) {
    mapaRuta = L.map(el, { scrollWheelZoom: false }).setView([8.28, -62.75], 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18, attribution: '&copy; OpenStreetMap'
    }).addTo(mapaRuta);
  }
  mapaRuta.eachLayer(l => { if (!(l instanceof L.TileLayer)) mapaRuta.removeLayer(l); });

  const puntos = [];
  paradas.forEach(p => {
    if (p.lat == null || p.lng == null) return;
    const ll = [Number(p.lat), Number(p.lng)];
    L.marker(ll, {
      icon: L.divIcon({ className: 'pin-ruta', html: String(p.orden), iconSize: [26, 26], iconAnchor: [13, 13] })
    }).bindPopup(`${p.orden}. ${p.numero_visible || ''}<br>${p.cliente || ''}`).addTo(mapaRuta);
    puntos.push(ll);
  });

  if (puntos.length > 1) {
    L.polyline(puntos, { color: '#2f6b46', weight: 3, opacity: 0.85 }).addTo(mapaRuta);
    mapaRuta.fitBounds(puntos, { padding: [25, 25] });
  } else if (puntos.length === 1) {
    mapaRuta.setView(puntos[0], 14);
  }
  setTimeout(() => mapaRuta && mapaRuta.invalidateSize(), 200);
}

$('#ap-ruta').onclick = () => abrirRuta();
$('#ruta-volver').onclick = () => { mostrar('v-lista'); };

/* ------------------------------------------------------------ lista */

const ETIQUETA = { programado: 'Programado', en_ruta: 'En ruta' };

async function cargarDespachos() {
  const cont = $('#despachos');
  const { data, error } = await sb.rpc('fn_app_chofer_despachos');

  if (error) {
    cont.innerHTML = `<p class="vacio">${errorDe(error)}</p>`;
    return;
  }

  estado.despachos = data || [];
  const hoy = new Date();
  $('#ap-nombre').textContent = 'Despachos del día';
  $('#ap-fecha').textContent = fecha(hoyCaracas());

  const total = estado.despachos.reduce((s, d) => s + Number(d.monto_usd || 0), 0);
  $('#resumen').innerHTML = `
    <div><span class="etiqueta">Despachos</span><strong>${estado.despachos.length}</strong></div>
    <div><span class="etiqueta">Total del día</span><strong>${plata(total)} USD</strong></div>`;

  if (!estado.despachos.length) {
    cont.innerHTML = `<p class="vacio">No tienes despachos hoy (${fecha(hoyCaracas())}).<br><small>Toca "Actualizar" para volver a consultar.</small></p>`;
    return;
  }

  cont.innerHTML = estado.despachos.map(d => `
    <button class="despacho" data-despacho="${d.despacho_id}">
      <div class="fila">
        <span class="num">${d.pedido}</span>
        <span class="pastilla ${d.estado === 'en_ruta' ? 'espera' : ''}">${ETIQUETA[d.estado] || d.estado}</span>
      </div>
      <span class="cliente">${d.cliente}</span>
      <span class="dir">${d.direccion || 'Sin dirección'}</span>
      <div class="fila">
        <span class="det">${d.detalle}</span>
        <span class="monto">${plata(d.monto_usd)} USD</span>
      </div>
    </button>`).join('');

  cont.querySelectorAll('[data-despacho]').forEach(b =>
    b.addEventListener('click', () => abrirDespacho(b.dataset.despacho)));
}

/* ------------------------------------------------------------ detalle */

function abrirDespacho(id) {
  const d = estado.despachos.find(x => x.despacho_id === id);
  if (!d) return;
  estado.actual = d;
  estado.entrega = {};

  $('#det-pedido').textContent = d.pedido;
  $('#det-cliente').textContent = d.cliente;
  $('#det-datos').innerHTML = `
    <dt>Cliente</dt><dd>${d.cliente}</dd>
    <dt>Documento</dt><dd>${d.documento || '—'}</dd>
    <dt>Teléfono</dt><dd>${d.telefono || '—'}</dd>
    <dt>Dirección</dt><dd>${d.direccion || '—'}</dd>
    <dt>Planta</dt><dd>${d.planta}</dd>
    <dt>Pago</dt><dd>${d.condicion_pago === 'credito' ? 'Crédito' : 'Contado'}</dd>`;
  $('#det-monto').textContent = `${plata(d.monto_usd)} USD`;

  // Lo que lleva el despacho: cada renglón arranca con lo pedido completo.
  estado.entrega = {};
  $('#det-entrega').innerHTML = (d.lineas || []).map((l, i) => {
    const clave = String(i);
    estado.entrega[clave] = l.cantidad ?? l.litros;
    return `<div class="linea">
      <span class="nombre">${l.nombre}</span>
      <span class="paso">
        <button type="button" data-menos="${clave}">−</button>
        <span id="ent-${clave}">${formatoLinea(l, estado.entrega[clave])}</span>
        <button type="button" data-mas="${clave}">+</button>
      </span>
    </div>`;
  }).join('');

  $('#det-cobrado').value = Number(d.monto_usd || 0).toFixed(2);
  $('#det-motivo').value = '';
  $('#det-error').hidden = true;
  $('#det-error2').hidden = true;
  document.querySelector('input[name="resultado"][value="si"]').checked = true;
  alternarResultado();

  mostrar('v-detalle');
  cargarPunto(d);
}

function formatoLinea(l, valor) {
  return l.tipo === 'recarga' ? String(valor) : `${plata(valor)} L`;
}

document.addEventListener('click', (ev) => {
  const mas = ev.target.closest('[data-mas]');
  const menos = ev.target.closest('[data-menos]');
  if (!mas && !menos) return;

  const clave = mas ? mas.dataset.mas : menos.dataset.menos;
  const d = estado.actual;
  if (!d) return;

  const linea = (d.lineas || [])[Number(clave)];
  if (!linea) return;

  const tope = linea.cantidad ?? linea.litros;
  const paso = linea.tipo === 'recarga' ? 1 : 50;
  const nuevo = Math.min(tope, Math.max(0, Number(estado.entrega[clave] || 0) + (mas ? paso : -paso)));
  estado.entrega[clave] = nuevo;
  $('#ent-' + clave).textContent = formatoLinea(linea, nuevo);
});

function alternarResultado() {
  const si = document.querySelector('input[name="resultado"]:checked').value === 'si';
  $('#bloque-entrega').hidden = !si;
  $('#bloque-motivo').hidden = si;
}
document.querySelectorAll('input[name="resultado"]').forEach(r => r.addEventListener('change', alternarResultado));

/* ------------------------------------------------------------ cierre */

function nuevaLlave() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

async function cerrar(entregado) {
  const d = estado.actual;
  if (!d) return;

  const err = entregado ? $('#det-error') : $('#det-error2');
  err.hidden = true;

  let parametros;
  if (entregado) {
    const lineas = (d.lineas || []).map((l, i) => {
      const cantidad = Number(estado.entrega[String(i)] || 0);
      return l.tipo === 'recarga'
        ? { tipo: 'recarga', calibre_id: l.calibre_id, cantidad }
        : { tipo: 'granel', litros: cantidad };
    }).filter(l => (l.cantidad ?? l.litros) > 0);

    if (!lineas.length) { err.textContent = 'Anota al menos algo entregado.'; err.hidden = false; return; }

    const cobrado = Number($('#det-cobrado').value);
    if (isNaN(cobrado) || cobrado < 0) { err.textContent = 'El monto cobrado no es válido.'; err.hidden = false; return; }

    parametros = {
      p_despacho_id: d.despacho_id,
      p_entregado: true,
      p_lineas: lineas,
      p_monto_cobrado: cobrado,
      p_metodo_pago: $('#det-metodo').value,
      p_motivo: null,
      p_idempotencia: nuevaLlave()
    };
  } else {
    const motivo = $('#det-motivo').value.trim();
    if (motivo.length < 5) { err.textContent = 'Escribe el motivo.'; err.hidden = false; return; }
    parametros = {
      p_despacho_id: d.despacho_id,
      p_entregado: false,
      p_lineas: null,
      p_monto_cobrado: null,
      p_metodo_pago: null,
      p_motivo: motivo,
      p_idempotencia: nuevaLlave()
    };
  }

  const btn = entregado ? $('#det-cerrar') : $('#det-no-entregado');
  const texto = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Guardando…';

  // Se guarda primero en el teléfono: si no hay señal, igual queda.
  encolar({ despacho_id: d.despacho_id, parametros, creado_en: new Date().toISOString() });

  const { error } = await sb.rpc('fn_app_chofer_cerrar', parametros);

  btn.disabled = false;
  btn.textContent = texto;

  if (error) {
    const m = String(error.message || '');
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) {
      aviso('Sin señal. El cierre quedó guardado y se sube solo.');
      mostrar('v-lista');
      return;
    }
    // La base lo rechazó: se saca de la cola y se muestra el motivo.
    guardarCola(leerCola().filter(t => t.parametros.p_idempotencia !== parametros.p_idempotencia));
    err.textContent = errorDe(error);
    err.hidden = false;
    return;
  }

  // Subió: se quita de la cola.
  guardarCola(leerCola().filter(t => t.parametros.p_idempotencia !== parametros.p_idempotencia));
  aviso(entregado ? 'Despacho cerrado.' : 'Despacho marcado como no entregado.');
  mostrar('v-lista');
  await cargarDespachos();
}

$('#det-cerrar').onclick = () => cerrar(true);
$('#det-no-entregado').onclick = () => cerrar(false);

/* ------------------------------------------------------------ arranque */

document.addEventListener('click', (ev) => {
  const v = ev.target.closest('[data-ver]');
  if (!v) return;
  const inp = document.getElementById(v.dataset.ver);
  inp.type = inp.type === 'password' ? 'text' : 'password';
  v.textContent = inp.type === 'password' ? 'Ver' : 'Ocultar';
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

pintarCola();
ruta();
