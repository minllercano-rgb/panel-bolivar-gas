/* Bolívar Gas · app del cliente
   La app solo llama funciones de la base. No lee tablas, no manda segmento
   ni precio: eso lo pone la base desde la ficha del cliente y la tarifa. */

const CONFIG = {
  url: 'https://vpbbxsawtijryjppcmhw.supabase.co',
  key: 'sb_publishable_QF5CZgIZ6ne7GTN4pHWH5A_hbfQU7TH',
  funcionRegistro: 'registrar-cliente',
  // La clave de Google Maps vive aquí y solo aquí. Si queda vacía, la app
  // funciona igual: la dirección es texto y no se muestra ningún mapa.
  mapsKey: 'AIzaSyDSeTON_LYLAGyetLPnRMX6Vix8z1FMd5Y'
};

const sb = window.supabase.createClient(CONFIG.url, CONFIG.key, {
  // Llave de sesión propia: el panel y las apps viven en el mismo dominio, y
  // sin esto entrar en una saca la sesión de la otra.
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'bg-app-cliente' }
});

const $ = (s) => document.querySelector(s);
const plata = (n) => Number(n || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fecha = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso.length <= 10 ? iso + 'T12:00:00' : iso);
  if (isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
};

const estado = {
  ficha: null,
  tarifas: [],
  pedidos: [],
  cantidades: {},   // calibre_id -> cantidad
  vista: 'inicio'
};

/* ------------------------------------------------------------ utilidades */

let avisoTimer = null;
function aviso(msg, mal) {
  const el = $('#aviso');
  el.textContent = msg;
  el.className = 'aviso' + (mal ? ' mal' : '');
  el.hidden = false;
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => { el.hidden = true; }, 4200);
}

function mostrar(id) {
  for (const s of document.querySelectorAll('.pantalla')) s.hidden = (s.id !== id);
}

function errorDe(e) {
  const m = (e && (e.message || e.error_description || e.hint)) || '';
  if (/Invalid login credentials/i.test(m)) return 'Cédula o clave incorrecta.';
  if (/Email not confirmed/i.test(m)) return 'Falta confirmar el correo de la cuenta.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'No hay conexión. Revisa tu internet.';
  return m || 'No se pudo completar. Intenta de nuevo.';
}

/* Cédula o RIF -> correo interno de la cuenta.
   El RIF se reconoce por la letra (J, G, P) o por nueve dígitos. */
function correoDe(documento) {
  const raw = String(documento || '').trim().toUpperCase();
  const letra = (raw.match(/^[A-Z]/) || [])[0] || '';
  const digitos = raw.replace(/\D/g, '');
  const esRif = ['J', 'G', 'P'].includes(letra) || digitos.length === 9;
  return (esRif ? 'r' : 'c') + digitos + '@clientes.bolivargas.app';
}

/* ------------------------------------------------------------ navegación */

const paginas = ['inicio', 'recarga', 'granel', 'pedidos', 'saldo'];

function ir(vista) {
  estado.vista = vista;
  for (const p of paginas) $('#p-' + p).hidden = (p !== vista);
  for (const b of document.querySelectorAll('.tabs button')) {
    b.classList.toggle('activo', b.dataset.ir === vista);
  }
  if (vista === 'pedidos') cargarPedidos();
  if (vista === 'saldo') cargarSaldo();
  if (vista === 'recarga' || vista === 'granel') prepararPuntoPedido(vista);
  window.scrollTo(0, 0);
}

document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-ir]');
  if (b) { ir(b.dataset.ir); return; }
  const v = ev.target.closest('[data-ver]');
  if (v) {
    const inp = document.getElementById(v.dataset.ver);
    inp.type = inp.type === 'password' ? 'text' : 'password';
    v.textContent = inp.type === 'password' ? 'Ver' : 'Ocultar';
  }
});

/* ------------------------------------------------------------ sesión */

async function ruta() {
  const { data } = await sb.auth.getSession();
  if (!data.session) { mostrar('v-entrada'); return; }

  const { data: reg, error } = await sb.rpc('fn_app_mi_registro');
  if (error || !reg || !reg.length) {
    await sb.auth.signOut();
    mostrar('v-entrada');
    return;
  }
  const r = reg[0];
  if (r.estado !== 'aprobado') { pintarEstado(r); return; }

  mostrar('v-app');
  await cargarApp();
}

function pintarEstado(r) {
  const rechazado = r.estado === 'rechazado';
  $('#es-icono').textContent = rechazado ? '🚫' : '⏳';
  $('#es-titulo').textContent = rechazado ? 'Tu cuenta no fue aprobada' : 'Tu cuenta está en revisión';
  $('#es-texto').textContent = rechazado
    ? (r.motivo || 'La planta revisó tu solicitud y no la aprobó. Comunícate con la planta para aclararlo.')
    : 'La planta confirma tu clasificación y te habilita los pedidos. Suele tomar poco.';

  $('#es-datos').innerHTML = `
    <dt>Nombre</dt><dd>${r.nombre || '—'}</dd>
    <dt>Documento</dt><dd>${r.documento || '—'}</dd>
    <dt>Clasificación declarada</dt><dd>${r.segmento || '—'}</dd>
    <dt>Planta</dt><dd>${r.planta || 'Por asignar'}</dd>
    <dt>Solicitud</dt><dd>${fecha(r.registrado)}</dd>`;
  mostrar('v-estado');
}

$('#es-salir').onclick = async () => { await sb.auth.signOut(); mostrar('v-entrada'); };
$('#app-salir').onclick = async () => { await sb.auth.signOut(); estado.ficha = null; mostrar('v-entrada'); };

/* ------------------------------------------------------------ entrada */

$('#ir-registro').onclick = (e) => {
  e.preventDefault(); $('#re-error').hidden = true; mostrar('v-registro');
  prepararMapaRegistro();
};
$('#reg-volver').onclick = () => mostrar('v-entrada');

$('#form-entrada').onsubmit = async (e) => {
  e.preventDefault();
  const btn = $('#en-entrar');
  const err = $('#en-error');
  err.hidden = true;
  btn.disabled = true; btn.textContent = 'Entrando…';

  const doc = $('#en-doc').value.trim();
  const clave = $('#en-clave').value;

  const { error } = await sb.auth.signInWithPassword({ email: correoDe(doc), password: clave });
  btn.disabled = false; btn.textContent = 'Entrar';

  if (error) { err.textContent = errorDe(error); err.hidden = false; return; }
  await ruta();
};

/* La zona es obligatoria: decide la planta. */
async function cargarZonasApp() {
  const sel = document.getElementById('re-zona');
  if (!sel) return;
  const { data, error } = await sb.rpc('fn_app_zonas');
  if (error || !Array.isArray(data)) return;
  estado.zonas = data;
  sel.innerHTML = '<option value="">Elige tu zona</option>' +
    data.map(z => `<option value="${z.id}">${z.nombre}</option>`).join('');
}
cargarZonasApp();

/* ------------------------------------------------------------ registro */

$('#form-registro').onsubmit = async (e) => {
  e.preventDefault();
  const btn = $('#re-crear');
  const err = $('#re-error');
  err.hidden = true;

  const documento = $('#re-doc').value.trim();
  const nombre = $('#re-nombre').value.trim();
  const telefono = $('#re-tel').value.trim();
  const direccion = $('#re-dir').value.trim();
  const segmento = document.querySelector('input[name="segmento"]:checked').value;
  const zona = ($('#re-zona') && $('#re-zona').value) || '';
  const clave = $('#re-clave').value;
  const clave2 = $('#re-clave2').value;

  if (documento.replace(/\D/g, '').length < 6) {
    err.textContent = 'Escribe bien tu cédula o RIF.'; err.hidden = false; return;
  }
  if (!zona) {
    err.textContent = 'Elige tu zona: de ella depende la planta que te despacha.'; err.hidden = false; return;
  }
  if (clave.length < 6) {
    err.textContent = 'La clave necesita al menos 6 caracteres.'; err.hidden = false; return;
  }
  if (clave !== clave2) {
    err.textContent = 'Las dos claves no coinciden.'; err.hidden = false; return;
  }

  btn.disabled = true; btn.textContent = 'Creando cuenta…';

  try {
    const resp = await fetch(`${CONFIG.url}/functions/v1/${CONFIG.funcionRegistro}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: CONFIG.key },
      body: JSON.stringify({ documento, nombre, telefono, direccion, segmento, clave })
    });
    const cuerpo = await resp.json().catch(() => ({}));
    if (!resp.ok || cuerpo.error) {
      err.textContent = cuerpo.error || 'No se pudo crear la cuenta.';
      err.hidden = false;
      btn.disabled = false; btn.textContent = 'Crear cuenta';
      return;
    }

    const { error } = await sb.auth.signInWithPassword({ email: correoDe(documento), password: clave });
    if (!error) {
      // La zona manda: de ella sale la planta, sin cálculo de distancias.
      const z = await sb.rpc('fn_app_asignar_zona', { p_zona_id: zona });
      if (z.error) {
        err.textContent = 'La cuenta se creó, pero no se pudo guardar tu zona. Avísale a la planta.';
        err.hidden = false;
      }
    }
    if (!error && CONFIG.mapsKey && mapaRegistro && puntoConfirmado) {
      // El punto es opcional: si falla, la cuenta sigue con la dirección escrita.
      const q = mapaRegistro.punto();
      await sb.rpc('fn_app_guardar_punto', { p_lat: q.lat, p_lng: q.lng });
    }
    if (error) {
      err.textContent = 'La cuenta se creó. Entra con tu cédula y tu clave.';
      err.hidden = false;
      mostrar('v-entrada');
      btn.disabled = false; btn.textContent = 'Crear cuenta';
      return;
    }
    await ruta();
  } catch (e2) {
    err.textContent = errorDe(e2); err.hidden = false;
  } finally {
    btn.disabled = false; btn.textContent = 'Crear cuenta';
  }
};

/* ------------------------------------------------------------ mapas */

const MAPA_CENTRO = { lat: 8.3533, lng: -62.6517 }; // Puerto Ordaz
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

// Mapa con un punto que el cliente puede mover.
async function mapaConPunto(lienzo, inicial, movible = true, alMover = null) {
  const maps = await cargarMapas();
  const mapa = new maps.Map(lienzo, {
    center: inicial || MAPA_CENTRO,
    zoom: inicial ? 16 : 13,
    mapTypeControl: false, streetViewControl: false, fullscreenControl: false,
    clickableIcons: false
  });
  const marcador = new maps.Marker({
    map: mapa, position: inicial || MAPA_CENTRO, draggable: movible
  });
  if (movible) {
    // Tocar el mapa también mueve el punto: arrastrar en el teléfono es incómodo.
    mapa.addListener('click', (ev) => { marcador.setPosition(ev.latLng); if (alMover) alMover(); });
    marcador.addListener('dragend', () => { if (alMover) alMover(); });
  }
  return {
    mapa,
    marcar(lat, lng) {
      marcador.setPosition({ lat, lng });
      mapa.setCenter({ lat, lng });
      mapa.setZoom(16);
    },
    punto() {
      const q = marcador.getPosition();
      return { lat: q.lat(), lng: q.lng() };
    }
  };
}

/* --- punto en el registro --- */
let mapaRegistro = null;
// El punto solo cuenta si el cliente dio su ubicación o movió el pin. Sin eso,
// la ficha queda sin punto y el administrador elige la planta.
let puntoConfirmado = false;

// Punto de referencia de una zona, para centrar el mapa cuando no hay ubicación.
// Sale de la planta de esa zona; no se muestra en ninguna parte.
function puntoDeZona(zonaId) {
  const z = (estado.zonas || []).find(x => x.id === zonaId);
  return z && z.lat != null && z.lng != null ? { lat: Number(z.lat), lng: Number(z.lng) } : null;
}

function puntoPorDefecto() {
  const z = (estado.zonas || []).find(x => /puerto ordaz/i.test(x.nombre));
  return z && z.lat != null && z.lng != null ? { lat: Number(z.lat), lng: Number(z.lng) } : null;
}

async function prepararMapaRegistro() {
  const caja = $('#re-mapa');
  if (!CONFIG.mapsKey) { caja.hidden = true; return; }
  caja.hidden = false;
  if (mapaRegistro) return;
  try {
    const ubicacion = await ubicacionDelCliente();
    const centro = ubicacion || puntoDeZona(($('#re-zona') || {}).value) || puntoPorDefecto();
    mapaRegistro = await mapaConPunto($('#re-mapa-lienzo'), centro, true, () => { puntoConfirmado = true; });
    puntoConfirmado = !!ubicacion;
    const sel = $('#re-zona');
    if (sel) sel.addEventListener('change', () => {
      if (puntoConfirmado) return;
      const p = puntoDeZona(sel.value) || puntoPorDefecto();
      if (p && mapaRegistro) mapaRegistro.marcar(p.lat, p.lng);
    });
  } catch (e) {
    caja.hidden = true;
  }
}

// El pin arranca donde está el cliente, para que no tenga que arrastrarlo desde lejos.
// Sin permiso de ubicación, arranca en la ciudad.
function ubicacionDelCliente() {
  return new Promise((ok) => {
    if (!navigator.geolocation) return ok(null);
    const listo = (p) => ok(p);
    setTimeout(() => ok(null), 6000);
    navigator.geolocation.getCurrentPosition(
      (pos) => listo({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => listo(null),
      { timeout: 5000, maximumAge: 60000 }
    );
  });
}

/* --- punto en el pedido --- */
let mapaPunto = null;
let puntoPedido = null;

async function prepararPuntoPedido(pagina) {
  const card = $('#punto-card');
  const destino = $('#p-' + pagina);
  if (destino && card.parentElement !== destino) destino.insertBefore(card, destino.firstChild);

  if (!CONFIG.mapsKey) { card.hidden = true; return; }
  card.hidden = false;
  const ficha = estado.ficha || {};
  // Manda dónde está el cliente ahora. El punto guardado es solo una sugerencia
  // para cuando no hay permiso de ubicación.
  const aqui = await ubicacionDelCliente();
  let centroZona = null;
  if (!aqui && !puntoPedido) {
    const { data } = await sb.rpc('fn_app_centro_zona');
    if (data && data.lat != null && data.lng != null) centroZona = { lat: Number(data.lat), lng: Number(data.lng) };
  }
  const inicial = puntoPedido || aqui || centroZona || puntoPorDefecto()
    || (ficha.latitud != null && ficha.longitud != null
        ? { lat: Number(ficha.latitud), lng: Number(ficha.longitud) } : null);
  $('#punto-dir').textContent = ficha.direccion || 'Sin dirección en la ficha.';
  try {
    if (!mapaPunto) mapaPunto = await mapaConPunto($('#punto-lienzo'), inicial);
    else if (inicial) mapaPunto.marcar(inicial.lat, inicial.lng);
    puntoPedido = mapaPunto.punto();
  } catch (e) {
    card.hidden = true;
  }
}

/* ------------------------------------------------------------ datos de la app */

async function cargarApp() {
  await Promise.all([cargarFicha(), cargarTarifas()]);
  await Promise.all([cargarSaldo(), cargarPedidos()]);
}

async function cargarFicha() {
  const { data, error } = await sb.rpc('fn_app_mi_ficha');
  if (error || !data || !data.length) { aviso(errorDe(error), true); return; }
  const f = data[0];
  estado.ficha = f;
  $('#app-nombre').textContent = f.nombre;
  $('#app-planta').textContent = f.planta || 'Sin planta asignada';
  $('#in-saldo').textContent = plata(f.saldo_usd);
  $('#in-pendientes').textContent = f.pedidos_pendientes ?? 0;
}

async function cargarTarifas() {
  const [cal, tar] = await Promise.all([sb.rpc('fn_app_calibres'), sb.rpc('fn_app_tarifas')]);
  estado.calibres = cal.error ? [] : (cal.data || []);
  if (cal.error) {
    $('#rc-calibres').innerHTML = '<p class="vacio">La lista de calibres no está disponible en este momento.</p>';
  }
  estado.tarifas = tar.error ? [] : (tar.data || []);

  const granel = estado.tarifas.find(t => t.tipo === 'granel');

  estado.cantidades = {};
  for (const c of estado.calibres) estado.cantidades[c.calibre_id] = 0;

  $('#rc-calibres').innerHTML = estado.calibres.map(c => `
    <div class="calibre">
      <span class="kg">${c.nombre}</span>
      <span class="precio">${plata(c.precio_usd)} USD c/u</span>
      <span class="paso">
        <button type="button" data-menos="${c.calibre_id}">−</button>
        <span id="cant-${c.calibre_id}">0</span>
        <button type="button" data-mas="${c.calibre_id}">+</button>
      </span>
    </div>`).join('');

  if (granel) {
    const porLitro = Number(granel.precio_usd);
    $('#gr-precio').textContent = `Precio de tu tarifa: ${plata(porLitro)} USD por litro.`;
    estado.granelPrecio = porLitro;
  }
  calcularRecarga();
  calcularGranel();
}

document.addEventListener('click', (ev) => {
  const mas = ev.target.closest('[data-mas]');
  const menos = ev.target.closest('[data-menos]');
  if (!mas && !menos) return;
  const cal = mas ? mas.dataset.mas : menos.dataset.menos;
  const paso = mas ? 1 : -1;
  estado.cantidades[cal] = Math.max(0, Math.min(99, (estado.cantidades[cal] || 0) + paso));
  const celda = document.getElementById('cant-' + cal);
  if (celda) celda.textContent = estado.cantidades[cal];
  calcularRecarga();
});

function calcularRecarga() {
  let total = 0;
  for (const c of estado.calibres || []) {
    total += Number(c.precio_usd) * (estado.cantidades[c.calibre_id] || 0);
  }
  $('#rc-total').textContent = `${plata(total)} USD`;
  estado.totalRecarga = total;
}

$('#gr-litros').oninput = calcularGranel;
function calcularGranel() {
  const l = Number($('#gr-litros').value || 0);
  const total = l * Number(estado.granelPrecio || 0);
  $('#gr-total').textContent = `${plata(total)} USD`;
}

async function pedir(lineas, metodo, cajaError, btn, texto) {
  const err = $(cajaError);
  err.hidden = true;
  btn.disabled = true; btn.textContent = 'Enviando…';
  const { data, error } = await sb.rpc('fn_app_crear_pedido', { p_lineas: lineas, p_metodo_pago: metodo });
  btn.disabled = false; btn.textContent = texto;

  if (error) { err.textContent = errorDe(error); err.hidden = false; return; }

  const p = data[0];

  // El punto es opcional: sin mapa o sin punto, el pedido queda con la dirección.
  const q = mapaPunto ? mapaPunto.punto() : puntoPedido;
  if (q && q.lat != null) {
    await sb.rpc('fn_app_pedido_punto', { p_pedido_id: p.pedido_id, p_lat: q.lat, p_lng: q.lng });
  }

  aviso(`Pedido ${p.numero_visible} enviado · ${plata(p.monto_usd)} USD`);
  estado.cantidades = {};
  for (const k of Object.keys(estado.cantidades)) estado.cantidades[k] = 0;
  await cargarTarifas();
  await Promise.all([cargarFicha(), cargarPedidos()]);
  ir('pedidos');
}

$('#rc-pedir').onclick = () => {
  const lineas = [];
  for (const c of estado.calibres || []) {
    const n = estado.cantidades[c.calibre_id] || 0;
    if (n > 0) lineas.push({ tipo: 'recarga', calibre_id: c.calibre_id, cantidad: n });
  }
  if (!lineas.length) { aviso('Elige al menos un cilindro.', true); return; }
  pedir(lineas, $('#rc-metodo').value, '#rc-error', $('#rc-pedir'), 'Pedir recarga');
};

$('#gr-pedir').onclick = () => {
  const l = Number($('#gr-litros').value || 0);
  if (!l || l < 150) { aviso('El mínimo para granel es 150 litros.', true); return; }
  pedir([{ tipo: 'granel', litros: l }], $('#gr-metodo').value, '#gr-error', $('#gr-pedir'), 'Pedir granel');
};

/* ------------------------------------------------------------ pedidos y saldo */

const ETIQUETA = {
  pendiente: ['En revisión', 'espera'],
  en_despacho: ['En camino', ''],
  entregado: ['Entregado', ''],
  facturado: ['Facturado', ''],
  anulado: ['Anulado', 'mal']
};

async function cargarPedidos() {
  const { data, error } = await sb.rpc('fn_app_mis_pedidos', { p_limite: 30 });
  if (error) { $('#pd-lista').innerHTML = `<p class="vacio">${errorDe(error)}</p>`; return; }
  const lista = data || [];
  if (!lista.length) {
    $('#pd-lista').innerHTML = '<p class="vacio">Todavía no tienes pedidos.<br><small>Cuando pidas una recarga o granel, aparece aquí.</small></p>';
    return;
  }
  $('#pd-lista').innerHTML = lista.map(p => {
    const [txt, clase] = ETIQUETA[p.estado] || [p.estado, ''];
    // No se le ofrece pagar algo que ya está pagado ni un pedido anulado.
    const puedePagar = p.estado !== 'anulado' && !p.pagado;
    return `<div class="item" data-pedido="${p.pedido_id}">
      <div class="item-fila">
        <span class="num">${p.numero_visible}</span>
        <span class="pastilla ${clase}">${txt}</span>
      </div>
      <div class="item-fila">
        <span class="detalle">${p.detalle} · ${p.planta}</span>
        <span class="monto">${plata(p.monto_usd)} USD</span>
      </div>
      <span class="fecha">${fecha(p.fecha)}</span>
      ${puedePagar ? `<button class="mini" data-pagar="${p.pedido_id}">Pagar por transferencia o pago móvil</button>
      <div class="pago" id="pago-${p.pedido_id}" hidden></div>` : ''}
    </div>`;
  }).join('');

  document.querySelectorAll('[data-pagar]').forEach(b => {
    b.addEventListener('click', () => abrirPago(b.dataset.pagar));
  });
}


/* La fecha del día en hora de Caracas, no en UTC. */
function hoyLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/* ------------------------------------------------- pago con recibo (2.5) */

async function abrirPago(pedidoId) {
  const caja = document.getElementById('pago-' + pedidoId);
  if (!caja) return;
  if (!caja.hidden) { caja.hidden = true; return; }
  caja.hidden = false;
  caja.innerHTML = '<p class="ayuda">Cargando la cuenta…</p>';

  const { data, error } = await sb.rpc('fn_app_pedido_pago', { p_pedido_id: pedidoId });
  if (error || !data) {
    caja.innerHTML = `<p class="vacio">No se pudo cargar el pago.<br><small>${errorDe(error)}</small></p>`;
    return;
  }

  if (data.aviso && data.aviso.estado === 'por_confirmar') {
    caja.innerHTML = `<p class="aviso-caja">Tu pago está por confirmar. La planta lo revisa y te avisa.</p>`;
    return;
  }
  if (data.aviso && data.aviso.estado === 'rechazado') {
    caja.innerHTML = `<p class="aviso-caja">La planta rechazó el pago: ${data.aviso.motivo_rechazo || 'sin motivo'}. Puedes subir otro recibo.</p>`;
  }
  if (!data.tiene_planta) {
    caja.innerHTML = '<p class="vacio">Todavía no tienes planta asignada.<br><small>Espera la aprobación de tu cuenta y vuelve a intentar.</small></p>';
    return;
  }
  if (!data.cuenta) {
    caja.innerHTML = '<p class="vacio">Tu planta todavía no tiene cuenta publicada.<br><small>Espera la aprobación y vuelve a intentar.</small></p>';
    return;
  }

  const c = data.cuenta;
  caja.innerHTML = `
    <div class="cuenta-cobro">
      <div><span class="detalle">Banco</span><strong>${c.banco} (${c.banco_codigo})</strong></div>
      <div><span class="detalle">Cuenta</span><strong>${c.numero_cuenta}</strong></div>
      <div><span class="detalle">Titular</span><strong>${c.titular}</strong></div>
      <div><span class="detalle">A nombre de</span><strong>${c.planta}</strong></div>
    </div>
    <p class="ayuda">Transfiere ${plata(data.monto_ves)} Bs, que son ${plata(data.monto_usd)} USD a la tasa de hoy (${plata(data.tasa)}). Después sube el comprobante.</p>
    <label for="pg-metodo-${pedidoId}">¿Cómo pagaste?</label>
    <select id="pg-metodo-${pedidoId}">
      <option value="transferencia">Transferencia</option>
      <option value="pago_movil">Pago móvil</option>
    </select>
    <label for="pg-monto-${pedidoId}">Monto en bolívares</label>
    <input id="pg-monto-${pedidoId}" type="number" inputmode="decimal" step="0.01" value="${data.monto_ves}">
    <label for="pg-ref-${pedidoId}">Número de referencia</label>
    <input id="pg-ref-${pedidoId}" type="text" inputmode="numeric" placeholder="Últimos dígitos del comprobante">
    <label for="pg-fecha-${pedidoId}">Fecha del pago</label>
    <input id="pg-fecha-${pedidoId}" type="date" value="${hoyLocal()}">
    <label for="pg-file-${pedidoId}">Foto o PDF del recibo</label>
    <input id="pg-file-${pedidoId}" type="file" accept="image/jpeg,image/png,image/webp,application/pdf">
    <p class="ayuda">Hasta 5 MB. Solo lo ve la planta y tú.</p>
    <p class="error" id="pg-error-${pedidoId}" hidden></p>
    <button class="principal" id="pg-enviar-${pedidoId}">Enviar pago</button>`;

  document.getElementById('pg-enviar-' + pedidoId).onclick = () => enviarPago(pedidoId, data);
}

async function enviarPago(pedidoId, data) {
  const err = document.getElementById('pg-error-' + pedidoId);
  const btn = document.getElementById('pg-enviar-' + pedidoId);
  const metodo = document.getElementById('pg-metodo-' + pedidoId).value;
  const monto = Number(document.getElementById('pg-monto-' + pedidoId).value || 0);
  const referencia = document.getElementById('pg-ref-' + pedidoId).value.trim();
  const fecha = document.getElementById('pg-fecha-' + pedidoId).value;
  const archivo = document.getElementById('pg-file-' + pedidoId).files[0];
  const falla = (t) => { err.textContent = t; err.hidden = false; };

  err.hidden = true;
  if (!monto || monto <= 0) return falla('Escribe el monto que pagaste.');
  if (referencia.length < 4) return falla('Falta el número de referencia.');
  if (!archivo) return falla('Sube la foto o el PDF del recibo.');
  if (archivo.size > 5 * 1024 * 1024) return falla('El recibo no puede pasar de 5 MB.');
  const tipos = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  if (!tipos.includes(archivo.type)) return falla('El recibo tiene que ser imagen o PDF.');

  btn.disabled = true; btn.textContent = 'Enviando…';
  try {
    const { data: cid, error: e1 } = await sb.rpc('fn_mi_cliente_id');
    if (e1 || !cid) throw new Error('No se pudo identificar tu cuenta.');

    const ext = (archivo.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
    const ruta = `${cid}/${pedidoId}/${Date.now()}.${ext}`;
    const { error: e2 } = await sb.storage.from('recibos').upload(ruta, archivo, { upsert: false, contentType: archivo.type });
    if (e2) throw new Error('No se pudo subir el recibo.');

    const { error: e3 } = await sb.rpc('fn_app_aviso_pago', {
      p_pedido_id: pedidoId,
      p_metodo: metodo,
      p_monto_ves: monto,
      p_referencia: referencia,
      p_fecha_pago: fecha || null,
      p_recibo_path: ruta,
      p_recibo_mime: archivo.type
    });
    if (e3) throw e3;

    aviso('Pago enviado. La planta lo va a revisar.');
    cargarPedidos();
  } catch (e) {
    falla(e && e.message ? e.message : 'No se pudo enviar el pago.');
  } finally {
    btn.disabled = false; btn.textContent = 'Enviar pago';
  }
}

async function cargarSaldo() {
  const { data, error } = await sb.rpc('fn_app_mi_saldo');
  if (!error && data && data.length) {
    const s = data[0];
    $('#sa-total').textContent = plata(s.saldo_usd);
    $('#sa-vencido').textContent = plata(s.vencido_usd);
    $('#sa-proximo').textContent = s.proximo_vencimiento ? fecha(s.proximo_vencimiento) : '—';
    $('#in-vencido').textContent = plata(s.vencido_usd);
  }

  const cxc = await sb.rpc('fn_app_mi_estado_de_cuenta');
  if (cxc.error) { $('#sa-lista').innerHTML = `<p class="vacio">${errorDe(cxc.error)}</p>`; return; }
  const lista = cxc.data || [];
  if (!lista.length) {
    $('#sa-lista').innerHTML = '<p class="vacio">No tienes facturas pendientes.</p>';
    return;
  }
  $('#sa-lista').innerHTML = lista.map(x => `
    <div class="item">
      <div class="item-fila">
        <span class="num">${x.numero_venta}</span>
        <span class="monto">${plata(x.saldo_usd)} USD</span>
      </div>
      <div class="item-fila">
        <span class="detalle">Vence ${fecha(x.fecha_vencimiento)}${x.dias_vencido > 0 ? ` · ${x.dias_vencido} días vencida` : ''}</span>
        <span class="pastilla ${x.dias_vencido > 0 ? 'mal' : ''}">${x.planta}</span>
      </div>
    </div>`).join('');
}

/* ------------------------------------------------------------ arranque */

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

ruta();
