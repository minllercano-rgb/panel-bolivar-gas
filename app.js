/* Bolívar Gas · panel administrativo
   Etapa 1: sesión, shell y usuarios. Todo lo que escribe pasa por RLS. */

const CONFIG = {
  url: 'https://vpbbxsawtijryjppcmhw.supabase.co',
  key: 'sb_publishable_QF5CZgIZ6ne7GTN4pHWH5A_hbfQU7TH',
  funcionCrearUsuario: 'crear-usuario'
};

const sb = window.supabase.createClient(CONFIG.url, CONFIG.key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

const $ = (sel) => document.querySelector(sel);
const estado = {
  sesion: null,
  perfil: null,       // { id, nombre, correo, activo }
  roles: [],          // roles del usuario actual
  esAdmin: false,
  vista: 'usuarios',
  usuarios: [],
  catalogoRoles: [],
  plantas: [],
  modulos: []
};

/* ---------------------------------------------------------------- utilidades */

function toast(msg, tipo) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (tipo === 'err' ? ' err' : '');
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, 4200);
}

function mostrarError(el, msg) {
  if (!msg) { el.hidden = true; el.textContent = ''; return; }
  el.textContent = msg;
  el.hidden = false;
}

function traducirError(e) {
  if (!e) return 'No se pudo completar la operación.';
  const m = String(e.message || e.error_description || e.error || e);
  if (/Invalid login credentials/i.test(m)) return 'Correo o clave incorrectos.';
  if (/Email not confirmed/i.test(m)) return 'La cuenta todavía no tiene el correo confirmado.';
  if (/duplicate key|already registered|already been registered/i.test(m))
    return 'Ya existe una cuenta con ese correo.';
  if (/violates row-level security|new row violates row-level/i.test(m))
    return 'Tu usuario no tiene permiso para hacer esto.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Sin conexión con el servidor. Revisa internet.';
  return m;
}

function rolEtiqueta(codigo) {
  const r = estado.catalogoRoles.find(x => x.codigo === codigo);
  return r ? r.nombre : codigo;
}

/* ------------------------------------------------------------------- sesión */

async function iniciar() {
  $('#form-login').addEventListener('submit', alEntrar);
  $('#btn-ver-clave').addEventListener('click', () => {
    const i = $('#login-pass');
    i.type = i.type === 'password' ? 'text' : 'password';
    $('#btn-ver-clave').textContent = i.type === 'password' ? 'Ver' : 'Ocultar';
  });
  $('#btn-salir').addEventListener('click', async () => {
    await sb.auth.signOut();
    location.reload();
  });
  $('#btn-menu').addEventListener('click', () => {
    const n = $('#sidenav');
    n.classList.toggle('open');
    $('#btn-menu').setAttribute('aria-expanded', n.classList.contains('open') ? 'true' : 'false');
  });
  document.querySelectorAll('.nav-item[data-vista]').forEach(b => {
    b.addEventListener('click', () => {
      estado.vista = b.dataset.vista;
      document.querySelectorAll('.nav-item').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      $('#sidenav').classList.remove('open');
      pintarVista();
    });
  });

  const { data } = await sb.auth.getSession();
  if (data.session) {
    await entrarAlPanel(data.session);
  } else {
    mostrarLogin();
    // La sesión guardada puede aparecer un instante después de arrancar.
    // Sin esto, recargar con sesión viva deja la pantalla de login puesta.
    setTimeout(async () => {
      const { data: d2 } = await sb.auth.getSession();
      if (d2.session && $('#vista-app').hidden) await entrarAlPanel(d2.session);
    }, 1200);
  }

  sb.auth.onAuthStateChange((evento, sesion) => {
    if (evento === 'SIGNED_OUT') { mostrarLogin(); return; }
    // La sesión guardada puede llegar después de getSession(): si aparece,
    // se entra al panel en vez de dejar la pantalla de login puesta.
    if (sesion && $('#vista-app').hidden) entrarAlPanel(sesion);
  });
}

function mostrarLogin() {
  $('#vista-app').hidden = true;
  $('#vista-login').hidden = false;
  $('#login-pass').value = '';
  setTimeout(() => $('#login-email').focus(), 60);
}

async function alEntrar(ev) {
  ev.preventDefault();
  const btn = $('#btn-entrar');
  const err = $('#login-error');
  mostrarError(err, '');
  btn.disabled = true;
  btn.textContent = 'Entrando…';

  const email = $('#login-email').value.trim();
  const password = $('#login-pass').value;

  const { data, error } = await sb.auth.signInWithPassword({ email, password });

  btn.disabled = false;
  btn.textContent = 'Entrar';

  if (error) { mostrarError(err, traducirError(error)); return; }
  await entrarAlPanel(data.session);
}

async function entrarAlPanel(sesion) {
  estado.sesion = sesion;
  $('#vista-login').hidden = true;
  $('#vista-app').hidden = false;

  const uid = sesion.user.id;

  const { data: perfil } = await sb
    .from('usuario')
    .select('id, nombre, correo, activo')
    .eq('id', uid)
    .maybeSingle();

  // Si el administrador desactivó la cuenta, se dice claro y no se muestra un panel vacío.
  const nav = document.getElementById('sidenav');
  if (!perfil || perfil.activo === false) {
    if (nav) nav.hidden = true;
    $('#user-nombre').textContent = perfil ? (perfil.nombre || sesion.user.email) : sesion.user.email;
    $('#user-rol').textContent = 'Sin acceso';
    $('#content').innerHTML = `
      <div class="card" style="margin-top:24px;padding:28px">
        <h2 style="margin-bottom:10px">Tu acceso no está activo</h2>
        <p>Esta cuenta existe, pero el administrador la desactivó o todavía no le asignó un perfil.</p>
        <p style="margin-top:10px">Habla con el administrador para que la active en <strong>Usuarios</strong>.</p>
      </div>`;
    return;
  }
  if (nav) nav.hidden = false;

  // Vigía: si el administrador desactiva la cuenta mientras la sesión está abierta,
  // en la próxima revisión la pantalla pasa al aviso de acceso no activo.
  clearInterval(estado.vigiaAcceso);
  estado.vigiaAcceso = setInterval(async () => {
    const { data: ahora } = await sb.from('usuario').select('activo').eq('id', uid).maybeSingle();
    if (ahora && ahora.activo === false) {
      clearInterval(estado.vigiaAcceso);
      const n2 = document.getElementById('sidenav');
      if (n2) n2.hidden = true;
      $('#user-rol').textContent = 'Sin acceso';
      $('#content').innerHTML = `
        <div class="card" style="margin-top:24px;padding:28px">
          <h2 style="margin-bottom:10px">Tu acceso no está activo</h2>
          <p>El administrador desactivó esta cuenta mientras la sesión estaba abierta.</p>
          <p style="margin-top:10px">Habla con el administrador para que la active en <strong>Usuarios</strong>.</p>
        </div>`;
    }
  }, 45000);

  const { data: filasRol } = await sb
    .from('usuario_rol')
    .select('planta_id, rol:rol_id(codigo, nombre), planta:planta_id(nombre)')
    .eq('usuario_id', uid);

  estado.perfil = perfil || { id: uid, nombre: sesion.user.email, correo: sesion.user.email, activo: false };
  estado.roles = (filasRol || []).map(f => ({
    codigo: f.rol ? f.rol.codigo : null,
    nombre: f.rol ? f.rol.nombre : null,
    planta: f.planta ? f.planta.nombre : null
  }));
  estado.esAdmin = estado.roles.some(r => r.codigo === 'administrador_general');
  estado.puedeClientes = estado.esAdmin || estado.roles.some(r => ['administrador_planta', 'usuario_planta'].includes(r.codigo));

  $('#user-nombre').textContent = estado.perfil.nombre || sesion.user.email;
  const principal = estado.roles[0];
  $('#user-rol').textContent = principal
    ? (principal.planta ? `${principal.nombre} · ${principal.planta}` : principal.nombre)
    : 'Sin rol asignado';

  await cargarCatalogos();
  try {
    const { data: mods } = await sb.rpc('fn_mis_modulos');
    estado.modulos = Array.isArray(mods) ? mods : [];
  } catch (e) { estado.modulos = []; }
  conectarAccionesFijas();
  const despPrestador = $('#desp-prestador');
  if (despPrestador) despPrestador.addEventListener('change', actualizarChoferesCamion);
  const despCancelar = $('#desp-cancelar');
  if (despCancelar) despCancelar.addEventListener('click', () => $('#dlg-despacho').close());
  const despGuardar = $('#desp-guardar');
  if (despGuardar) despGuardar.addEventListener('click', guardarDespacho);
  const despForm = $('#form-despacho');
  if (despForm) despForm.addEventListener('submit', (e) => e.preventDefault());

  const cisCancelar = $('#cis-cancelar');
  if (cisCancelar) cisCancelar.addEventListener('click', () => $('#dlg-cisterna').close());
  const cisGuardar = $('#cis-guardar');
  if (cisGuardar) cisGuardar.addEventListener('click', guardarCisterna);
  const cisForm = $('#form-cisterna');
  if (cisForm) cisForm.addEventListener('submit', (e) => e.preventDefault());

  pintarVista();
}

/* Los botones de los diálogos se conectan una sola vez, al entrar al panel. */
function conectarAccionesFijas() {
  const g = (id) => document.getElementById(id);
  if (g('pago-guardar')) g('pago-guardar').onclick = guardarPago;
  if (g('rend-guardar')) g('rend-guardar').onclick = guardarRendicion;
  if (g('desp-guardar')) g('desp-guardar').onclick = guardarDespacho;
  if (g('desp-prestador')) g('desp-prestador').onchange = actualizarChoferesDespacho;
  if (g('btn-guardar-pedido')) g('btn-guardar-pedido').onclick = guardarPedido;
  if (g('comprobante-cerrar')) g('comprobante-cerrar').onclick = cerrarComprobante;
  if (g('comprobante-cerrar-2')) g('comprobante-cerrar-2').onclick = cerrarComprobante;
  if (g('comprobante-imprimir')) g('comprobante-imprimir').onclick = () => window.print();
}

async function cargarCatalogos() {
  const [{ data: roles }, { data: plantas }, { data: segmentos }, { data: calibres }, { data: granel }, { data: prestadores }] = await Promise.all([
    sb.from('rol').select('id, codigo, nombre, solo_lectura').order('nombre'),
    sb.from('planta').select('id, codigo, nombre').order('nombre'),
    sb.from('segmento').select('id, codigo, nombre').order('codigo'),
    sb.from('calibre').select('id, codigo, nombre, kg, litros, orden').eq('activo', true).order('orden'),
    sb.from('tarifa_granel').select('segmento_id, precio_usd_litro').is('vigente_hasta', null),
    sb.from('prestador').select('id, nombre, tipo').order('nombre')
  ]);
  estado.catalogoRoles = roles || [];
  estado.plantas = plantas || [];
  estado.segmentos = segmentos || [];
  estado.calibres = calibres || [];
  estado.prestadores = prestadores || [];
  estado.tarifaGranel = {};
  (granel || []).forEach(g => { estado.tarifaGranel[g.segmento_id] = Number(g.precio_usd_litro); });
}

/* -------------------------------------------------------------------- vistas */

function pintarVista() {
  aplicarMenu();
  if (estado.vista === 'usuarios') pintarUsuarios();
  else if (estado.vista === 'plantas') pintarPlantas();
  else if (estado.vista === 'cisternas') pintarCisternas();
  else if (estado.vista === 'tarifas') pintarTarifas();
  else if (estado.vista === 'clientes') pintarClientes();
  else if (estado.vista === 'pedidos') pintarPedidos();
  else if (estado.vista === 'choferes') pintarChoferes();
  else if (estado.vista === 'despachos') pintarDespachos();
  else if (estado.vista === 'ventas') pintarVentas();
  else if (estado.vista === 'fiscal') pintarFiscal();
  else if (estado.vista === 'cobros') pintarCobros();

  else if (estado.vista === 'avisos') pintarAvisos();
  else if (estado.vista === 'caja') pintarCaja();
  else if (estado.vista === 'reportes') pintarReportes();
  else if (estado.vista === 'rendiciones') pintarRendiciones();
  else if (estado.vista === 'salidas') pintarSalidas();
}

function avisoSinPerfil() {
  if (estado.perfil && estado.perfil.activo === false) {
    return `<div class="card empty">
      Tu cuenta existe en el sistema de acceso, pero todavía no tiene perfil o está desactivada.
      Pídele al administrador que la active en <strong>Usuarios</strong>.
    </div>`;
  }
  return '';
}

function pintarUsuarios() {
  const c = $('#content');
  c.innerHTML = `
    <div class="view-head">
      <div>
        <h1>Usuarios</h1>
        <p>Cuentas del sistema, su rol y la planta donde trabajan.</p>
      </div>
      <div class="spacer"></div>
      ${estado.esAdmin ? '<button class="btn btn-primary" id="btn-nuevo">Nuevo usuario</button>' : ''}
    </div>
    ${avisoSinPerfil()}
    <div class="card" id="lista-usuarios">
      <div class="skel">Cargando usuarios…</div>
    </div>`;

  if (estado.esAdmin) $('#btn-nuevo').addEventListener('click', abrirModalUsuario);
  cargarUsuarios();
}

async function cargarUsuarios() {
  const cont = $('#lista-usuarios');
  if (!cont) return;

  const { data, error } = await sb.rpc('fn_usuarios_listar');

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los usuarios.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  // La función devuelve roles y plantas ya resueltos; se arma la misma forma que usa la tabla.
  estado.usuarios = (data || []).map(u => ({
    id: u.id, nombre: u.nombre, correo: u.correo, activo: u.activo,
    usuario_rol: [
      ...((u.roles || []).map(r => ({ rol: r, planta: null }))),
      ...((u.plantas || []).map(n => ({ rol: null, planta: { nombre: n } })))
    ]
  }));
  pintarTablaUsuarios();
}

function pintarTablaUsuarios() {
  const cont = $('#lista-usuarios');
  if (!cont) return;

  if (!estado.usuarios.length) {
    cont.innerHTML = `<div class="empty">Todavía no hay usuarios.<br>
      <small>${estado.esAdmin ? 'Crea el primero con “Nuevo usuario”.' : ''}</small></div>`;
    return;
  }

  const filas = estado.usuarios.map(u => {
    const roles = (u.usuario_rol || []).map(x => x.rol).filter(Boolean);
    const plantas = (u.usuario_rol || []).map(x => x.planta && x.planta.nombre).filter(Boolean);
    const esGlobal = roles.some(r => ['master', 'administrador_general', 'presidencia', 'gerencia'].includes(r.codigo));

    const badgesRol = roles.length
      ? roles.map(r => `<span class="badge${r.codigo === 'presidencia' || r.codigo === 'gerencia' ? ' solo' : ''}">${r.nombre}</span>`).join(' ')
      : '<span class="badge neutral">Sin rol</span>';

    const txtPlanta = esGlobal ? 'Todas las plantas'
      : (plantas.length ? [...new Set(plantas)].join(', ') : '—');

    const esUnoMismo = estado.sesion && u.id === estado.sesion.user.id;
    const accion = estado.esAdmin
      ? (esUnoMismo && u.activo
          ? `<button class="btn btn-sm btn-outline" disabled title="No puedes desactivar tu propia cuenta">Tu cuenta</button>`
          : `<button class="btn btn-sm btn-outline" data-modulos="${u.id}" data-nombre="${escapar(u.nombre)}">Módulos</button>
             <button class="btn btn-sm ${u.activo ? 'btn-danger' : 'btn-outline'}" data-accion="${u.activo ? 'desactivar' : 'activar'}" data-id="${u.id}">
               ${u.activo ? 'Desactivar' : 'Activar'}
             </button>`)
      : '';

    return `<tr>
      <td class="cell-main" data-label="Nombre">
        <div class="cell-name">${escapar(u.nombre)}</div>
        <div class="cell-mail">${escapar(u.correo || '')}</div>
      </td>
      <td data-label="Rol">${badgesRol}</td>
      <td data-label="Planta">${escapar(txtPlanta)}</td>
      <td data-label="Estado">
        <span class="badge ${u.activo ? '' : 'off'}">${u.activo ? 'Activo' : 'Inactivo'}</span>
      </td>
      <td class="cell-actions" data-label="">${accion}</td>
    </tr>`;
  }).join('');

  cont.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>Nombre</th><th>Rol</th><th>Planta</th><th>Estado</th><th></th></tr>
        </thead>
        <tbody>${filas}</tbody>
      </table>
    </div>`;

  cont.querySelectorAll('button[data-accion]').forEach(b => {
    b.addEventListener('click', () => cambiarEstado(b.dataset.id, b.dataset.accion === 'activar'));
  });
  cont.querySelectorAll('button[data-modulos]').forEach(b => {
    b.addEventListener('click', () => abrirDlgModulos(b.dataset.modulos, b.dataset.nombre));
  });
}

async function cambiarEstado(id, activo) {
  const { error } = await sb.rpc('fn_usuario_activar', { p_usuario_id: id, p_activo: activo });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast(activo ? 'Usuario activado.' : 'Usuario desactivado.');
  cargarUsuarios();
}

function escapar(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}


/* ------------------------------------------------------- plantas y tanques */

const TIPO_MOVIMIENTO = {
  ingreso_cisterna: 'Ingreso de cisterna',
  llenado: 'Llenado de envases',
  venta_granel: 'Venta a granel',
  ajuste_volumetrico: 'Ajuste de inventario',
  salida_sin_factura: 'Salida sin factura'
};

function fmtNum(n, dec = 2) {
  if (n === null || n === undefined || n === '') return '—';
  return Number(n).toLocaleString('es-VE', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

function fmtFecha(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  return d.toLocaleString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function fmtFechaCorta(iso) {
  if (!iso) return '—';
  const d = new Date(iso.length <= 10 ? iso + 'T12:00:00' : iso);
  if (isNaN(d)) return '—';
  return d.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function pintarPlantas() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Plantas y tanques</h1>
        <p>Gas disponible en el tanque de cada planta y el kardex de sus movimientos.</p>
      </div>
      <div class="spacer"></div>
      <button class="btn btn-primary" id="btn-ajuste-tanque">Ajuste de inventario</button>
    </div>
    ${avisoSinPerfil()}
    <div id="tarjetas-tanques" class="grid-tanques">
      <div class="card skel">Cargando tanques…</div>
    </div>
    <div class="card" id="panel-kardex" style="margin-top:18px">
      <div class="skel">Cargando kardex…</div>
    </div>
    <div class="card" id="panel-puntos-cobro" style="margin-top:18px">
      <div class="skel">Cargando puntos de cobro…</div>
    </div>
    <div class="card" id="panel-parametros" style="margin-top:18px">
      <div class="skel">Cargando parámetros…</div>
    </div>`;
  const btnAjuste = $('#btn-ajuste-tanque');
  if (btnAjuste) btnAjuste.addEventListener('click', abrirAjusteTanque);
  cargarPlantas();
  cargarPuntosCobro();
  cargarParametros();
}

/* Los parámetros del sistema que se pueden tocar desde el panel.
   La densidad del gas manda en los litros por calibre; el galón, en la lectura
   del tanque y la cisterna. */
async function cargarParametros() {
  const cont = $('#panel-parametros');
  if (!cont) return;
  const claves = ['densidad_glp_kg_l', 'galon_litro', 'dias_credito_default'];
  const { data, error } = await sb.from('parametro').select('clave, valor, unidad, descripcion').in('clave', claves);
  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los parámetros.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  const porClave = {};
  (data || []).forEach(p => { porClave[p.clave] = p; });
  const fila = (clave, etiqueta) => {
    const p = porClave[clave];
    if (!p) return '';
    return `<div>
        <label for="par-${clave}">${escapar(etiqueta)}${p.unidad ? ' (' + escapar(p.unidad) + ')' : ''}</label>
        <input id="par-${clave}" data-clave="${clave}" type="number" step="0.000001" value="${Number(p.valor)}">
        <p class="hint">${escapar(p.descripcion || '')}</p>
      </div>`;
  };
  cont.innerHTML = `
    <div style="padding:16px 18px">
      <h2 style="margin:0 0 4px">Parámetros del sistema</h2>
      <p class="hint" style="margin:0 0 14px">Sólo un administrador general los cambia. Cada cambio queda con la fecha.</p>
      <div class="fila-doble">
        ${fila('densidad_glp_kg_l', 'Densidad del gas')}
        ${fila('galon_litro', 'Litros por galón')}
      </div>
      <div style="margin-top:12px">${fila('dias_credito_default', 'Días de crédito por defecto')}</div>
      <div class="acciones" style="margin-top:14px">
        <button class="btn btn-primary btn-sm" id="par-guardar">Guardar parámetros</button>
      </div>
      <p class="error" id="par-error" hidden></p>
    </div>`;
  $('#par-guardar').addEventListener('click', guardarParametros);
}

async function guardarParametros() {
  const err = $('#par-error');
  mostrarError(err, '');
  const campos = [...document.querySelectorAll('#panel-parametros input[data-clave]')];
  const btn = $('#par-guardar');
  btn.disabled = true; btn.textContent = 'Guardando…';
  const cambios = [];
  for (const inp of campos) {
    const valor = parseFloat(inp.value);
    if (!(valor > 0)) { btn.disabled = false; btn.textContent = 'Guardar parámetros'; return mostrarError(err, 'Todos los valores tienen que ser mayores que cero.'); }
    const { error } = await sb.rpc('fn_parametro_cambiar', { p_clave: inp.dataset.clave, p_valor: valor });
    if (error) { btn.disabled = false; btn.textContent = 'Guardar parámetros'; return mostrarError(err, traducirError(error)); }
    cambios.push(inp.dataset.clave);
  }
  btn.disabled = false; btn.textContent = 'Guardar parámetros';
  toast('Parámetros guardados.');
  cargarParametros();
}

/* Ajuste de inventario: una línea en el kardex con su motivo. Sirve para el
   faltante que aparece al medir, para una corrección de lectura o para una
   ganancia volumétrica. Nunca se reescribe un movimiento anterior. */
async function abrirAjusteTanque() {
  const dlg = $('#dlg-ajuste-tanque');
  if (!dlg) return;
  const { data: plantas } = await sb.from('planta').select('id, nombre').eq('activa', true).order('nombre');
  estado.ajustePlantas = plantas || [];
  $('#aj-plantas').innerHTML = estado.ajustePlantas
    .map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('');
  $('#aj-litros').value = '';
  $('#aj-motivo').value = '';
  $('#aj-tipo').value = 'correccion';
  $('#aj-error').hidden = true;
  $('#aj-nivel').textContent = '';
  $('#aj-plantas').onchange = () => actualizarNivelAjuste();
  $('#aj-guardar').onclick = guardarAjusteTanque;
  $('#aj-cancelar').onclick = () => dlg.close();
  await actualizarNivelAjuste();
  dlg.showModal();
}

async function actualizarNivelAjuste() {
  const plantaId = $('#aj-plantas').value;
  const { data } = await sb.from('v_tanque_nivel').select('tanque, nivel_litros, nivel_galones').eq('planta_id', plantaId).maybeSingle();
  $('#aj-nivel').textContent = data
    ? `El sistema tiene ${fmtNum(data.nivel_litros, 3)} L (${fmtNum(data.nivel_galones, 0)} gal) en ${data.tanque}.`
    : 'Esta planta no tiene tanque activo.';
}

async function guardarAjusteTanque() {
  const err = $('#aj-error');
  mostrarError(err, '');
  const plantaId = $('#aj-plantas').value;
  const litros = parseFloat($('#aj-litros').value || '0');
  const motivo = $('#aj-motivo').value.trim();
  if (!plantaId) return mostrarError(err, 'Elige la planta.');
  if (!litros) return mostrarError(err, 'Escribe los litros del ajuste (positivo si suma, negativo si resta).');
  if (motivo.length < 5) return mostrarError(err, 'El motivo es obligatorio (mínimo 5 caracteres).');

  const btn = $('#aj-guardar');
  btn.disabled = true; btn.textContent = 'Registrando…';
  const { error } = await sb.rpc('fn_registrar_ajuste_tanque', {
    p_planta_id: plantaId,
    p_litros: litros,
    p_motivo: motivo,
    p_tipo: $('#aj-tipo').value
  });
  btn.disabled = false; btn.textContent = 'Registrar ajuste';
  if (error) return mostrarError(err, traducirError(error));

  $('#dlg-ajuste-tanque').close();
  toast('Ajuste registrado.');
  cargarPlantas();
}

/* El punto de cada planta se usa para asignar clientes por cercanía.
   Sin mapa: dos campos y el radio. */
async function cargarPuntosPlantas() {
  const cont = $('#panel-plantas-punto');
  const { data, error } = await sb.from('planta')
    .select('id, nombre, latitud, longitud, radio_km, activa')
    .order('nombre');

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar las plantas.<br><small>${traducirError(error)}</small></div>`;
    return;
  }

  cont.innerHTML = `<div class="kardex-head">
      <div><h2>Punto de cada planta</h2>
      <p class="ayuda">La planta la decide la zona. Este punto sólo se usa como respaldo cuando el cliente no tiene zona, y es la dirección que ve el chofer.</p></div>
    </div>
    <div class="tabla-scroll"><table class="tabla">
      <thead><tr><th>Planta</th><th>Latitud</th><th>Longitud</th><th>Radio (km)</th><th></th></tr></thead>
      <tbody>${(data || []).map(p => `
        <tr data-planta-punto="${p.id}">
          <td data-label="Planta">${escapar(p.nombre)}${p.activa ? '' : ' <span class="badge neutral">Inactiva</span>'}</td>
          <td data-label="Latitud"><input class="inp-punto" data-campo="latitud" type="number" step="0.000001" value="${p.latitud == null ? '' : Number(p.latitud).toFixed(6)}" placeholder="—"></td>
          <td data-label="Longitud"><input class="inp-punto" data-campo="longitud" type="number" step="0.000001" value="${p.longitud == null ? '' : Number(p.longitud).toFixed(6)}" placeholder="—"></td>
          <td data-label="Radio"><input class="inp-punto" data-campo="radio_km" type="number" step="0.1" min="0" value="${p.radio_km == null ? '' : Number(p.radio_km).toFixed(1)}" placeholder="—"></td>
          <td><button class="btn btn-outline btn-sm" data-guardar-punto>Guardar</button></td>
        </tr>`).join('')}
      </tbody>
    </table></div>`;

  cont.querySelectorAll('[data-guardar-punto]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const fila = btn.closest('tr[data-planta-punto]');
      const id = fila.dataset.plantaPunto;
      const val = (campo) => {
        const el = fila.querySelector(`[data-campo="${campo}"]`);
        const v = el.value.trim();
        return v === '' ? null : Number(v);
      };
      const lat = val('latitud'), lng = val('longitud'), radio = val('radio_km');

      if ((lat === null) !== (lng === null)) {
        aviso('El punto necesita latitud y longitud, o ninguna de las dos.', true); return;
      }
      if (lat !== null && (lat < -90 || lat > 90 || lng < -180 || lng > 180)) {
        aviso('La latitud va de -90 a 90 y la longitud de -180 a 180.', true); return;
      }
      if (radio !== null && radio <= 0) {
        aviso('El radio tiene que ser mayor que cero.', true); return;
      }

      btn.disabled = true; btn.textContent = 'Guardando…';
      const { error } = await sb.from('planta')
        .update({ latitud: lat, longitud: lng, radio_km: radio })
        .eq('id', id);
      btn.disabled = false; btn.textContent = 'Guardar';

      if (error) { aviso(traducirError(error), true); return; }
      aviso('Punto guardado.');
    });
  });
}

async function cargarPlantas() {
  const cont = $('#tarjetas-tanques');
  const { data, error } = await sb.from('v_tanque_nivel').select('*').order('planta');

  if (error) {
    cont.innerHTML = `<div class="card empty">No se pudieron cargar los tanques.<br><small>${traducirError(error)}</small></div>`;
    $('#panel-kardex').innerHTML = '';
    return;
  }
  estado.tanques = data || [];

  if (!estado.tanques.length) {
    cont.innerHTML = `<div class="card empty">No hay tanques visibles para tu usuario.</div>`;
    $('#panel-kardex').innerHTML = '';
    return;
  }

  cont.innerHTML = estado.tanques.map(t => {
    const pct = Number(t.ocupacion_pct || 0);
    return `<div class="card tanque-card">
      <div class="tanque-top">
        <div>
          <div class="tanque-planta">${escapar(t.planta)}</div>
          <div class="tanque-codigo">${escapar(t.tanque)}</div>
        </div>
        <span class="badge neutral">${pct.toFixed(0)}%</span>
      </div>
      <div class="tanque-nivel">${fmtNum(t.nivel_litros, 0)} <span>L</span></div>
      <div class="tanque-sub">${fmtNum(t.nivel_galones, 0)} gal · capacidad ${fmtNum(t.capacidad_galones, 0)} gal (${fmtNum(t.capacidad_litros, 1)} L)</div>
      <div class="barra"><div style="width:${Math.max(0, Math.min(100, pct))}%"></div></div>
      <button class="btn btn-outline btn-sm tanque-btn" data-planta="${t.planta_id}" data-nombre="${escapar(t.planta)}">Ver kardex</button>
    </div>`;
  }).join('');

  cont.querySelectorAll('button[data-planta]').forEach(b => {
    b.addEventListener('click', () => {
      estado.plantaKardex = b.dataset.planta;
      estado.plantaKardexNombre = b.dataset.nombre;
      cargarKardex();
    });
  });

  estado.plantaKardex = estado.tanques[0].planta_id;
  estado.plantaKardexNombre = estado.tanques[0].planta;
  cargarKardex();
}

async function cargarKardex() {
  const cont = $('#panel-kardex');
  if (!cont) return;

  const selector = `<div class="kardex-head">
      <div>
        <h2>Kardex del tanque</h2>
        <p>${escapar(estado.plantaKardexNombre || '')}</p>
      </div>
      <select id="sel-planta-kardex" aria-label="Planta">
        ${estado.tanques.map(t => `<option value="${t.planta_id}" ${t.planta_id === estado.plantaKardex ? 'selected' : ''}>${escapar(t.planta)}</option>`).join('')}
      </select>
    </div>`;

  cont.innerHTML = selector + `<div class="skel">Cargando movimientos…</div>`;

  const { data, error } = await sb
    .from('kardex_tanque')
    .select('id, tipo, litros, saldo_litros, fecha, fecha_negocio, motivo, usuario:usuario_id(nombre)')
    .eq('planta_id', estado.plantaKardex)
    .order('fecha', { ascending: false })
    .limit(50);

  const sel = $('#sel-planta-kardex');
  if (sel) sel.addEventListener('change', (e) => {
    estado.plantaKardex = e.target.value;
    const t = estado.tanques.find(x => x.planta_id === e.target.value);
    estado.plantaKardexNombre = t ? t.planta : '';
    cargarKardex();
  });

  if (error) {
    cont.innerHTML = selector + `<div class="empty">No se pudo cargar el kardex.<br><small>${traducirError(error)}</small></div>`;
    return;
  }

  if (!data || !data.length) {
    cont.innerHTML = selector + `<div class="empty">Este tanque todavía no tiene movimientos.</div>`;
    return;
  }

  const filas = data.map(k => {
    const litros = Number(k.litros);
    const signo = litros > 0 ? '+' : '−';
    const clase = litros > 0 ? 'pos' : 'neg';
    return `<tr>
      <td data-label="Fecha">${fmtFecha(k.fecha)}</td>
      <td data-label="Movimiento"><span class="mov">${escapar(TIPO_MOVIMIENTO[k.tipo] || k.tipo)}</span></td>
      <td data-label="Litros" class="${clase}">${signo}${fmtNum(Math.abs(litros), 3)} L</td>
      <td data-label="Saldo">${fmtNum(k.saldo_litros, 3)} L</td>
      <td data-label="Motivo">${escapar(k.motivo || '—')}</td>
      <td data-label="Registró">${escapar(k.usuario ? k.usuario.nombre : '—')}</td>
    </tr>`;
  }).join('');

  cont.innerHTML = selector + `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Fecha</th><th>Movimiento</th><th>Litros</th><th>Saldo</th><th>Motivo</th><th>Registró</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    <p class="hint" style="padding:12px 16px 16px">Últimos ${data.length} ${data.length === 1 ? 'movimiento' : 'movimientos'} del tanque, del más nuevo al más viejo.</p>`;
}

/* ------------------------------------------------------------------ tarifas */

function pintarTarifas() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Tarifas</h1>
        <p>Precios vigentes de llenado por calibre y de venta a granel, en dólares.</p>
      </div>
    </div>
    ${avisoSinPerfil()}
    <div class="card" id="tarifas-llenado"><div class="skel">Cargando tarifas…</div></div>
    <div class="card" id="tarifas-granel" style="margin-top:18px"><div class="skel">Cargando tarifas…</div></div>
    <p class="hint" id="tarifa-tasa" style="margin-top:14px"></p>
    <div class="card" id="tarifas-historial" style="margin-top:18px"><div class="skel">Cargando historial de cambios…</div></div>`;
  cargarTarifas();
}

async function cargarTarifas() {
  const [ll, gr, ta] = await Promise.all([
    sb.from('tarifa_llenado')
      .select('precio_usd, vigente_desde, vigente_hasta, calibre:calibre_id(id, codigo, kg, orden), segmento:segmento_id(id, codigo, nombre)'),
    sb.from('tarifa_granel')
      .select('precio_usd_litro, vigente_desde, vigente_hasta, segmento:segmento_id(id, codigo, nombre)'),
    sb.from('tasa_cambio').select('fecha, ves_por_usd, fuente').order('fecha', { ascending: false }).limit(1)
  ]);

  // ---- llenado: matriz calibre x segmento
  const cLlenado = $('#tarifas-llenado');
  if (ll.error) {
    cLlenado.innerHTML = `<div class="empty">No se pudieron cargar las tarifas de llenado.<br><small>${traducirError(ll.error)}</small></div>`;
  } else {
    const filas = ll.data || [];
    const calibres = [...new Map(filas.map(f => [f.calibre && f.calibre.codigo, f.calibre]).filter(([k]) => k)).values()]
      .sort((a, b) => Number(a.orden) - Number(b.orden));
    const segmentos = [...new Map(filas.map(f => [f.segmento && f.segmento.codigo, f.segmento]).filter(([k]) => k)).values()]
      .sort((a, b) => String(a.codigo).localeCompare(String(b.codigo)));

    const buscar = (cal, seg) => filas.find(f => f.calibre && f.segmento && f.calibre.codigo === cal && f.segmento.codigo === seg);

    const cabecera = `<tr><th>Calibre</th>${segmentos.map(s => `<th>${escapar(s.nombre)}</th>`).join('')}</tr>`;
    const cuerpo = calibres.map(c => `<tr>
        <td class="cell-main"><strong>${escapar(c.codigo)}</strong> <span class="cell-mail">${fmtNum(c.kg, 0)} kg</span></td>
        ${segmentos.map(s => {
          const f = buscar(c.codigo, s.codigo);
          return `<td data-label="${escapar(s.nombre)}">${f ? '$ ' + fmtNum(f.precio_usd, 2) : '<span class="cell-mail">Sin tarifa</span>'}
            ${f ? `<button class="btn btn-outline btn-sm" style="margin-left:6px" data-tarifa="${f.calibre.id}|${f.segmento.id}|${f.precio_usd}">Editar</button>` : ''}</td>`;
        }).join('')}
      </tr>`).join('');

    const desde = filas.map(f => f.vigente_desde).filter(Boolean).sort().pop();

    cLlenado.innerHTML = `
      <div class="kardex-head"><div><h2>Llenado por cilindro</h2>
        <p>Precio en USD por cada llenado, según calibre y segmento.</p></div></div>
      <div class="table-wrap"><table>
        <thead>${cabecera}</thead><tbody>${cuerpo}</tbody>
      </table></div>
      <p class="hint" style="padding:12px 16px 16px">Vigentes desde ${desde ? fmtFechaCorta(desde) : '—'}.</p>`;
  }

  // ---- granel
  const cGranel = $('#tarifas-granel');
  if (gr.error) {
    cGranel.innerHTML = `<div class="empty">No se pudieron cargar las tarifas de granel.<br><small>${traducirError(gr.error)}</small></div>`;
  } else {
    const filas = (gr.data || []).sort((a, b) => String(a.segmento && a.segmento.codigo).localeCompare(String(b.segmento && b.segmento.codigo)));
    const cuerpo = filas.map(f => `<tr>
        <td class="cell-main"><strong>${escapar(f.segmento ? f.segmento.nombre : '—')}</strong></td>
        <td data-label="Precio">$ ${fmtNum(f.precio_usd_litro, 4)} <span class="cell-mail">por litro</span>
          <button class="btn btn-outline btn-sm" style="margin-left:6px" data-tarifa-granel="${f.segmento ? f.segmento.id : ''}|${f.precio_usd_litro}">Editar</button></td>
        <td data-label="Desde">${fmtFechaCorta(f.vigente_desde)}</td>
      </tr>`).join('');
    cGranel.innerHTML = `
      <div class="kardex-head"><div><h2>Venta a granel</h2>
        <p>Precio en USD por litro, según segmento.</p></div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Segmento</th><th>Precio</th><th>Vigente desde</th></tr></thead>
        <tbody>${cuerpo || '<tr><td colspan="3"><span class="cell-mail">Sin tarifas cargadas</span></td></tr>'}</tbody>
      </table></div>`;
  }

  // ---- botones de edición
  document.querySelectorAll('[data-tarifa]').forEach(b => {
    b.addEventListener('click', () => {
      const [cal, seg, precio] = b.getAttribute('data-tarifa').split('|');
      cambiarTarifa(cal, seg, precio);
    });
  });
  document.querySelectorAll('[data-tarifa-granel]').forEach(b => {
    b.addEventListener('click', () => {
      const [seg, precio] = b.getAttribute('data-tarifa-granel').split('|');
      if (seg) cambiarTarifaGranel(seg, precio);
    });
  });

  // ---- tasa del día, como referencia
  if (!ta.error && ta.data && ta.data.length) {
    const t = ta.data[0];
    $('#tarifa-tasa').textContent =
      `Tasa con la que se calculan los bolívares: ${fmtNum(t.ves_por_usd, 4)} Bs por dólar (${fmtFechaCorta(t.fecha)}, ${t.fuente}).`;
  }

  cargarHistorialTarifas();
}

/* Quién cambió qué precio, de cuánto a cuánto y desde cuándo rige. */
async function cargarHistorialTarifas() {
  const cont = $('#tarifas-historial');
  if (!cont) return;
  const { data, error } = await sb.rpc('fn_tarifas_historial', { p_limite: 40 });
  if (error) {
    cont.innerHTML = `<div class="empty">No se pudo cargar el historial de cambios.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  const filas = data || [];
  const cuerpo = filas.map(f => `<tr>
      <td data-label="Cuándo">${fmtFecha(f.cambiado_en)}</td>
      <td data-label="Qué">${f.tipo === 'granel' ? 'Granel' : 'Llenado'} · ${escapar(f.detalle)}</td>
      <td data-label="Precio">${f.precio_anterior === null ? '—' : '$ ' + fmtNum(f.precio_anterior, 4)} → <strong>$ ${fmtNum(f.precio_nuevo, 4)}</strong></td>
      <td data-label="Rige desde">${fmtFechaCorta(f.desde)}</td>
      <td data-label="Quién">${escapar(f.usuario)}</td>
    </tr>`).join('');
  cont.innerHTML = `
    <div class="kardex-head"><div><h2>Historial de cambios</h2>
      <p>Quién cambió cada precio, de cuánto a cuánto y desde qué fecha rige. Las ventas ya hechas no cambian.</p></div></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Cuándo</th><th>Qué</th><th>Precio</th><th>Rige desde</th><th>Quién</th></tr></thead>
      <tbody>${cuerpo || '<tr><td colspan="5"><span class="cell-mail">Todavía no hay cambios registrados</span></td></tr>'}</tbody>
    </table></div>
    <p class="hint" style="padding:12px 16px 16px">Los últimos ${filas.length} cambios, del más nuevo al más viejo.</p>`;
}


/* Estado de cuenta del cliente: lo que debe, su límite, lo que ha comprado y
   los cilindros que se llevó. Todo sale de las ventas, los pagos y las cuentas. */
async function abrirEstadoCuenta(clienteId) {
  const c = (estado.clientes || []).find(x => x.id === clienteId);
  if (!c) return;
  const dlg = $('#dlg-estado-cuenta');
  if (!dlg) return;
  $('#ec-titulo').textContent = 'Estado de cuenta · ' + c.nombre;
  $('#ec-cuerpo').innerHTML = '<div class="skel">Cargando…</div>';
  dlg.showModal();

  const [{ data: cuentas }, { data: pagos }, { data: ventas }] = await Promise.all([
    sb.from('cuenta_por_cobrar')
      .select('saldo_usd, monto_usd, estado, fecha_emision, fecha_vencimiento, venta:venta_id(numero_visible)')
      .eq('cliente_id', clienteId).order('fecha_emision', { ascending: false }).limit(100),
    sb.from('pago')
      .select('fecha, metodo, monto_ves, monto_usd_aplicado, estado, referencia')
      .eq('cliente_id', clienteId).order('fecha', { ascending: false }).limit(100),
    sb.from('venta')
      .select('numero_visible, fecha_negocio, monto_usd, condicion_pago, estado, detalle:venta_detalle(litros, cantidad, calibre:calibre_id(nombre))')
      .eq('cliente_id', clienteId).eq('estado', 'emitida').order('fecha_negocio', { ascending: false }).limit(100)
  ]);

  const abiertas = (cuentas || []).filter(x => Number(x.saldo_usd) > 0 && x.estado !== 'anulada');
  const saldo = abiertas.reduce((a, x) => a + Number(x.saldo_usd), 0);
  const limite = Number(c.limite_credito_usd || 0);
  const disponible = limite > 0 ? limite - saldo : 0;

  const cilindros = {};
  (ventas || []).forEach(v => (v.detalle || []).forEach(d => {
    const nombre = d.calibre ? d.calibre.nombre : 'Granel';
    cilindros[nombre] = (cilindros[nombre] || 0) + Number(d.cantidad || 0);
  }));
  const cilTxt = Object.entries(cilindros).filter(([, n]) => n > 0)
    .map(([k, n]) => `${fmtNum(n, 0)} de ${escapar(k)}`).join(' · ') || 'Sin cilindros registrados';

  const filaCuenta = (x) => `<tr>
      <td>${escapar(x.venta ? x.venta.numero_visible : '—')}</td>
      <td>${fmtFechaCorta(x.fecha_emision)}</td>
      <td>$ ${fmtNum(x.monto_usd, 2)}</td>
      <td>$ ${fmtNum(x.saldo_usd, 2)}</td>
      <td>${escapar(x.estado)}</td>
    </tr>`;
  const filaPago = (p) => `<tr>
      <td>${fmtFechaCorta(p.fecha)}</td>
      <td>${escapar(p.metodo)}</td>
      <td>Bs ${fmtNum(p.monto_ves, 2)}</td>
      <td>$ ${fmtNum(p.monto_usd_aplicado, 2)}</td>
      <td>${escapar(p.estado)}</td>
    </tr>`;

  $('#ec-cuerpo').innerHTML = `
    <div class="fila-doble">
      <div><p class="hint" style="margin:0">Saldo pendiente</p><div class="tanque-nivel" style="font-size:26px">$ ${fmtNum(saldo, 2)}</div></div>
      <div><p class="hint" style="margin:0">Límite de crédito</p><div class="tanque-nivel" style="font-size:26px">$ ${fmtNum(limite, 2)}</div>
        ${limite > 0 ? `<p class="hint" style="margin:4px 0 0">Disponible $ ${fmtNum(disponible, 2)}</p>` : '<p class="hint" style="margin:4px 0 0">Sin crédito: sólo contado</p>'}</div>
    </div>
    <p class="hint" style="margin:12px 0 0">Cilindros que se ha llevado: ${cilTxt}</p>

    <h3 style="margin:18px 0 6px">Facturas a crédito</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>Factura</th><th>Fecha</th><th>Monto</th><th>Saldo</th><th>Estado</th></tr></thead>
      <tbody>${(cuentas || []).map(filaCuenta).join('') || '<tr><td colspan="5">Sin facturas a crédito.</td></tr>'}</tbody>
    </table></div>

    <h3 style="margin:18px 0 6px">Pagos recibidos</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>Fecha</th><th>Forma</th><th>Bolívares</th><th>USD aplicado</th><th>Estado</th></tr></thead>
      <tbody>${(pagos || []).map(filaPago).join('') || '<tr><td colspan="5">Sin pagos registrados.</td></tr>'}</tbody>
    </table></div>`;
}

/* ------------------------------------------------------------------ clientes */

const SEGMENTO_ETIQUETA = { comunal: 'Comunal', comercial: 'Comercial', industrial: 'Industrial' };

async function cambiarTarifa(calibreId, segmentoId, precioActual) {
  const p = window.prompt('Precio nuevo en USD por llenado (hoy $ ' + fmtNum(precioActual, 2) + '):');
  if (p === null) return;
  const precio = Number(String(p).replace(',', '.'));
  if (!isFinite(precio) || precio <= 0) { toast('El precio tiene que ser un número mayor que cero.', 'err'); return; }
  const desde = window.prompt('¿Desde cuándo rige? Formato AAAA-MM-DD. Hoy o una fecha futura.', hoyLocalISO());
  if (desde === null) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(desde).trim())) { toast('La fecha va como AAAA-MM-DD.', 'err'); return; }

  const { error } = await sb.rpc('fn_tarifa_cambiar', {
    p_calibre_id: calibreId, p_segmento_id: segmentoId,
    p_precio_usd: precio, p_desde: String(desde).trim()
  });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Tarifa actualizada. Rige desde el ' + String(desde).trim() + '.');
  cargarTarifas();
}

async function cambiarTarifaGranel(segmentoId, precioActual) {
  const p = window.prompt('Precio nuevo en USD por litro a granel (hoy $ ' + fmtNum(precioActual, 2) + '):');
  if (p === null) return;
  const precio = Number(String(p).replace(',', '.'));
  if (!isFinite(precio) || precio <= 0) { toast('El precio tiene que ser un número mayor que cero.', 'err'); return; }
  const desde = window.prompt('¿Desde cuándo rige? Formato AAAA-MM-DD.', hoyLocalISO());
  if (desde === null) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(desde).trim())) { toast('La fecha va como AAAA-MM-DD.', 'err'); return; }

  const { error } = await sb.rpc('fn_tarifa_granel_cambiar', {
    p_segmento_id: segmentoId, p_precio_usd_litro: precio, p_desde: String(desde).trim()
  });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Tarifa a granel actualizada. Rige desde el ' + String(desde).trim() + '.');
  cargarTarifas();
}

function pintarClientes() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Clientes</h1>
        <p>Quiénes compran, con qué segmento y si tienen crédito.</p>
      </div>
      <div class="spacer"></div>
      ${estado.puedeClientes ? '<button class="btn btn-primary" id="btn-nuevo-cliente">Nuevo cliente</button>' : ''}
    </div>
    ${avisoSinPerfil()}
    <div class="card" id="por-aprobar"><div class="skel">Buscando registros por aprobar…</div></div>
    <div class="buscador">
      <input id="buscar-cliente" type="search" placeholder="Buscar por nombre, código, RIF o teléfono…" aria-label="Buscar cliente">
    </div>
    <div class="card" id="lista-clientes"><div class="skel">Cargando clientes…</div></div>`;

  if (estado.puedeClientes) $('#btn-nuevo-cliente').addEventListener('click', () => abrirModalCliente(null));
  $('#buscar-cliente').addEventListener('input', (e) => pintarTablaClientes(e.target.value));
  cargarClientes();
  if (estado.puedeClientes) cargarPendientes();
  else { const pa = $('#por-aprobar'); if (pa) pa.remove(); }
}

async function cargarClientes() {
  const cont = $('#lista-clientes');
  if (!cont) return;

  const { data, error } = await sb
    .from('cliente')
    .select('id, codigo, nombre, rif, cedula, telefono, correo, direccion, es_credito, limite_credito_usd, activo, agente_retencion_iva, retencion_iva_pct, segmento:segmento_id(codigo, nombre), planta:planta_id(id, nombre)')
    .order('nombre');

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los clientes.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  estado.clientes = data || [];
  const buscar = $('#buscar-cliente');
  pintarTablaClientes(buscar ? buscar.value : '');
}

function pintarTablaClientes(filtro) {
  const cont = $('#lista-clientes');
  if (!cont) return;

  const q = String(filtro || '').trim().toLowerCase();
  const lista = estado.clientes.filter(c => {
    if (!q) return true;
    return [c.nombre, c.codigo, c.rif, c.cedula, c.telefono].some(v => v && String(v).toLowerCase().includes(q));
  });

  if (!estado.clientes.length) {
    cont.innerHTML = `<div class="empty">Todavía no hay clientes.<br><small>${estado.esAdmin ? 'Crea el primero con “Nuevo cliente”.' : ''}</small></div>`;
    return;
  }
  if (!lista.length) {
    cont.innerHTML = `<div class="empty">Ningún cliente coincide con “${escapar(filtro)}”.</div>`;
    return;
  }

  const filas = lista.map(c => {
    const seg = c.segmento ? (SEGMENTO_ETIQUETA[c.segmento.codigo] || c.segmento.nombre) : '—';
    const credito = c.es_credito
      ? `<span class="badge">Crédito · $ ${fmtNum(c.limite_credito_usd, 2)}</span>`
      : '<span class="badge neutral">Contado</span>';
    const retiene = c.agente_retencion_iva
      ? `<div class="cell-mail">Retiene IVA ${fmtNum(c.retencion_iva_pct, 2)}%</div>`
      : '';
    const acciones = estado.puedeClientes
      ? `<button class="btn btn-sm btn-outline" data-estado-cuenta="${c.id}">Estado de cuenta</button>
         <button class="btn btn-sm btn-outline" data-editar="${c.id}">Editar</button>
         <button class="btn btn-sm ${c.activo ? 'btn-danger' : 'btn-outline'}" data-estado="${c.id}">${c.activo ? 'Desactivar' : 'Activar'}</button>`
      : '';
    return `<tr>
      <td class="cell-main" data-label="Cliente">
        <div class="cell-name">${escapar(c.nombre)}</div>
        <div class="cell-mail">${escapar(c.codigo)}${c.rif ? ' · ' + escapar(c.rif) : (c.cedula ? ' · ' + escapar(c.cedula) : '')}</div>
      </td>
      <td data-label="Segmento"><span class="badge neutral">${escapar(seg)}</span></td>
      <td data-label="Teléfono">${escapar(c.telefono || '—')}</td>
      <td data-label="Planta">${escapar(c.planta ? c.planta.nombre : '—')}</td>
      <td data-label="Pago">${credito}${retiene}</td>
      <td data-label="Estado"><span class="badge ${c.activo ? '' : 'off'}">${c.activo ? 'Activo' : 'Inactivo'}</span></td>
      <td class="cell-actions" data-label="Acciones"><div class="acciones">${acciones}</div></td>
    </tr>`;
  }).join('');

  cont.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Cliente</th><th>Segmento</th><th>Teléfono</th><th>Planta</th><th>Pago</th><th>Estado</th><th class="th-acciones">Acciones</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    <p class="hint" style="padding:12px 16px 16px">${lista.length} de ${estado.clientes.length} clientes.</p>`;

  cont.querySelectorAll('button[data-estado-cuenta]').forEach(b =>
    b.addEventListener('click', () => abrirEstadoCuenta(b.dataset.estadoCuenta)));
  cont.querySelectorAll('button[data-editar]').forEach(b =>
    b.addEventListener('click', () => {
      const c = estado.clientes.find(x => x.id === b.dataset.editar);
      if (c) abrirModalCliente(c);
    }));
  cont.querySelectorAll('button[data-estado]').forEach(b =>
    b.addEventListener('click', async () => {
      const c = estado.clientes.find(x => x.id === b.dataset.estado);
      if (!c) return;
      const { error } = await sb.from('cliente').update({ activo: !c.activo }).eq('id', c.id);
      if (error) { toast(traducirError(error), 'err'); return; }
      toast(!c.activo ? 'Cliente activado.' : 'Cliente desactivado.');
      cargarClientes();
    }));
}

function prefijoCodigoCliente() {
  const plantaId = $('#cli-planta') ? $('#cli-planta').value : null;
  const planta = (estado.plantas || []).find(p => p.id === plantaId);
  const codigo = planta && planta.codigo ? String(planta.codigo).slice(0, 3).toUpperCase() : 'GEN';
  return 'CL-' + codigo + '-';
}

function siguienteCodigoCliente() {
  const prefijo = prefijoCodigoCliente();
  let max = 0;
  (estado.clientes || []).forEach(c => {
    const cod = String(c.codigo || '');
    if (!cod.startsWith(prefijo)) return;
    const m = cod.slice(prefijo.length).match(/^(\d+)$/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return prefijo + String(max + 1).padStart(3, '0');
}

function abrirModalCliente(cliente) {
  const dlg = $('#dlg-cliente');
  estado.clienteEditando = cliente ? cliente.id : null;
  mostrarError($('#cli-error'), '');

  $('#cli-titulo').textContent = cliente ? 'Editar cliente' : 'Nuevo cliente';
  $('#cli-guardar').textContent = cliente ? 'Guardar cambios' : 'Crear cliente';

  $('#cli-segmento').innerHTML = estado.segmentos
    .map(s => `<option value="${s.id}" ${cliente && cliente.segmento && cliente.segmento.codigo === s.codigo ? 'selected' : ''}>${escapar(SEGMENTO_ETIQUETA[s.codigo] || s.nombre)}</option>`)
    .join('');

  $('#cli-planta').innerHTML = '<option value="">Sin planta fija</option>' +
    estado.plantas.map(p => `<option value="${p.id}" ${cliente && cliente.planta && cliente.planta.id === p.id ? 'selected' : ''}>${escapar(p.nombre)}</option>`).join('');

  // Un usuario de planta atiende desde su planta: se propone esa.
  if (!cliente && (estado.plantas || []).length === 1) {
    $('#cli-planta').value = estado.plantas[0].id;
  }

  $('#cli-nombre').value = cliente ? cliente.nombre : '';
  $('#cli-codigo').value = cliente ? cliente.codigo : siguienteCodigoCliente();
  $('#cli-rif').value = cliente ? (cliente.rif || '') : '';
  $('#cli-cedula').value = cliente ? (cliente.cedula || '') : '';
  $('#cli-telefono').value = cliente ? (cliente.telefono || '') : '';
  $('#cli-correo').value = cliente ? (cliente.correo || '') : '';
  $('#cli-direccion').value = cliente ? (cliente.direccion || '') : '';
  $('#cli-credito').checked = cliente ? !!cliente.es_credito : false;
  $('#cli-limite').value = cliente && cliente.es_credito ? cliente.limite_credito_usd : '';
  $('#cli-retiene').checked = cliente ? !!cliente.agente_retencion_iva : false;
  $('#cli-retiene-pct').value = cliente && cliente.agente_retencion_iva ? Number(cliente.retencion_iva_pct || 0) : 100;

  actualizarCreditoVisible();
  actualizarRetencionVisible();
  dlg.showModal();
  setTimeout(() => $('#cli-nombre').focus(), 60);
}

function actualizarCreditoVisible() {
  // El crédito no depende del segmento: un comunal o una EPS también pueden
  // tenerlo, con límite y con la aprobación de un administrador. Sin crédito,
  // el cliente sigue siendo sólo de contado.
  const chk = $('#cli-credito');
  chk.disabled = false;
  $('#cli-credito-hint').textContent = chk.checked
    ? 'El límite y la aprobación quedan registrados a tu nombre.'
    : 'Sin crédito, el cliente sólo compra de contado.';
  $('#cli-limite-wrap').hidden = !chk.checked;
}

/* Retención de IVA: sólo un cliente comercial compra con IVA, así que sólo él
   puede ser agente de retención. El porcentaje se guarda en la ficha y cada
   venta se queda con el que se le aplicó ese día. */
function actualizarRetencionVisible() {
  const opt = $('#cli-segmento').selectedOptions[0];
  const codigo = opt ? opt.textContent.trim().toLowerCase() : '';
  const esComercial = codigo.startsWith('comercial');
  const chk = $('#cli-retiene');
  const pct = $('#cli-retiene-pct');

  chk.disabled = !esComercial;
  if (!esComercial) chk.checked = false;
  if (!chk.checked) pct.value = 0;
  else if (!(Number(pct.value) > 0)) pct.value = 100;
  pct.disabled = !chk.checked;
  $('#cli-retiene-wrap').hidden = !chk.checked;
  $('#cli-retiene-hint').textContent = esComercial
    ? 'Si el cliente retiene el IVA, se le cobra el total menos esa parte.'
    : 'Sólo un cliente del segmento comercial compra con IVA y puede retenerlo.';
}

async function guardarCliente() {
  const err = $('#cli-error');
  mostrarError(err, '');

  const nombre = $('#cli-nombre').value.trim();
  const codigo = $('#cli-codigo').value.trim();
  const segmentoId = $('#cli-segmento').value;
  const esCredito = $('#cli-credito').checked;
  const limite = parseFloat($('#cli-limite').value || '0');

  if (nombre.length < 3) return mostrarError(err, 'Escribe el nombre del cliente.');
  if (!codigo) return mostrarError(err, 'El código no puede quedar vacío.');
  if (!segmentoId) return mostrarError(err, 'Elige el segmento.');
  if (esCredito && !(limite > 0)) return mostrarError(err, 'Un cliente a crédito necesita un límite mayor que cero.');

  // Reglas del segmento: comercial exige RIF; comunal no puede ir a crédito.
  const segTexto = ($('#cli-segmento').selectedOptions[0] || {}).textContent || '';
  const esComercialSeg = segTexto.trim().toLowerCase().startsWith('comercial');
  const rif = $('#cli-rif').value.trim();
  if (esComercialSeg && rif.length < 6) return mostrarError(err, 'Un cliente comercial necesita RIF.');
  if (!esComercialSeg && esCredito) return mostrarError(err, 'Un cliente comunal no puede tener crédito.');

  const retiene = $('#cli-retiene').checked;
  const retienePct = retiene ? parseFloat($('#cli-retiene-pct').value || '0') : 0;
  if (retiene && (!(retienePct >= 0) || retienePct > 100)) {
    return mostrarError(err, 'El porcentaje de retención tiene que estar entre 0 y 100.');
  }
  if (retiene && !esComercialSeg) {
    return mostrarError(err, 'Sólo un cliente comercial puede retener IVA.');
  }

  const fila = {
    codigo,
    nombre,
    agente_retencion_iva: retiene,
    retencion_iva_pct: retiene ? retienePct : 0,
    rif: $('#cli-rif').value.trim() || null,
    cedula: $('#cli-cedula').value.trim() || null,
    telefono: $('#cli-telefono').value.trim() || null,
    correo: $('#cli-correo').value.trim() || null,
    direccion: $('#cli-direccion').value.trim() || null,
    segmento_id: segmentoId,
    planta_id: $('#cli-planta').value || null,
    es_credito: esCredito,
    limite_credito_usd: esCredito ? limite : 0,
    credito_aprobado_por: esCredito ? estado.sesion.user.id : null,
    credito_aprobado_en: esCredito ? new Date().toISOString() : null
  };

  const btn = $('#cli-guardar');
  btn.disabled = true;
  btn.textContent = 'Guardando…';

  let error;
  if (estado.clienteEditando) {
    ({ error } = await sb.from('cliente').update(fila).eq('id', estado.clienteEditando));
  } else {
    ({ error } = await sb.from('cliente').insert(fila));
  }

  btn.disabled = false;
  btn.textContent = estado.clienteEditando ? 'Guardar cambios' : 'Crear cliente';

  if (error) {
    if (/duplicate key/i.test(error.message || '')) return mostrarError(err, 'Ya existe un cliente con ese código.');
    return mostrarError(err, traducirError(error));
  }

  $('#dlg-cliente').close();
  toast(estado.clienteEditando ? 'Cliente actualizado.' : 'Cliente creado.');
  estado.clienteEditando = null;
  if (estado.volverAPedidos) {
    estado.volverAPedidos = false;
    await cargarClientes();
    pintarPedidos();
  } else {
    cargarClientes();
  }
}

/* ------------------------------------------------------------------ pedidos */

const ESTADO_PEDIDO = {
  pendiente:   { etiqueta: 'Pendiente',   clase: 'neutral' },
  en_despacho: { etiqueta: 'En despacho', clase: 'solo' },
  entregado:   { etiqueta: 'Entregado',   clase: '' },
  facturado:   { etiqueta: 'Facturado',   clase: '' },
  anulado:     { etiqueta: 'Anulado',     clase: 'off' }
};

function hoyISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function pintarPedidos() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Pedidos</h1>
        <p>Lo que se pidió, de qué planta sale y en qué estado va.</p>
      </div>
      <div class="spacer"></div>
      ${estado.puedeClientes ? '<button class="btn btn-outline" id="btn-cliente-desde-pedido">Nuevo cliente</button>' : ''}
      <button class="btn btn-primary" id="btn-nuevo-pedido">Nuevo pedido</button>
    </div>
    ${avisoSinPerfil()}
    <div class="buscador">
      <input id="buscar-pedido" type="search" placeholder="Buscar por número, cliente o estado…" aria-label="Buscar pedido">
    </div>
    <div class="card" id="lista-pedidos"><div class="skel">Cargando pedidos…</div></div>`;

  $('#btn-nuevo-pedido').addEventListener('click', abrirModalPedido);
  const btnCli = $('#btn-cliente-desde-pedido');
  if (btnCli) btnCli.addEventListener('click', async () => {
    // Alta de cliente sin salir de Pedidos; al guardar vuelve la lista con el cliente nuevo.
    if (!(estado.clientes || []).length) await cargarClientes();
    estado.volverAPedidos = true;
    abrirModalCliente(null);
  });
  $('#buscar-pedido').addEventListener('input', (e) => pintarTablaPedidos(e.target.value));
  cargarPedidos();
}

async function cargarPedidos() {
  const cont = $('#lista-pedidos');
  if (!cont) return;

  const { data, error } = await sb
    .from('pedido')
    .select('id, numero_visible, fecha_negocio, estado, monto_usd, condicion_pago, cliente:cliente_id(nombre, codigo), planta:planta_id(nombre)')
    .order('fecha_negocio', { ascending: false })
    .order('numero', { ascending: false })
    .limit(200);

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los pedidos.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  estado.pedidos = data || [];
  const buscar = $('#buscar-pedido');
  pintarTablaPedidos(buscar ? buscar.value : '');
}

function pintarTablaPedidos(filtro) {
  const cont = $('#lista-pedidos');
  if (!cont) return;

  const q = String(filtro || '').trim().toLowerCase();
  const lista = (estado.pedidos || []).filter(p => {
    if (!q) return true;
    const est = ESTADO_PEDIDO[p.estado] ? ESTADO_PEDIDO[p.estado].etiqueta : p.estado;
    return [p.numero_visible, p.cliente && p.cliente.nombre, p.cliente && p.cliente.codigo, est]
      .some(v => v && String(v).toLowerCase().includes(q));
  });

  if (!estado.pedidos || !estado.pedidos.length) {
    cont.innerHTML = `<div class="empty">Todavía no hay pedidos.<br><small>Crea el primero con “Nuevo pedido”.</small></div>`;
    return;
  }
  if (!lista.length) {
    cont.innerHTML = `<div class="empty">Ningún pedido coincide con “${escapar(filtro)}”.</div>`;
    return;
  }

  const filas = lista.map(p => {
    const est = ESTADO_PEDIDO[p.estado] || { etiqueta: p.estado, clase: 'neutral' };
    const acciones = [];
    if (p.estado === 'pendiente') {
      acciones.push(`<button class="btn btn-sm btn-outline" data-despachar="${p.id}">Despachar</button>`);
      acciones.push(`<button class="btn btn-sm btn-outline" data-entregar="${p.id}">Entregado</button>`);
    }
    if (p.estado === 'en_despacho') acciones.push(`<button class="btn btn-sm btn-outline" data-entregar="${p.id}">Entregado</button>`);
    if (p.estado === 'entregado') acciones.push(`<button class="btn btn-sm btn-primary" data-facturar="${p.id}">Facturar</button>`);
    if (p.estado === 'pendiente' || p.estado === 'en_despacho') acciones.push(`<button class="btn btn-sm btn-danger" data-anular="${p.id}">Anular</button>`);

    return `<tr>
      <td class="cell-main" data-label="Pedido">
        <div class="cell-name">${escapar(p.numero_visible || '—')}</div>
        <div class="cell-mail">${escapar(p.cliente ? p.cliente.nombre : '—')}</div>
      </td>
      <td data-label="Planta">${escapar(p.planta ? p.planta.nombre : '—')}</td>
      <td data-label="Fecha">${fmtFechaCorta(p.fecha_negocio)}</td>
      <td data-label="Pago"><span class="badge neutral">${p.condicion_pago === 'credito' ? 'Crédito' : 'Contado'}</span></td>
      <td data-label="Monto">$ ${fmtNum(p.monto_usd, 2)}</td>
      <td data-label="Estado"><span class="badge ${est.clase}">${est.etiqueta}</span></td>
      <td class="cell-actions" data-label="Acciones"><div class="acciones">${acciones.join('')}</div></td>
    </tr>`;
  }).join('');

  cont.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Pedido</th><th>Planta</th><th>Fecha</th><th>Pago</th><th>Monto</th><th>Estado</th><th class="th-acciones">Acciones</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    <p class="hint" style="padding:12px 16px 16px">${lista.length} de ${estado.pedidos.length} pedidos.</p>`;

  cont.querySelectorAll('button[data-despachar]').forEach(b =>
    b.addEventListener('click', () => abrirModalDespacho(b.dataset.despachar)));
  cont.querySelectorAll('button[data-entregar]').forEach(b =>
    b.addEventListener('click', () => entregarPedido(b.dataset.entregar)));
  cont.querySelectorAll('button[data-facturar]').forEach(b =>
    b.addEventListener('click', () => facturarPedido(b.dataset.facturar)));
  cont.querySelectorAll('button[data-anular]').forEach(b =>
    b.addEventListener('click', () => anularPedido(b.dataset.anular)));
}

async function entregarPedido(id) {
  const { error } = await sb.rpc('fn_entregar_pedido', { p_pedido_id: id });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Pedido entregado.');
  cargarPedidos();
}

async function facturarPedido(id) {
  const p = (estado.pedidos || []).find(x => x.id === id);
  const etiqueta = p ? p.numero_visible : 'el pedido';

  // El precio se recalcula al cobrar: si cambió desde que se cargó el pedido,
  // se avisa y no se cobra solo.
  const { data: cambios } = await sb.rpc('fn_pedido_precios_cambiados', { p_pedido_id: id });
  if (Array.isArray(cambios) && cambios.length) {
    const detalle = cambios.map(c => `${c.calibre}: $ ${fmtNum(c.antes, 2)} → $ ${fmtNum(c.ahora, 2)}`).join(', ');
    if (!window.confirm('El precio cambió desde que se cargó ' + etiqueta + ': ' + detalle + '. ¿Cobrar al precio vigente?')) return;
    const { error: e2 } = await sb.rpc('fn_pedido_actualizar_precios', { p_pedido_id: id });
    if (e2) { toast(traducirError(e2), 'err'); return; }
  }

  if (!window.confirm('¿Facturar ' + etiqueta + '? Se crea la venta con los precios del pedido y sale el gas del tanque.')) return;

  const { error } = await sb.rpc('fn_facturar_pedido', { p_pedido_id: id });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Pedido facturado. La venta ya está registrada.');
  cargarPedidos();
}

async function anularPedido(id) {
  const motivo = window.prompt('Motivo de la anulación');
  if (motivo === null) return;
  if (motivo.trim().length < 5) { toast('El motivo es obligatorio.', 'err'); return; }
  const { error } = await sb.rpc('fn_anular_pedido', { p_pedido_id: id, p_motivo: motivo.trim() });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Pedido anulado.');
  cargarPedidos();
}

async function abrirModalDespacho(pedidoId) {
  estado.pedidoDespacho = pedidoId;
  const [{ data: prestadores }, { data: choferes }, { data: camiones }] = await Promise.all([
    sb.from('prestador').select('id, nombre, tipo').eq('activo', true).order('nombre'),
    sb.from('chofer').select('id, nombre, prestador_id, comision_pct').eq('activo', true).order('nombre'),
    sb.from('camion').select('id, placa, prestador_id').eq('activo', true).order('placa')
  ]);
  estado.prestadores = prestadores || [];
  estado.choferes = choferes || [];
  estado.camiones = camiones || [];

  $('#desp-prestador').innerHTML = estado.prestadores
    .map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('');
  actualizarChoferesDespacho();
  $('#desp-error').hidden = true;
  $('#dlg-despacho').showModal();
}

function actualizarChoferesDespacho() {
  const prestadorId = $('#desp-prestador').value;
  const choferes = (estado.choferes || []).filter(c => !c.prestador_id || c.prestador_id === prestadorId);
  $('#desp-chofer').innerHTML = choferes.length
    ? choferes.map(c => `<option value="${c.id}">${escapar(c.nombre)}</option>`).join('')
    : '<option value="">Sin choferes de este prestador</option>';

  const camiones = (estado.camiones || []).filter(c => c.prestador_id === prestadorId);
  $('#desp-camion').innerHTML = '<option value="">Sin camión</option>' +
    camiones.map(c => `<option value="${c.id}">${escapar(c.placa)}</option>`).join('');
}

async function guardarDespacho() {
  const err = $('#desp-error');
  mostrarError(err, '');
  const choferId = $('#desp-chofer').value;
  if (!choferId) return mostrarError(err, 'Elige un chofer.');

  const btn = $('#desp-guardar');
  btn.disabled = true;
  btn.textContent = 'Despachando…';

  const { error } = await sb.rpc('fn_despachar_pedido', {
    p_pedido_id: estado.pedidoDespacho,
    p_prestador_id: $('#desp-prestador').value,
    p_chofer_id: choferId,
    p_camion_id: $('#desp-camion').value || null,
    p_observaciones: $('#desp-observaciones').value.trim() || null
  });

  btn.disabled = false;
  btn.textContent = 'Despachar';

  if (error) return mostrarError(err, traducirError(error));

  $('#dlg-despacho').close();
  toast('Pedido en despacho.');
  cargarPedidos();
}

function actualizarCobroPedido() {
  const contado = $('#ped-pago').value === 'contado';
  const wrap = $('#ped-cobro-wrap');
  const hint = $('#ped-cobro-hint');
  if (wrap) wrap.hidden = !contado;
  if (hint) {
    hint.hidden = false;
    hint.textContent = contado
      ? 'El contado se registra pagado al facturar: el efectivo entra a la caja del día.'
      : 'A crédito: la venta deja cuenta por cobrar y el pago se registra después, en Cobros.';
  }
}

async function abrirModalPedido() {
  const dlg = $('#dlg-pedido');
  $('#ped-observaciones').value = '';
  $('#ped-lineas').innerHTML = '';
  $('#ped-total').textContent = '$ 0,00';

  const { data: clientes } = await sb
    .from('cliente')
    .select('id, nombre, codigo, segmento_id, es_credito')
    .eq('activo', true)
    .order('nombre');
  estado.clientesActivos = clientes || [];

  if (!estado.clientesActivos.length) {
    toast('Primero crea un cliente.', 'err');
    return;
  }

  $('#ped-cliente').innerHTML = estado.clientesActivos
    .map(c => `<option value="${c.id}">${escapar(c.nombre)} · ${escapar(c.codigo)}</option>`).join('');

  $('#ped-planta').innerHTML = estado.plantas
    .map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('');

  // Con una sola planta, la operación sale de ahí y no se pregunta.
  const wrapPlanta = $('#ped-planta-wrap');
  if (wrapPlanta) wrapPlanta.hidden = (estado.plantas || []).length === 1;
  $('#ped-pago').value = 'contado';
  $('#ped-metodo').value = 'efectivo';
  $('#ped-origen').value = 'caja';
  actualizarCobroPedido();
  $('#ped-pago').onchange = actualizarCobroPedido;

  $('#pago-guardar').onclick = guardarPago;
  $('#btn-linea').onclick = agregarLineaPedido;
  agregarLineaPedido();
  dlg.showModal();
}

function agregarLineaPedido() {
  const cont = $('#ped-lineas');
  if (!cont.querySelector('.linea-cabecera')) {
    const cab = document.createElement('div');
    cab.className = 'linea-cabecera';
    cab.innerHTML = '<span>Tipo</span><span>Calibre</span><span>Cantidad</span><span>Litros</span><span>Precio</span><span>Subtotal</span><span></span>';
    cont.appendChild(cab);
  }
  const fila = document.createElement('div');
  fila.className = 'linea-pedido';
  fila.innerHTML = `
    <select class="lin-tipo" aria-label="Tipo">
      <option value="recarga">Recarga</option>
      <option value="granel">Granel</option>
    </select>
    <select class="lin-calibre" aria-label="Calibre"></select>
    <input class="lin-cantidad" type="number" min="1" step="1" value="1" aria-label="Cantidad">
    <input class="lin-litros" type="number" min="0.001" step="0.001" placeholder="Litros" aria-label="Litros">
    <span class="lin-precio">—</span>
    <span class="lin-sub">$ 0,00</span>
    <button type="button" class="icon-btn lin-quitar" aria-label="Quitar línea">✕</button>`;

  fila.querySelector('.lin-calibre').innerHTML = estado.calibres
    .map(c => `<option value="${c.id}">${escapar(c.nombre)}</option>`).join('');

  const tipo = fila.querySelector('.lin-tipo');
  const cal = fila.querySelector('.lin-calibre');
  const cant = fila.querySelector('.lin-cantidad');
  const lit = fila.querySelector('.lin-litros');

  const ajustarTipo = () => {
    const esRecarga = tipo.value === 'recarga';
    cal.hidden = !esRecarga;
    cant.hidden = !esRecarga;
    lit.hidden = esRecarga;
    recalcularLinea(fila);
  };
  tipo.addEventListener('change', ajustarTipo);
  cal.addEventListener('change', () => recalcularLinea(fila));
  cant.addEventListener('input', () => recalcularLinea(fila));
  lit.addEventListener('input', () => recalcularLinea(fila));
  fila.querySelector('.lin-quitar').addEventListener('click', () => { fila.remove(); recalcularTotal(); });

  cont.appendChild(fila);
  ajustarTipo();
}

function segmentoDelCliente() {
  const id = $('#ped-cliente').value;
  const c = (estado.clientesActivos || []).find(x => x.id === id);
  return c ? c.segmento_id : null;
}

async function precioRecarga(calibreId) {
  const seg = segmentoDelCliente();
  if (!seg) return null;
  estado.preciosCache = estado.preciosCache || {};
  const clave = calibreId + '|' + seg;
  if (estado.preciosCache[clave] !== undefined) return estado.preciosCache[clave];

  const { data, error } = await sb.rpc('fn_tarifa_llenado', {
    p_calibre_id: calibreId, p_segmento_id: seg, p_fecha: hoyISO()
  });
  if (error || data === null || data === undefined) return null;
  estado.preciosCache[clave] = Number(data);
  return Number(data);
}

async function recalcularLinea(fila) {
  const tipo = fila.querySelector('.lin-tipo').value;
  const calId = fila.querySelector('.lin-calibre').value;
  const cant = parseInt(fila.querySelector('.lin-cantidad').value || '0', 10);
  const litros = parseFloat(fila.querySelector('.lin-litros').value || '0');
  const precioEl = fila.querySelector('.lin-precio');
  const subEl = fila.querySelector('.lin-sub');

  let precio = null;
  let subtotal = 0;

  if (tipo === 'recarga') {
    precio = await precioRecarga(calId);
    if (precio !== null) subtotal = Math.round(precio * cant * 100) / 100;
  } else {
    const seg = segmentoDelCliente();
    precio = (estado.tarifaGranel || {})[seg];
    if (precio === undefined || precio === null) precio = null;
    if (precio !== null) subtotal = Math.round(precio * litros * 100) / 100;
  }

  fila.dataset.precio = precio === null ? '' : String(precio);
  fila.dataset.subtotal = String(subtotal);
  precioEl.textContent = precio === null ? 'Sin tarifa' : '$ ' + fmtNum(precio, 4);
  subEl.textContent = '$ ' + fmtNum(subtotal, 2);
  recalcularTotal();
}

function recalcularTotal() {
  let total = 0;
  document.querySelectorAll('#ped-lineas .linea-pedido').forEach(f => {
    total += parseFloat(f.dataset.subtotal || '0');
  });
  $('#ped-total').textContent = '$ ' + fmtNum(total, 2);
}

async function guardarPedido() {
  const clienteId = $('#ped-cliente').value;
  const plantaId = $('#ped-planta').value;
  if (!clienteId) return toast('Elige el cliente.', 'err');
  if (!plantaId) return toast('Elige la planta.', 'err');

  const cliente = (estado.clientesActivos || []).find(c => c.id === clienteId);
  const filas = Array.from(document.querySelectorAll('#ped-lineas .linea-pedido'));
  if (!filas.length) return toast('El pedido necesita al menos una línea.', 'err');

  const lineas = [];
  for (let i = 0; i < filas.length; i++) {
    const f = filas[i];
    const tipo = f.querySelector('.lin-tipo').value;
    const calId = f.querySelector('.lin-calibre').value;
    const cant = parseInt(f.querySelector('.lin-cantidad').value || '0', 10);
    const litrosGranel = parseFloat(f.querySelector('.lin-litros').value || '0');
    const precio = parseFloat(f.dataset.precio || '');
    if (!precio || precio <= 0) return toast('Falta la tarifa en una de las líneas.', 'err');

    let litros = litrosGranel;
    if (tipo === 'recarga') {
      const cal = (estado.calibres || []).find(c => c.id === calId);
      if (!cal || !(cant > 0)) return toast('Cada recarga necesita calibre y cantidad.', 'err');
      litros = Math.round(Number(cal.litros) * cant * 1000) / 1000;
    } else if (!(litrosGranel > 0)) {
      return toast('El granel necesita litros.', 'err');
    }

    lineas.push({
      linea: i + 1,
      tipo,
      calibre_id: tipo === 'recarga' ? calId : null,
      cantidad: tipo === 'recarga' ? cant : null,
      litros,
      precio_unitario_usd: precio,
      subtotal_usd: Math.round(precio * (tipo === 'recarga' ? cant : litros) * 100) / 100
    });
  }

  const btn = $('#btn-guardar-pedido');
  btn.disabled = true;
  btn.textContent = 'Guardando…';

  const { data: creado, error } = await sb.from('pedido').insert({
    planta_id: plantaId,
    cliente_id: clienteId,
    segmento_id: cliente.segmento_id,
    condicion_pago: $('#ped-pago').value,
    metodo_pago: $('#ped-pago').value === 'contado' ? $('#ped-metodo').value : null,
    origen_cobro: $('#ped-origen').value,
    registrado_por: estado.perfil.id,
    observaciones: $('#ped-observaciones').value.trim() || null
  }).select('id').single();

  if (error) {
    btn.disabled = false;
    btn.textContent = 'Crear pedido';
    toast(traducirError(error), 'err');
    return;
  }

  const { error: errLineas } = await sb.from('pedido_linea')
    .insert(lineas.map(l => ({ ...l, pedido_id: creado.id })));

  btn.disabled = false;
  btn.textContent = 'Crear pedido';

  if (errLineas) {
    toast('El pedido quedó sin líneas: ' + traducirError(errLineas), 'err');
    $('#dlg-pedido').close();
    cargarPedidos();
    return;
  }

  $('#dlg-pedido').close();
  toast('Pedido creado.');
  cargarPedidos();
}

/* ------------------------------------------------------------------- ventas */

const TIPO_VENTA = { recarga: 'Recarga', granel: 'Granel', cilindro_nuevo: 'Cilindro nuevo' };

function pintarVentas() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Ventas</h1>
        <p>Lo facturado, con su monto, su tipo y cómo se pagó.</p>
      </div>
    </div>
    ${avisoSinPerfil()}
    <div class="buscador">
      <input id="buscar-venta" type="search" placeholder="Buscar por número, cliente o tipo…" aria-label="Buscar venta">
    </div>
    <div class="card" id="lista-ventas"><div class="skel">Cargando ventas…</div></div>`;

  $('#buscar-venta').addEventListener('input', (e) => pintarTablaVentas(e.target.value));
  cargarVentas();
}

async function cargarVentas() {
  const cont = $('#lista-ventas');
  if (!cont) return;

  const { data, error } = await sb
    .from('venta')
    .select('id, numero_visible, fecha_negocio, tipo, condicion_pago, monto_usd, monto_ves, estado, ph, ph_motivo, retencion_pct, retencion_iva_usd, retencion_iva_ves, cliente:cliente_id(nombre, codigo), planta:planta_id(nombre), documento_fiscal(id, tipo, estado, numero_documento, numero_control), retencion_iva(id, porcentaje, comprobante_numero, estado)')
    .order('fecha_negocio', { ascending: false })
    .order('numero', { ascending: false })
    .limit(200);

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar las ventas.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  estado.ventas = data || [];
  const b = $('#buscar-venta');
  pintarTablaVentas(b ? b.value : '');
}

/* PH: el cilindro no pasó la prueba hidrostática. Mientras la venta tenga la
   marca, la base rechaza facturarla; la salida es devolver el dinero y anular. */
async function marcarPhVenta(ventaId) {
  const motivo = window.prompt('Motivo del rechazo PH:', 'PH - no paso la prueba hidrostatica');
  if (motivo === null) return;
  const { error } = await sb.rpc('fn_venta_marcar_ph', {
    p_venta_id: ventaId,
    p_motivo: motivo.trim() || null
  });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Venta marcada PH: no se puede facturar hasta devolver el dinero y anularla.');
  cargarVentas();
}

async function anularPhVenta(ventaId) {
  if (!window.confirm('Se devuelve el dinero (se anula el pago) y la venta se anula devolviendo el gas al tanque. ¿Seguir?')) return;
  const { error } = await sb.rpc('fn_venta_anular_ph', {
    p_venta_id: ventaId,
    p_motivo: 'PH - no paso la prueba hidrostatica'
  });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Pago devuelto y venta anulada: el gas volvió al tanque.');
  cargarVentas();
}

/* Devolución: si el dinero salió del cajón se registra como salida de efectivo
   del punto; si fue reverso del banco, no toca la caja. */
async function devolverVenta(ventaId) {
  const monto = window.prompt('Monto a devolver en bolívares:', '');
  if (monto === null) return;
  const valor = parseFloat(monto || '0');
  if (!(valor > 0)) { toast('Monto inválido.', 'err'); return; }
  const forma = (window.prompt('¿De dónde sale el dinero? Escribe "efectivo" si sale del cajón, o "transferencia" si es reverso del banco.', 'efectivo') || '').trim().toLowerCase();
  if (!['efectivo', 'transferencia', 'pago_movil', 'tarjeta'].includes(forma)) { toast('Forma inválida.', 'err'); return; }
  const motivo = window.prompt('Motivo de la devolución:', 'PH - no paso la prueba hidrostatica');
  if (motivo === null) return;
  const { error } = await sb.rpc('fn_devolucion_registrar', {
    p_venta_id: ventaId, p_monto_ves: valor, p_metodo: forma, p_motivo: motivo.trim() || null
  });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Devolución registrada: ' + (forma === 'efectivo' ? 'sale del cajón.' : 'reverso por el banco.'));
  cargarVentas();
}

async function descargarDevolucionesTxt() {
  const fecha = (estado.caja && estado.caja.fecha) || hoyISO();
  const { data, error } = await sb.rpc('fn_devoluciones_txt', { p_fecha: fecha });
  if (error) { toast(traducirError(error), 'err'); return; }
  if (!data) { toast('No hay reversos bancarios el ' + fecha + '.', 'err'); return; }
  const cab = 'fecha|referencia|monto_bs|cliente|cedula_rif|banco_origen|factura|nota_credito' + String.fromCharCode(10);
  const blob = new Blob([cab + data], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'devoluciones-' + fecha + '.txt';
  a.click();
  toast('TXT de devoluciones descargado.');
}

function pintarTablaVentas(filtro) {
  const cont = $('#lista-ventas');
  if (!cont) return;

  const q = String(filtro || '').trim().toLowerCase();
  const lista = (estado.ventas || []).filter(v => {
    if (!q) return true;
    return [v.numero_visible, v.cliente && v.cliente.nombre, v.cliente && v.cliente.codigo,
            TIPO_VENTA[v.tipo] || v.tipo].some(x => x && String(x).toLowerCase().includes(q));
  });

  if (!estado.ventas || !estado.ventas.length) {
    cont.innerHTML = `<div class="empty">Todavía no hay ventas.<br><small>Se crean al facturar un pedido.</small></div>`;
    return;
  }
  if (!lista.length) {
    cont.innerHTML = `<div class="empty">Ninguna venta coincide con “${escapar(filtro)}”.</div>`;
    return;
  }

  const filas = lista.map(v => `<tr>
      <td class="cell-main" data-label="Venta">
        <div class="cell-name">${escapar(v.numero_visible || '—')}</div>
        <div class="cell-mail">${escapar(v.cliente ? v.cliente.nombre : '—')}</div>
      </td>
      <td data-label="Tipo"><span class="badge neutral">${TIPO_VENTA[v.tipo] || escapar(v.tipo)}</span></td>
      <td data-label="Fecha">${fmtFechaCorta(v.fecha_negocio)}</td>
      <td data-label="Pago"><span class="badge neutral">${v.condicion_pago === 'credito' ? 'Crédito' : 'Contado'}</span></td>
      <td data-label="Monto">$ ${fmtNum(v.monto_usd, 2)}${retencionDeVenta(v)}</td>
      <td data-label="Estado"><span class="badge ${v.estado === 'anulada' ? 'off' : ''}">${v.estado === 'anulada' ? 'Anulada' : 'Emitida'}</span>${v.ph ? `<span class="badge off" title="${escapar(v.ph_motivo || 'PH - no paso la prueba hidrostatica')}">PH</span>` : ''}</td>
      <td data-label=""><button class="btn btn-outline btn-sm" data-comprobante="${v.id}">Comprobante</button>${botonRetencion(v)}${v.estado === 'emitida' ? (v.ph ? `<button class="btn btn-primary btn-sm" data-anular-ph="${v.id}">Devolver y anular (PH)</button>` : `<button class="btn btn-outline btn-sm" data-marcar-ph="${v.id}">Marcar PH</button>`) : ''}<button class="btn btn-outline btn-sm" data-devolver="${v.id}">Devolver</button></td>
      <td data-label="Notas">${notasDeVenta(v)}</td>
    </tr>`).join('');

  cont.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Venta</th><th>Tipo</th><th>Fecha</th><th>Pago</th><th>Monto</th><th>Estado</th><th></th><th>Notas</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    <p class="hint" style="padding:12px 16px 16px">${lista.length} de ${estado.ventas.length} ventas.</p>`;

  cont.querySelectorAll('[data-comprobante]').forEach(btn => {
    btn.addEventListener('click', () => abrirComprobante(btn.getAttribute('data-comprobante')));
  });
  cont.querySelectorAll('[data-marcar-ph]').forEach(btn => {
    btn.addEventListener('click', () => marcarPhVenta(btn.getAttribute('data-marcar-ph')));
  });
  cont.querySelectorAll('[data-anular-ph]').forEach(btn => {
    btn.addEventListener('click', () => anularPhVenta(btn.getAttribute('data-anular-ph')));
  });
  cont.querySelectorAll('[data-devolver]').forEach(btn => {
    btn.addEventListener('click', () => devolverVenta(btn.getAttribute('data-devolver')));
  });
  cont.querySelectorAll('[data-nota]').forEach(btn => {
    btn.addEventListener('click', () => emitirNotaFiscal(btn.getAttribute('data-venta'), btn.getAttribute('data-nota'), Number(btn.getAttribute('data-monto') || 0)));
  });
  cont.querySelectorAll('[data-comprobante-ret]').forEach(btn => {
    btn.addEventListener('click', () => cargarComprobanteRetencion(btn.getAttribute('data-comprobante-ret')));
  });
}


/* ------------------------------------------------- documentos fiscales */

const TIPO_FISCAL = {
  factura: 'Factura', nota_credito: 'Nota de crédito', nota_debito: 'Nota de débito', guia_despacho: 'Guía de despacho'
};
const ESTADO_FISCAL = {
  pendiente: 'Pendiente', enviando: 'Enviando', enviado: 'Enviado',
  rechazado: 'Rechazado', contingencia: 'Contingencia', anulado: 'Anulado'
};
const ESTADO_FISCAL_CLASE = {
  pendiente: 'neutral', enviando: 'neutral', enviado: '',
  rechazado: 'off', contingencia: 'off', anulado: 'off'
};

/* Retención de IVA en la lista de ventas: cuánto retuvo el cliente y si ya
   cargaron el número de comprobante que emite él. */
function retencionDeVenta(v) {
  const monto = Number(v.retencion_iva_usd || 0);
  if (!(monto > 0)) return '';
  return `<div class="cell-mail">Ret. IVA $ ${fmtNum(monto, 2)}</div>`;
}

function botonRetencion(v) {
  const monto = Number(v.retencion_iva_usd || 0);
  if (!(monto > 0) || v.estado === 'anulada') return '';
  // PostgREST devuelve la relación de uno a uno como objeto, no como lista.
  const rel = v.retencion_iva;
  const ret = Array.isArray(rel) ? rel.find(r => r.estado === 'activo')
            : (rel && rel.estado === 'activo' ? rel : null);
  if (!ret) return '';
  if (ret.comprobante_numero) {
    return `<div class="cell-mail">Compr. ret. ${escapar(ret.comprobante_numero)}</div>`;
  }
  return `<button class="btn btn-sm btn-outline" data-comprobante-ret="${ret.id}">Cargar comprobante de retención</button>`;
}

async function cargarComprobanteRetencion(retencionId) {
  const numero = window.prompt('Número del comprobante de retención que emitió el cliente:');
  if (numero === null) return;
  const limpio = numero.trim();
  if (!limpio) { toast('Escribe el número del comprobante.', 'err'); return; }
  const { error } = await sb.rpc('fn_retencion_comprobante', { p_retencion_id: retencionId, p_numero: limpio });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Comprobante de retención cargado.');
  cargarVentas();
}

/* Botones de nota en la lista de ventas: sólo cuando la venta tiene factura
   ya enviada. Si no la tiene, no se muestran y la pantalla de documentos
   explica por qué. */
function notasDeVenta(v) {
  const docs = v.documento_fiscal || [];
  const factura = docs.find(d => d.tipo === 'factura' && d.estado === 'enviado');
  if (!factura) {
    const hayFactura = docs.some(d => d.tipo === 'factura');
    return hayFactura
      ? '<span class="cell-mail">Factura sin enviar</span>'
      : '<span class="cell-mail">Sin factura</span>';
  }
  return `<div class="notas-btns">
      <button class="btn btn-outline btn-sm" data-nota="nota_credito" data-venta="${v.id}" data-monto="${v.monto_usd}">Nota de crédito</button>
      <button class="btn btn-outline btn-sm" data-nota="nota_debito" data-venta="${v.id}">Nota de débito</button>
    </div>`;
}

function pintarFiscal() {
  const plantas = (estado.plantas || [])
    .map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('');
  const tipos = Object.keys(TIPO_FISCAL)
    .map(t => `<option value="${t}">${TIPO_FISCAL[t]}</option>`).join('');
  const estados = Object.keys(ESTADO_FISCAL)
    .map(e => `<option value="${e}">${ESTADO_FISCAL[e]}</option>`).join('');

  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Documentos fiscales</h1>
        <p>Lo emitido y lo que espera salir, con su número y su estado.</p>
      </div>
    </div>
    ${avisoSinPerfil()}
    <div class="card" style="padding:14px 16px">
      <div class="fiscal-filtros">
        <label>Planta<select id="fis-planta"><option value="">Todas</option>${plantas}</select></label>
        <label>Tipo<select id="fis-tipo"><option value="">Todos</option>${tipos}</select></label>
        <label>Estado<select id="fis-estado"><option value="">Todos</option>${estados}</select></label>
        <label>Desde<input id="fis-desde" type="date"></label>
        <label>Hasta<input id="fis-hasta" type="date"></label>
      </div>
      <div class="buscador" style="margin-top:12px;max-width:100%">
        <input id="fis-buscar" type="search" placeholder="Buscar por número de documento, número de control o venta…" aria-label="Buscar documento fiscal">
      </div>
    </div>
    <div class="card" id="lista-fiscal"><div class="skel">Cargando documentos…</div></div>
    <div class="card" style="padding:14px 16px;margin-top:14px">
      <h2 style="font-size:15px;margin:0 0 8px">Qué se puede hacer desde acá</h2>
      <ul class="hint" style="margin:0;padding-left:18px;line-height:1.6">
        <li>Las notas de crédito y débito salen de una venta con factura ya enviada. Si la venta no tiene factura, la base no lo permite y acá se avisa antes de pedir el motivo.</li>
        <li>Reintentar devuelve el documento a la cola con el mismo número. Sólo aplica a un documento rechazado o en contingencia.</li>
        <li>El envío al proveedor lo hace el proceso de emisión, que todavía no está conectado: los pendientes se quedan en cola hasta que se conecte.</li>
        <li>La emisión en producción está apagada. Todo lo que se ve acá es del ambiente de prueba.</li>
      </ul>
    </div>`;

  ['fis-planta', 'fis-tipo', 'fis-estado', 'fis-desde', 'fis-hasta'].forEach(id => {
    const el = $('#' + id);
    if (el) el.addEventListener('change', () => pintarTablaFiscal());
  });
  const b = $('#fis-buscar');
  if (b) b.addEventListener('input', () => pintarTablaFiscal());
  cargarFiscal();
}

async function cargarFiscal() {
  const cont = $('#lista-fiscal');
  if (!cont) return;

  const { data, error } = await sb
    .from('documento_fiscal')
    .select('id, tipo, estado, ambiente, numero_documento, numero_control, intentos, proximo_intento, ultimo_error, mensaje_proveedor, fecha_negocio, monto_usd, monto_ves, archivo_pdf, venta:venta_id(numero_visible, cliente:cliente_id(nombre), planta:planta_id(id, nombre))')
    .order('fecha_negocio', { ascending: false })
    .order('numero_documento', { ascending: false })
    .limit(300);

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los documentos fiscales.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  estado.fiscal = data || [];
  pintarTablaFiscal();
}

function pintarTablaFiscal() {
  const cont = $('#lista-fiscal');
  if (!cont) return;

  const planta = ($('#fis-planta') || {}).value || '';
  const tipo = ($('#fis-tipo') || {}).value || '';
  const est = ($('#fis-estado') || {}).value || '';
  const desde = ($('#fis-desde') || {}).value || '';
  const hasta = ($('#fis-hasta') || {}).value || '';
  const q = String((($('#fis-buscar') || {}).value) || '').trim().toLowerCase();

  const todos = estado.fiscal || [];
  const lista = todos.filter(d => {
    const v = d.venta || {};
    if (planta && (!v.planta || v.planta.id !== planta)) return false;
    if (tipo && d.tipo !== tipo) return false;
    if (est && d.estado !== est) return false;
    if (desde && String(d.fecha_negocio || '') < desde) return false;
    if (hasta && String(d.fecha_negocio || '') > hasta) return false;
    if (q) {
      const texto = [
        String(d.numero_documento == null ? '' : d.numero_documento).padStart(8, '0'),
        d.numero_control, v.numero_visible,
        v.cliente && v.cliente.nombre, v.planta && v.planta.nombre
      ].filter(Boolean).join(' ').toLowerCase();
      if (!texto.includes(q)) return false;
    }
    return true;
  });

  if (!todos.length) {
    cont.innerHTML = `<div class="empty">Todavía no hay documentos fiscales.<br><small>Se crean al emitir la factura de una venta.</small></div>`;
    return;
  }
  if (!lista.length) {
    cont.innerHTML = `<div class="empty">Ningún documento coincide con los filtros.</div>`;
    return;
  }

  const filas = lista.map(d => {
    const v = d.venta || {};
    const num = String(d.numero_documento == null ? '' : d.numero_documento).padStart(8, '0');
    const motivo = d.estado === 'rechazado' || d.estado === 'contingencia'
      ? (d.ultimo_error || d.mensaje_proveedor || '')
      : '';
    const puedeReintentar = d.estado === 'rechazado' || d.estado === 'contingencia';
    const puedeNota = d.tipo === 'factura' && d.estado === 'enviado';
    const pdf = d.archivo_pdf
      ? `<button class="btn btn-outline btn-sm" data-pdf="${escapar(d.id)}">PDF</button>`
      : '';
    const reintentar = puedeReintentar
      ? `<button class="btn btn-outline btn-sm" data-reintentar="${d.id}">Reintentar</button>` : '';
    return `<tr>
      <td class="cell-main" data-label="Documento">
        <div class="cell-name">${escapar(num)}</div>
        <div class="cell-mail">${TIPO_FISCAL[d.tipo] || escapar(d.tipo)}</div>
      </td>
      <td data-label="Control">${escapar(d.numero_control || '—')}</td>
      <td data-label="Fecha">${fmtFechaCorta(d.fecha_negocio)}</td>
      <td class="cell-main" data-label="Cliente">
        <div class="cell-name">${escapar((v.cliente && v.cliente.nombre) || '—')}</div>
        <div class="cell-mail">${escapar(v.numero_visible || '—')}</div>
      </td>
      <td data-label="Planta">${escapar((v.planta && v.planta.nombre) || '—')}</td>
      <td data-label="Bolívares">Bs. ${fmtNum(d.monto_ves, 2)}</td>
      <td data-label="Dólares">USD ${fmtNum(d.monto_usd, 2)}</td>
      <td data-label="Estado">
        <span class="badge ${ESTADO_FISCAL_CLASE[d.estado] || ''}">${ESTADO_FISCAL[d.estado] || escapar(d.estado)}</span>
        ${motivo ? `<div class="cell-mail">${escapar(motivo)}</div>` : ''}
        ${d.estado === 'pendiente' && d.proximo_intento ? `<div class="cell-mail">Reintenta ${fmtFecha(d.proximo_intento)}</div>` : ''}
      </td>
      <td data-label="">${pdf}${reintentar}</td>
    </tr>`;
  }).join('');

  cont.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr>
          <th>Documento</th><th>Control</th><th>Fecha</th><th>Cliente</th><th>Planta</th>
          <th>Bolívares</th><th>Dólares</th><th>Estado</th><th></th>
        </tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    <p class="hint" style="padding:12px 16px 16px">${lista.length} de ${todos.length} documentos.</p>`;

  cont.querySelectorAll('[data-pdf]').forEach(btn => {
    // El PDF y el XML quedan guardados en la base (base64). Se arma el archivo y se abre.
    btn.addEventListener('click', async () => {
      const { data, error } = await sb.from('documento_fiscal')
        .select('archivo_pdf').eq('id', btn.getAttribute('data-pdf')).maybeSingle();
      if (error || !data || !data.archivo_pdf) { toast('No se pudo abrir el PDF guardado.', 'err'); return; }
      const bin = atob(data.archivo_pdf);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener');
    });
  });
  cont.querySelectorAll('[data-reintentar]').forEach(btn => {
    btn.addEventListener('click', () => reintentarFiscal(btn.getAttribute('data-reintentar')));
  });
}

async function emitirNotaFiscal(ventaId, tipo, montoFactura) {
  const etiqueta = tipo === 'nota_credito' ? 'nota de crédito' : 'nota de débito';
  const esCredito = tipo === 'nota_credito';
  let monto = null;

  if (esCredito) {
    // Se dice claro qué va a pasar antes de confirmar.
    const texto = window.prompt(
      `Nota de crédito sobre una factura de USD ${fmtNum(montoFactura, 2)}.\n\n` +
      'Escribí el monto en dólares.\n' +
      'Si es el total: ANULA la venta y DEVUELVE el gas al tanque.\n' +
      'Si es menor: sólo ajusta el monto, la venta sigue viva y el gas no se toca.',
      fmtNum(montoFactura, 2));
    if (texto === null) return;
    monto = Number(String(texto).replace(/\./g, '').replace(',', '.'));
    if (!(monto > 0)) { toast('El monto tiene que ser mayor que cero.', 'err'); return; }
    const esTotal = Math.abs(monto - montoFactura) < 0.005;
    const sigue = window.confirm(esTotal
      ? `Nota por el TOTAL (USD ${fmtNum(monto, 2)}).\n\nEsta nota ANULA la venta y DEVUELVE el gas al tanque. ¿Seguimos?`
      : `Nota PARCIAL (USD ${fmtNum(monto, 2)} de ${fmtNum(montoFactura, 2)}).\n\nSólo ajusta el monto: la venta sigue viva y el gas no se toca. ¿Seguimos?`);
    if (!sigue) return;
  }

  const motivo = window.prompt(`Motivo de la ${etiqueta} (queda escrito en el documento):`);
  if (motivo === null) return;
  if (String(motivo).trim().length < 10) {
    toast('El motivo tiene que explicar la nota (mínimo 10 caracteres).', 'err');
    return;
  }
  const { error } = await sb.rpc('fn_fiscal_nota', {
    p_venta_id: ventaId, p_tipo: tipo, p_motivo: String(motivo).trim(),
    p_monto_usd: esCredito ? monto : null
  });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast(`La ${etiqueta} quedó en la cola con su número.`);
  if (estado.vista === 'fiscal') cargarFiscal(); else cargarVentas();
}

async function reintentarFiscal(id) {
  const { error } = await sb.rpc('fn_fiscal_reintentar', { p_documento_id: id });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('El documento volvió a la cola con el mismo número.');
  cargarFiscal();
}

/* ------------------------------------------------------- comprobante de venta */

/* Leyenda que exige el SENIAT para documentos expresados en bolívares con
   equivalente en dólares. Se transcribe tal cual la trae el comprobante de
   referencia del cliente. */
const LEYENDA_MONEDA =
  'Este documento se expresa en Bolívares con su equivalente en Dólares Americanos ' +
  'al tipo de cambio corriente del mercado a la fecha de su emisión, según lo establecido ' +
  'en el artículo 13 numeral 14 de la Providencia Administrativa SNAT/2011/00071 en ' +
  'concordancia con el artículo 128 de la Ley del Banco Central de Venezuela (BCV), ' +
  'artículo 25 de la Ley que establece el Impuesto al Valor Agregado (IVA) y 38 del ' +
  'Reglamento General de la Ley que establece el Impuesto al Valor Agregado (RLIVA).';

function montoBs(usd, tasa) {
  return 'Bs. ' + fmtNum(Number(usd || 0) * Number(tasa || 0), 2);
}
function bsNum(usd, tasa) {
  return fmtNum(Number(usd || 0) * Number(tasa || 0), 2);
}
function montoUsd(usd) {
  return 'USD ' + fmtNum(Number(usd || 0), 2);
}

async function abrirComprobante(ventaId) {
  const cuerpo = $('#comprobante-cuerpo');
  if (!cuerpo) return;
  cuerpo.innerHTML = '<div class="skel">Armando el comprobante…</div>';
  $('#dlg-comprobante').showModal();

  const { data: v, error } = await sb.from('venta')
    .select('id, numero_visible, fecha_negocio, fecha, tipo, condicion_pago, monto_usd, monto_ves, tasa_cambio, estado, retencion_pct, retencion_iva_usd, retencion_iva_ves, exento, exencion_condicion, exencion_base_legal, exencion_origen,' +
            'cliente:cliente_id(nombre, codigo, rif, cedula, direccion, correo, telefono, segmento:segmento_id(codigo, exento, condicion_exencion, base_legal_exencion)),' +
            'planta:planta_id(nombre, direccion, telefono, empresa:empresa_id(nombre, rif, direccion, telefono))')
    .eq('id', ventaId).single();

  if (error || !v) {
    cuerpo.innerHTML = '<div class="empty">No se pudo leer la venta.<br><small>' +
      escapar(error ? traducirError(error) : 'Sin datos') + '</small></div>';
    return;
  }

  const [{ data: lineas }, { data: fiscal }, { data: leyenda }, { data: retencion }] = await Promise.all([
    sb.from('venta_detalle')
      .select('linea, tipo, cantidad, litros, precio_unitario_usd, subtotal_usd, ph, ph_devuelto_en, calibre:calibre_id(nombre), envase:envase_id(codigo)')
      .eq('venta_id', ventaId).order('linea'),
    sb.from('documento_fiscal')
      .select('numero_documento, numero_control, estado, ambiente')
      .eq('venta_id', ventaId).eq('tipo', 'factura').maybeSingle(),
    // La leyenda y la autorización de la imprenta dependen de la fecha de emisión:
    // la base guarda la que rige para cada tramo y aquí se toma la que corresponde.
    sb.rpc('fn_leyenda_fiscal', { p_fecha: v.fecha_negocio || null }),
    sb.from('retencion_iva')
      .select('porcentaje, comprobante_numero, estado')
      .eq('venta_id', ventaId).eq('estado', 'activo').maybeSingle()
  ]);

  const leyendaVigente = (leyenda && leyenda[0]) || null;
  const leyendaMoneda = (leyendaVigente && leyendaVigente.leyenda_moneda) || LEYENDA_MONEDA;
  const autorizacionImprenta = leyendaVigente ? leyendaVigente.autorizacion_imprenta : '';

  const tasa = Number(v.tasa_cambio || 0);
  const seg = (v.cliente && v.cliente.segmento) || null;
  const comercial = !!seg && seg.codigo === 'comercial';
  // La venta guarda su propia clasificación de exento (se copia del segmento al
  // emitir). Se lee de la venta y sólo si viene vacía se cae al segmento.
  const exento = v.exento === true || (v.exento === null && !!seg && seg.exento === true);
  const condicionExencion = v.exencion_condicion || (seg && seg.condicion_exencion) || 'Cliente exento de IVA';
  const baseLegalExencion = v.exencion_base_legal || (seg && seg.base_legal_exencion) || '';
  const alicuota = comercial ? 0.16 : 0;

  // Una línea PH ya devuelta no va en el comprobante: su dinero se devolvió.
  const filas = (lineas || []).filter(l => !l.ph_devuelto_en).map(l => {
    const totalUsd = Number(l.subtotal_usd || 0);
    const baseUsd = alicuota ? totalUsd / (1 + alicuota) : totalUsd;
    const ivaUsd = totalUsd - baseUsd;
    const desc = l.tipo === 'recarga'
      ? 'Recarga ' + (l.calibre ? l.calibre.nombre : '') + (l.envase ? ' · envase ' + l.envase.codigo : '')
      : (l.tipo === 'granel' ? 'Granel ' + fmtNum(l.litros, 3) + ' L' : 'Cilindro nuevo');
    const unidades = Number(l.cantidad || 1);
    return { desc, cant: l.tipo === 'granel' ? fmtNum(l.litros, 3) + ' L' : String(unidades), baseUsd, ivaUsd, totalUsd };
  });

  const sum = (k) => filas.reduce((a, f) => a + f[k], 0);
  const totBase = sum('baseUsd'), totIva = sum('ivaUsd'), tot = sum('totalUsd');

  const empresa = (v.planta && v.planta.empresa) || {};
  const esFiscal = !!(fiscal && fiscal.numero_control && fiscal.estado !== 'anulado');
  const cabecera = esFiscal
    ? '<div class="comp-fiscal">DOCUMENTO EMITIDO SEGÚN INFORMACIÓN FISCAL REGISTRADA</div>'
    : '<div class="comp-interno">COMPROBANTE DE VENTA · DOCUMENTO NO VÁLIDO COMO FACTURA FISCAL</div>';

  const filaTot = (etiqueta, usd, clase) => `
    <tr class="${clase || ''}">
      <td colspan="4">${etiqueta}</td>
      <td class="num">${montoUsd(usd)}</td>
      <td colspan="2"></td>
      <td class="num">${montoBs(usd, tasa)}</td>
    </tr>`;

  cuerpo.innerHTML = `
    <div class="comp">
      ${cabecera}
      <div class="comp-head">
        <div class="comp-datos">
          <div class="comp-emisor">${escapar(empresa.nombre || 'Bolívar Gas')}</div>
          <div class="comp-linea">RIF: ${escapar(empresa.rif || 'pendiente')}</div>
          <div class="comp-linea comp-direccion"><strong>Domicilio fiscal:</strong> ${escapar(empresa.direccion || 'pendiente')}</div>
          <div class="comp-linea">${escapar(v.planta ? v.planta.nombre : '')}${v.planta && v.planta.direccion ? ' · ' + escapar(v.planta.direccion) : ''}</div>
          <div class="comp-linea">Tel: ${escapar(empresa.telefono || (v.planta ? v.planta.telefono : '') || 'pendiente')}</div>
        </div>
        <div class="comp-nums">
          <div><strong>N° de Documento:</strong> ${escapar(fiscal && fiscal.numero_documento ? fiscal.numero_documento : (v.numero_visible || '—'))}</div>
          <div><strong>N° de Control:</strong> ${escapar(esFiscal ? fiscal.numero_control : 'No fiscal')}</div>
          <div><strong>Fecha:</strong> ${fmtFechaCorta(v.fecha_negocio)}</div>
          <div><strong>Condición de pago:</strong> ${v.condicion_pago === 'credito' ? 'Crédito' : 'Contado'}</div>
        </div>
      </div>

      <div class="comp-receptor">
        <div><strong>Cliente:</strong> ${escapar(v.cliente ? v.cliente.nombre : '—')}</div>
        <div><strong>RIF/C.I.:</strong> ${escapar((v.cliente && (v.cliente.rif || v.cliente.cedula)) || '—')}</div>
        <div><strong>Dirección:</strong> ${escapar((v.cliente && v.cliente.direccion) || '—')}</div>
      </div>

      <table class="comp-tabla">
        <thead>
          <tr><th>Descripción</th><th class="num">Cant.</th><th class="num">Base USD</th><th class="num">IVA USD</th>
              <th class="num">Total USD</th><th class="num">Base Bs</th><th class="num">IVA Bs</th><th class="num">Total Bs</th></tr>
        </thead>
        <tbody>
          ${filas.map(f => `<tr>
            <td>${escapar(f.desc)}</td>
            <td class="num">${f.cant}</td>
            <td class="num">${montoUsd(f.baseUsd)}</td>
            <td class="num">${montoUsd(f.ivaUsd)}</td>
            <td class="num">${montoUsd(f.totalUsd)}</td>
            <td class="num">${montoBs(f.baseUsd, tasa)}</td>
            <td class="num">${montoBs(f.ivaUsd, tasa)}</td>
            <td class="num">${montoBs(f.totalUsd, tasa)}</td>
          </tr>`).join('')}
        </tbody>
        <tfoot>
          ${filaTot('Subtotal', totBase)}
          ${filaTot('Exento', exento ? tot : 0)}
          ${filaTot('Base imponible (G)', exento ? 0 : totBase)}
          ${filaTot('Alícuota IVA (' + (exento ? 'exento' : (comercial ? '16,00%' : '0,00%')) + ')', totIva)}
          ${filaTot('Total', tot, 'fuerte')}
          ${Number(v.retencion_iva_usd || 0) > 0
            ? filaTot('IVA retenido (' + fmtNum(v.retencion_pct, 2) + '%)' +
                      (retencion && retencion.comprobante_numero ? ' · comprobante N° ' + escapar(retencion.comprobante_numero) : ''), -Number(v.retencion_iva_usd || 0))
            : ''}
          ${filaTot(Number(v.retencion_iva_usd || 0) > 0 ? 'Neto a pagar' : 'Total a pagar',
                    tot - Number(v.retencion_iva_usd || 0), 'total')}
        </tfoot>
      </table>

      ${exento ? `<div class="comp-exento">
        <div><strong>Operación exenta de IVA.</strong> Condición del cliente: ${escapar(condicionExencion)}.</div>
        <div>Base legal: ${baseLegalExencion ? escapar(baseLegalExencion) : 'pendiente de configurar'}</div>
      </div>` : ''}
      <div class="comp-tasa">Tasa de Cambio B.C.V. a la fecha de emisión: Bs. ${fmtNum(tasa, 4)}</div>
      <p class="comp-leyenda">${escapar(leyendaMoneda)}</p>
      ${esFiscal && autorizacionImprenta ? `<div class="comp-autorizacion">${escapar(autorizacionImprenta)}</div>` : ''}
      <div class="comp-pie">${escapar(empresa.nombre || 'Bolívar Gas')} · RIF: ${escapar(empresa.rif || 'pendiente')} · ${escapar(empresa.direccion || '')}${empresa.direccion ? ' · ' : ''}${escapar(v.planta ? v.planta.nombre : '')}</div>
    </div>`;
}

function cerrarComprobante() {
  const d = $('#dlg-comprobante');
  if (d && d.open) d.close();
}

/* ------------------------------------------------------------------ cobros */

const METODO_PAGO = {
  efectivo: 'Efectivo',
  pago_movil: 'Pago móvil',
  transferencia: 'Transferencia',
  tarjeta: 'Tarjeta'
};

function pintarCobros() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Cobros</h1>
        <p>Lo que falta por cobrar y el registro de cada pago.</p>
      </div>
      <div class="spacer"></div>
      <button class="btn btn-primary" id="btn-pago-multiple">Pago de varias facturas</button>
    </div>
    ${avisoSinPerfil()}
    <div class="buscador">
      <input id="buscar-cobro" type="search" placeholder="Buscar por venta, cliente o estado…" aria-label="Buscar cobro">
    </div>
    <div class="card" id="lista-cobros"><div class="skel">Cargando ventas…</div></div>

    <div class="view-head" style="margin-top:26px">
      <div>
        <h2>Pagos registrados</h2>
        <p>Quién cobró, en qué punto y por cuánto. Los últimos 100 pagos del sistema.</p>
      </div>
    </div>
    <div class="card" style="padding:14px 16px;margin-bottom:14px">
      <div class="fila-doble">
        <div><label for="pagos-planta">Planta</label><select id="pagos-planta"><option value="">Todas</option></select></div>
        <div><label for="pagos-punto">Punto de cobro</label><select id="pagos-punto"><option value="">Todos</option></select></div>
      </div>
      <div style="margin-top:10px"><label for="pagos-recaudador">Recaudador</label><select id="pagos-recaudador"><option value="">Todos</option></select></div>
    </div>
    <div class="card" id="lista-pagos"><div class="skel">Cargando pagos…</div></div>`;

  $('#buscar-cobro').addEventListener('input', (e) => pintarTablaCobros(e.target.value));
  const btnMulti = $('#btn-pago-multiple');
  if (btnMulti) btnMulti.addEventListener('click', abrirPagoMultiple);
  engancharFiltrosPagos();
  cargarCobros();
  cargarPagos();
}

async function cargarCobros() {
  const cont = $('#lista-cobros');
  if (!cont) return;

  const { data, error } = await sb
    .from('venta')
    .select('id, numero_visible, fecha_negocio, tipo, condicion_pago, monto_usd, monto_ves, tasa_cambio, estado, retencion_pct, retencion_iva_usd, retencion_iva_ves, cliente:cliente_id(nombre, codigo), cuenta_por_cobrar(saldo_usd, retencion_usd, estado)')
    .eq('estado', 'emitida')
    .order('fecha_negocio', { ascending: false })
    .order('numero', { ascending: false })
    .limit(200);

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar las ventas.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  estado.cobros = data || [];
  const b = $('#buscar-cobro');
  pintarTablaCobros(b ? b.value : '');
}

async function cargarPagos() {
  const cont = $('#lista-pagos');
  if (!cont) return;

  // Los selectores se llenan una vez: plantas, puntos y recaudadores.
  const selP = $('#pagos-planta'), selPu = $('#pagos-punto'), selR = $('#pagos-recaudador');
  if (selP && selP.options.length === 1) {
    (estado.plantas || []).forEach(p => selP.insertAdjacentHTML('beforeend', `<option value="${p.id}">${escapar(p.nombre)}</option>`));
  }
  if (selPu && selPu.options.length === 1) {
    const { data: puntos } = await sb.from('punto_cobro').select('id, nombre, codigo').eq('activo', true).order('nombre');
    (puntos || []).forEach(p => selPu.insertAdjacentHTML('beforeend', `<option value="${p.id}">${escapar(p.nombre)} (${escapar(p.codigo)})</option>`));
  }
  if (selR && selR.options.length === 1) {
    const { data: gente } = await sb.from('usuario').select('id, nombre').order('nombre');
    (gente || []).forEach(u => selR.insertAdjacentHTML('beforeend', `<option value="${u.id}">${escapar(u.nombre)}</option>`));
  }

  const plantaId = selP ? selP.value : '';
  const puntoId = selPu ? selPu.value : '';
  const recId = selR ? selR.value : '';

  let q = sb.from('pago')
    .select('id, fecha_negocio, metodo, monto_ves, tasa_cambio, referencia, ' +
            'punto:punto_cobro_id(nombre, codigo), recaudador:cobrado_por(nombre), ' +
            'venta:venta_id(numero_visible), cliente:cliente_id(nombre)')
    .eq('estado', 'activo')
    .order('fecha_negocio', { ascending: false })
    .order('fecha', { ascending: false })
    .limit(100);
  if (plantaId) q = q.eq('planta_id', plantaId);
  if (puntoId) q = q.eq('punto_cobro_id', puntoId);
  if (recId) q = q.eq('cobrado_por', recId);

  cont.innerHTML = `<div class="skel" style="padding:16px">Cargando pagos…</div>`;
  const { data, error } = await q;
  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los pagos.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  const filas = data || [];
  if (!filas.length) {
    cont.innerHTML = `<div class="empty">No hay pagos con esos filtros.</div>`;
    return;
  }

  const totalVes = filas.reduce((a, p) => a + Number(p.monto_ves || 0), 0);
  const totalUsd = filas.reduce((a, p) => a + (Number(p.tasa_cambio) > 0 ? Number(p.monto_ves) / Number(p.tasa_cambio) : 0), 0);

  // Qué facturas cubrió cada pago: en un abono de varios, la venta del pago
  // viene vacía y el detalle está en las aplicaciones.
  const { data: aplicaciones } = await sb.from('aplicacion_pago')
    .select('pago_id, monto_usd, estado, cuenta:cuenta_id(venta:venta_id(numero_visible))')
    .in('pago_id', filas.map(p => p.id));
  const porPago = {};
  (aplicaciones || []).forEach(a => {
    if (a.estado !== 'activo') return;
    (porPago[a.pago_id] = porPago[a.pago_id] || []).push(a);
  });

  const facturasDe = (p) => {
    const aps = porPago[p.id] || [];
    if (!aps.length) return p.venta ? escapar(p.venta.numero_visible || '') : '—';
    return aps.map(a => {
      const num = a.cuenta && a.cuenta.venta ? a.cuenta.venta.numero_visible : '—';
      return `${escapar(num)} <small>($ ${fmtNum(a.monto_usd, 2)})</small>`;
    }).join('<br>');
  };

  cont.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Fecha</th><th>Facturas</th><th>Cliente</th><th>Punto de cobro</th><th>Recaudador</th><th>Forma</th><th>Monto Bs</th><th>Monto $</th><th></th></tr></thead>
        <tbody>${filas.map(p => `<tr>
          <td data-label="Fecha">${fmtFechaCorta(p.fecha_negocio)}</td>
          <td data-label="Facturas">${facturasDe(p)}</td>
          <td data-label="Cliente">${escapar(p.cliente ? p.cliente.nombre : '—')}</td>
          <td data-label="Punto de cobro">${p.punto ? escapar(p.punto.nombre) + ' (' + escapar(p.punto.codigo) + ')' : '<span class="badge neutral">Sin punto</span>'}</td>
          <td data-label="Recaudador">${escapar(p.recaudador ? p.recaudador.nombre : '—')}</td>
          <td data-label="Forma">${escapar(METODO_PAGO[p.metodo] || p.metodo || '—')}</td>
          <td data-label="Monto Bs">Bs ${fmtNum(p.monto_ves, 2)}</td>
          <td data-label="Monto $">$ ${fmtNum(Number(p.tasa_cambio) > 0 ? Number(p.monto_ves) / Number(p.tasa_cambio) : 0, 2)}</td>
          <td>${estado.esAdmin ? `<button class="btn btn-sm btn-danger" data-anular-pago="${p.id}" data-monto="${p.monto_ves}">Anular</button>` : ''}</td>
        </tr>`).join('')}</tbody>
      </table>
    </div>
    <p class="hint" style="padding:12px 16px 16px">${filas.length} pago(s) listados, de todas las fechas · Bs ${fmtNum(totalVes, 2)} · $ ${fmtNum(totalUsd, 2)}. El reporte "Cobros por punto y recaudador" suma sólo el rango de fechas que elijas.</p>`;

  cont.querySelectorAll('button[data-anular-pago]').forEach(b =>
    b.addEventListener('click', () => anularPago(b.dataset.anularPago, b.dataset.monto)));
}

/* Anular un pago devuelve el saldo a las facturas que cubría y lo saca de la caja. */
async function anularPago(pagoId, montoVes) {
  const motivo = window.prompt('Motivo de la anulación del pago de Bs ' + fmtNum(montoVes, 2) + ' (mínimo 5 caracteres):', '');
  if (motivo === null) return;
  if (motivo.trim().length < 5) { toast('La anulación necesita un motivo.', 'err'); return; }
  const { error } = await sb.rpc('fn_anular_pago', { p_pago_id: pagoId, p_motivo: motivo.trim() });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Pago anulado. Las facturas volvieron a quedar con su saldo.');
  cargarPagos();
  cargarCobros();
}

function engancharFiltrosPagos() {
  ['#pagos-planta', '#pagos-punto', '#pagos-recaudador'].forEach(id => {
    const el = $(id);
    if (el) el.addEventListener('change', cargarPagos);
  });
}

function saldoDeVenta(v) {
  const cxc = v.cuenta_por_cobrar;
  if (!cxc) return null;              // venta de contado: no tiene cuenta
  return Number(cxc.saldo_usd);
}

function pintarTablaCobros(filtro) {
  const cont = $('#lista-cobros');
  if (!cont) return;

  const q = String(filtro || '').trim().toLowerCase();
  const lista = (estado.cobros || []).filter(v => {
    if (!q) return true;
    const saldo = saldoDeVenta(v);
    const est = v.condicion_pago === 'credito'
      ? (saldo > 0 ? 'Por cobrar' : 'Pagada')
      : 'Contado';
    return [v.numero_visible, v.cliente && v.cliente.nombre, v.cliente && v.cliente.codigo, est]
      .some(x => x && String(x).toLowerCase().includes(q));
  });

  if (!estado.cobros || !estado.cobros.length) {
    cont.innerHTML = `<div class="empty">Todavía no hay ventas por cobrar.<br><small>Las ventas se crean al facturar un pedido.</small></div>`;
    return;
  }
  if (!lista.length) {
    cont.innerHTML = `<div class="empty">Ninguna venta coincide con “${escapar(filtro)}”.</div>`;
    return;
  }

  const filas = lista.map(v => {
    const saldo = saldoDeVenta(v);
    const esCredito = v.condicion_pago === 'credito';
    const estadoTxt = esCredito ? (saldo > 0 ? 'Por cobrar' : 'Pagada') : 'Contado';
    const clase = esCredito ? (saldo > 0 ? 'solo' : '') : 'neutral';
    const monto = esCredito && saldo !== null
      ? `$ ${fmtNum(v.monto_usd, 2)} <span class="cell-mail">saldo $ ${fmtNum(saldo, 2)}</span>${retencionDeVenta(v)}`
      : `$ ${fmtNum(v.monto_usd, 2)}${retencionDeVenta(v)}`;
    return `<tr>
      <td class="cell-main" data-label="Venta">
        <div class="cell-name">${escapar(v.numero_visible || '—')}</div>
        <div class="cell-mail">${escapar(v.cliente ? v.cliente.nombre : '—')}</div>
      </td>
      <td data-label="Fecha">${fmtFechaCorta(v.fecha_negocio)}</td>
      <td data-label="Monto">${monto}</td>
      <td data-label="Estado"><span class="badge ${clase}">${estadoTxt}</span></td>
      <td class="cell-actions" data-label="Acciones"><div class="acciones">
        ${(esCredito && saldo !== null && saldo > 0)
          ? `<button class="btn btn-sm btn-primary" data-cobrar="${v.id}">Registrar pago</button>`
          : ''}
      </div></td>
    </tr>`;
  }).join('');

  cont.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Venta</th><th>Fecha</th><th>Monto</th><th>Estado</th><th class="th-acciones">Acciones</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    <p class="hint" style="padding:12px 16px 16px">${lista.length} de ${estado.cobros.length} ventas.</p>`;

  cont.querySelectorAll('button[data-cobrar]').forEach(b =>
    b.addEventListener('click', () => abrirModalPago(b.dataset.cobrar)));
}

async function abrirModalPago(ventaId) {
  const v = (estado.cobros || []).find(x => x.id === ventaId);
  if (!v) return;

  estado.ventaPago = v;
  $('#pago-error').hidden = true;
  $('#pago-referencia').value = '';
  $('#pago-banco').value = '';
  $('#pago-titulo').textContent = 'Registrar pago · ' + (v.numero_visible || '');
  $('#pago-detalle').textContent = (v.cliente ? v.cliente.nombre : '') +
    ' · total $ ' + fmtNum(v.monto_usd, 2) +
    (v.condicion_pago === 'credito' && saldoDeVenta(v) !== null ? ' · saldo $ ' + fmtNum(saldoDeVenta(v), 2) : '');

  const { data: tasa } = await sb.rpc('fn_tasa', { p_fecha: hoyISO() });
  const tasaNum = tasa ? Number(tasa) : null;
  $('#pago-tasa').value = tasaNum ? tasaNum : '';
  $('#pago-metodo').value = 'efectivo';
  $('#pago-origen').value = 'caja';

  const saldo = saldoDeVenta(v);
  const baseUsd = v.condicion_pago === 'credito' && saldo !== null ? saldo : Number(v.monto_usd);
  $('#pago-monto').value = tasaNum ? (Math.round(baseUsd * tasaNum * 100) / 100).toFixed(2) : '';

  $('#dlg-pago').showModal();
}

async function guardarPago() {
  const err = $('#pago-error');
  mostrarError(err, '');
  const v = estado.ventaPago;
  if (!v) return mostrarError(err, 'No hay venta seleccionada.');

  const monto = parseFloat($('#pago-monto').value || '0');
  const tasa = parseFloat($('#pago-tasa').value || '0');
  if (!(monto > 0)) return mostrarError(err, 'El monto en bolívares debe ser mayor que cero.');
  if (!(tasa > 0)) return mostrarError(err, 'La tasa debe ser mayor que cero.');

  const btn = $('#pago-guardar');
  btn.disabled = true;
  btn.textContent = 'Registrando…';

  const { error } = await sb.rpc('fn_registrar_pago', {
    p_venta_id: v.id,
    p_metodo: $('#pago-metodo').value,
    p_monto_ves: monto,
    p_tasa: tasa,
    p_referencia: $('#pago-referencia').value.trim() || null,
    p_banco: $('#pago-banco').value.trim() || null,
    p_origen: $('#pago-origen').value
  });

  btn.disabled = false;
  btn.textContent = 'Registrar pago';

  if (error) return mostrarError(err, traducirError(error));

  $('#dlg-pago').close();
  toast('Pago registrado.');
  cargarCobros();
}

/* ------------------------------- pago de varias facturas (abono del cliente) */

async function abrirPagoMultiple() {
  const dlg = $('#dlg-pago-multiple');
  if (!dlg) return;
  $('#pm-error').hidden = true;
  $('#pm-monto').value = '0';
  $('#pm-referencia').value = '';
  $('#pm-banco').value = '';
  $('#pm-metodo').value = 'transferencia';

  const { data: tasa } = await sb.rpc('fn_tasa', { p_fecha: hoyISO() });
  $('#pm-tasa').value = tasa ? Number(tasa) : '';

  const { data: cuentas } = await sb.from('cuenta_por_cobrar')
    .select('cliente_id, saldo_usd, cliente:cliente_id(nombre, codigo)')
    .in('estado', ['pendiente', 'parcial']);

  const mapa = {};
  (cuentas || []).forEach(c => {
    if (!c.cliente) return;
    if (!mapa[c.cliente_id]) mapa[c.cliente_id] = { id: c.cliente_id, nombre: c.cliente.nombre, codigo: c.cliente.codigo, saldo: 0, facturas: 0 };
    mapa[c.cliente_id].saldo += Number(c.saldo_usd || 0);
    mapa[c.cliente_id].facturas += 1;
  });
  estado.pmClientes = Object.values(mapa)
    .filter(c => c.saldo > 0.009)
    .sort((a, b) => a.nombre.localeCompare(b.nombre));

  $('#pm-cliente').innerHTML = estado.pmClientes.length
    ? estado.pmClientes.map(c => `<option value="${c.id}">${escapar(c.nombre)} · ${c.facturas} factura(s) · $ ${fmtNum(c.saldo, 2)}</option>`).join('')
    : '<option value="">Sin facturas a crédito abiertas</option>';

  $('#pm-cliente').onchange = () => cargarFacturasPagoMultiple();
  $('#pm-repartir').onclick = () => repartirPagoMultiple(true);
  $('#pm-monto').oninput = () => repartirPagoMultiple(true);
  $('#pm-tasa').oninput = () => repartirPagoMultiple(true);
  $('#pm-cancelar').onclick = () => dlg.close();
  $('#pm-guardar').onclick = guardarPagoMultiple;

  await cargarFacturasPagoMultiple();
  dlg.showModal();
}

async function cargarFacturasPagoMultiple() {
  const clienteId = $('#pm-cliente').value;
  const cont = $('#pm-facturas');
  if (!cont) return;
  if (!clienteId) { cont.innerHTML = ''; estado.pmFacturas = []; return; }

  const { data } = await sb.from('cuenta_por_cobrar')
    .select('id, planta_id, saldo_usd, fecha_emision, fecha_vencimiento, venta:venta_id(numero_visible, monto_usd)')
    .eq('cliente_id', clienteId)
    .in('estado', ['pendiente', 'parcial'])
    .order('fecha_emision', { ascending: true });

  estado.pmFacturas = (data || []).filter(f => Number(f.saldo_usd) > 0);
  cont.innerHTML = estado.pmFacturas.map((f, i) => `<tr>
      <td data-label="Factura">${escapar(f.venta ? f.venta.numero_visible : '—')}</td>
      <td data-label="Fecha">${fmtFechaCorta(f.fecha_emision)}</td>
      <td data-label="Saldo">$ ${fmtNum(f.saldo_usd, 2)}</td>
      <td data-label="Aplicar"><input class="pm-aplicar" data-idx="${i}" type="number" min="0" step="0.01" value="0" style="max-width:130px"></td>
    </tr>`).join('');
  cont.querySelectorAll('.pm-aplicar').forEach(inp =>
    inp.addEventListener('input', () => repartirPagoMultiple(false)));
  repartirPagoMultiple(true);
}

function repartirPagoMultiple(automatico) {
  const montoBs = parseFloat($('#pm-monto').value || '0');
  const tasa = parseFloat($('#pm-tasa').value || '0');
  const totalUsd = tasa > 0 ? Math.round((montoBs / tasa) * 100) / 100 : 0;
  const inputs = [...document.querySelectorAll('.pm-aplicar')];

  if (automatico) {
    let resto = totalUsd;
    inputs.forEach((inp, i) => {
      const saldo = Number(estado.pmFacturas[i].saldo_usd || 0);
      const m = Math.max(0, Math.min(saldo, resto));
      inp.value = (Math.round(m * 100) / 100).toFixed(2);
      resto = Math.round((resto - m) * 100) / 100;
    });
  }

  const suma = inputs.reduce((a, inp) => a + (parseFloat(inp.value || '0') || 0), 0);
  const totalTxt = $('#pm-total');
  if (totalTxt) {
    totalTxt.textContent = 'Pago: Bs ' + fmtNum(montoBs, 2) + ' = $ ' + fmtNum(totalUsd, 2) +
      ' a la tasa ' + fmtNum(tasa, 4) + '. Repartido: $ ' + fmtNum(suma, 2) +
      (Math.abs(suma - totalUsd) > 0.01 ? ' (no cuadra con el monto)' : '');
  }
}

async function guardarPagoMultiple() {
  const err = $('#pm-error');
  mostrarError(err, '');
  const clienteId = $('#pm-cliente').value;
  if (!clienteId) return mostrarError(err, 'Elige el cliente.');
  const monto = parseFloat($('#pm-monto').value || '0');
  const tasa = parseFloat($('#pm-tasa').value || '0');
  if (!(monto > 0)) return mostrarError(err, 'El monto en bolívares debe ser mayor que cero.');
  if (!(tasa > 0)) return mostrarError(err, 'La tasa debe ser mayor que cero.');

  const aplicaciones = [];
  document.querySelectorAll('.pm-aplicar').forEach((inp, i) => {
    const m = parseFloat(inp.value || '0');
    if (m > 0 && estado.pmFacturas[i]) aplicaciones.push({ cuenta_id: estado.pmFacturas[i].id, monto_usd: m });
  });
  if (!aplicaciones.length) return mostrarError(err, 'Reparte el pago entre las facturas.');

  const plantaId = estado.pmFacturas[0].planta_id;
  const btn = $('#pm-guardar');
  btn.disabled = true;
  btn.textContent = 'Registrando…';

  const { error } = await sb.rpc('fn_registrar_pago_multiple', {
    p_cliente_id: clienteId,
    p_planta_id: plantaId,
    p_metodo: $('#pm-metodo').value,
    p_monto_ves: monto,
    p_aplicaciones: aplicaciones,
    p_tasa: tasa,
    p_referencia: $('#pm-referencia').value.trim() || null,
    p_banco: $('#pm-banco').value.trim() || null,
    p_origen: 'caja'
  });

  btn.disabled = false;
  btn.textContent = 'Registrar pago';
  if (error) return mostrarError(err, traducirError(error));

  $('#dlg-pago-multiple').close();
  toast('Pago registrado y repartido en ' + aplicaciones.length + ' factura(s).');
  cargarCobros();
}

/* --------------------------------------------------------------------- caja */

function pintarCaja() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Caja</h1>
        <p>Apertura, cierre del día por planta y cierre general.</p>
      </div>
      <div class="spacer"></div>
      <div class="caja-fecha">
        <label for="caja-fecha">Día</label>
        <input id="caja-fecha" type="date" value="${hoyISO()}">
      </div>
    </div>
    ${avisoSinPerfil()}
    <div id="caja-plantas" class="grid-tanques"><div class="skel">Cargando caja…</div></div>
    <div class="card" id="caja-general" style="margin-top:16px"></div>
    <div class="card" id="caja-devoluciones" style="margin-top:16px">
      <div class="skel" style="padding:16px">Cargando devoluciones…</div>
    </div>`;

  $('#caja-fecha').addEventListener('change', () => { cargarCaja(); cargarDevolucionesDia(); });
  cargarCaja();
  cargarDevolucionesDia();
}

/* Devoluciones del día: las de efectivo restan del esperado de la caja, así que
   se ven acá y se pueden anular con su motivo. */
async function cargarDevolucionesDia() {
  const cont = $('#caja-devoluciones');
  if (!cont) return;
  const fecha = ($('#caja-fecha') && $('#caja-fecha').value) || hoyISO();
  const { data, error } = await sb.from('devolucion')
    .select('id, monto_ves, monto_usd, metodo, motivo, estado, fecha, punto:punto_cobro_id(nombre, codigo), venta:venta_id(numero_visible, cliente:cliente_id(nombre))')
    .eq('fecha_negocio', fecha)
    .order('fecha', { ascending: false });

  if (error) {
    cont.innerHTML = `<div class="empty" style="padding:16px">No se pudieron cargar las devoluciones.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  const filas = data || [];
  const efectivo = filas.filter(d => d.estado === 'activo' && d.metodo === 'efectivo')
    .reduce((a, d) => a + Number(d.monto_ves || 0), 0);

  cont.innerHTML = `
    <div style="padding:16px 18px">
      <h2 style="margin:0 0 4px">Devoluciones del día</h2>
      <p class="hint" style="margin:0 0 12px">Las de efectivo restan del esperado de la caja: Bs ${fmtNum(efectivo, 2)}. Las de banco no tocan la caja.</p>
      ${filas.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Factura</th><th>Cliente</th><th>Motivo</th><th>Forma</th><th>Monto Bs</th><th>Estado</th><th></th></tr></thead>
        <tbody>${filas.map(d => `<tr>
          <td data-label="Factura">${escapar(d.venta ? d.venta.numero_visible : '—')}</td>
          <td data-label="Cliente">${escapar(d.venta && d.venta.cliente ? d.venta.cliente.nombre : '—')}</td>
          <td data-label="Motivo">${escapar(d.motivo || '—')}</td>
          <td data-label="Forma">${d.metodo === 'efectivo' ? 'Efectivo' : 'Banco'}</td>
          <td data-label="Monto">Bs ${fmtNum(d.monto_ves, 2)}</td>
          <td data-label="Estado"><span class="badge ${d.estado === 'activo' ? '' : 'off'}">${d.estado === 'activo' ? 'Activa' : 'Anulada'}</span></td>
          <td>${d.estado === 'activo' && estado.esAdmin ? `<button class="btn btn-sm btn-danger" data-anular-devolucion="${d.id}" data-monto="${d.monto_ves}">Anular</button>` : ''}</td>
        </tr>`).join('')}</tbody>
      </table></div>` : '<div class="empty">No hay devoluciones ese día.</div>'}
    </div>`;

  cont.querySelectorAll('button[data-anular-devolucion]').forEach(b =>
    b.addEventListener('click', () => anularDevolucion(b.dataset.anularDevolucion, b.dataset.monto)));
}

async function anularDevolucion(id, montoVes) {
  const motivo = window.prompt('Motivo de la anulación de la devolución de Bs ' + fmtNum(montoVes, 2) + ' (mínimo 5 caracteres):', '');
  if (motivo === null) return;
  if (motivo.trim().length < 5) { toast('La anulación necesita un motivo.', 'err'); return; }
  const { error } = await sb.rpc('fn_anular_devolucion', { p_devolucion_id: id, p_motivo: motivo.trim() });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Devolución anulada: deja de restar en la caja.');
  cargarDevolucionesDia();
  cargarCaja();
}

async function cargarCaja() {
  const cont = $('#caja-plantas');
  if (!cont) return;
  const fecha = $('#caja-fecha').value || hoyISO();

  const [{ data: aperturas }, { data: cierres }, { data: ventasDia }, { data: general }, { data: salidasDia }] = await Promise.all([
    sb.from('caja_apertura').select('id, planta_id, punto_cobro_id, monto_inicial_ves, abierta_en, punto:punto_cobro_id(nombre, codigo)').eq('fecha', fecha),
    sb.from('cierre_planta').select('id, planta_id, punto_cobro_id, estado, diferencia_ves, total_efectivo_esperado_ves, total_efectivo_contado_ves, total_ventas_usd, total_ventas_ves, justificacion, nivel_teorico_litros, lectura_fisica_litros, diferencia_litros, justificacion_tanque').eq('fecha', fecha),
    sb.from('venta').select('planta_id, monto_usd, monto_ves, condicion_pago, retencion_iva_ves').eq('fecha_negocio', fecha).eq('estado', 'emitida'),
    sb.from('cierre_general').select('id, fecha, punto_cobro_id, estado, diferencia_ves, total_ventas_usd, total_ventas_ves').eq('fecha', fecha),
    sb.from('v_salidas_sin_factura').select('planta_id, litros, cilindros, motivo_nombre, estado').eq('fecha_negocio', fecha)
  ]);

  estado.caja = {
    fecha,
    aperturas: aperturas || [],
    cierres: cierres || [],
    ventas: ventasDia || [],
    salidas: salidasDia || [],
    generales: general || [],
    // El cierre general de la empresa es el que no tiene punto.
    general: (general || []).find(x => !x.punto_cobro_id) || null
  };

  const filas = (estado.plantas || []).map(p => {
    const aps = estado.caja.aperturas.filter(a => a.planta_id === p.id);
    const ap = aps[0] || null;
    const apInicial = aps.reduce((a, x) => a + Number(x.monto_inicial_ves || 0), 0);
    // La tarjeta es de la planta: el cierre de un punto se muestra aparte, no acá.
    const ci = estado.caja.cierres.find(c => c.planta_id === p.id && !c.punto_cobro_id);
    const ventasP = estado.caja.ventas.filter(v => v.planta_id === p.id);
    const totalUsd = ventasP.reduce((s, v) => s + Number(v.monto_usd || 0), 0);
    const contadoVes = ventasP.filter(v => v.condicion_pago === 'contado')
      .reduce((s, v) => s + Number(v.monto_ves || 0), 0);
    const retenidoVes = ventasP.reduce((s, v) => s + Number(v.retencion_iva_ves || 0), 0);
    // Solo las autorizadas: son las que ya salieron del tanque. Una pendiente
    // todavia no movio gas, asi que no explica nada del nivel del dia.
    const salidasP = (estado.caja.salidas || []).filter(x => x.planta_id === p.id && x.estado === 'autorizada');
    const salidasPend = (estado.caja.salidas || []).filter(x => x.planta_id === p.id && x.estado === 'pendiente').length;
    const salidasLitros = salidasP.reduce((s, x) => s + Number(x.litros || 0), 0);
    const salidasCil = salidasP.reduce((s, x) => s + Number(x.cilindros || 0), 0);
    const salidasMotivos = Array.from(new Set(salidasP.map(x => x.motivo_nombre))).join(', ');

    let estadoTxt = 'Sin abrir';
    let clase = 'neutral';
    if (ap && !ci) { estadoTxt = 'Abierta'; clase = 'solo'; }
    if (ci) {
      // Un cierre reabierto sin diferencia no es un cierre con diferencia:
      // el día está abierto y se puede volver a cerrar.
      const dif = Number(ci.diferencia_ves || 0);
      if (ci.estado === 'cerrado') { estadoTxt = 'Cerrada'; clase = ''; }
      else if (dif === 0) { estadoTxt = 'Abierta'; clase = 'solo'; }
      else { estadoTxt = 'Cerrada con diferencia'; clase = 'off'; }
    }

    const acciones = [];
    if (!ap) acciones.push(`<button class="btn btn-sm btn-outline" data-abrir="${p.id}">Abrir caja</button>`);
    if (ap && (!ci || ci.estado !== 'cerrado')) {
      acciones.push(`<button class="btn btn-sm btn-primary" data-cerrar="${p.id}">Cerrar el día</button>`);
    }
    if (ci && ci.estado === 'cerrado' && estado.esAdmin) {
      acciones.push(`<button class="btn btn-sm btn-outline" data-reabrir="${ci.id}">Reabrir cierre</button>`);
    }

    return `<div class="card tanque-card">
      <div class="tanque-top">
        <div>
          <div class="tanque-planta">${escapar(p.nombre)}</div>
          <div class="tanque-codigo">${escapar(p.codigo)}</div>
        </div>
        <span class="badge ${clase}">${estadoTxt}</span>
      </div>
      <div class="tanque-nivel">$ ${fmtNum(totalUsd, 2)}</div>
      <div class="tanque-sub">${ventasP.length} venta(s) del día</div>
      <div class="tanque-sub">Contado: Bs ${fmtNum(contadoVes, 2)}</div>
      ${retenidoVes > 0 ? `<div class="tanque-sub">IVA retenido por clientes: Bs ${fmtNum(retenidoVes, 2)} (no entra a caja)</div>` : ''}
      ${salidasLitros > 0 ? `<div class="tanque-sub">Salidas sin factura: ${fmtNum(salidasLitros, 3)} L${salidasCil > 0 ? ` · ${fmtNum(salidasCil, 0)} cilindro(s)` : ''} (${escapar(salidasMotivos)})</div>` : ''}
      ${salidasPend > 0 ? `<div class="tanque-sub" style="font-weight:600">${salidasPend} salida(s) pendiente(s) de autorizar (no cuentan todavía)</div>` : ''}
      <div class="tanque-sub">Apertura: Bs ${fmtNum(apInicial, 2)}</div>
      ${ci ? `<div class="tanque-sub">Esperado Bs ${fmtNum(ci.total_efectivo_esperado_ves, 2)} · contado Bs ${fmtNum(ci.total_efectivo_contado_ves, 2)}</div>
              <div class="tanque-sub">Diferencia Bs ${fmtNum(ci.diferencia_ves, 2)}</div>
              <div class="tanque-sub">De dónde sale el esperado: apertura Bs ${fmtNum(ap ? ap.monto_inicial_ves : 0, 2)} + efectivo de caja Bs ${fmtNum(ci.total_efectivo_caja_ves, 2)} + rendiciones Bs ${fmtNum(ci.total_rendido_ves, 2)} = Bs ${fmtNum(ci.total_efectivo_esperado_ves, 2)}</div>
              <div class="tanque-sub">Efectivo de caja = los ${ventasP.length ? '' : ''}pagos en efectivo del día registrados en esta planta.</div>
              ${ci.lectura_fisica_litros !== null && ci.lectura_fisica_litros !== undefined
                ? `<div class="tanque-sub">Tanque: teórico ${fmtNum(ci.nivel_teorico_litros, 3)} L · físico ${fmtNum(ci.lectura_fisica_litros, 3)} L · diferencia ${fmtNum(ci.diferencia_litros, 3)} L${Number(ci.diferencia_litros) < 0 ? ' (faltante)' : Number(ci.diferencia_litros) > 0 ? ' (sobrante)' : ''}</div>`
                : `<div class="tanque-sub">Tanque: falta la lectura física del cierre.</div>`}` : ''}
      <div class="acciones" style="margin-top:10px">${acciones.join('')}</div>
      ${bloquePuntos(p, aps)}
    </div>`;
  }).join('');

  cont.innerHTML = filas || '<div class="empty">No hay plantas activas.</div>';

  cont.querySelectorAll('button[data-abrir]').forEach(b =>
    b.addEventListener('click', () => abrirCaja(b.dataset.abrir)));
  cont.querySelectorAll('button[data-cerrar]').forEach(b =>
    b.addEventListener('click', () => cerrarPlanta(b.dataset.cerrar)));
  cont.querySelectorAll('button[data-reabrir]').forEach(b =>
    b.addEventListener('click', () => reabrirCierre(b.dataset.reabrir)));
  cont.querySelectorAll('button[data-cerrar-punto]').forEach(b =>
    b.addEventListener('click', () => cerrarPunto(b.dataset.cerrarPunto, b.dataset.punto)));

  const gen = $('#caja-general');
  const g = estado.caja.general;
  gen.innerHTML = `
    <div class="kardex-head">
      <div>
        <h2>Cierre general del día</h2>
        <p>${g ? (g.estado === 'cerrado' ? 'Cerrado' : 'Abierto') : 'Sin cerrar'}${g ? ` · ventas $ ${fmtNum(g.total_ventas_usd, 2)} · diferencia Bs ${fmtNum(g.diferencia_ves, 2)}` : ''}</p>
      </div>
      <button class="btn btn-outline" id="btn-dev-txt">Devoluciones al banco (TXT)</button>
      ${estado.esAdmin && g && g.estado === 'cerrado' ? `<button class="btn btn-outline" id="btn-reabrir-general">Reabrir cierre general</button>` : ''}
      ${estado.esAdmin && (!g || g.estado !== 'cerrado') ? `<button class="btn btn-primary" id="btn-cerrar-general">Cerrar el día</button>` : ''}
    </div>
    <p class="hint" style="padding:0 16px 16px">Sólo se puede cerrar cuando las cuatro plantas están cerradas.</p>
    ${bloqueGeneralPorPunto()}`;

  if (estado.esAdmin && $('#btn-cerrar-general')) {
    $('#btn-cerrar-general').addEventListener('click', cerrarGeneral);
  }
  const bdev = $('#btn-dev-txt');
  if (bdev) bdev.addEventListener('click', descargarDevolucionesTxt);
  if (estado.esAdmin && $('#btn-reabrir-general')) {
    $('#btn-reabrir-general').addEventListener('click', () => reabrirCierreGeneral(g.id));
  }
  gen.querySelectorAll('button[data-cerrar-general-punto]').forEach(b =>
    b.addEventListener('click', () => cerrarGeneralPunto(b.dataset.cerrarGeneralPunto, b.dataset.nombre || '')));
}

/* Cierre general por punto de cobro: sirve para la empresa que cierra oficina
   por oficina. Sólo pide las plantas que abrieron ese punto ese día. */
function bloqueGeneralPorPunto() {
  const ap = (estado.caja.aperturas || []).filter(a => a.punto_cobro_id);
  if (!ap.length) return '';
  const porPunto = new Map();
  ap.forEach(a => {
    if (!porPunto.has(a.punto_cobro_id)) porPunto.set(a.punto_cobro_id, { nombre: a.punto ? a.punto.nombre + ' (' + a.punto.codigo + ')' : 'Punto', plantas: [] });
    porPunto.get(a.punto_cobro_id).plantas.push(a.planta_id);
  });
  const filas = Array.from(porPunto.entries()).map(([id, info]) => {
    const cerradas = info.plantas.filter(pid =>
      (estado.caja.cierres || []).some(c => c.planta_id === pid && c.punto_cobro_id === id && c.estado === 'cerrado')).length;
    const total = info.plantas.length;
    const genPunto = (estado.caja.generales || []).find(x => x.punto_cobro_id === id);
    const genEmpresa = (estado.caja.generales || []).find(x => !x.punto_cobro_id);
    // El día del punto queda cerrado por su propio cierre general o porque ya se
    // cerró el día de la empresa entera: en los dos casos no hay nada más que hacer.
    const cerrado = (genPunto && genPunto.estado === 'cerrado') || (genEmpresa && genEmpresa.estado === 'cerrado');
    const fuente = (genPunto && genPunto.estado === 'cerrado') ? genPunto : (genEmpresa && genEmpresa.estado === 'cerrado' ? genEmpresa : null);
    return `<div class="tanque-sub" style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:6px">
      <span>${escapar(info.nombre)} · ${cerradas} de ${total} planta(s) cerrada(s)${cerrado ? ' · día cerrado' + (fuente === genEmpresa ? ' (cierre general de la empresa)' : '') + ', ventas $ ' + fmtNum(fuente.total_ventas_usd, 2) : ''}</span>
      ${cerrado ? '' : `<button class="btn btn-sm ${cerradas === total ? 'btn-primary' : 'btn-outline'}" data-cerrar-general-punto="${id}" data-nombre="${escapar(info.nombre)}"${cerradas === total ? '' : ' disabled'}>Cerrar día del punto</button>`}
    </div>`;
  }).join('');
  return `<div style="padding:0 16px 16px">
    <div class="tanque-sub" style="font-weight:600">Cierre por punto de cobro</div>
    ${filas}
    <p class="hint" style="margin-top:6px">Cada punto se cierra cuando están cerradas todas las plantas que lo abrieron ese día. El cierre de la empresa de arriba sigue pidiendo las cuatro plantas.</p>
  </div>`;
}

async function cerrarGeneralPunto(puntoId, nombre) {
  if (!window.confirm('¿Cerrar el día del punto ' + nombre + '? Se bloquea si falta una planta que abrió ese punto.')) return;
  const { error } = await sb.rpc('fn_cerrar_general', { p_fecha: estado.caja.fecha, p_punto_cobro_id: puntoId });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Día cerrado para ' + nombre + '.');
  cargarCaja();
}


/* Reabrir un cierre: sólo el administrador general, con motivo, y queda en el historial. */
async function reabrirCierre(cierreId) {
  const motivo = window.prompt('Motivo para reabrir el cierre (queda registrado):');
  if (motivo === null) return;
  if (motivo.trim().length < 10) { toast('El motivo tiene que explicar por qué se reabre.', 'err'); return; }
  const { error } = await sb.rpc('fn_reabrir_cierre_planta', { p_cierre_id: cierreId, p_motivo: motivo.trim() });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Cierre reabierto. Volvé a cerrar el día cuando esté todo.');
  cargarCaja();
}

async function reabrirCierreGeneral(cierreId) {
  const motivo = window.prompt('Motivo para reabrir el cierre general (queda registrado):');
  if (motivo === null) return;
  if (motivo.trim().length < 10) { toast('El motivo tiene que explicar por qué se reabre.', 'err'); return; }
  const { error } = await sb.rpc('fn_reabrir_cierre_general', { p_cierre_id: cierreId, p_motivo: motivo.trim() });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Cierre general reabierto.');
  cargarCaja();
}

async function abrirCaja(plantaId) {
  // Cada oficina abre su propia caja: se elige el punto de cobro.
  const { data: puntos } = await sb.rpc('fn_puntos_de_usuario', { p_planta_id: plantaId });
  const lista = puntos || [];
  // Una planta sin puntos de cobro abre la caja a nombre de la planta: si no,
  // nunca podría abrir ni cerrar su día.
  const { data: puntosPlanta } = await sb.from('punto_cobro')
    .select('id').eq('planta_id', plantaId).eq('activo', true);
  const sinPuntos = (puntosPlanta || []).length === 0;
  const planta = (estado.plantas || []).find(p => p.id === plantaId);

  const dlg = document.createElement('dialog');
  dlg.className = 'modal';
  dlg.innerHTML = `
    <form method="dialog" class="modal-card">
      <header class="modal-head">
        <h2>Abrir caja${planta ? ' · ' + escapar(planta.nombre) : ''}</h2>
        <button class="icon-btn close" value="cancel" aria-label="Cerrar" type="submit">✕</button>
      </header>
      <div class="modal-body">
        ${lista.length
          ? `<label for="ca-punto">Punto de cobro</label>
             <select id="ca-punto">
               ${lista.map(p => `<option value="${p.id}">${escapar(p.nombre)} (${escapar(p.codigo)})</option>`).join('')}
             </select>
             <p class="hint">Solo aparecen los puntos que tenés asignados en esta planta.</p>`
          : sinPuntos
            ? `<p class="hint">Esta planta no tiene puntos de cobro: la caja se abre a nombre de la planta.</p>`
            : `<p class="hint">No tenés puntos de cobro asignados en esta planta. Pedile al administrador que te los asigne antes de cobrar.</p>`}
        <label for="ca-monto">Monto inicial en caja (bolívares)</label>
        <input id="ca-monto" type="number" min="0" step="0.01" value="0">
        <p id="ca-error" class="error" role="alert" hidden></p>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-outline" data-cerrar>Cancelar</button>
        <button type="button" class="btn btn-primary" id="ca-abrir"${(lista.length || sinPuntos) ? '' : ' disabled'}>Abrir caja</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  dlg.showModal();
  dlg.querySelector('[data-cerrar]').addEventListener('click', () => dlg.remove());

  dlg.querySelector('#ca-abrir').addEventListener('click', async () => {
    const btn = dlg.querySelector('#ca-abrir');
    const err = dlg.querySelector('#ca-error');
    err.hidden = true;
    const valor = parseFloat(dlg.querySelector('#ca-monto').value || '0');
    if (isNaN(valor) || valor < 0) { err.textContent = 'Monto inválido.'; err.hidden = false; return; }
    const puntoId = dlg.querySelector('#ca-punto') ? dlg.querySelector('#ca-punto').value : null;

    btn.disabled = true; btn.textContent = 'Abriendo…';
    const { error } = await sb.rpc('fn_abrir_caja', {
      p_planta_id: plantaId,
      p_fecha: estado.caja.fecha,
      p_monto_inicial_ves: valor,
      p_punto_cobro_id: puntoId
    });
    btn.disabled = false; btn.textContent = 'Abrir caja';
    if (error) { err.textContent = traducirError(error); err.hidden = false; return; }
    dlg.remove();
    toast('Caja abierta.');
    cargarCaja();
  });
}

function bloquePuntos(planta, aps) {
  const conPunto = (aps || []).filter(a => a.punto_cobro_id);
  if (!conPunto.length) return '';
  const filas = conPunto.map(a => {
    const ci = (estado.caja.cierres || []).find(c => c.planta_id === planta.id && c.punto_cobro_id === a.punto_cobro_id);
    const cerrado = ci && ci.estado === 'cerrado';
    const nombre = a.punto ? a.punto.nombre + ' (' + a.punto.codigo + ')' : 'Punto de cobro';
    return `<div class="tanque-sub" style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:6px">
      <span>${escapar(nombre)} · apertura Bs ${fmtNum(a.monto_inicial_ves, 2)}${cerrado ? ' · cerrado, diferencia Bs ' + fmtNum(ci.diferencia_ves, 2) : ''}</span>
      ${cerrado ? '' : `<button class="btn btn-sm btn-outline" data-cerrar-punto="${planta.id}" data-punto="${a.punto_cobro_id}">Cerrar punto</button>`}
    </div>`;
  }).join('');
  return `<div style="margin-top:12px;border-top:1px solid var(--borde,#e5e7eb);padding-top:8px">
    <div class="tanque-sub" style="font-weight:600">Puntos de cobro abiertos hoy</div>
    ${filas}</div>`;
}

async function cerrarPunto(plantaId, puntoId) {
  const contado = window.prompt('Efectivo contado en ese punto de cobro (bolívares)', '0');
  if (contado === null) return;
  const valor = parseFloat(contado || '0');
  if (isNaN(valor) || valor < 0) { toast('Monto inválido.', 'err'); return; }
  const justificacion = window.prompt('Si hay diferencia, escribe la justificación (mínimo 10 caracteres). Si no hay diferencia, deja vacío.', '');
  if (justificacion === null) return;

  const { data, error } = await sb.rpc('fn_cerrar_planta', {
    p_planta_id: plantaId,
    p_fecha: estado.caja.fecha,
    p_efectivo_contado_ves: valor,
    p_justificacion: justificacion.trim() ? justificacion.trim() : null,
    p_punto_cobro_id: puntoId
  });
  if (error) { toast(traducirError(error), 'err'); return; }
  const fila = Array.isArray(data) ? data[0] : data;
  if (fila && fila.estado_cierre === 'cerrado') {
    toast('Punto cerrado. Diferencia Bs ' + fmtNum(fila.diferencia, 2) + '.');
  } else if (fila) {
    toast('Quedó con diferencia de Bs ' + fmtNum(fila.diferencia, 2) + ' sin justificar: no cierra.', 'err');
  } else {
    toast('Punto cerrado.');
  }
  cargarCaja();
}

async function cerrarPlanta(plantaId) {
  // Gas: la lectura física del tanque va primero, como en el formato de papel.
  let teorico = null;
  const t = (estado.tanques || []).find(x => x.planta_id === plantaId);
  if (t) {
    teorico = Number(t.nivel_litros || 0);
  } else {
    const { data } = await sb.from('v_tanque_nivel').select('nivel_litros').eq('planta_id', plantaId).maybeSingle();
    if (data) teorico = Number(data.nivel_litros || 0);
  }
  const lectura = window.prompt(
    'Lectura física del tanque, en litros.' + (teorico === null ? '' : ' El sistema tiene ' + fmtNum(teorico, 3) + ' L.'),
    teorico === null ? '' : String(teorico));
  if (lectura === null) return;
  const litros = parseFloat(String(lectura).replace(',', '.'));
  if (isNaN(litros) || litros < 0) { toast('Lectura inválida.', 'err'); return; }

  let justGas = null;
  if (teorico !== null) {
    const difGas = Math.round((litros - teorico) * 1000) / 1000;
    if (Math.abs(difGas) >= 0.001) {
      justGas = window.prompt(
        'Diferencia de gas: ' + fmtNum(difGas, 3) + ' L (' + (difGas < 0 ? 'faltante' : 'sobrante') + ').\nEscribe la justificación (mínimo 10 caracteres).', '');
      if (justGas === null) return;
    }
  }

  const contado = window.prompt('Efectivo contado en caja (bolívares)', '0');
  if (contado === null) return;
  const valor = parseFloat(contado || '0');
  if (isNaN(valor) || valor < 0) { toast('Monto inválido.', 'err'); return; }

  const justificacion = window.prompt('Si hay diferencia de caja, escribe la justificación (mínimo 10 caracteres). Si no hay diferencia, deja vacío.', '');
  if (justificacion === null) return;

  const { data, error } = await sb.rpc('fn_cerrar_planta', {
    p_planta_id: plantaId,
    p_fecha: estado.caja.fecha,
    p_efectivo_contado_ves: valor,
    p_justificacion: justificacion.trim() ? justificacion.trim() : null,
    p_lectura_fisica_litros: litros,
    p_justificacion_tanque: justGas && justGas.trim() ? justGas.trim() : null
  });

  if (error) { toast(traducirError(error), 'err'); return; }

  const fila = Array.isArray(data) ? data[0] : data;
  const gasTxt = fila && fila.diferencia_litros !== null && fila.diferencia_litros !== undefined
    ? ' Gas: ' + fmtNum(fila.diferencia_litros, 3) + ' L.' : '';
  if (fila && fila.estado_cierre === 'cerrado') {
    toast('Planta cerrada. Diferencia Bs ' + fmtNum(fila.diferencia, 2) + '.' + gasTxt);
  } else if (fila) {
    toast('Quedó sin cerrar: diferencia de Bs ' + fmtNum(fila.diferencia, 2) + gasTxt + ' sin justificar.', 'err');
  } else {
    toast('Cierre registrado.');
  }
  cargarCaja();
}

async function cerrarGeneral() {
  if (!window.confirm('¿Cerrar el día ' + estado.caja.fecha + '? Se bloquea si falta una planta o si queda una diferencia sin explicar.')) return;
  const { error } = await sb.rpc('fn_cerrar_general', { p_fecha: estado.caja.fecha });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Día cerrado.');
  cargarCaja();
}

/* ---------------------------------------------------------------- reportes */

const REPORTES = {
  ventas: {
    titulo: 'Ventas del período',
    detalle: 'Lo vendido y lo cobrado de cada día, con la forma de pago.',
    resumenVentas: true,
    columnas: [
      ['fecha', 'Fecha', 'fecha'], ['vendido_usd', 'Vendido USD', 'money'],
      ['vendido_ves', 'Vendido Bs', 'money2'], ['litros', 'Litros', 'litros'],
      ['contado_usd', 'Contado USD', 'money'], ['credito_usd', 'Crédito USD', 'money'],
      ['nota_diferencia', 'Nota diferencia Bs', 'money2'],
      ['cobrado_efectivo', 'Cobrado efectivo', 'money2'], ['cobrado_transferencia', 'Cobrado transferencia', 'money2'],
      ['cobrado_pago_movil', 'Cobrado pago móvil', 'money2'], ['cobrado_tarjeta', 'Cobrado tarjeta', 'money2'],
      ['cobrado_total', 'Total cobrado', 'money2']
    ],
    sumas: ['vendido_usd', 'vendido_ves', 'litros', 'contado_usd', 'credito_usd', 'nota_diferencia',
            'cobrado_efectivo', 'cobrado_transferencia', 'cobrado_pago_movil', 'cobrado_tarjeta', 'cobrado_total']
  },
  ventas_detalle: {
    titulo: 'Ventas detalladas',
    detalle: 'Qué compró cada cliente, línea por línea, con su precio. No incluye ventas anuladas.',
    detalleVentas: true,
    columnas: [
      ['fecha', 'Fecha', 'fecha'], ['factura', 'Factura'], ['planta', 'Planta'], ['cliente', 'Cliente'],
      ['tipo_venta', 'Tipo'], ['calibre', 'Calibre'], ['cantidad', 'Cantidad', 'entero'],
      ['litros', 'Litros', 'litros'], ['precio', 'Precio USD', 'money'], ['subtotal', 'Subtotal USD', 'money']
    ],
    sumas: ['litros', 'subtotal']
  },
  granel: {
    titulo: 'Granel',
    detalle: 'El granel por día, por planta, por segmento y el detalle de sus despachos.',
    granel: true,
    columnas: [
      ['bloque', 'Bloque'], ['fecha', 'Fecha', 'fecha'], ['factura', 'Factura'],
      ['planta', 'Planta'], ['cliente', 'Cliente'], ['segmento', 'Segmento'],
      ['litros', 'Litros', 'litros'], ['precio', 'Precio USD/L', 'money'],
      ['usd', 'Monto USD', 'money'], ['bs', 'Monto Bs', 'money2']
    ]
  },
  rubro: {
    titulo: 'Ventas por rubro',
    detalle: 'Recargas por calibre y granel por segmento, con sus totales.',
    rubros: true,
    columnas: [
      ['bloque', 'Bloque'], ['detalle', 'Calibre o segmento'], ['unidades', 'Unidades', 'entero'],
      ['litros', 'Litros', 'litros'], ['usd', 'Monto USD', 'money'], ['bs', 'Monto Bs', 'money2']
    ],
    sumas: ['unidades', 'litros', 'usd', 'bs']
  },
  kardex: {
    titulo: 'Kardex y movimientos del tanque',
    detalle: 'Cada entrada y salida de gas, con su saldo y su documento.',
    fuente: 'v_kardex_tanque',
    fecha: 'fecha_negocio',
    columnas: [
      ['fecha_negocio', 'Fecha', 'fecha'], ['planta', 'Planta'], ['tanque', 'Tanque'],
      ['tipo', 'Movimiento', 'movimiento'], ['litros', 'Litros', 'litros'], ['saldo_litros', 'Saldo', 'litros'],
      ['motivo', 'Motivo'], ['registrado_por', 'Registró']
    ],
    sumas: ['litros']
  },
  cobros: {
    titulo: 'Cobros por punto y recaudador',
    detalle: 'Cuánto se cobró cada día, por planta, por punto de cobro y por quién lo cobró.',
    cobros: true,
    columnas: [
      ['fecha', 'Fecha', 'fecha'], ['planta', 'Planta'], ['punto', 'Punto de cobro'],
      ['recaudador', 'Recaudador'], ['pagos', 'Pagos', 'entero'],
      ['total_ves', 'Total Bs', 'money2'], ['total_usd', 'Total USD', 'money']
    ],
    sumas: ['pagos', 'total_ves', 'total_usd']
  },
  cierre: {
    titulo: 'Cierre diario por planta',
    detalle: 'Cómo cerró cada planta: ventas, efectivo esperado, contado y diferencia.',
    fuente: 'v_cierre_diario_resumen',
    fecha: 'fecha',
    columnas: [
      ['fecha', 'Fecha', 'fecha'], ['planta', 'Planta'],
      ['total_ventas_usd', 'Ventas USD', 'money'], ['total_ventas_ves', 'Ventas Bs', 'money2'],
      ['total_efectivo_esperado_ves', 'Esperado Bs', 'money2'],
      ['total_efectivo_contado_ves', 'Contado Bs', 'money2'],
      ['diferencia_ves', 'Diferencia Bs', 'money2'],
      ['total_retencion_ves', 'IVA retenido Bs', 'money2'],
      ['estado', 'Estado'], ['justificacion', 'Justificación']
    ],
    sumas: ['total_ventas_usd', 'total_ventas_ves', 'diferencia_ves', 'total_retencion_ves']
  },
  retencion: {
    titulo: 'IVA retenido por clientes',
    detalle: 'Lo que los clientes agentes de retención se quedaron del IVA, con su comprobante. Si falta el número, la venta lo dice acá.',
    fuente: 'v_retenciones_periodo',
    fecha: 'fecha_negocio',
    columnas: [
      ['fecha_negocio', 'Fecha', 'fecha'], ['planta', 'Planta'], ['cliente', 'Cliente'],
      ['factura', 'Factura'], ['porcentaje', '% retenido', 'pct'],
      ['base_usd', 'Base USD', 'money'], ['iva_usd', 'IVA USD', 'money'],
      ['monto_usd', 'Retenido USD', 'money'], ['monto_ves', 'Retenido Bs', 'money2'],
      ['comprobante_numero', 'N° comprobante'], ['comprobante_estado', 'Comprobante'], ['estado', 'Estado']
    ],
    sumas: ['base_usd', 'iva_usd', 'monto_usd', 'monto_ves']
  },
  salidas: {
    titulo: 'Salidas sin factura',
    detalle: 'Gas que salió del tanque sin venta, por motivo, con sus litros y cilindros. No son ventas y no llevan documento fiscal.',
    fuente: 'v_salidas_sin_factura',
    fecha: 'fecha_negocio',
    columnas: [
      ['fecha_negocio', 'Fecha', 'fecha'], ['planta', 'Planta'], ['tipo', 'Tipo'],
      ['motivo_nombre', 'Motivo'], ['motivo_detalle', 'Detalle'],
      ['beneficiario_nombre', 'Beneficiario'], ['beneficiario_documento', 'Cédula / RIF'],
      ['cilindros', 'Cilindros', 'entero'], ['litros', 'Litros', 'litros'],
      ['estado', 'Estado', 'estado'], ['autorizado_por', 'Autorizó']
    ],
    sumas: [],
    salidas: true
  },
  cxc: {
    titulo: 'Cuentas por cobrar',
    detalle: 'Lo que los clientes deben, con los días vencidos.',
    fuente: 'v_cuentas_por_cobrar',
    fecha: 'fecha_emision',
    columnas: [
      ['cliente', 'Cliente'], ['factura', 'Factura'], ['planta', 'Planta'],
      ['fecha_emision', 'Emitida', 'fecha'], ['fecha_vencimiento', 'Vence', 'fecha'],
      ['monto_usd', 'Monto USD', 'money'], ['saldo_usd', 'Saldo USD', 'money'],
      ['dias_vencido', 'Días vencido', 'dias'], ['estado', 'Estado']
    ],
    sumas: ['monto_usd', 'saldo_usd']
  },
  clientes: {
    titulo: 'Clientes',
    detalle: 'La cartera con su saldo y lo que compró en el rango.',
    clientes: true,
    columnas: [
      ['codigo', 'Código'], ['nombre', 'Nombre'], ['segmento', 'Segmento'],
      ['planta', 'Planta'], ['documento', 'RIF / Cédula'], ['telefono', 'Teléfono'],
      ['limite_credito_usd', 'Límite crédito', 'money'], ['saldo_usd', 'Saldo', 'money'],
      ['compras_usd', 'Compras', 'money'], ['compras_litros', 'Litros', 'litros'],
      ['ultima_compra', 'Última compra', 'fecha']
    ],
    sumas: ['limite_credito_usd', 'saldo_usd', 'compras_usd', 'compras_litros']
  },
  comisiones: {
    titulo: 'Comisiones de choferes',
    detalle: 'Lo que ganó cada chofer en el rango, por prestador.',
    rpc: 'fn_liquidacion_semanal',
    columnas: [
      ['prestador', 'Prestador'], ['chofer', 'Chofer'], ['comision_pct', 'Comisión %', 'pct'],
      ['ventas', 'Ventas', 'entero'], ['litros', 'Litros', 'litros'],
      ['base_usd', 'Base USD', 'money'], ['comision_usd', 'Comisión USD', 'money']
    ],
    sumas: ['base_usd', 'comision_usd']
  }
};

function inicioDeMesISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function pintarReportes() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Reportes</h1>
        <p>Los informes del día a día, por rango de fechas.</p>
      </div>
    </div>
    ${avisoSinPerfil()}
    <div class="card" style="padding:14px 16px;margin-bottom:14px">
      <div class="fila-doble">
        <div><label for="rep-desde">Desde</label><input id="rep-desde" type="date" value="${inicioDeMesISO()}"></div>
        <div><label for="rep-hasta">Hasta</label><input id="rep-hasta" type="date" value="${hoyISO()}"></div>
      </div>
      <div id="rep-filtros"></div>
      <div class="rep-tabs" id="rep-tabs"></div>
    </div>
    <div class="card" id="rep-resultado"><div class="empty">Elige un reporte.</div></div>`;

  $('#rep-tabs').innerHTML = Object.entries(REPORTES)
    .map(([k, r], i) => `<button class="btn btn-sm ${i === 0 ? 'btn-primary' : 'btn-outline'}" data-rep="${k}">${r.titulo}</button>`)
    .join(' ');

  $('#rep-tabs').querySelectorAll('button[data-rep]').forEach(b =>
    b.addEventListener('click', () => {
      $('#rep-tabs').querySelectorAll('button').forEach(x => { x.classList.remove('btn-primary'); x.classList.add('btn-outline'); });
      b.classList.remove('btn-outline'); b.classList.add('btn-primary');
      cargarReporte(b.dataset.rep);
    }));
  let temporizadorFechas = null;
  const recargarPorFecha = () => {
    clearTimeout(temporizadorFechas);
    temporizadorFechas = setTimeout(() => cargarReporte(estado.reporteActual || 'ventas'), 250);
  };
  $('#rep-desde').addEventListener('change', recargarPorFecha);
  $('#rep-hasta').addEventListener('change', recargarPorFecha);

  document.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'rep-exportar') exportarReporte();
  });

  cargarReporte('ventas');
}

async function cargarReporte(clave) {
  const r = REPORTES[clave];
  const cont = $('#rep-resultado');
  if (!r || !cont) return;
  estado.reporteActual = clave;

  const desde = $('#rep-desde').value || inicioDeMesISO();
  const hasta = $('#rep-hasta').value || hoyISO();

  // El reporte de salidas sin factura se filtra ademas por planta y por motivo.
  const fdiv = $('#rep-filtros');
  if (r.cobros) {
    if (!estado.gente) {
      const { data: gente } = await sb.from('usuario').select('id, nombre').order('nombre');
      estado.gente = gente || [];
    }
    if (!estado.puntosLista) {
      const { data: pts } = await sb.from('punto_cobro').select('id, nombre, codigo, planta:planta_id(nombre)').eq('activo', true).order('nombre');
      estado.puntosLista = pts || [];
    }
  }
  if (fdiv) {
    if (r.cobros) {
      estado.cobFiltro = estado.cobFiltro || { planta: '', punto: '', recaudador: '' };
      const f = estado.cobFiltro;
      fdiv.innerHTML = `<div class="fila-doble" style="margin-top:10px">
        <div><label for="rep-cob-planta">Planta</label><select id="rep-cob-planta"><option value="">Todas</option>
          ${(estado.plantas || []).map(p => `<option value="${p.id}"${f.planta === p.id ? ' selected' : ''}>${escapar(p.nombre)}</option>`).join('')}</select></div>
        <div><label for="rep-cob-punto">Punto de cobro</label><select id="rep-cob-punto"><option value="">Todos</option>
          ${(estado.puntosLista || []).map(p => `<option value="${p.id}"${f.punto === p.id ? ' selected' : ''}>${escapar(p.nombre)} (${escapar(p.codigo)})${p.planta ? ' · ' + escapar(p.planta.nombre) : ''}</option>`).join('')}</select></div>
      </div>
      <div style="margin-top:10px"><label for="rep-cob-rec">Recaudador</label><select id="rep-cob-rec"><option value="">Todos</option>
        ${(estado.gente || []).map(u => `<option value="${u.id}"${f.recaudador === u.id ? ' selected' : ''}>${escapar(u.nombre)}</option>`).join('')}</select></div>`;
      fdiv.querySelector('#rep-cob-planta').addEventListener('change', (e) => { f.planta = e.target.value; cargarReporte(clave); });
      fdiv.querySelector('#rep-cob-punto').addEventListener('change', (e) => { f.punto = e.target.value; cargarReporte(clave); });
      fdiv.querySelector('#rep-cob-rec').addEventListener('change', (e) => { f.recaudador = e.target.value; cargarReporte(clave); });
    } else if (!r.salidas) fdiv.innerHTML = '';
    else {
      estado.salFiltro = estado.salFiltro || { planta: '', motivo: '' };
      fdiv.innerHTML = `<div class="fila-doble" style="margin-top:10px">
        <div><label for="rep-sal-planta">Planta</label><select id="rep-sal-planta"><option value="">Todas</option>
          ${(estado.plantas || []).map(p => `<option value="${p.id}"${estado.salFiltro.planta === p.id ? ' selected' : ''}>${escapar(p.nombre)}</option>`).join('')}</select></div>
        <div><label for="rep-sal-motivo">Motivo</label><select id="rep-sal-motivo">
          <option value="">Todos</option>
          ${Object.entries(MOTIVO_SALIDA).map(([k, v]) => `<option value="${k}"${estado.salFiltro.motivo === k ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
      </div>`;
      fdiv.querySelector('#rep-sal-planta').addEventListener('change', (e) => {
        estado.salFiltro.planta = e.target.value; cargarReporte(clave);
      });
      fdiv.querySelector('#rep-sal-motivo').addEventListener('change', (e) => {
        estado.salFiltro.motivo = e.target.value; cargarReporte(clave);
      });
    }
  }

  cont.innerHTML = `<div class="skel" style="padding:16px">Cargando ${r.titulo.toLowerCase()}…</div>`;

  let filas = [];
  let error = null;

  if (r.granel) {
    const res = await cargarGranel(desde, hasta);
    filas = res.data || [];
    estado.granelTotales = res.totales || null;
    error = res.error;
  } else if (r.rubros) {
    const res = await cargarRubros(desde, hasta);
    filas = res.data || [];
    error = res.error;
  } else if (r.resumenVentas) {
    const res = await resumenVentasDelPeriodo(desde, hasta);
    filas = res.data || [];
    error = res.error;
  } else if (r.detalleVentas) {
    const res = await cargarDetalleVentas(desde, hasta);
    filas = res.data || [];
    error = res.error;
  } else if (r.clientes) {
    const [resCli, resCxc, resVen] = await Promise.all([
      sb.from('cliente').select('id, codigo, nombre, rif, cedula, telefono, limite_credito_usd, segmento:segmento_id(nombre), planta:planta_id(nombre)').order('nombre'),
      sb.from('cuenta_por_cobrar').select('cliente_id, saldo_usd').in('estado', ['pendiente', 'parcial']),
      traerPorDias('venta', 'fecha_negocio', desde, hasta)
    ]);
    error = resCli.error || resCxc.error || resVen.error;
    if (!error) {
      const ventas = resVen.data || [];
      const litrosPorVenta = new Map();
      const ids = ventas.map(v => v.id);
      for (let i = 0; i < ids.length; i += 200) {
        const { data: det, error: errDet } = await sb.from('venta_detalle').select('venta_id, litros').in('venta_id', ids.slice(i, i + 200));
        if (errDet) { error = errDet; break; }
        (det || []).forEach(d => litrosPorVenta.set(d.venta_id, (litrosPorVenta.get(d.venta_id) || 0) + Number(d.litros || 0)));
      }
      if (!error) {
        const saldoPorCliente = new Map();
        (resCxc.data || []).forEach(c => saldoPorCliente.set(c.cliente_id, (saldoPorCliente.get(c.cliente_id) || 0) + Number(c.saldo_usd || 0)));

        const compras = new Map();
        ventas.forEach(v => {
          const prev = compras.get(v.cliente_id) || { usd: 0, litros: 0, ultima: null };
          prev.usd += Number(v.monto_usd || 0);
          prev.litros += litrosPorVenta.get(v.id) || 0;
          if (!prev.ultima || String(v.fecha_negocio) > String(prev.ultima)) prev.ultima = v.fecha_negocio;
          compras.set(v.cliente_id, prev);
        });

        filas = (resCli.data || []).map(c => {
          const comp = compras.get(c.id) || { usd: 0, litros: 0, ultima: null };
          return {
            codigo: c.codigo,
            nombre: c.nombre,
            segmento: c.segmento ? c.segmento.nombre : '—',
            planta: c.planta ? c.planta.nombre : '—',
            documento: c.rif || c.cedula || '—',
            telefono: c.telefono || '—',
            limite_credito_usd: c.limite_credito_usd,
            saldo_usd: saldoPorCliente.get(c.id) || 0,
            compras_usd: comp.usd,
            compras_litros: comp.litros,
            ultima_compra: comp.ultima
          };
        });
      }
    }
  } else if (r.cobros) {
    const f = estado.cobFiltro || {};
    const res = await sb.rpc('fn_reporte_cobros', {
      p_desde: desde, p_hasta: hasta,
      p_planta_id: f.planta || null,
      p_punto_cobro_id: f.punto || null,
      p_recaudador_id: f.recaudador || null
    });
    filas = res.data || [];
    error = res.error;
  } else if (r.rpc === 'fn_liquidacion_semanal') {
    // la función liquida por semana: se parte el rango en semanas y se suman
    const acumulado = new Map();
    let cursor = new Date(desde + 'T12:00:00');
    const fin = new Date(hasta + 'T12:00:00');
    while (cursor <= fin) {
      const cierra = new Date(cursor);
      cierra.setDate(cierra.getDate() + 6);
      const tramoHasta = cierra > fin ? fin : cierra;
      const res = await sb.rpc(r.rpc, {
        p_desde: isoDe(cursor),
        p_hasta: isoDe(tramoHasta)
      });
      if (res.error) { error = res.error; break; }
      (res.data || []).forEach(fila => {
        const clave = (fila.prestador || '') + '|' + (fila.chofer || '');
        const previo = acumulado.get(clave) || {
          prestador: fila.prestador, chofer: fila.chofer, comision_pct: fila.comision_pct,
          ventas: 0, litros: 0, base_usd: 0, comision_usd: 0
        };
        previo.ventas += Number(fila.ventas || 0);
        previo.litros += Number(fila.litros || 0);
        previo.base_usd += Number(fila.base_usd || 0);
        previo.comision_usd += Number(fila.comision_usd || 0);
        acumulado.set(clave, previo);
      });
      cursor.setDate(cursor.getDate() + 7);
    }
    filas = Array.from(acumulado.values());
  } else if (r.rpc) {
    const res = await sb.rpc(r.rpc, { p_desde: desde, p_hasta: hasta });
    filas = res.data || [];
    error = res.error;
  } else {
    const res = await traerPorDias(r.fuente, r.fecha, desde, hasta);
    filas = (res.data || []).sort((a, b) => String(b[r.fecha]).localeCompare(String(a[r.fecha])));
    error = res.error;
  }

  if (r.salidas && !error) {
    const f = estado.salFiltro || { planta: '', motivo: '' };
    if (f.planta) filas = filas.filter(x => x.planta_id === f.planta);
    if (f.motivo) filas = filas.filter(x => x.motivo === f.motivo);
  }

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudo cargar el reporte.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  if (!filas.length) {
    cont.innerHTML = `<div class="empty">Sin datos entre ${fmtFechaCorta(desde)} y ${fmtFechaCorta(hasta)}.</div>`;
    return;
  }

  const celda = (fila, [k, t, tipo]) => {
    const v = fila[k];
    if (v === null || v === undefined || v === '') return '—';
    if (tipo === 'money') return '<span class="nw">$ ' + fmtNum(v, 2) + '</span>';
    if (tipo === 'money2') return '<span class="nw">Bs ' + fmtNum(v, 2) + '</span>';
    if (tipo === 'num') return fmtNum(v, 3);
    if (tipo === 'entero') return fmtNum(v, 0);
    if (tipo === 'movimiento') return escapar(TIPO_MOVIMIENTO[v] || String(v));
    if (tipo === 'estado') return escapar(String(v).charAt(0).toUpperCase() + String(v).slice(1));
    if (tipo === 'litros') return '<span class="nw">' + fmtNum(v, 3) + ' L</span>';
    if (tipo === 'pct') return '<span class="nw">' + fmtNum(v, 2) + ' %</span>';
    if (tipo === 'dias') return Number(v) > 0 ? fmtNum(v, 0) : '—';
    if (tipo === 'fecha') return fmtFechaCorta(v);
    return escapar(String(v));
  };

  estado.reporteFilas = filas;
  estado.reporteMeta = { clave, titulo: r.titulo, columnas: r.columnas, desde, hasta };

  const cuerpo = filas.map(f => `<tr>${r.columnas.map(c => `<td data-label="${c[1]}">${celda(f, c)}</td>`).join('')}</tr>`).join('');

  const totales = (r.sumas || []).map(k => {
    const t = filas.reduce((s, f) => s + Number(f[k] || 0), 0);
    const col = r.columnas.find(c => c[0] === k);
    const tipo = col && col[2];
    let valor;
    if (tipo === 'litros') valor = fmtNum(t, 3) + ' L';
    else if (tipo === 'money') valor = '$ ' + fmtNum(t, 2);
    else if (tipo === 'money2') valor = 'Bs ' + fmtNum(t, 2);
    else if (tipo === 'entero') valor = fmtNum(t, 0);
    else valor = k.includes('ves') ? 'Bs ' + fmtNum(t, 2) : fmtNum(t, 2);
    return `${col ? col[1] : k}: ${valor}`;
  }).join(' · ');

  let totalesExtra = '';
  if (r.granel && estado.granelTotales) {
    const t = estado.granelTotales;
    totalesExtra = `Granel del período: ${fmtNum(t.litros, 3)} L · $ ${fmtNum(t.usd, 2)} · Bs ${fmtNum(t.bs, 2)}`
      + ` · ${t.despachos} línea(s) de despacho`;
  }
  if (r.salidas) {
    // Los totales por motivo cuentan lo que ya salio del tanque (autorizadas).
    const vivas = filas.filter(f => f.estado === 'autorizada');
    const porMotivo = new Map();
    vivas.forEach(f => {
      const k = f.motivo_nombre || f.motivo || 'Sin motivo';
      const prev = porMotivo.get(k) || { litros: 0, cilindros: 0, n: 0 };
      prev.litros += Number(f.litros || 0);
      prev.cilindros += Number(f.cilindros || 0);
      prev.n += 1;
      porMotivo.set(k, prev);
    });
    const totalLitros = vivas.reduce((t, f) => t + Number(f.litros || 0), 0);
    const totalCil = vivas.reduce((t, f) => t + Number(f.cilindros || 0), 0);
    totalesExtra = `Autorizado: ${fmtNum(totalLitros, 3)} L`
      + (totalCil > 0 ? ` · ${fmtNum(totalCil, 0)} cilindro(s)` : '')
      + ' — ' + Array.from(porMotivo.entries()).map(([k, v]) =>
      `${k}: ${fmtNum(v.litros, 3)} L${v.cilindros > 0 ? ` · ${fmtNum(v.cilindros, 0)} cilindro(s)` : ''} (${v.n})`
    ).join(' · ');
    const pendientes = filas.filter(f => f.estado === 'pendiente').length;
    const anuladas = filas.filter(f => f.estado === 'anulada').length;
    if (pendientes > 0) totalesExtra += ` · ${pendientes} pendiente(s) de autorizar (no cuentan)`;
    if (anuladas > 0) totalesExtra += ` · ${anuladas} anulada(s) no cuentan`;
  }
  if (r.rubros) {
    const porBloque = (nombre) => filas.filter(f => f.bloque === nombre)
      .reduce((s, f) => s + Number(f.usd || 0), 0);
    const rec = porBloque('Recarga'), gra = porBloque('Granel');
    const litrosBloque = (nombre) => filas.filter(f => f.bloque === nombre)
      .reduce((s, f) => s + Number(f.litros || 0), 0);
    totalesExtra = `Recargas: $ ${fmtNum(rec, 2)} (${fmtNum(litrosBloque('Recarga'), 3)} L)`
      + ` · Granel: $ ${fmtNum(gra, 2)} (${fmtNum(litrosBloque('Granel'), 3)} L)`
      + ` · Total general: $ ${fmtNum(rec + gra, 2)} (${fmtNum(litrosBloque('Recarga') + litrosBloque('Granel'), 3)} L)`;
  }

  cont.innerHTML = `
    <div class="kardex-head">
      <div>
        <h2>${r.titulo}</h2>
        <p>${r.detalle}</p>
      </div>
      <div style="display:flex;align-items:center;gap:10px">
        ${r.clientes ? '<input id="rep-buscar" type="search" placeholder="Buscar cliente…" style="max-width:240px">' : ''}
        <span class="badge neutral">${filas.length} fila(s)</span>
        <button class="btn btn-outline btn-sm" id="rep-exportar">Exportar a Excel</button>
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr>${r.columnas.map(c => `<th>${c[1]}</th>`).join('')}</tr></thead>
        <tbody>${cuerpo}</tbody>
      </table>
    </div>
    ${totales ? `<p class="hint" style="padding:12px 16px 6px">${totales}</p>` : ''}
    ${totalesExtra ? `<p class="hint" style="padding:0 16px 16px;font-weight:600">${totalesExtra}</p>` : ''}`;

  const buscador = $('#rep-buscar');
  if (buscador) {
    buscador.addEventListener('input', () => {
      const q = buscador.value.trim().toLowerCase();
      cont.querySelectorAll('tbody tr').forEach(tr => {
        tr.hidden = q !== '' && !tr.innerText.toLowerCase().includes(q);
      });
    });
  }
}

const PAGINA_API = 500; // el proyecto devuelve como máximo 500 filas por petición

// El tope por petición del proyecto es 500 filas, así que se pide día por día.
async function traerPorDias(fuente, campoFecha, desde, hasta) {
  const filas = [];
  let ultimoError = null;
  const cursor = new Date(desde + 'T12:00:00');
  const fin = new Date(hasta + 'T12:00:00');
  while (cursor <= fin) {
    const dia = isoDe(cursor);
    let salto = 0;
    for (;;) {
      const { data, error } = await sb.from(fuente).select('*')
        .eq(campoFecha, dia)
        .range(salto, salto + PAGINA_API - 1);
      if (error) { ultimoError = error; break; }
      const lote = data || [];
      filas.push(...lote);
      if (lote.length < PAGINA_API) break;
      salto += PAGINA_API;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return { data: filas, error: filas.length ? null : ultimoError };
}

async function traerTodo(construir, tope = 20000) {
  const filas = [];
  let desde = 0;
  while (filas.length < tope) {
    const { data, error } = await construir().range(desde, desde + PAGINA_API - 1);
    if (error) return { data: filas, error };
    const lote = data || [];
    filas.push(...lote);
    if (lote.length < PAGINA_API) break;
    desde += PAGINA_API;
  }
  return { data: filas, error: null };
}

async function cargarGranel(desde, hasta) {
  const [{ data: segmentos }] = await Promise.all([sb.from('segmento').select('id, nombre')]);
  const nombreSegmento = new Map((segmentos || []).map(s => [s.id, s.nombre]));

  const lineas = [];
  let salto = 0;
  for (;;) {
    const { data, error } = await sb.from('venta_detalle')
      .select('litros, precio_unitario_usd, subtotal_usd, venta:venta_id!inner(numero_visible, fecha_negocio, segmento_id, tasa_cambio, estado, cliente:cliente_id(nombre), planta:planta_id(nombre))')
      .eq('tipo', 'granel')
      .gte('venta.fecha_negocio', desde)
      .lte('venta.fecha_negocio', hasta)
      .order('venta(fecha_negocio)', { ascending: false })
      .order('venta_id', { ascending: true })
      .order('linea', { ascending: true })
      .range(salto, salto + PAGINA_API - 1);
    if (error) return { data: [], error };
    const lote = data || [];
    lote.forEach(d => {
      if (d.venta && d.venta.estado && d.venta.estado !== 'emitida') return;
      lineas.push({
        fecha: d.venta ? d.venta.fecha_negocio : null,
        factura: d.venta ? d.venta.numero_visible : '—',
        planta: d.venta && d.venta.planta ? d.venta.planta.nombre : '—',
        cliente: d.venta && d.venta.cliente ? d.venta.cliente.nombre : '—',
        segmento: nombreSegmento.get(d.venta ? d.venta.segmento_id : null) || 'Sin segmento',
        litros: Number(d.litros || 0),
        precio: Number(d.precio_unitario_usd || 0),
        usd: Number(d.subtotal_usd || 0),
        bs: Number(d.subtotal_usd || 0) * Number(d.venta ? d.venta.tasa_cambio : 0)
      });
    });
    if (lote.length < PAGINA_API) break;
    salto += PAGINA_API;
  }

  const agrupar = (campo, etiqueta) => {
    const mapa = new Map();
    lineas.forEach(l => {
      const clave = l[campo];
      const previo = mapa.get(clave) || { bloque: etiqueta, [campo]: clave, litros: 0, usd: 0, bs: 0 };
      previo.litros += l.litros;
      previo.usd += l.usd;
      previo.bs += l.bs;
      mapa.set(clave, previo);
    });
    return Array.from(mapa.values()).sort((a, b) => String(a[campo]).localeCompare(String(b[campo])));
  };

  const porDia = agrupar('fecha', 'Por día');
  const porPlanta = agrupar('planta', 'Por planta').map(f => ({ bloque: 'Por planta', planta: f.planta, litros: f.litros, usd: f.usd, bs: f.bs }));
  const porSegmento = agrupar('segmento', 'Por segmento').map(f => ({ bloque: 'Por segmento', segmento: f.segmento, litros: f.litros, usd: f.usd, bs: f.bs }));
  const detalle = lineas.map(l => ({ bloque: 'Detalle', ...l }));

  const totales = {
    litros: lineas.reduce((s, l) => s + l.litros, 0),
    usd: lineas.reduce((s, l) => s + l.usd, 0),
    bs: lineas.reduce((s, l) => s + l.bs, 0),
    despachos: lineas.length
  };

  return { data: [...porDia, ...porPlanta, ...porSegmento, ...detalle], totales, error: null };
}

async function cargarRubros(desde, hasta) {
  const [{ data: calibres }, { data: segmentos }] = await Promise.all([
    sb.from('calibre').select('id, nombre'),
    sb.from('segmento').select('id, nombre')
  ]);
  const nombreCalibre = new Map((calibres || []).map(c => [c.id, c.nombre]));
  const nombreSegmento = new Map((segmentos || []).map(s => [s.id, s.nombre]));

  const acumulado = new Map();
  let salto = 0;
  for (;;) {
    const { data, error } = await sb.from('venta_detalle')
      .select('tipo, calibre_id, cantidad, litros, subtotal_usd, venta:venta_id!inner(fecha_negocio, segmento_id, tasa_cambio, estado)')
      .gte('venta.fecha_negocio', desde)
      .lte('venta.fecha_negocio', hasta)
      .order('venta(fecha_negocio)', { ascending: false })
      .order('venta_id', { ascending: true })
      .order('linea', { ascending: true })
      .range(salto, salto + PAGINA_API - 1);
    if (error) return { data: [], error };
    const lote = data || [];
    lote.forEach(d => {
      if (d.venta && d.venta.estado && d.venta.estado !== 'emitida') return;
      const esGranel = d.tipo === 'granel';
      const bloque = esGranel ? 'Granel' : 'Recarga';
      const nombre = esGranel
        ? (nombreSegmento.get(d.venta ? d.venta.segmento_id : null) || 'Sin segmento')
        : (nombreCalibre.get(d.calibre_id) || 'Sin calibre');
      const clave = bloque + '|' + nombre;
      const previo = acumulado.get(clave) || { bloque, detalle: nombre, unidades: esGranel ? null : 0, litros: 0, usd: 0, bs: 0 };
      if (!esGranel) previo.unidades = (previo.unidades || 0) + Number(d.cantidad || 0);
      previo.litros += Number(d.litros || 0);
      previo.usd += Number(d.subtotal_usd || 0);
      previo.bs += Number(d.subtotal_usd || 0) * Number(d.venta ? d.venta.tasa_cambio : 0);
      acumulado.set(clave, previo);
    });
    if (lote.length < PAGINA_API) break;
    salto += PAGINA_API;
  }

  const filas = Array.from(acumulado.values()).sort((a, b) => {
    if (a.bloque !== b.bloque) return a.bloque === 'Recarga' ? -1 : 1;
    return String(a.detalle).localeCompare(String(b.detalle));
  });
  return { data: filas, error: null };
}

async function resumenVentasDelPeriodo(desde, hasta) {
  const [resVen, resPag, resNota] = await Promise.all([
    traerPorDias('v_ventas_periodo', 'fecha_negocio', desde, hasta),
    traerPorDias('pago', 'fecha_negocio', desde, hasta),
    traerPorDias('nota_diferencial', 'fecha_negocio', desde, hasta)
  ]);
  if (resVen.error) return { data: [], error: resVen.error };
  if (resPag.error) return { data: [], error: resPag.error };

  const dias = new Map();
  const dia = (f) => {
    const clave = String(f).slice(0, 10);
    if (!dias.has(clave)) dias.set(clave, {
      fecha: clave, vendido_usd: 0, vendido_ves: 0, litros: 0, contado_usd: 0, credito_usd: 0,
      nota_diferencia: 0,
      cobrado_efectivo: 0, cobrado_transferencia: 0, cobrado_pago_movil: 0, cobrado_tarjeta: 0, cobrado_total: 0
    });
    return dias.get(clave);
  };

  (resVen.data || []).forEach(v => {
    if (v.estado && v.estado !== 'emitida') return;
    const d = dia(v.fecha_negocio);
    d.vendido_usd += Number(v.monto_usd || 0);
    d.vendido_ves += Number(v.monto_ves || 0);
    d.litros += Number(v.litros || 0);
    if (v.condicion_pago === 'credito') d.credito_usd += Number(v.monto_usd || 0);
    else d.contado_usd += Number(v.monto_usd || 0);
  });

  (resPag.data || []).forEach(p => {
    if (p.estado && p.estado !== 'activo') return;
    const d = dia(p.fecha_negocio);
    const monto = Number(p.monto_ves || 0);
    if (p.metodo === 'efectivo') d.cobrado_efectivo += monto;
    else if (p.metodo === 'transferencia') d.cobrado_transferencia += monto;
    else if (p.metodo === 'pago_movil') d.cobrado_pago_movil += monto;
    else if (p.metodo === 'tarjeta') d.cobrado_tarjeta += monto;
    if (p.metodo !== 'credito') d.cobrado_total += monto;
  });

  // Diferencia cambiaria: va aparte, no se suma a lo cobrado.
  (resNota.data || []).forEach(n => {
    if (n.estado && n.estado !== 'emitida') return;
    dia(n.fecha_negocio).nota_diferencia += Number(n.diferencia_ves || 0);
  });

  return { data: Array.from(dias.values()).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))), error: null };
}

async function cargarDetalleVentas(desde, hasta) {
  const [{ data: calibres }] = await Promise.all([sb.from('calibre').select('id, nombre')]);
  const nombreCalibre = new Map((calibres || []).map(c => [c.id, c.nombre]));
  const filas = [];
  let salto = 0;
  for (;;) {
    const { data, error } = await sb.from('venta_detalle')
      .select('linea, tipo, cantidad, litros, precio_unitario_usd, subtotal_usd, calibre_id, venta:venta_id!inner(numero_visible, fecha_negocio, estado, cliente:cliente_id(nombre), planta:planta_id(nombre))')
      .eq('venta.estado', 'emitida')
      .gte('venta.fecha_negocio', desde)
      .lte('venta.fecha_negocio', hasta)
      .order('venta(fecha_negocio)', { ascending: false })
      .order('venta_id', { ascending: true })
      .order('linea', { ascending: true })
      .range(salto, salto + PAGINA_API - 1);
    if (error) return { data: filas, error };
    const lote = data || [];
    lote.forEach(d => filas.push({
      fecha: d.venta ? d.venta.fecha_negocio : null,
      factura: d.venta ? d.venta.numero_visible : '—',
      planta: d.venta && d.venta.planta ? d.venta.planta.nombre : '—',
      cliente: d.venta && d.venta.cliente ? d.venta.cliente.nombre : '—',
      tipo_venta: d.tipo,
      calibre: d.calibre_id ? (nombreCalibre.get(d.calibre_id) || '—') : 'Granel',
      cantidad: d.cantidad,
      litros: d.litros,
      precio: d.precio_unitario_usd,
      subtotal: d.subtotal_usd
    }));
    if (lote.length < PAGINA_API) break;
    salto += PAGINA_API;
  }
  return { data: filas, error: null };
}

function isoDe(fecha) {
  const d = new Date(fecha);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

async function exportarReporte() {
  const filas = estado.reporteFilas || [];
  const meta = estado.reporteMeta;
  if (!meta || !filas.length) { toast('No hay filas para exportar.', 'err'); return; }
  if (typeof XLSX === 'undefined') { toast('No se pudo cargar el generador de Excel.', 'err'); return; }

  const aoa = [meta.columnas.map(col => col[1])];
  filas.forEach(f => {
    aoa.push(meta.columnas.map(([k, , tipo]) => {
      const v = f[k];
      if (v === null || v === undefined || v === '') return null;
      if (tipo === 'fecha') {
        const dt = new Date(String(v).length <= 10 ? v + 'T12:00:00' : v);
        return isNaN(dt) ? String(v) : dt;
      }
      if (tipo && tipo !== 'movimiento') return Number(v);
      return String(v);
    }));
  });

  const hoja = XLSX.utils.aoa_to_sheet(aoa);
  hoja['!cols'] = meta.columnas.map(col => ({ wch: Math.max(12, Math.min(28, col[1].length + 6)) }));
  meta.columnas.forEach(([, , tipo], idx) => {
    if (tipo !== 'fecha') return;
    for (let fila = 2; fila <= aoa.length; fila++) {
      const celda = hoja[XLSX.utils.encode_cell({ r: fila - 1, c: idx })];
      if (celda && (celda.t === 'd' || celda.t === 'n')) celda.z = 'dd/mm/yyyy';
    }
  });

  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, meta.titulo.slice(0, 28));

  // Ventas: el libro lleva siempre las dos hojas, General y Detalle
  if (meta.clave === 'ventas' || meta.clave === 'ventas_detalle') {
    const desde = $('#rep-desde').value || meta.desde;
    const hasta = $('#rep-hasta').value || meta.hasta;
    const [resumen, detalle] = await Promise.all([
      resumenVentasDelPeriodo(desde, hasta),
      cargarDetalleVentas(desde, hasta)
    ]);
    const hojaDe = (config, datos) => {
      const aoa = [config.columnas.map(c => c[1])];
      datos.forEach(f => aoa.push(config.columnas.map(([k, , tipo]) => {
        const v = f[k];
        if (v === null || v === undefined || v === '') return null;
        if (tipo === 'fecha') {
          const dt = new Date(String(v).length <= 10 ? v + 'T12:00:00' : v);
          return isNaN(dt) ? String(v) : dt;
        }
        if (tipo && tipo !== 'movimiento') return Number(v);
        return String(v);
      })));
      const h = XLSX.utils.aoa_to_sheet(aoa);
      config.columnas.forEach(([, , tipo], idx) => {
        if (tipo !== 'fecha') return;
        for (let fila = 2; fila <= aoa.length; fila++) {
          const celda = h[XLSX.utils.encode_cell({ r: fila - 1, c: idx })];
          if (celda && (celda.t === 'd' || celda.t === 'n')) celda.z = 'dd/mm/yyyy';
        }
      });
      return h;
    };
    const general = hojaDe(REPORTES.ventas, resumen.data || []);
    const detalleHoja = hojaDe(REPORTES.ventas_detalle, detalle.data || []);
    const libroVentas = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libroVentas, general, 'General');
    XLSX.utils.book_append_sheet(libroVentas, detalleHoja, 'Detalle');
    XLSX.writeFile(libroVentas, 'reporte-ventas-' + desde + '_' + hasta + '.xlsx');
    toast('Reporte de ventas exportado (General y Detalle).');
    return;
  }
  XLSX.writeFile(libro, 'reporte-' + meta.clave + '-' + meta.desde + '_' + meta.hasta + '.xlsx');
  toast('Reporte exportado.');
}

/* --------------------------------------------------------------- despachos */

function hoyLocalISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function pintarDespachos() {
  const plantas = (estado.plantas || [])
    .map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('');
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Despachos</h1>
        <p>Los pedidos que salen en camión: quién los lleva y en qué estado van.</p>
      </div>
    </div>
    ${avisoSinPerfil()}
    <div class="card" style="padding:14px 16px;margin-bottom:14px">
      <div class="kardex-head" style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div>
          <h2 style="font-size:15px;margin:0 0 4px">Ruta del día</h2>
          <p class="hint" style="margin:0">Elegí la planta, los pedidos que salen y el chofer. El orden de las paradas lo arma el sistema.</p>
        </div>
      </div>
      <div class="fiscal-filtros" style="margin-top:12px">
        <label>Planta<select id="plan-planta">${plantas}</select></label>
        <label>Fecha<input id="plan-fecha" type="date" value="${hoyLocalISO()}"></label>
        <label>Prestador<select id="plan-prestador"></select></label>
        <label>Chofer<select id="plan-chofer"></select></label>
        <label>Camión<select id="plan-camion"></select></label>
      </div>
      <div class="ruta-grid">
        <div>
          <h3 style="font-size:14px;margin:14px 0 8px">Pedidos en despacho de esta planta</h3>
          <div id="plan-pedidos"><div class="skel">Cargando pedidos…</div></div>
          <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
            <button class="btn btn-outline btn-sm" id="plan-armar">Armar ruta</button>
            <button class="btn btn-outline btn-sm" id="plan-guardar">Guardar ruta</button>
          </div>
        </div>
        <div>
          <h3 style="font-size:14px;margin:14px 0 8px">Paradas en orden</h3>
          <div id="plan-paradas"><div class="empty">Todavía no hay paradas.</div></div>
        </div>
      </div>
      <div id="plan-mapa" style="height:380px;border-radius:12px;overflow:hidden;margin-top:14px"></div>
    </div>
    <div class="card" id="lista-despachos"><div class="skel">Cargando despachos…</div></div>`;

  $('#plan-planta').addEventListener('change', () => cargarPlanRuta());
  $('#plan-fecha').addEventListener('change', () => cargarPlanRuta());
  $('#plan-prestador').addEventListener('change', actualizarChoferesPlan);
  $('#plan-armar').addEventListener('click', armarRuta);
  $('#plan-guardar').addEventListener('click', guardarRutaPlan);
  cargarDespachos();
  cargarPlanRuta();
}

/* ------------------------------------------------- ruta del día por planta */

const PLAN = { planta: '', fecha: '', pedidos: [], paradas: [], mapa: null, capa: null };

function distancia(a, b) {
  const dLat = (a[0] - b[0]) * 111.32;
  const dLng = (a[1] - b[1]) * 111.32 * Math.cos((a[0] + b[0]) / 2 * Math.PI / 180);
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

async function cargarPlanRuta() {
  PLAN.planta = ($('#plan-planta') || {}).value || '';
  PLAN.fecha = ($('#plan-fecha') || {}).value || hoyLocalISO();
  PLAN.paradas = [];

  const [{ data: prestadores }, { data: choferes }, { data: camiones }, { data: pedidos }] = await Promise.all([
    sb.from('prestador').select('id, nombre').eq('activo', true).order('nombre'),
    sb.from('chofer').select('id, nombre, prestador_id').eq('activo', true).order('nombre'),
    sb.from('camion').select('id, placa, prestador_id').eq('activo', true).order('placa'),
    sb.from('pedido')
      .select('id, numero_visible, monto_usd, entrega_direccion, entrega_lat, entrega_lng, cliente:cliente_id(nombre)')
      .eq('planta_id', PLAN.planta).eq('estado', 'en_despacho')
      .order('fecha', { ascending: true }).limit(200)
  ]);

  estado.prestadores = prestadores || [];
  estado.choferesRuta = choferes || [];
  estado.camionesRuta = camiones || [];
  PLAN.pedidos = pedidos || [];

  $('#plan-prestador').innerHTML = (estado.prestadores || [])
    .map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('') || '<option value="">Sin prestadores</option>';
  actualizarChoferesPlan();

  // Si ya hay una ruta planificada para esta planta y este día, se abre para editar.
  const { data: ruta } = await sb.from('ruta')
    .select('id, chofer_id, prestador_id, camion_id, ruta_parada(pedido_id, orden)')
    .eq('planta_id', PLAN.planta).eq('fecha', PLAN.fecha).eq('estado', 'planificada')
    .order('creado_en', { ascending: false }).limit(1).maybeSingle();

  if (ruta) {
    PLAN.paradas = (ruta.ruta_parada || []).sort((a, b) => a.orden - b.orden).map(x => x.pedido_id);
    if (ruta.prestador_id) $('#plan-prestador').value = ruta.prestador_id;
    actualizarChoferesPlan();
    if (ruta.chofer_id) $('#plan-chofer').value = ruta.chofer_id;
    if (ruta.camion_id) $('#plan-camion').value = ruta.camion_id;
  }

  pintarPedidosPlan();
  pintarParadasPlan();
  pintarMapaPlan();
}

function actualizarChoferesPlan() {
  const pid = ($('#plan-prestador') || {}).value || '';
  const ch = (estado.choferesRuta || []).filter(c => !c.prestador_id || c.prestador_id === pid);
  $('#plan-chofer').innerHTML = ch.length
    ? ch.map(c => `<option value="${c.id}">${escapar(c.nombre)}</option>`).join('')
    : '<option value="">Sin choferes</option>';
  const ca = (estado.camionesRuta || []).filter(c => c.prestador_id === pid);
  $('#plan-camion').innerHTML = '<option value="">Sin camión</option>' +
    ca.map(c => `<option value="${c.id}">${escapar(c.placa)}</option>`).join('');
}

function pintarPedidosPlan() {
  const cont = $('#plan-pedidos');
  if (!PLAN.pedidos.length) {
    cont.innerHTML = '<div class="empty">No hay pedidos en despacho en esta planta.</div>';
    return;
  }
  cont.innerHTML = `<div class="ruta-lista">${PLAN.pedidos.map(p => {
    return `<label class="ruta-item" style="cursor:pointer">
      <div style="display:flex;gap:10px;align-items:flex-start">
        <input type="checkbox" data-plan-ped="${p.id}" checked>
        <div>
          <div class="cell-name">${escapar(p.numero_visible || '—')}</div>
          <div class="cell-mail">${escapar((p.cliente && p.cliente.nombre) || '')} · ${escapar(p.entrega_direccion || 'sin dirección')}</div>
        </div>
      </div>
      <span class="cell-mail">USD ${fmtNum(p.monto_usd, 2)}</span>
    </label>`;
  }).join('')}</div>`;
}

function leerSeleccion() {
  return [...document.querySelectorAll('[data-plan-ped]')].filter(c => c.checked).map(c => c.getAttribute('data-plan-ped'));
}

function armarRuta() {
  const ids = leerSeleccion();
  if (!ids.length) { toast('Marcá al menos un pedido.', 'err'); return; }

  const planta = (estado.plantas || []).find(p => p.id === PLAN.planta) || {};
  const origen = [Number(planta.latitud || 0), Number(planta.longitud || 0)];
  const pendientes = ids.map(id => {
    const p = PLAN.pedidos.find(x => x.id === id) || {};
    return { id, punto: [Number(p.entrega_lat || 0), Number(p.entrega_lng || 0)] };
  });

  const orden = [];
  let actual = origen;
  while (pendientes.length) {
    let mejor = 0;
    for (let i = 1; i < pendientes.length; i++) {
      if (distancia(actual, pendientes[i].punto) < distancia(actual, pendientes[mejor].punto)) mejor = i;
    }
    const elegido = pendientes.splice(mejor, 1)[0];
    orden.push(elegido.id);
    actual = elegido.punto;
  }

  PLAN.paradas = orden;
  pintarParadasPlan();
  pintarMapaPlan();
  toast(`Ruta armada con ${orden.length} paradas. Revisala y guardá.`);
}

function pintarParadasPlan() {
  const cont = $('#plan-paradas');
  if (!PLAN.paradas.length) {
    cont.innerHTML = '<div class="empty">Todavía no hay paradas.</div>';
    return;
  }
  cont.innerHTML = `<ol class="ruta-paradas">${PLAN.paradas.map((id, i) => {
    const p = PLAN.pedidos.find(x => x.id === id) || {};
    return `<li>
      <div>
        <div class="cell-name">${i + 1}. ${escapar(p.numero_visible || '—')}</div>
        <div class="cell-mail">${escapar((p.cliente && p.cliente.nombre) || '')}</div>
      </div>
      <div class="ruta-item-der">
        <button class="btn btn-outline btn-sm" data-plan-subir="${i}" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button class="btn btn-outline btn-sm" data-plan-bajar="${i}" ${i === PLAN.paradas.length - 1 ? 'disabled' : ''}>↓</button>
      </div>
    </li>`;
  }).join('')}</ol>`;
  cont.querySelectorAll('[data-plan-subir]').forEach(b => b.addEventListener('click', () => {
    const i = Number(b.getAttribute('data-plan-subir'));
    [PLAN.paradas[i - 1], PLAN.paradas[i]] = [PLAN.paradas[i], PLAN.paradas[i - 1]];
    pintarParadasPlan(); pintarMapaPlan();
  }));
  cont.querySelectorAll('[data-plan-bajar]').forEach(b => b.addEventListener('click', () => {
    const i = Number(b.getAttribute('data-plan-bajar'));
    [PLAN.paradas[i + 1], PLAN.paradas[i]] = [PLAN.paradas[i], PLAN.paradas[i + 1]];
    pintarParadasPlan(); pintarMapaPlan();
  }));
}

function pintarMapaPlan() {
  const el = document.getElementById('plan-mapa');
  if (!el || typeof L === 'undefined') return;

  if (!PLAN.mapa) {
    PLAN.mapa = L.map(el, { scrollWheelZoom: false }).setView([8.28, -62.75], 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18, attribution: '&copy; OpenStreetMap'
    }).addTo(PLAN.mapa);
    PLAN.capa = L.layerGroup().addTo(PLAN.mapa);
  }
  PLAN.capa.clearLayers();

  const planta = (estado.plantas || []).find(p => p.id === PLAN.planta) || {};
  const puntos = [];
  if (planta.latitud && planta.longitud) {
    const ll = [Number(planta.latitud), Number(planta.longitud)];
    L.circleMarker(ll, { radius: 7, color: '#0f2f1f', fillColor: '#0f2f1f', fillOpacity: 1 })
      .bindPopup('Planta').addTo(PLAN.capa);
    puntos.push(ll);
  }
  PLAN.paradas.forEach((id, i) => {
    const p = PLAN.pedidos.find(x => x.id === id);
    if (!p || p.entrega_lat == null || p.entrega_lng == null) return;
    const ll = [Number(p.entrega_lat), Number(p.entrega_lng)];
    L.marker(ll, { icon: L.divIcon({ className: 'pin-ruta', html: String(i + 1), iconSize: [26, 26], iconAnchor: [13, 13] }) })
      .bindPopup(`${i + 1}. ${p.numero_visible || ''}<br>${(p.cliente && p.cliente.nombre) || ''}`).addTo(PLAN.capa);
    puntos.push(ll);
  });
  if (puntos.length > 1) {
    L.polyline(puntos, { color: '#2f6b46', weight: 3, opacity: 0.8 }).addTo(PLAN.capa);
    PLAN.mapa.fitBounds(puntos, { padding: [30, 30] });
  } else if (puntos.length === 1) {
    PLAN.mapa.setView(puntos[0], 13);
  }
  setTimeout(() => PLAN.mapa && PLAN.mapa.invalidateSize(), 150);
}

async function guardarRutaPlan() {
  if (!PLAN.paradas.length) { toast('Armá la ruta primero.', 'err'); return; }
  const chofer = ($('#plan-chofer') || {}).value || '';
  if (!chofer) { toast('Elegí el chofer de la ruta.', 'err'); return; }

  const { error } = await sb.rpc('fn_ruta_guardar', {
    p_planta_id: PLAN.planta,
    p_fecha: PLAN.fecha,
    p_prestador_id: ($('#plan-prestador') || {}).value || null,
    p_chofer_id: chofer,
    p_camion_id: ($('#plan-camion') || {}).value || null,
    p_paradas: PLAN.paradas.map(id => ({ pedido_id: id })),
    p_observaciones: null
  });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Ruta guardada. El chofer la ve en su app.');
}

async function cargarDespachos() {
  const cont = $('#lista-despachos');
  if (!cont) return;

  const { data, error } = await sb.from('pedido')
    .select('id, numero_visible, fecha, monto_usd, estado, cliente:cliente_id(nombre, comunidad:comunidad_id(nombre)), planta:planta_id(nombre)')
    .in('estado', ['pendiente', 'en_despacho'])
    .order('fecha', { ascending: true })
    .limit(300);

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los despachos.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  const filas = data || [];
  if (!filas.length) {
    cont.innerHTML = `<div class="empty">No hay pedidos pendientes de despacho.<br><small>Los pedidos aparecen aquí en cuanto se registran.</small></div>`;
    return;
  }

  // Cómo se entrega cada pedido: a domicilio o retirado en la planta.
  const { data: despachos } = await sb.from('despacho')
    .select('pedido_id, tipo_entrega, retirado_por_nombre, retirado_por_documento, estado')
    .in('pedido_id', filas.map(p => p.id))
    .neq('estado', 'anulado');
  const porPedido = {};
  (despachos || []).forEach(d => { porPedido[d.pedido_id] = d; });

  const entregaTexto = (p) => {
    const d = porPedido[p.id];
    if (!d) return 'Sin definir';
    if (d.tipo_entrega === 'retiro') {
      return 'Retiro en planta' + (d.retirado_por_nombre ? ' · ' + d.retirado_por_nombre : '')
        + (d.retirado_por_documento ? ' (' + d.retirado_por_documento + ')' : '');
    }
    return 'A domicilio';
  };

  cont.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Pedido</th><th>Fecha</th><th>Planta</th><th>Cliente</th><th>Comunidad</th><th>Monto</th><th>Entrega</th><th>Estado</th><th></th></tr></thead>
        <tbody>${filas.map(p => `<tr>
          <td data-label="Pedido">${escapar(p.numero_visible || '—')}</td>
          <td data-label="Fecha">${fmtFechaCorta(p.fecha)}</td>
          <td data-label="Planta">${escapar(p.planta ? p.planta.nombre : '—')}</td>
          <td data-label="Cliente">${escapar(p.cliente ? p.cliente.nombre : '—')}</td>
          <td data-label="Comunidad">${escapar(p.cliente && p.cliente.comunidad ? p.cliente.comunidad.nombre : '—')}</td>
          <td data-label="Monto">$ ${fmtNum(p.monto_usd, 2)}</td>
          <td data-label="Entrega">${escapar(entregaTexto(p))}</td>
          <td data-label="Estado">${escapar(p.estado)}</td>
          <td>
            ${p.estado === 'pendiente'
              ? `<button class="btn btn-sm btn-primary" data-despachar="${p.id}">Despachar o retirar</button>`
              : `<button class="btn btn-sm btn-outline" data-entregar="${p.id}">Entregar</button>`}
          </td>
        </tr>`).join('')}</tbody>
      </table>
    </div>
    <p class="hint" style="padding:12px 16px 16px">${filas.length} pedido(s) por despachar o en ruta.</p>`;

  cont.querySelectorAll('button[data-despachar]').forEach(b =>
    b.addEventListener('click', () => abrirModalDespacho(b.dataset.despachar)));
  cont.querySelectorAll('button[data-entregar]').forEach(b =>
    b.addEventListener('click', () => entregarPedido(b.dataset.entregar)));
}

async function abrirModalDespacho(pedidoId) {
  const [{ data: prestadores }, { data: choferes }, { data: camiones }, { data: pedido }] = await Promise.all([
    sb.from('prestador').select('id, nombre').eq('activo', true).order('nombre'),
    sb.from('chofer').select('id, nombre, prestador_id').eq('activo', true).order('nombre'),
    sb.from('camion').select('id, placa, prestador_id').eq('activo', true).order('placa'),
    sb.from('pedido').select('id, numero_visible, cliente:cliente_id(nombre)').eq('id', pedidoId).single()
  ]);

  estado.despPrestadores = prestadores || [];
  estado.despChoferes = choferes || [];
  estado.despCamiones = camiones || [];
  estado.despPedido = pedidoId;

  $('#desp-pedido-texto').textContent = pedido
    ? `Pedido ${pedido.numero_visible || ''} · ${pedido.cliente ? pedido.cliente.nombre : ''}`
    : '';

  $('#desp-prestador').innerHTML = (estado.despPrestadores || [])
    .map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('');
  actualizarChoferesCamion();

  const ahora = new Date();
  ahora.setMinutes(ahora.getMinutes() - ahora.getTimezoneOffset());
  const ahoraLocal = ahora.toISOString().slice(0, 16);
  $('#desp-fecha').value = ahoraLocal;
  if ($('#desp-fecha-retiro')) $('#desp-fecha-retiro').value = ahoraLocal;
  if ($('#desp-retiro-nombre')) $('#desp-retiro-nombre').value = '';
  if ($('#desp-retiro-documento')) $('#desp-retiro-documento').value = '';
  if ($('#desp-tipo')) { $('#desp-tipo').value = 'domicilio'; $('#desp-tipo').onchange = actualizarTipoEntrega; }
  actualizarTipoEntrega();
  $('#desp-observaciones').value = '';
  $('#desp-error').hidden = true;
  $('#dlg-despacho').showModal();
}

/* Dos formas de entregar un pedido: con camión y chofer, o retiro en planta
   (viene el cliente, sin prestador ni chofer, y se anota quién se lo llevó). */
function actualizarTipoEntrega() {
  const retiro = $('#desp-tipo') && $('#desp-tipo').value === 'retiro';
  if ($('#desp-domicilio-wrap')) $('#desp-domicilio-wrap').hidden = retiro;
  if ($('#desp-retiro-wrap')) $('#desp-retiro-wrap').hidden = !retiro;
  const btn = $('#desp-guardar');
  if (btn) btn.textContent = retiro ? 'Entregar en planta' : 'Despachar';
}

function actualizarChoferesCamion() {
  const prestadorId = $('#desp-prestador').value;
  const choferes = (estado.despChoferes || []).filter(c => c.prestador_id === prestadorId);
  const camiones = (estado.despCamiones || []).filter(c => c.prestador_id === prestadorId);
  $('#desp-chofer').innerHTML = choferes.length
    ? choferes.map(c => `<option value="${c.id}">${escapar(c.nombre)}</option>`).join('')
    : '<option value="">Sin chofer de este prestador</option>';
  $('#desp-camion').innerHTML = '<option value="">Sin camión</option>' +
    camiones.map(c => `<option value="${c.id}">${escapar(c.placa)}</option>`).join('');
}

async function guardarDespacho() {
  const err = $('#desp-error');
  mostrarError(err, '');

  if ($('#desp-tipo') && $('#desp-tipo').value === 'retiro') {
    const nombre = $('#desp-retiro-nombre').value.trim();
    const documento = $('#desp-retiro-documento').value.trim();
    if (nombre.length < 3) return mostrarError(err, 'Escribe el nombre de quien retira el pedido.');
    if (documento.length < 5) return mostrarError(err, 'Escribe la cédula o el RIF de quien retira.');
    const fechaRetiro = $('#desp-fecha-retiro').value
      ? new Date($('#desp-fecha-retiro').value).toISOString()
      : new Date().toISOString();

    const boton = $('#desp-guardar');
    boton.disabled = true; boton.textContent = 'Registrando…';
    const { error } = await sb.rpc('fn_retirar_pedido', {
      p_pedido_id: estado.despPedido,
      p_nombre: nombre,
      p_documento: documento,
      p_fecha: fechaRetiro
    });
    boton.disabled = false; boton.textContent = 'Entregar en planta';
    if (error) return mostrarError(err, traducirError(error));
    $('#dlg-despacho').close();
    toast('Pedido entregado en planta.');
    cargarDespachos();
    return;
  }

  const prestadorId = $('#desp-prestador').value;
  const choferId = $('#desp-chofer').value;
  if (!prestadorId) return mostrarError(err, 'Elige el prestador.');
  if (!choferId) return mostrarError(err, 'Elige el chofer.');

  const btn = $('#desp-guardar');
  btn.disabled = true; btn.textContent = 'Despachando…';

  const fecha = $('#desp-fecha').value ? new Date($('#desp-fecha').value).toISOString() : new Date().toISOString();
  const { error } = await sb.rpc('fn_despachar_pedido', {
    p_pedido_id: estado.despPedido,
    p_prestador_id: prestadorId,
    p_chofer_id: choferId,
    p_camion_id: $('#desp-camion').value || null,
    p_fecha: fecha,
    p_observaciones: $('#desp-observaciones').value.trim() || null
  });

  btn.disabled = false; btn.textContent = 'Despachar';
  if (error) return mostrarError(err, traducirError(error));
  $('#dlg-despacho').close();
  toast('Pedido despachado.');
  cargarDespachos();
}

async function entregarPedido(pedidoId) {
  const { error } = await sb.rpc('fn_entregar_pedido', { p_pedido_id: pedidoId });
  if (error) { toast(traducirError(error), 'err'); return; }
  toast('Pedido entregado.');
  cargarDespachos();
}

/* --------------------------------------------------------------- cisternas */

function pintarCisternas() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Cisternas</h1>
        <p>El gas que entra a cada planta, con su guía y su nivel de tanque.</p>
      </div>
      <div class="spacer"></div>
      <button class="btn btn-primary" id="btn-nueva-cisterna">Registrar cisterna</button>
    </div>
    ${avisoSinPerfil()}
    <div class="card" id="lista-cisternas"><div class="skel">Cargando cisternas…</div></div>`;

  $('#btn-nueva-cisterna').addEventListener('click', abrirModalCisterna);
  cargarCisternas();
}

async function cargarCisternas() {
  const cont = $('#lista-cisternas');
  if (!cont) return;

  const { data, error } = await sb.from('cisterna')
    .select('id, fecha, numero_guia, proveedor_gas, placa, conductor, galones_guia, galones_recibidos, litros_recibidos, base_calculo, planta:planta_id(nombre), tanque:tanque_id(codigo)')
    .order('fecha', { ascending: false })
    .limit(200);

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar las cisternas.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  const filas = data || [];
  if (!filas.length) {
    cont.innerHTML = `<div class="empty">Todavía no hay cisternas registradas.<br><small>Sin cisterna no entra gas: aquí se registra cada llegada.</small></div>`;
    return;
  }

  cont.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Fecha</th><th>Planta</th><th>Tanque</th><th>Proveedor</th><th>Guía</th><th>Placa</th><th>Conductor</th><th>Galones</th><th>Litros</th><th>Base</th></tr></thead>
        <tbody>${filas.map(c => `<tr>
          <td data-label="Fecha">${fmtFechaCorta(c.fecha)}</td>
          <td data-label="Planta">${escapar(c.planta ? c.planta.nombre : '—')}</td>
          <td data-label="Tanque">${escapar(c.tanque ? c.tanque.codigo : '—')}</td>
          <td data-label="Proveedor">${escapar(c.proveedor_gas || '—')}</td>
          <td data-label="Guía">${escapar(c.numero_guia || '—')}</td>
          <td data-label="Placa">${escapar(c.placa || '—')}</td>
          <td data-label="Conductor">${escapar(c.conductor || '—')}</td>
          <td data-label="Galones">${fmtNum(c.galones_recibidos, 3)}</td>
          <td data-label="Litros">${fmtNum(c.litros_recibidos, 3)} L</td>
          <td data-label="Base">${escapar(c.base_calculo || '—')}</td>
        </tr>`).join('')}</tbody>
      </table>
    </div>
    <p class="hint" style="padding:12px 16px 16px">${filas.length} cisterna(s).</p>`;
}

async function abrirModalCisterna() {
  $('#cis-planta').innerHTML = (estado.plantas || [])
    .map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('');
  const wrap = $('#cis-planta-wrap');
  if (wrap) wrap.hidden = (estado.plantas || []).length === 1;

  $('#cis-fecha').value = hoyISO();
  $('#cis-galones').value = '';
  $('#cis-guia').value = '';
  $('#cis-proveedor').value = '';
  $('#cis-placa').value = '';
  $('#cis-conductor').value = '';
  $('#cis-observaciones').value = '';
  $('#cis-error').hidden = true;
  $('#dlg-cisterna').showModal();
}

async function guardarCisterna() {
  const err = $('#cis-error');
  mostrarError(err, '');
  const plantaId = $('#cis-planta').value;
  const galones = parseFloat($('#cis-galones').value || '0');
  const fecha = $('#cis-fecha').value;
  if (!plantaId) return mostrarError(err, 'Elige la planta.');
  if (!(galones > 0)) return mostrarError(err, 'Escribe los galones recibidos.');
  if (!fecha) return mostrarError(err, 'Elige la fecha.');

  const btn = $('#cis-guardar');
  btn.disabled = true; btn.textContent = 'Registrando…';

  const { data, error } = await sb.rpc('fn_registrar_ingreso_cisterna', {
    p_planta_id: plantaId,
    p_galones: galones,
    p_numero_guia: $('#cis-guia').value.trim() || null,
    p_proveedor_gas: $('#cis-proveedor').value.trim() || null,
    p_placa: $('#cis-placa').value.trim() || null,
    p_conductor: $('#cis-conductor').value.trim() || null,
    p_fecha: new Date(fecha + 'T12:00:00').toISOString(),
    p_observaciones: $('#cis-observaciones').value.trim() || null
  });

  btn.disabled = false; btn.textContent = 'Registrar cisterna';
  if (error) return mostrarError(err, traducirError(error));

  const { data: mov } = await sb.from('kardex_tanque')
    .select('saldo_litros, litros')
    .eq('cisterna_id', data)
    .limit(1);

  const litros = mov && mov[0] ? Number(mov[0].litros) : null;
  const saldo = mov && mov[0] ? Number(mov[0].saldo_litros) : null;

  $('#dlg-cisterna').close();
  toast(litros !== null
    ? `Cisterna registrada: entran ${fmtNum(litros, 3)} L` + (saldo !== null ? ` y el tanque queda en ${fmtNum(saldo, 3)} L.` : '.')
    : 'Cisterna registrada.');
  cargarCisternas();
}

/* ------------------------------------------------------------- rendiciones */

function pintarRendiciones() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Rendiciones</h1>
        <p>El efectivo que cada chofer entrega después de cobrar en la calle.</p>
      </div>
      <div class="spacer"></div>
      <button class="btn btn-primary" id="btn-nueva-rendicion">Registrar rendición</button>
    </div>
    ${avisoSinPerfil()}
    <div class="card" id="lista-rendiciones"><div class="skel">Cargando rendiciones…</div></div>`;

  $('#btn-nueva-rendicion').addEventListener('click', abrirModalRendicion);
  cargarRendiciones();
}

async function cargarRendiciones() {
  const cont = $('#lista-rendiciones');
  if (!cont) return;

  const { data, error } = await sb.from('rendicion')
    .select('id, fecha, monto_esperado_ves, monto_entregado_ves, diferencia_ves, estado, observaciones, planta:planta_id(nombre), chofer:chofer_id(nombre), punto:punto_cobro_id(nombre, codigo)')
    .order('fecha', { ascending: false })
    .limit(200);

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar las rendiciones.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  const filas = data || [];
  if (!filas.length) {
    cont.innerHTML = `<div class="empty">Todavía no hay rendiciones.<br><small>Se registran cuando el chofer entrega lo cobrado.</small></div>`;
    return;
  }

  cont.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Fecha</th><th>Planta</th><th>Punto de cobro</th><th>Chofer</th><th>Esperado</th><th>Entregado</th><th>Diferencia</th><th>Estado</th></tr></thead>
        <tbody>${filas.map(r => `<tr>
          <td data-label="Fecha">${fmtFechaCorta(r.fecha)}</td>
          <td data-label="Planta">${escapar(r.planta ? r.planta.nombre : '—')}</td>
          <td data-label="Punto de cobro">${r.punto ? escapar(r.punto.nombre) + ' (' + escapar(r.punto.codigo) + ')' : '—'}</td>
          <td data-label="Chofer">${escapar(r.chofer ? r.chofer.nombre : '—')}</td>
          <td data-label="Esperado">Bs ${fmtNum(r.monto_esperado_ves, 2)}</td>
          <td data-label="Entregado">Bs ${fmtNum(r.monto_entregado_ves, 2)}</td>
          <td data-label="Diferencia">Bs ${fmtNum(r.diferencia_ves, 2)}</td>
          <td data-label="Estado"><span class="badge ${r.estado === 'anulado' ? 'off' : ''}">${r.estado === 'anulado' ? 'Anulada' : 'Activa'}</span></td>
        </tr>`).join('')}</tbody>
      </table>
    </div>
    <p class="hint" style="padding:12px 16px 16px">${filas.length} rendición(es).</p>`;
}

async function abrirModalRendicion() {
  const [{ data: choferes }] = await Promise.all([
    sb.from('chofer').select('id, nombre').eq('activo', true).order('nombre')
  ]);
  estado.choferes = choferes || [];

  $('#rend-planta').innerHTML = (estado.plantas || [])
    .map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('');
  const wrap = $('#rend-planta-wrap');
  if (wrap) wrap.hidden = (estado.plantas || []).length === 1;

  $('#rend-chofer').innerHTML = '<option value="">Sin chofer</option>' +
    (estado.choferes || []).map(c => `<option value="${c.id}">${escapar(c.nombre)}</option>`).join('');
  $('#rend-fecha').value = hoyISO();
  $('#rend-monto').value = '';
  $('#rend-observaciones').value = '';
  $('#rend-error').hidden = true;

  // El punto de cobro es opcional: sólo aparece si el usuario tiene puntos en la planta.
  await cargarPuntosRendicion();
  const selPlanta = $('#rend-planta');
  if (selPlanta) selPlanta.onchange = cargarPuntosRendicion;

  $('#dlg-rendicion').showModal();
}

async function cargarPuntosRendicion() {
  const sel = $('#rend-punto');
  if (!sel) return;
  const plantaId = $('#rend-planta') ? $('#rend-planta').value : '';
  sel.innerHTML = '<option value="">Sin punto</option>';
  if (!plantaId) return;
  const { data } = await sb.rpc('fn_puntos_de_usuario', { p_planta_id: plantaId });
  (data || []).forEach(p => sel.insertAdjacentHTML('beforeend',
    `<option value="${p.id}">${escapar(p.nombre)} (${escapar(p.codigo)})</option>`));
}

async function guardarRendicion() {
  const err = $('#rend-error');
  mostrarError(err, '');
  const plantaId = $('#rend-planta').value;
  const monto = parseFloat($('#rend-monto').value || '0');
  if (!plantaId) return mostrarError(err, 'Elige la planta.');
  if (!(monto >= 0)) return mostrarError(err, 'Escribe el monto entregado.');

  const btn = $('#rend-guardar');
  btn.disabled = true; btn.textContent = 'Guardando…';

  const { error } = await sb.rpc('fn_registrar_rendicion', {
    p_planta_id: plantaId,
    p_fecha: $('#rend-fecha').value || hoyISO(),
    p_monto_entregado_ves: monto,
    p_chofer_id: $('#rend-chofer').value || null,
    p_observaciones: $('#rend-observaciones').value.trim() || null,
    p_punto_cobro_id: ($('#rend-punto') && $('#rend-punto').value) || null
  });

  btn.disabled = false; btn.textContent = 'Registrar';

  if (error) return mostrarError(err, traducirError(error));
  $('#dlg-rendicion').close();
  toast('Rendición registrada.');
  cargarRendiciones();
}

/* ----------------------------------------------------------- nuevo usuario */


const ROLES_CON_PLANTA = ['administrador_planta', 'usuario_planta'];

function abrirModalUsuario() {
  const dlg = $('#dlg-usuario');
  mostrarError($('#nu-error'), '');
  $('#nu-nombre').value = '';
  $('#nu-correo').value = '';
  $('#nu-clave').value = '';

  const soyMaster = (estado.roles || []).some(r => r.codigo === 'master');
  $('#nu-rol').innerHTML = estado.catalogoRoles
    .filter(r => r.codigo !== 'master' || soyMaster)
    .map(r => `<option value="${r.id}" data-codigo="${r.codigo}">${escapar(r.nombre)}</option>`)
    .join('');

  $('#nu-planta').innerHTML = estado.plantas
    .map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`)
    .join('');

  actualizarPlantaVisible();
  dlg.showModal();
  setTimeout(() => $('#nu-nombre').focus(), 60);
}

function actualizarPlantaVisible() {
  const opt = $('#nu-rol').selectedOptions[0];
  const codigo = opt ? opt.dataset.codigo : '';
  const conPlanta = ROLES_CON_PLANTA.includes(codigo);
  $('#nu-planta-wrap').hidden = !conPlanta;
  $('#nu-planta-hint').textContent = conPlanta
    ? 'Este rol trabaja en una sola planta.'
    : 'Este rol alcanza todas las plantas.';
}

function generarClave() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const arr = new Uint32Array(12);
  crypto.getRandomValues(arr);
  let s = '';
  for (let i = 0; i < arr.length; i++) s += abc[arr[i] % abc.length];
  $('#nu-clave').value = s;
  $('#nu-clave').type = 'text';
}

async function guardarUsuario() {
  const err = $('#nu-error');
  mostrarError(err, '');

  const nombre = $('#nu-nombre').value.trim();
  const correo = $('#nu-correo').value.trim().toLowerCase();
  const clave = $('#nu-clave').value;
  const rolId = $('#nu-rol').value;
  const codigoRol = $('#nu-rol').selectedOptions[0].dataset.codigo;
  const plantaId = ROLES_CON_PLANTA.includes(codigoRol) ? $('#nu-planta').value : null;

  if (nombre.length < 3) return mostrarError(err, 'Escribe el nombre completo.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) return mostrarError(err, 'Ese correo no se ve bien.');
  if (clave.length < 6) return mostrarError(err, 'La clave necesita al menos 6 caracteres.');
  if (ROLES_CON_PLANTA.includes(codigoRol) && !plantaId) return mostrarError(err, 'Elige la planta de este usuario.');

  const btn = $('#nu-guardar');
  btn.disabled = true;
  btn.textContent = 'Creando…';

  try {
    // 1) la cuenta de acceso se crea en el servidor, nunca con la llave del navegador
    const { data: fn, error: errFn } = await sb.functions.invoke(CONFIG.funcionCrearUsuario, {
      body: { email: correo, password: clave, nombre, rol: codigoRol, planta_id: plantaId }
    });

    if (errFn) {
      let detalle = errFn.message;
      try {
        const cuerpo = await errFn.context.json();
        if (cuerpo && cuerpo.error) detalle = cuerpo.error;
      } catch (_) { /* sin cuerpo JSON */ }
      throw new Error(detalle);
    }
    if (!fn || !fn.id) throw new Error(fn && fn.error ? fn.error : 'El servidor no devolvió la cuenta creada.');

    const nuevoId = fn.id;

    // El alta en la base va por la función de la base: crea perfil y rol en un solo acto.
    // (Cuando se despliegue la versión nueva de la función de servidor, el alta la hace
    //  ella y borra la cuenta si falla; entonces este paso se saca.)
    const { error: e2 } = await sb.rpc('fn_usuario_crear', {
      p_auth_id: nuevoId,
      p_nombre: nombre,
      p_correo: correo,
      p_rol_codigo: codigoRol,
      p_planta_id: plantaId
    });
    if (e2) throw new Error('La cuenta de acceso se creó, pero no se pudo registrar en el sistema: ' + traducirError(e2));

    $('#dlg-usuario').close();
    toast(`Usuario creado: ${correo}`);
    cargarUsuarios();
  } catch (e) {
    mostrarError(err, traducirError(e));
  } finally {
    btn.disabled = false;
    btn.textContent = 'Crear usuario';
  }
}

/* ------------------------------------------------------------------- arranque */

document.addEventListener('DOMContentLoaded', () => {
  $('#nu-rol').addEventListener('change', actualizarPlantaVisible);
  $('#btn-generar').addEventListener('click', generarClave);
  $('#nu-cancelar').addEventListener('click', () => $('#dlg-usuario').close());
  $('#cli-segmento').addEventListener('change', () => { actualizarCreditoVisible(); actualizarRetencionVisible(); });
  $('#cli-credito').addEventListener('change', actualizarCreditoVisible);
  $('#cli-retiene').addEventListener('change', actualizarRetencionVisible);
  $('#cli-retiene-pct').addEventListener('input', () => {
    const v = Number($('#cli-retiene-pct').value || 0);
    if (v < 0) $('#cli-retiene-pct').value = 0;
    if (v > 100) $('#cli-retiene-pct').value = 100;
  });
  $('#cli-cancelar').addEventListener('click', () => $('#dlg-cliente').close());
  $('#cli-guardar').addEventListener('click', guardarCliente);
  $('#form-cliente').addEventListener('submit', (e) => e.preventDefault());
  $('#nu-guardar').addEventListener('click', guardarUsuario);
  $('#form-usuario').addEventListener('submit', (e) => e.preventDefault());
  iniciar();
});

/* ------------------------------------------------- clientes por aprobar
   Los que se registran desde la app nacen pendientes. La planta confirma el
   segmento (de eso depende el precio) y la planta que los atiende, o rechaza
   con un motivo. La base es la que manda: estas dos funciones exigen
   administrador general o administrador de planta. */

async function cargarPendientes() {
  const cont = $('#por-aprobar');
  if (!cont) return;

  const { data, error } = await sb.rpc('fn_admin_clientes_pendientes');
  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los registros por aprobar.<br><small>${traducirError(error)}</small></div>`;
    return;
  }

  const lista = data || [];
  estado.pendientes = lista;

  if (!lista.length) {
    cont.innerHTML = `<div class="empty" style="padding:18px 16px">No hay registros por aprobar.<br><small>Los clientes que se registran desde la app aparecen aquí.</small></div>`;
    return;
  }

  const filas = lista.map(c => {
    const seg = SEGMENTO_ETIQUETA[(c.segmento_declarado || '').toLowerCase()] || c.segmento_declarado || '—';
    return `<tr>
      <td class="cell-main" data-label="Cliente">
        <div class="cell-name">${escapar(c.nombre)}</div>
        <div class="cell-mail">${escapar(c.codigo)} · ${escapar(c.documento || '—')}</div>
      </td>
      <td data-label="Teléfono">${escapar(c.telefono || '—')}</td>
      <td data-label="Dirección">${escapar(c.direccion || '—')}</td>
      <td data-label="Declaró"><span class="badge neutral">${escapar(seg)}</span></td>
      <td data-label="Solicitud">${fmtFecha(c.registrado_en)}</td>
      <td class="cell-actions" data-label="Acciones">
        <div class="acciones">
          <button class="btn btn-sm btn-primary" data-aprobar="${c.cliente_id}">Aprobar</button>
          <button class="btn btn-sm btn-danger" data-rechazar="${c.cliente_id}">Rechazar</button>
        </div>
      </td>
    </tr>`;
  }).join('');

  cont.innerHTML = `
    <div class="card-head" style="padding:16px 16px 0">
      <h2 style="font-size:16px">Por aprobar <span class="badge">${lista.length}</span></h2>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Cliente</th><th>Teléfono</th><th>Dirección</th><th>Declaró</th><th>Solicitud</th><th class="th-acciones">Acciones</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    <p class="hint" style="padding:10px 16px 16px">Confirma la clasificación antes de aprobar: un comercio clasificado como comunal pagaría el cilindro de 18 kg a 6,00 en vez de 15,00.</p>`;

  cont.querySelectorAll('button[data-aprobar]').forEach(b =>
    b.addEventListener('click', () => abrirAprobacion(b.dataset.aprobar)));
  cont.querySelectorAll('button[data-rechazar]').forEach(b =>
    b.addEventListener('click', () => rechazarCliente(b.dataset.rechazar)));
}

function abrirAprobacion(clienteId) {
  const c = (estado.pendientes || []).find(x => x.cliente_id === clienteId);
  if (!c) return;

  const declarado = (c.segmento_declarado || '').toLowerCase() === 'comercial' ? 'comercial' : 'comunal';
  const plantas = estado.plantas || [];

  const dlg = document.createElement('dialog');
  dlg.className = 'modal';
  dlg.innerHTML = `
    <form method="dialog" class="modal-card">
      <div class="modal-head"><h2>Aprobar a ${escapar(c.nombre)}</h2></div>
      <div class="modal-body">
        <p class="hint" style="margin:0 0 12px">${escapar(c.documento || '')} · ${escapar(c.telefono || '')}</p>

        <label for="ap-segmento">Clasificación (define el precio)</label>
        <select id="ap-segmento">
          <option value="comunal" ${declarado === 'comunal' ? 'selected' : ''}>Comunal</option>
          <option value="comercial" ${declarado === 'comercial' ? 'selected' : ''}>Comercial</option>
        </select>

        <label for="ap-planta">Planta que lo atiende</label>
        <select id="ap-planta">
          ${plantas.map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('')}
        </select>

        <p id="ap-error" class="error" role="alert" hidden></p>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-outline" data-cerrar>Cancelar</button>
        <button type="button" class="btn btn-primary" id="ap-confirmar">Aprobar cliente</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  dlg.showModal();

  const cerrar = () => dlg.remove();
  dlg.querySelector('[data-cerrar]').addEventListener('click', cerrar);

  dlg.querySelector('#ap-confirmar').addEventListener('click', async () => {
    const btn = dlg.querySelector('#ap-confirmar');
    const err = dlg.querySelector('#ap-error');
    err.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Aprobando…';

    const { error } = await sb.rpc('fn_admin_aprobar_cliente', {
      p_cliente_id: clienteId,
      p_segmento: dlg.querySelector('#ap-segmento').value,
      p_planta_id: dlg.querySelector('#ap-planta').value
    });

    btn.disabled = false;
    btn.textContent = 'Aprobar cliente';

    if (error) { err.textContent = traducirError(error); err.hidden = false; return; }

    cerrar();
    toast('Cliente aprobado. Ya puede pedir desde la app.');
    cargarPendientes();
    cargarClientes();
  });
}

async function rechazarCliente(clienteId) {
  const c = (estado.pendientes || []).find(x => x.cliente_id === clienteId);
  const motivo = prompt(`Motivo del rechazo para ${c ? c.nombre : 'este cliente'} (lo verá el cliente):`);
  if (motivo === null) return;
  if (!String(motivo).trim()) { toast('Escribe el motivo del rechazo.', 'err'); return; }

  const { error } = await sb.rpc('fn_admin_rechazar_cliente', {
    p_cliente_id: clienteId,
    p_motivo: String(motivo).trim()
  });

  if (error) { toast(traducirError(error), 'err'); return; }

  toast('Registro rechazado. El cliente verá el motivo.');
  cargarPendientes();
  cargarClientes();
}

/* ------------------------------------------------------------------ choferes
   El chofer necesita su acceso para entrar a la app: cédula y clave. El
   acceso lo crea la función de servidor acceso-chofer con la sesión de quien
   está en el panel, y la base decide si puede (administrador general). */

const FUNCION_ACCESO_CHOFER = 'acceso-chofer';

async function pintarChoferes() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Choferes</h1>
        <p>Quiénes reparten y con qué acceso entran a su app.</p>
      </div>
      <div class="spacer"></div>
      ${estado.esAdmin ? '<button class="btn btn-primary" id="btn-nuevo-chofer">Nuevo chofer</button>' : ''}
    </div>
    ${avisoSinPerfil()}
    <div class="card" id="lista-choferes"><div class="skel">Cargando choferes…</div></div>

    <div class="view-head" style="margin-top:26px">
      <div>
        <h2>Proveedores y camiones</h2>
        <p>Quiénes prestan el transporte y con qué vehículos. Un chofer pertenece a un proveedor.</p>
      </div>
      <div class="spacer"></div>
      ${estado.esAdmin ? '<button class="btn btn-outline" id="btn-nuevo-prestador">Nuevo proveedor</button><button class="btn btn-primary" id="btn-nuevo-camion" style="margin-left:8px">Nuevo camión</button>' : ''}
    </div>
    <div class="card" id="lista-flota"><div class="skel">Cargando proveedores y camiones…</div></div>`;

  if (estado.esAdmin) {
    $('#btn-nuevo-chofer').addEventListener('click', abrirModalChofer);
    $('#btn-nuevo-prestador').addEventListener('click', abrirModalPrestador);
    $('#btn-nuevo-camion').addEventListener('click', abrirModalCamion);
  }
  await cargarChoferes();
  await cargarFlota();
}

/* Proveedores (prestadores) y sus camiones. Antes sólo existían por base de datos. */
async function cargarFlota() {
  const cont = $('#lista-flota');
  if (!cont) return;
  const [{ data: prestadores, error: e1 }, { data: camiones, error: e2 }] = await Promise.all([
    sb.from('prestador').select('id, nombre, tipo, activo').order('nombre'),
    sb.from('camion').select('id, placa, descripcion, capacidad_litros, activo, prestador:prestador_id(nombre)').order('placa')
  ]);
  if (e1 || e2) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los proveedores y camiones.<br><small>${traducirError(e1 || e2)}</small></div>`;
    return;
  }
  estado.prestadores = prestadores || [];
  estado.camiones = camiones || [];

  const filasP = (prestadores || []).map(p => `<tr>
      <td data-label="Proveedor">${escapar(p.nombre)}</td>
      <td data-label="Tipo">${p.tipo === 'propio' ? 'Flota propia' : 'Externo'}</td>
      <td data-label="Camiones">${(camiones || []).filter(c => c.prestador && c.prestador.nombre === p.nombre).length}</td>
      <td data-label="Estado"><span class="badge ${p.activo ? '' : 'off'}">${p.activo ? 'Activo' : 'Inactivo'}</span></td>
    </tr>`).join('');

  const filasC = (camiones || []).map(c => `<tr>
      <td data-label="Placa">${escapar(c.placa || '—')}</td>
      <td data-label="Descripción">${escapar(c.descripcion || '—')}</td>
      <td data-label="Proveedor">${escapar(c.prestador ? c.prestador.nombre : '—')}</td>
      <td data-label="Capacidad">${c.capacidad_litros ? fmtNum(c.capacidad_litros, 1) + ' L' : '—'}</td>
      <td data-label="Estado"><span class="badge ${c.activo ? '' : 'off'}">${c.activo ? 'Activo' : 'Inactivo'}</span></td>
    </tr>`).join('');

  cont.innerHTML = `
    <h3 style="margin:0 0 8px;padding:14px 16px 0">Proveedores</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>Proveedor</th><th>Tipo</th><th>Camiones</th><th>Estado</th></tr></thead>
      <tbody>${filasP || '<tr><td colspan="4">Sin proveedores.</td></tr>'}</tbody>
    </table></div>
    <h3 style="margin:0 0 8px;padding:14px 16px 0">Camiones</h3>
    <div class="table-wrap"><table>
      <thead><tr><th>Placa</th><th>Descripción</th><th>Proveedor</th><th>Capacidad</th><th>Estado</th></tr></thead>
      <tbody>${filasC || '<tr><td colspan="5">Sin camiones.</td></tr>'}</tbody>
    </table></div>`;
}

async function abrirModalPrestador() {
  const dlg = $('#dlg-prestador');
  if (!dlg) return;
  $('#pre-nombre').value = '';
  $('#pre-tipo').value = 'externo';
  $('#pre-error').hidden = true;
  $('#pre-guardar').onclick = guardarPrestador;
  $('#pre-cancelar').onclick = () => dlg.close();
  dlg.showModal();
}

async function guardarPrestador() {
  const err = $('#pre-error');
  mostrarError(err, '');
  const nombre = $('#pre-nombre').value.trim();
  if (nombre.length < 3) return mostrarError(err, 'Escribe el nombre del proveedor.');
  const btn = $('#pre-guardar');
  btn.disabled = true; btn.textContent = 'Guardando…';
  const { error } = await sb.from('prestador').insert({ nombre, tipo: $('#pre-tipo').value, activo: true });
  btn.disabled = false; btn.textContent = 'Crear proveedor';
  if (error) return mostrarError(err, traducirError(error));
  $('#dlg-prestador').close();
  toast('Proveedor creado.');
  cargarFlota();
}

async function abrirModalCamion() {
  const dlg = $('#dlg-camion');
  if (!dlg) return;
  const { data: prestadores } = await sb.from('prestador').select('id, nombre, tipo').eq('activo', true).order('nombre');
  $('#cam-prestador').innerHTML = (prestadores || [])
    .map(p => `<option value="${p.id}">${escapar(p.nombre)}${p.tipo === 'propio' ? ' (propia)' : ''}</option>`).join('')
    || '<option value="">Primero crea un proveedor</option>';
  $('#cam-placa').value = '';
  $('#cam-descripcion').value = '';
  $('#cam-capacidad').value = '';
  $('#cam-error').hidden = true;
  $('#cam-guardar').onclick = guardarCamion;
  $('#cam-cancelar').onclick = () => dlg.close();
  dlg.showModal();
}

async function guardarCamion() {
  const err = $('#cam-error');
  mostrarError(err, '');
  const placa = $('#cam-placa').value.trim().toUpperCase();
  const prestadorId = $('#cam-prestador').value;
  const capacidad = parseFloat($('#cam-capacidad').value || '0');
  if (placa.length < 4) return mostrarError(err, 'Escribe la placa del camión.');
  if (!prestadorId) return mostrarError(err, 'Elige el proveedor del camión.');
  const btn = $('#cam-guardar');
  btn.disabled = true; btn.textContent = 'Guardando…';
  const { error } = await sb.from('camion').insert({
    placa,
    descripcion: $('#cam-descripcion').value.trim() || null,
    capacidad_litros: capacidad > 0 ? capacidad : null,
    prestador_id: prestadorId,
    activo: true
  });
  btn.disabled = false; btn.textContent = 'Crear camión';
  if (error) return mostrarError(err, traducirError(error));
  $('#dlg-camion').close();
  toast('Camión creado.');
  cargarFlota();
}

async function cargarChoferes() {
  const cont = $('#lista-choferes');
  if (!cont) return;

  const { data, error } = await sb
    .from('chofer')
    .select('id, nombre, cedula, telefono, comision_pct, activo, acceso_auth_id, prestador:prestador_id(nombre)')
    .order('nombre');

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los choferes.<br><small>${traducirError(error)}</small></div>`;
    return;
  }

  estado.choferes = data || [];

  if (!estado.choferes.length) {
    cont.innerHTML = '<div class="empty">Todavía no hay choferes cargados.</div>';
    return;
  }

  const filas = estado.choferes.map(c => {
    const acceso = c.acceso_auth_id
      ? '<span class="badge">Con acceso</span>'
      : '<span class="badge neutral">Sin acceso</span>';
    const acciones = estado.esAdmin
      ? `<button class="btn btn-sm btn-outline" data-editar-chofer="${c.id}">Editar</button>
         ${!c.acceso_auth_id && c.activo ? `<button class="btn btn-sm btn-primary" data-acceso="${c.id}">Crear acceso</button>` : ''}
         <button class="btn btn-sm ${c.activo ? 'btn-danger' : 'btn-outline'}" data-estado="${c.id}">${c.activo ? 'Desactivar' : 'Activar'}</button>`
      : '';
    return `<tr>
      <td class="cell-main" data-label="Chofer">
        <div class="cell-name">${escapar(c.nombre)}</div>
        <div class="cell-mail">${escapar(c.cedula || 'sin cédula')}</div>
      </td>
      <td data-label="Teléfono">${escapar(c.telefono || '—')}</td>
      <td data-label="Prestador">${escapar(c.prestador ? c.prestador.nombre : '—')}</td>
      <td data-label="Comisión">${fmtNum(c.comision_pct, 0)}%</td>
      <td data-label="Acceso">${acceso}</td>
      <td data-label="Estado"><span class="badge ${c.activo ? '' : 'off'}">${c.activo ? 'Activo' : 'Inactivo'}</span></td>
      <td class="cell-actions" data-label="Acciones"><div class="acciones">${acciones}</div></td>
    </tr>`;
  }).join('');

  cont.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>Chofer</th><th>Teléfono</th><th>Prestador</th><th>Comisión</th><th>Acceso</th><th>Estado</th><th class="th-acciones">Acciones</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
    <p class="hint" style="padding:12px 16px 16px">${estado.choferes.length} choferes. El acceso se crea con la cédula y la clave que se le entrega al chofer.</p>`;

  cont.querySelectorAll('button[data-editar-chofer]').forEach(b =>
    b.addEventListener('click', () => abrirModalChofer(b.dataset.editarChofer)));
  cont.querySelectorAll('button[data-acceso]').forEach(b =>
    b.addEventListener('click', () => abrirAccesoChofer(b.dataset.acceso)));
  cont.querySelectorAll('button[data-estado]').forEach(b =>
    b.addEventListener('click', () => cambiarEstadoChofer(b.dataset.estado)));
}

function abrirModalChofer(choferId) {
  const editando = choferId ? (estado.choferes || []).find(x => x.id === choferId) : null;
  const prestadores = estado.prestadores || [];
  const dlg = document.createElement('dialog');
  dlg.className = 'modal';
  dlg.innerHTML = `
    <form method="dialog" class="modal-card">
      <div class="modal-head"><h2>${editando ? 'Editar chofer' : 'Nuevo chofer'}</h2></div>
      <div class="modal-body">
        <label for="ch-nombre">Nombre y apellido</label>
        <input id="ch-nombre" type="text" placeholder="Ej. Luis Pérez" value="${editando ? escapar(editando.nombre) : ''}" required>

        <label for="ch-cedula">Cédula</label>
        <input id="ch-cedula" type="text" placeholder="V-12345678" value="${editando && editando.cedula ? escapar(editando.cedula) : ''}" required>
        <p class="hint" style="margin:-4px 0 8px">Con la cédula entra el chofer a su app. Sin cédula no se le puede crear el acceso.</p>

        <label for="ch-telefono">Teléfono</label>
        <input id="ch-telefono" type="tel" placeholder="0414-1234567" value="${editando && editando.telefono ? escapar(editando.telefono) : ''}">

        <label for="ch-prestador">Prestador</label>
        <select id="ch-prestador">
          ${prestadores.map(p => `<option value="${p.id}" ${editando && editando.prestador && editando.prestador.nombre === p.nombre ? 'selected' : ''}>${escapar(p.nombre)}${p.tipo === 'propio' ? ' (flota propia)' : ''}</option>`).join('')}
        </select>

        <label for="ch-comision">Comisión (%)</label>
        <input id="ch-comision" type="number" min="0" max="100" step="0.01" value="${editando ? Number(editando.comision_pct || 0) : 0}">

        <p id="ch-error" class="error" role="alert" hidden></p>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-outline" data-cerrar>Cancelar</button>
        <button type="button" class="btn btn-primary" id="ch-guardar">${editando ? 'Guardar cambios' : 'Guardar chofer'}</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  dlg.showModal();
  dlg.querySelector('[data-cerrar]').addEventListener('click', () => dlg.remove());

  dlg.querySelector('#ch-guardar').addEventListener('click', async () => {
    const btn = dlg.querySelector('#ch-guardar');
    const err = dlg.querySelector('#ch-error');
    err.hidden = true;

    const nombre = dlg.querySelector('#ch-nombre').value.trim();
    const cedula = dlg.querySelector('#ch-cedula').value.trim();
    const telefono = dlg.querySelector('#ch-telefono').value.trim();
    const prestador = dlg.querySelector('#ch-prestador').value;
    const comision = Number(dlg.querySelector('#ch-comision').value || 0);

    if (nombre.length < 3) { err.textContent = 'Falta el nombre.'; err.hidden = false; return; }
    if (cedula.replace(/\D/g, '').length < 6) { err.textContent = 'La cédula no es válida.'; err.hidden = false; return; }

    btn.disabled = true; btn.textContent = 'Guardando…';

    const datos = {
      nombre, cedula, telefono: telefono || null, prestador_id: prestador || null, comision_pct: comision
    };
    const { error } = editando
      ? await sb.from('chofer').update(datos).eq('id', editando.id)
      : await sb.from('chofer').insert({ ...datos, activo: true });

    btn.disabled = false; btn.textContent = editando ? 'Guardar cambios' : 'Guardar chofer';

    if (error) { err.textContent = traducirError(error); err.hidden = false; return; }

    dlg.remove();
    toast(editando ? 'Chofer actualizado.' : 'Chofer guardado. Ahora crea su acceso.');
    cargarChoferes();
  });
}

function abrirAccesoChofer(choferId) {
  const c = (estado.choferes || []).find(x => x.id === choferId);
  if (!c) return;

  const dlg = document.createElement('dialog');
  dlg.className = 'modal';
  dlg.innerHTML = `
    <form method="dialog" class="modal-card">
      <div class="modal-head"><h2>Acceso de ${escapar(c.nombre)}</h2></div>
      <div class="modal-body">
        <p class="hint" style="margin:0 0 12px">Entra a la app del chofer con su cédula (${escapar(c.cedula || '—')}) y esta clave.</p>
        <label for="ac-clave">Clave</label>
        <input id="ac-clave" type="text" placeholder="Mínimo 6 caracteres" minlength="6" required>
        <p class="hint">Dásela al chofer. Se la puedes cambiar después creando el acceso de nuevo.</p>
        <p id="ac-error" class="error" role="alert" hidden></p>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-outline" data-cerrar>Cancelar</button>
        <button type="button" class="btn btn-primary" id="ac-crear">Crear acceso</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  dlg.showModal();
  dlg.querySelector('[data-cerrar]').addEventListener('click', () => dlg.remove());

  dlg.querySelector('#ac-crear').addEventListener('click', async () => {
    const btn = dlg.querySelector('#ac-crear');
    const err = dlg.querySelector('#ac-error');
    err.hidden = true;

    const clave = dlg.querySelector('#ac-clave').value;
    if (clave.length < 6) { err.textContent = 'La clave necesita al menos 6 caracteres.'; err.hidden = false; return; }

    btn.disabled = true; btn.textContent = 'Creando…';

    const { data: sesion } = await sb.auth.getSession();
    const token = sesion && sesion.session ? sesion.session.access_token : null;
    if (!token) { err.textContent = 'Tu sesión se venció. Entra de nuevo.'; err.hidden = false; btn.disabled = false; btn.textContent = 'Crear acceso'; return; }

    try {
      const resp = await fetch(`${CONFIG.url}/functions/v1/${FUNCION_ACCESO_CHOFER}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: CONFIG.key,
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify({ chofer_id: choferId, clave })
      });
      const cuerpo = await resp.json().catch(() => ({}));
      if (!resp.ok || cuerpo.error) {
        err.textContent = cuerpo.error || 'No se pudo crear el acceso.';
        err.hidden = false;
        btn.disabled = false; btn.textContent = 'Crear acceso';
        return;
      }
      dlg.remove();
      toast('Acceso creado. El chofer ya puede entrar con su cédula.');
      cargarChoferes();
    } catch (e2) {
      err.textContent = 'No se pudo crear el acceso. Revisa la conexión.';
      err.hidden = false;
      btn.disabled = false; btn.textContent = 'Crear acceso';
    }
  });
}

async function cambiarEstadoChofer(choferId) {
  const c = (estado.choferes || []).find(x => x.id === choferId);
  if (!c) return;

  const { error } = await sb.from('chofer').update({ activo: !c.activo }).eq('id', choferId);
  if (error) { toast(traducirError(error), 'err'); return; }

  toast(c.activo ? 'Chofer desactivado: no puede entrar a su app.' : 'Chofer activado.');
  cargarChoferes();
}


/* ------------------------------------------------------------ zonas (2.6)
   La zona que elige el cliente decide la planta. La distancia no decide. */

function pintarZonas() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Zonas</h1>
        <p>Cada zona manda a una planta. El cliente elige la suya al registrarse y la planta sale de ahí.</p>
      </div>
    </div>
    ${avisoSinPerfil()}
    <div class="card" id="lista-zonas"><div class="skel">Cargando zonas…</div></div>`;
  cargarZonas();
}

async function cargarZonas() {
  const cont = $('#panel-zonas');
  if (!cont) return;
  const { data, error } = await sb.from('zona').select('id, nombre, planta_id, activa').order('nombre');
  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar las zonas.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  estado.zonas = data || [];
  if (!estado.plantas || !estado.plantas.length) await cargarCatalogos();

  cont.innerHTML = `<div class="kardex-head">
      <div><h2>Zonas</h2>
      <p class="ayuda">La zona que elige el cliente decide su planta.</p></div>
    </div>
    <div class="tabla-scroll"><table class="tabla">
      <thead><tr><th>Zona</th><th>Planta</th><th>Activa</th><th></th></tr></thead>
      <tbody>${estado.zonas.map(z => `
        <tr data-zona="${z.id}">
          <td data-label="Zona"><input class="inp-punto" data-campo="nombre" value="${escapar(z.nombre)}"></td>
          <td data-label="Planta"><select class="inp-punto" data-campo="planta_id">
            ${(estado.plantas || []).map(p => `<option value="${p.id}"${p.id === z.planta_id ? ' selected' : ''}>${escapar(p.nombre)}</option>`).join('')}
          </select></td>
          <td data-label="Activa"><input type="checkbox" data-campo="activa"${z.activa ? ' checked' : ''}></td>
          <td><button class="btn btn-outline btn-sm" data-guardar-zona>Guardar</button></td>
        </tr>`).join('')}</tbody>
    </table></div>
`;

  cont.querySelectorAll('[data-guardar-zona]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const fila = btn.closest('tr[data-zona]');
      const nombre = fila.querySelector('[data-campo="nombre"]').value.trim();
      const plantaId = fila.querySelector('[data-campo="planta_id"]').value;
      const activa = fila.querySelector('[data-campo="activa"]').checked;
      if (nombre.length < 3) { aviso('La zona necesita un nombre.', true); return; }
      btn.disabled = true; btn.textContent = 'Guardando…';
      const { error } = await sb.from('zona').update({ nombre, planta_id: plantaId, activa }).eq('id', fila.dataset.zona);
      btn.disabled = false; btn.textContent = 'Guardar';
      if (error) { aviso(traducirError(error), true); return; }
      aviso('Zona guardada.');
    });
  });
}

/* --------------------------------------------------- cuentas de cobro (2.5)
   La cuenta que ve el cliente al pagar por transferencia o pago móvil. */

function pintarCuentasCobro() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Cuentas de cobro</h1>
        <p>La cuenta que ve el cliente de cada planta y segmento al pagar por transferencia o pago móvil. Sin titular, la app no la muestra.</p>
      </div>
    </div>
    ${avisoSinPerfil()}
    <div class="card" id="lista-cuentas"><div class="skel">Cargando cuentas…</div></div>`;
  cargarCuentasCobro();
}

async function cargarCuentasCobro() {
  const cont = $('#panel-cuentas-cobro');
  if (!cont) return;
  const { data, error } = await sb.from('cuenta_cobro')
    .select('id, planta_id, segmento, banco_nombre, banco_codigo, numero_cuenta, titular, activa')
    .order('planta_id').order('segmento');
  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar las cuentas.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  const lista = data || [];
  const planta = (id) => {
    const p = (estado.plantas || []).find(x => x.id === id);
    return p ? p.nombre : '—';
  };
  cont.innerHTML = `<div class="kardex-head">
      <div><h2>Cuentas de cobro</h2>
      <p class="ayuda">La cuenta que ve el cliente de cada planta y segmento al pagar por transferencia o pago móvil.</p></div>
    </div>
    <div class="tabla-scroll"><table class="tabla">
      <thead><tr><th>Planta</th><th>Segmento</th><th>Banco</th><th>Número de cuenta</th><th>Titular</th><th>Activa</th><th></th></tr></thead>
      <tbody>${lista.map(c => `
        <tr data-cuenta="${c.id}">
          <td data-label="Planta">${escapar(planta(c.planta_id))}</td>
          <td data-label="Segmento">${c.segmento === 'comunal' ? 'Comunal' : 'Comercial'}</td>
          <td data-label="Banco">${escapar(c.banco_nombre)} <span class="cell-mail">${escapar(c.banco_codigo)}</span></td>
          <td data-label="Número de cuenta"><input class="inp-punto" data-campo="numero_cuenta" inputmode="numeric" value="${escapar(c.numero_cuenta)}"></td>
          <td data-label="Titular"><input class="inp-punto" data-campo="titular" value="${escapar(c.titular || '')}" placeholder="Sin titular"></td>
          <td data-label="Activa"><input type="checkbox" data-campo="activa"${c.activa ? ' checked' : ''}></td>
          <td><button class="btn btn-outline btn-sm" data-guardar-cuenta>Guardar</button></td>
        </tr>`).join('')}</tbody>
    </table></div>`;

  cont.querySelectorAll('[data-guardar-cuenta]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const fila = btn.closest('tr[data-cuenta]');
      const numero = fila.querySelector('[data-campo="numero_cuenta"]').value.replace(/\D/g, '');
      const titular = fila.querySelector('[data-campo="titular"]').value.trim();
      const activa = fila.querySelector('[data-campo="activa"]').checked;
      if (numero.length !== 20) { aviso('El número de cuenta tiene 20 dígitos.', true); return; }
      btn.disabled = true; btn.textContent = 'Guardando…';
      const { error } = await sb.from('cuenta_cobro')
        .update({ numero_cuenta: numero, titular: titular || null, activa })
        .eq('id', fila.dataset.cuenta);
      btn.disabled = false; btn.textContent = 'Guardar';
      if (error) { aviso(traducirError(error), true); return; }
      aviso('Cuenta guardada.');
    });
  });
}

/* La fecha del comprobante se muestra como se escribe aquí: dd/mm/aaaa. */
function fechaCorta(iso) {
  if (!iso) return '—';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return d + '/' + m + '/' + y;
}

/* ----------------------------------------------- pagos por confirmar (2.5)
   El cliente avisa que pagó con su recibo; la planta confirma o rechaza. */

function pintarAvisos() {
  const est = estado.avisosEstado || 'por_confirmar';
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Pagos por confirmar</h1>
        <p>Lo que el cliente dice haber pagado por transferencia o pago móvil. El pedido no queda pagado hasta que la planta lo confirma.</p>
      </div>
    </div>
    ${avisoSinPerfil()}
    <div class="tabs-avisos" id="tabs-avisos">
      ${[['por_confirmar', 'Por confirmar'], ['confirmado', 'Confirmados'], ['rechazado', 'Rechazados']]
        .map(([k, t]) => `<button class="btn ${k === est ? '' : 'btn-outline'} btn-sm" data-estado-aviso="${k}">${t}</button>`).join(' ')}
    </div>
    <div class="card" id="lista-avisos"><div class="skel">Cargando pagos…</div></div>
    <div class="card" id="lista-saldos"><div class="skel">Cargando saldos a favor…</div></div>`;

  document.querySelectorAll('[data-estado-aviso]').forEach(b => {
    b.addEventListener('click', () => { estado.avisosEstado = b.dataset.estadoAviso; pintarAvisos(); });
  });
  cargarAvisos();
  cargarSaldosFavor();
}

async function cargarAvisos() {
  const cont = $('#lista-avisos');
  if (!cont) return;
  const est = estado.avisosEstado || 'por_confirmar';
  const { data, error } = await sb.rpc('fn_panel_avisos', { p_estado: est });
  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los pagos.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  const lista = data || [];
  if (!lista.length) {
    const txt = est === 'por_confirmar'
      ? 'No hay pagos esperando confirmación.'
      : (est === 'confirmado' ? 'Todavía no hay pagos confirmados.' : 'Todavía no hay pagos rechazados.');
    cont.innerHTML = `<div class="empty">${txt}</div>`;
    return;
  }

  const enlaces = {};
  const sinRecibo = {};
  for (const a of lista) {
    // Supabase firma cualquier ruta exista o no el archivo, así que primero
    // se comprueba que el recibo esté de verdad en el bucket.
    const ruta = String(a.recibo_path || '');
    const corte = ruta.lastIndexOf('/');
    const carpeta = corte >= 0 ? ruta.slice(0, corte) : '';
    const nombre = corte >= 0 ? ruta.slice(corte + 1) : ruta;
    const { data: listado } = await sb.storage.from('recibos').list(carpeta, { search: nombre, limit: 100 });
    const existe = Array.isArray(listado) && listado.some(o => o.name === nombre);
    if (!existe) { sinRecibo[a.id] = true; continue; }
    const { data: su } = await sb.storage.from('recibos').createSignedUrl(ruta, 600);
    if (su && su.signedUrl) enlaces[a.id] = su.signedUrl;
    else sinRecibo[a.id] = true;
  }

  cont.innerHTML = `<div class="tabla-scroll"><table class="tabla">
      <thead><tr><th>Pedido</th><th>Cliente</th><th>Monto avisado</th><th>Monto del pedido</th><th>Referencia</th><th>Recibo</th><th></th></tr></thead>
      <tbody>${lista.map(a => {
        const difiere = Math.abs(Number(a.monto_usd_aviso) - Number(a.monto_usd_pedido)) > 0.009;
        return `
        <tr data-aviso="${a.id}">
          <td data-label="Pedido">${escapar(a.pedido || '—')}<span class="cell-mail">${escapar(a.planta)}</span></td>
          <td data-label="Cliente">${escapar(a.cliente)}</td>
          <td data-label="Monto avisado">Bs ${fmtNum(a.monto_ves, 2)}<span class="cell-mail">$ ${fmtNum(a.monto_usd_aviso, 2)} a ${fmtNum(a.tasa, 2)}</span></td>
          <td data-label="Monto del pedido">$ ${fmtNum(a.monto_usd_pedido, 2)}${difiere ? ' <span class="badge solo">Difiere</span>' : ''}</td>
          <td data-label="Referencia">${escapar(a.referencia)}<span class="cell-mail">${fechaCorta(a.fecha_pago)} · ${a.metodo === 'pago_movil' ? 'Pago móvil' : 'Transferencia'}</span></td>
          <td data-label="Recibo">${enlaces[a.id] ? `<a href="${enlaces[a.id]}" target="_blank" rel="noopener">Ver recibo</a>` : (sinRecibo[a.id] ? '<span class="cell-mail">Recibo no disponible</span>' : '—')}</td>
          <td data-label="">${est === 'por_confirmar'
            ? `<button class="btn btn-sm" data-confirmar-aviso>Confirmar</button>
               <button class="btn btn-outline btn-sm" data-rechazar-aviso>Rechazar</button>`
            : (a.motivo_rechazo ? `<span class="cell-mail">${escapar(a.motivo_rechazo)}</span>` : '')}</td>
        </tr>`; }).join('')}</tbody>
    </table></div>`;

  cont.querySelectorAll('[data-confirmar-aviso]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.closest('tr[data-aviso]').dataset.aviso;
      if (!confirm('¿Confirmar que el pago llegó a la cuenta?')) return;
      btn.disabled = true; btn.textContent = 'Confirmando…';
      const { error } = await sb.rpc('fn_panel_aviso_confirmar', { p_aviso_id: id, p_tasa: null });
      if (error) { btn.disabled = false; btn.textContent = 'Confirmar'; aviso(traducirError(error), true); return; }
      aviso('Pago confirmado.');
      cargarAvisos();
    });
  });

  cont.querySelectorAll('[data-rechazar-aviso]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.closest('tr[data-aviso]').dataset.aviso;
      const motivo = prompt('Motivo del rechazo (lo va a ver el cliente):');
      if (motivo === null) return;
      if (motivo.trim().length < 5) { aviso('El rechazo necesita un motivo.', true); return; }
      btn.disabled = true; btn.textContent = 'Rechazando…';
      const { error } = await sb.rpc('fn_panel_aviso_rechazar', { p_aviso_id: id, p_motivo: motivo.trim() });
      if (error) { btn.disabled = false; btn.textContent = 'Rechazar'; aviso(traducirError(error), true); return; }
      aviso('Pago rechazado.');
      cargarAvisos();
    });
  });
}

async function cargarSaldosFavor() {
  const cont = $('#lista-saldos');
  if (!cont) return;
  const { data, error } = await sb.rpc('fn_panel_saldos_favor');
  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los saldos a favor.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  const lista = (data || []).filter(s => s.estado === 'disponible');
  cont.innerHTML = `<div class="kardex-head"><div><h2>Saldos a favor</h2>
      <p class="ayuda">Dinero que el cliente pagó y quedó a su favor porque su pedido se anuló después de confirmado el pago.</p></div></div>
    ${lista.length ? `<div class="tabla-scroll"><table class="tabla">
      <thead><tr><th>Cliente</th><th>Planta</th><th>Pedido anulado</th><th>Monto</th><th>Saldo</th></tr></thead>
      <tbody>${lista.map(s => `<tr>
        <td data-label="Cliente">${escapar(s.cliente)}</td>
        <td data-label="Planta">${escapar(s.planta)}</td>
        <td data-label="Pedido">${escapar(s.pedido || '—')}</td>
        <td data-label="Monto">$ ${fmtNum(s.monto_usd, 2)}</td>
        <td data-label="Saldo">$ ${fmtNum(s.saldo_usd, 2)}</td>
      </tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">No hay saldos a favor pendientes.</div>'}`;
}

/* ------------------------------------------- salidas sin factura (3.21)
   Gas que sale del tanque sin venta. Un operador de planta la registra y un
   administrador la autoriza; recién con la autorización baja el tanque y
   queda la línea en el kardex. No genera venta, ni caja, ni documento fiscal. */

const MOTIVO_SALIDA = {
  donacion: 'Donación',
  institucion_sin_recursos: 'Institución sin recursos',
  perdida_autorizada: 'Pérdida autorizada',
  otro: 'Otro (detallar)'
};

function puedeAutorizarSalidas() {
  return estado.esAdmin || estado.roles.some(r => ['administrador_planta', 'administrador_general'].includes(r.codigo));
}

function pintarSalidas() {
  $('#content').innerHTML = `
    <div class="view-head">
      <div>
        <h1>Salidas sin factura</h1>
        <p>Gas que sale del tanque sin venta: donación, institución sin recursos o pérdida autorizada.
           Queda en el kardex del tanque y no toca ventas ni documentos fiscales.</p>
      </div>
      <div class="spacer"></div>
      <button class="btn btn-primary" id="btn-nueva-salida">Registrar salida</button>
    </div>
    ${avisoSinPerfil()}
    <div class="card" style="padding:14px 16px;margin-bottom:14px">
      <div class="fila-doble">
        <div><label for="sal-filtro-planta">Planta</label>
          <select id="sal-filtro-planta"><option value="">Todas</option>
          ${(estado.plantas || []).map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('')}</select></div>
        <div><label for="sal-filtro-estado">Estado</label>
          <select id="sal-filtro-estado">
            <option value="">Todas</option>
            <option value="pendiente">Pendientes de autorizar</option>
            <option value="autorizada">Autorizadas</option>
            <option value="anulada">Anuladas</option>
          </select></div>
      </div>
      <p class="hint" style="margin:10px 0 0">Una salida no mueve el tanque hasta que un administrador la autoriza.</p>
    </div>
    <div class="card" id="lista-salidas"><div class="skel">Cargando salidas…</div></div>`;

  $('#btn-nueva-salida').addEventListener('click', abrirDlgSalida);
  $('#sal-filtro-planta').addEventListener('change', cargarSalidas);
  $('#sal-filtro-estado').addEventListener('change', cargarSalidas);
  cargarSalidas();
}

async function cargarSalidas() {
  const cont = $('#lista-salidas');
  if (!cont) return;
  let q = sb.from('v_salidas_sin_factura').select('*').order('fecha', { ascending: false }).limit(300);
  const pl = $('#sal-filtro-planta') ? $('#sal-filtro-planta').value : '';
  const es = $('#sal-filtro-estado') ? $('#sal-filtro-estado').value : '';
  if (pl) q = q.eq('planta_id', pl);
  if (es) q = q.eq('estado', es);

  const { data, error } = await q;
  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar las salidas.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  const filas = data || [];
  if (!filas.length) {
    cont.innerHTML = `<div class="empty">Todavía no hay salidas sin factura registradas.</div>`;
    return;
  }
  const puede = puedeAutorizarSalidas();

  cont.innerHTML = `<div class="kardex-head">
      <div><h2>Salidas registradas</h2><p>${filas.length} salida(s).</p></div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr>
        <th>Fecha</th><th>Planta</th><th>Salida</th><th>Motivo</th>
        <th>Beneficiario</th><th>Estado</th><th>Registró / autorizó</th><th></th>
      </tr></thead>
      <tbody>${filas.map(f => {
        const detalle = f.tipo === 'cilindro'
          ? `${fmtNum(f.cilindros, 0)} cilindro(s) ${escapar(f.calibre || '')} · ${fmtNum(f.litros, 3)} L`
          : `${fmtNum(f.litros, 3)} L a granel`;
        // Una pendiente muestra cuanto lleva esperando: se ven las que se acumulan.
        let espera = '';
        if (f.estado === 'pendiente') {
          const dias = Math.floor((Date.now() - new Date(f.fecha).getTime()) / 86400000);
          const horas = Math.floor(((Date.now() - new Date(f.fecha).getTime()) % 86400000) / 3600000);
          espera = dias >= 1 ? `${dias} día(s) esperando` : `${horas} hora(s) esperando`;
        }
        const badge = f.estado === 'autorizada' ? '<span class="badge ok">Autorizada</span>'
          : f.estado === 'pendiente' ? `<span class="badge neutral" style="background:#fef3c7;color:#92400e">Pendiente</span><br><small>${espera}</small>`
          : '<span class="badge off">Anulada</span>';
        const motivoBase = MOTIVO_SALIDA[f.motivo] || f.motivo;
        const motivo = f.motivo === 'otro' && f.motivo_detalle
          ? `${escapar(motivoBase)}: ${escapar(f.motivo_detalle)}` : escapar(motivoBase);
        const acciones = [];
        if (f.estado === 'pendiente' && puede) acciones.push(`<button class="btn btn-primary btn-sm" data-autorizar="${f.id}">Autorizar</button>`);
        if (f.estado !== 'anulada' && puede) acciones.push(`<button class="btn btn-outline btn-sm" data-anular="${f.id}">Anular</button>`);
        return `<tr>
          <td data-label="Fecha">${fmtFechaCorta(f.fecha_negocio)}</td>
          <td data-label="Planta">${escapar(f.planta || '')}</td>
          <td data-label="Salida">${detalle}</td>
          <td data-label="Motivo">${motivo}${f.observacion ? `<br><small>${escapar(f.observacion)}</small>` : ''}${f.motivo_anulacion ? `<br><small>Anulada: ${escapar(f.motivo_anulacion)}</small>` : ''}</td>
          <td data-label="Beneficiario">${escapar(f.beneficiario_nombre)}<br><small>${escapar(f.beneficiario_documento)}</small></td>
          <td data-label="Estado">${badge}</td>
          <td data-label="Registró / autorizó">${escapar(f.registrado_por || '—')}${f.autorizado_por ? `<br><small>Autorizó: ${escapar(f.autorizado_por)}</small>` : ''}</td>
          <td data-label="">${acciones.join(' ')}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>`;

  cont.querySelectorAll('[data-autorizar]').forEach(b =>
    b.addEventListener('click', () => autorizarSalida(b.dataset.autorizar, b)));
  cont.querySelectorAll('[data-anular]').forEach(b =>
    b.addEventListener('click', () => anularSalida(b.dataset.anular, b)));
}

async function autorizarSalida(id, btn) {
  if (!window.confirm('¿Autorizar esta salida? El tanque baja ahora y queda la línea en el kardex.')) return;
  btn.disabled = true; btn.textContent = 'Autorizando…';
  const { error } = await sb.rpc('fn_salida_autorizar', { p_salida_id: id });
  if (error) {
    btn.disabled = false; btn.textContent = 'Autorizar';
    toast(traducirError(error), 'err');
    return;
  }
  toast('Salida autorizada. El tanque ya la descontó.');
  cargarSalidas();
}

async function anularSalida(id, btn) {
  const motivo = window.prompt('Motivo de la anulación (queda registrado):');
  if (motivo === null) return;
  if (motivo.trim().length < 5) { toast('El motivo tiene que explicar la anulación.', 'err'); return; }
  btn.disabled = true; btn.textContent = 'Anulando…';
  const { error } = await sb.rpc('fn_salida_anular', { p_salida_id: id, p_motivo: motivo.trim() });
  if (error) {
    btn.disabled = false; btn.textContent = 'Anular';
    toast(traducirError(error), 'err');
    return;
  }
  toast('Salida anulada. Si estaba autorizada, el gas volvió al tanque.');
  cargarSalidas();
}

function abrirDlgSalida() {
  const dlg = document.createElement('dialog');
  dlg.className = 'modal';
  dlg.innerHTML = `
    <form method="dialog" class="modal-card" id="form-salida">
      <header class="modal-head">
        <h2>Registrar salida sin factura</h2>
        <button class="icon-btn close" value="cancel" aria-label="Cerrar" type="submit">✕</button>
      </header>
      <div class="modal-body">
        <p class="hint">Queda pendiente hasta que un administrador la autorice.</p>

        <label for="sal-planta">Planta</label>
        <select id="sal-planta" required>
          ${(estado.plantas || []).map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('')}
        </select>

        <label for="sal-tipo">Qué sale</label>
        <select id="sal-tipo">
          <option value="granel">Gas a granel (litros)</option>
          <option value="cilindro">Cilindros llenos</option>
        </select>

        <div id="sal-bloque-granel">
          <label for="sal-litros">Litros</label>
          <input id="sal-litros" type="number" min="0.001" step="0.001" placeholder="0,000">
        </div>

        <div id="sal-bloque-cilindro" hidden>
          <label for="sal-calibre">Calibre</label>
          <select id="sal-calibre">
            ${(estado.calibres || []).map(c => `<option value="${c.id}" data-litros="${c.litros}">${escapar(c.nombre)} (${fmtNum(c.litros, 3)} L)</option>`).join('')}
          </select>
          <label for="sal-cantidad">Cantidad de cilindros</label>
          <input id="sal-cantidad" type="number" min="1" step="1" placeholder="0">
          <p class="hint" id="sal-equiv">—</p>
        </div>

        <label for="sal-motivo">Motivo</label>
        <select id="sal-motivo">
          ${Object.entries(MOTIVO_SALIDA).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}
        </select>

        <div id="sal-bloque-detalle" hidden>
          <label for="sal-detalle">Detalle del motivo</label>
          <input id="sal-detalle" type="text" maxlength="120" placeholder="Explique el motivo">
        </div>

        <label for="sal-beneficiario">Beneficiario</label>
        <input id="sal-beneficiario" type="text" maxlength="120" placeholder="Nombre o institución" required>

        <label for="sal-documento">Cédula o RIF del beneficiario</label>
        <input id="sal-documento" type="text" maxlength="30" placeholder="V-12345678 o J-30123456-7" required>

        <label for="sal-observacion">Observación</label>
        <textarea id="sal-observacion" rows="2" maxlength="400" placeholder="Opcional"></textarea>

        <p id="sal-error" class="error" role="alert" hidden></p>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-outline" data-cerrar>Cancelar</button>
        <button type="button" class="btn btn-primary" id="sal-guardar">Registrar salida</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  dlg.showModal();
  dlg.querySelector('[data-cerrar]').addEventListener('click', () => dlg.remove());

  const tipo = dlg.querySelector('#sal-tipo');
  const actualizarBloques = () => {
    const esGranel = tipo.value === 'granel';
    dlg.querySelector('#sal-bloque-granel').hidden = !esGranel;
    dlg.querySelector('#sal-bloque-cilindro').hidden = esGranel;
  };
  tipo.addEventListener('change', actualizarBloques);
  actualizarBloques();

  const motivo = dlg.querySelector('#sal-motivo');
  const actualizarDetalle = () => {
    dlg.querySelector('#sal-bloque-detalle').hidden = motivo.value !== 'otro';
  };
  motivo.addEventListener('change', actualizarDetalle);
  actualizarDetalle();

  const calibre = dlg.querySelector('#sal-calibre');
  const cantidad = dlg.querySelector('#sal-cantidad');
  const equivalencia = () => {
    const opt = calibre.selectedOptions[0];
    const litros = opt ? Number(opt.dataset.litros || 0) : 0;
    const n = Number(cantidad.value || 0);
    dlg.querySelector('#sal-equiv').textContent = n > 0 && litros > 0
      ? `Son ${fmtNum(n * litros, 3)} L de gas.` : '—';
  };
  calibre.addEventListener('change', equivalencia);
  cantidad.addEventListener('input', equivalencia);

  dlg.querySelector('#sal-guardar').addEventListener('click', async () => {
    const btn = dlg.querySelector('#sal-guardar');
    const err = dlg.querySelector('#sal-error');
    err.hidden = true;

    const planta = dlg.querySelector('#sal-planta').value;
    const esGranel = tipo.value === 'granel';
    const litros = esGranel ? Number(dlg.querySelector('#sal-litros').value || 0) : null;
    const cal = esGranel ? null : calibre.value;
    const cant = esGranel ? null : Number(cantidad.value || 0);
    const nombre = dlg.querySelector('#sal-beneficiario').value.trim();
    const doc = dlg.querySelector('#sal-documento').value.trim();
    const detalle = dlg.querySelector('#sal-detalle').value.trim();
    const obs = dlg.querySelector('#sal-observacion').value.trim();

    const falla = (m) => { err.textContent = m; err.hidden = false; };

    if (!planta) return falla('Falta la planta.');
    if (esGranel && !(litros > 0)) return falla('Indicá los litros que salen.');
    if (!esGranel && !(cant > 0)) return falla('Indicá la cantidad de cilindros.');
    if (nombre.length < 3) return falla('Falta el nombre del beneficiario.');
    if (doc.length < 5) return falla('Falta la cédula o el RIF del beneficiario.');
    if (motivo.value === 'otro' && detalle.length < 5) return falla('Detallá el motivo.');

    btn.disabled = true; btn.textContent = 'Registrando…';
    const { error } = await sb.rpc('fn_salida_registrar', {
      p_planta_id: planta,
      p_tipo: tipo.value,
      p_motivo: motivo.value,
      p_beneficiario_nombre: nombre,
      p_beneficiario_documento: doc,
      p_litros: esGranel ? litros : null,
      p_calibre_id: cal,
      p_cantidad: cant,
      p_motivo_detalle: detalle || null,
      p_observacion: obs || null
    });
    btn.disabled = false; btn.textContent = 'Registrar salida';
    if (error) { falla(traducirError(error)); return; }
    dlg.remove();
    toast('Salida registrada. Falta que un administrador la autorice.');
    cargarSalidas();
  });
}

/* ---------------------------------------------- módulos y puntos de cobro
   El menú se arma con los módulos del usuario (fn_mis_modulos). Un operador de
   planta no ve Usuarios ni Tarifas, y sin el módulo "anulaciones" no aparece
   nada de anular ventas ni notas. El candado de verdad está en la base. */

const MODULO_DE_VISTA = {
  usuarios: 'usuarios',
  plantas: 'plantas',
  salidas: 'salidas',
  cisternas: 'cisternas',
  tarifas: 'tarifas',
  clientes: 'clientes',
  pedidos: 'pedidos',
  choferes: 'choferes',
  despachos: 'despachos',
  ventas: 'ventas',
  fiscal: 'fiscal',
  avisos: 'cobros',
  cobros: 'cobros',
  caja: 'caja',
  rendiciones: 'rendiciones',
  reportes: 'reportes'
};

const NOMBRE_MODULO = {
  usuarios: 'Usuarios',
  plantas: 'Plantas y tanques',
  salidas: 'Salidas sin factura',
  cisternas: 'Cisternas',
  tarifas: 'Tarifas',
  clientes: 'Clientes',
  pedidos: 'Pedidos',
  choferes: 'Choferes',
  despachos: 'Despachos',
  ventas: 'Ventas',
  fiscal: 'Documentos fiscales',
  cobros: 'Cobros',
  caja: 'Caja',
  rendiciones: 'Rendiciones',
  reportes: 'Reportes',
  anulaciones: 'Anular ventas y notas de crédito o débito'
};

function tieneModulo(mod) {
  if (estado.esAdmin) return true;
  return (estado.modulos || []).includes(mod);
}

function aplicarMenu() {
  document.querySelectorAll('.nav-item[data-vista]').forEach(b => {
    const mod = MODULO_DE_VISTA[b.dataset.vista];
    b.hidden = mod ? !tieneModulo(mod) : false;
  });
  // Si la vista actual quedó oculta, se abre la primera que sí puede ver.
  const actual = document.querySelector(`.nav-item[data-vista="${estado.vista}"]`);
  if (actual && actual.hidden) {
    const primera = [...document.querySelectorAll('.nav-item[data-vista]')].find(b => !b.hidden);
    if (primera) {
      estado.vista = primera.dataset.vista;
      document.querySelectorAll('.nav-item').forEach(x => x.classList.remove('active'));
      primera.classList.add('active');
      pintarVista();
    }
  }
}

/* Puntos de cobro: cada planta tiene sus oficinas y cada una cobra por separado. */

async function cargarPuntosCobro() {
  const cont = $('#panel-puntos-cobro');
  if (!cont) return;
  // Los maneja el administrador general y, en su planta, el administrador de
  // planta. El operador no los ve: la base tambien se los rechaza.
  const esAdminPlanta = estado.roles.some(r => r.codigo === 'administrador_planta');
  if (!estado.esAdmin && !esAdminPlanta) { cont.hidden = true; cont.innerHTML = ''; return; }
  cont.hidden = false;
  const { data, error } = await sb.from('punto_cobro')
    .select('id, planta_id, codigo, nombre, activo, planta:planta_id(nombre)')
    .order('codigo');
  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los puntos de cobro.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  const filas = data || [];
  const puede = estado.esAdmin || esAdminPlanta;
  cont.innerHTML = `<div class="kardex-head">
      <div><h2>Puntos de cobro</h2>
      <p class="ayuda">Las oficinas donde se cobra en cada planta: administración, comercio, oficina comunal, atención al ciudadano. Cada cobro queda en su punto y cada caja se abre por punto.</p></div>
      ${puede ? '<button class="btn btn-primary btn-sm" id="btn-nuevo-punto">Nuevo punto</button>' : ''}
    </div>
    ${filas.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Planta</th><th>Código</th><th>Punto</th><th>Activo</th><th></th></tr></thead>
      <tbody>${filas.map(p => `<tr data-punto="${p.id}">
        <td data-label="Planta">${escapar(p.planta ? p.planta.nombre : '')}</td>
        <td data-label="Código"><input class="inp-punto" data-campo="codigo" value="${escapar(p.codigo)}"></td>
        <td data-label="Punto"><input class="inp-punto" data-campo="nombre" value="${escapar(p.nombre)}"></td>
        <td data-label="Activo"><input type="checkbox" data-campo="activo"${p.activo ? ' checked' : ''}></td>
        <td>${puede ? '<button class="btn btn-outline btn-sm" data-guardar-punto>Guardar</button>' : ''}</td>
      </tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">Todavía no hay puntos de cobro. Crea el primero.</div>'}`;

  const btnNuevo = $('#btn-nuevo-punto');
  if (btnNuevo) btnNuevo.addEventListener('click', abrirDlgPunto);

  cont.querySelectorAll('[data-guardar-punto]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const fila = btn.closest('tr[data-punto]');
      const punto = filas.find(p => p.id === fila.dataset.punto);
      btn.disabled = true; btn.textContent = 'Guardando…';
      const { error: err } = await sb.rpc('fn_punto_cobro_guardar', {
        p_planta_id: punto.planta_id,
        p_codigo: fila.querySelector('[data-campo="codigo"]').value.trim(),
        p_nombre: fila.querySelector('[data-campo="nombre"]').value.trim(),
        p_id: punto.id,
        p_activo: fila.querySelector('[data-campo="activo"]').checked
      });
      btn.disabled = false; btn.textContent = 'Guardar';
      if (err) { toast(traducirError(err), 'err'); return; }
      toast('Punto de cobro guardado.');
      cargarPuntosCobro();
    });
  });
}

function abrirDlgPunto() {
  const dlg = document.createElement('dialog');
  dlg.className = 'modal';
  dlg.innerHTML = `
    <form method="dialog" class="modal-card">
      <header class="modal-head">
        <h2>Nuevo punto de cobro</h2>
        <button class="icon-btn close" value="cancel" aria-label="Cerrar" type="submit">✕</button>
      </header>
      <div class="modal-body">
        <label for="pc-planta">Planta</label>
        <select id="pc-planta">${(estado.plantas || []).map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`).join('')}</select>
        <label for="pc-codigo">Código</label>
        <input id="pc-codigo" type="text" maxlength="12" placeholder="ADM, COM, COMU, ATN">
        <label for="pc-nombre">Nombre del punto</label>
        <input id="pc-nombre" type="text" maxlength="80" placeholder="Administración, Comercio, Oficina comunal, Atención al ciudadano">
        <p id="pc-error" class="error" role="alert" hidden></p>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-outline" data-cerrar>Cancelar</button>
        <button type="button" class="btn btn-primary" id="pc-guardar">Guardar punto</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  dlg.showModal();
  dlg.querySelector('[data-cerrar]').addEventListener('click', () => dlg.remove());
  dlg.querySelector('#pc-guardar').addEventListener('click', async () => {
    const btn = dlg.querySelector('#pc-guardar');
    const err = dlg.querySelector('#pc-error');
    err.hidden = true;
    const codigo = dlg.querySelector('#pc-codigo').value.trim();
    const nombre = dlg.querySelector('#pc-nombre').value.trim();
    if (codigo.length < 2) { err.textContent = 'Falta el código.'; err.hidden = false; return; }
    if (nombre.length < 3) { err.textContent = 'Falta el nombre del punto.'; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = 'Guardando…';
    const { error } = await sb.rpc('fn_punto_cobro_guardar', {
      p_planta_id: dlg.querySelector('#pc-planta').value,
      p_codigo: codigo, p_nombre: nombre
    });
    btn.disabled = false; btn.textContent = 'Guardar punto';
    if (error) { err.textContent = traducirError(error); err.hidden = false; return; }
    dlg.remove();
    toast('Punto de cobro creado.');
    cargarPuntosCobro();
  });
}

/* Módulos y puntos de un usuario: sólo el administrador general los reparte. */

async function abrirDlgModulos(usuarioId, nombre) {
  const [{ data: actuales }, { data: puntos }, { data: asignados }] = await Promise.all([
    sb.rpc('fn_usuario_modulos', { p_usuario_id: usuarioId }),
    sb.from('punto_cobro').select('id, nombre, codigo, planta:planta_id(nombre)').eq('activo', true).order('codigo'),
    sb.from('usuario_punto_cobro').select('punto_cobro_id').eq('usuario_id', usuarioId)
  ]);
  const tiene = new Set(actuales || []);
  const marcados = new Set((asignados || []).map(x => x.punto_cobro_id));

  const dlg = document.createElement('dialog');
  dlg.className = 'modal';
  dlg.innerHTML = `
    <form method="dialog" class="modal-card">
      <header class="modal-head">
        <h2>Módulos de ${escapar(nombre)}</h2>
        <button class="icon-btn close" value="cancel" aria-label="Cerrar" type="submit">✕</button>
      </header>
      <div class="modal-body">
        <p class="hint">Lo que no esté marcado no aparece en su menú, y la base también lo rechaza.</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 14px">
          ${Object.entries(NOMBRE_MODULO).map(([k, v]) => `
            <label style="display:flex;gap:8px;align-items:center;font-weight:400">
              <input type="checkbox" data-modulo="${k}"${tiene.has(k) ? ' checked' : ''}> ${v}
            </label>`).join('')}
        </div>
        <h3 style="margin:18px 0 6px;font-size:15px">Puntos de cobro</h3>
        <p class="hint" style="margin:0 0 8px">Dónde puede abrir caja y cobrar. Sin puntos, no puede cobrar.</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 14px">
          ${(puntos || []).length ? (puntos || []).map(p => `
            <label style="display:flex;gap:8px;align-items:center;font-weight:400">
              <input type="checkbox" data-punto="${p.id}"${marcados.has(p.id) ? ' checked' : ''}>
              ${escapar((p.planta ? p.planta.nombre : '') + ' · ' + p.nombre)}
            </label>`).join('') : '<span class="hint">Todavía no hay puntos de cobro creados.</span>'}
        </div>
        <p id="um-error" class="error" role="alert" hidden></p>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-outline" data-cerrar>Cancelar</button>
        <button type="button" class="btn btn-primary" id="um-guardar">Guardar</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  dlg.showModal();
  dlg.querySelector('[data-cerrar]').addEventListener('click', () => dlg.remove());
  dlg.querySelector('#um-guardar').addEventListener('click', async () => {
    const btn = dlg.querySelector('#um-guardar');
    const err = dlg.querySelector('#um-error');
    err.hidden = true;
    const mods = [...dlg.querySelectorAll('[data-modulo]')].filter(c => c.checked).map(c => c.dataset.modulo);
    const pts = [...dlg.querySelectorAll('[data-punto]')].filter(c => c.checked).map(c => c.dataset.punto);
    btn.disabled = true; btn.textContent = 'Guardando…';
    const r1 = await sb.rpc('fn_modulos_asignar', { p_usuario_id: usuarioId, p_modulos: mods });
    if (r1.error) { btn.disabled = false; btn.textContent = 'Guardar'; err.textContent = traducirError(r1.error); err.hidden = false; return; }
    const r2 = await sb.rpc('fn_puntos_asignar', { p_usuario_id: usuarioId, p_puntos: pts });
    btn.disabled = false; btn.textContent = 'Guardar';
    if (r2.error) { err.textContent = traducirError(r2.error); err.hidden = false; return; }
    dlg.remove();
    toast('Módulos y puntos guardados.');
    cargarUsuarios();
  });
}


/* ------------------------------------- números de control (rango autorizado)
   El rango que autorizó la imprenta, cuántos quedan y el aviso cuando se está
   por agotar. Solo lo ve el administrador general o el Master; la base también
   se lo rechaza a los demás (fn_fiscal_series). */

const _pintarFiscalOriginal = pintarFiscal;
pintarFiscal = function () {
  _pintarFiscalOriginal();
  const c = $('#content');
  if (!c) return;
  const card = document.createElement('div');
  card.className = 'card';
  card.id = 'panel-series';
  card.style.marginBottom = '14px';
  c.insertBefore(card, c.children[1] || null);
  cargarSeriesFiscales();
};

async function cargarSeriesFiscales() {
  const cont = $('#panel-series');
  if (!cont) return;
  const esJefe = estado.esAdmin || estado.roles.some(r => r.codigo === 'master');
  if (!esJefe) { cont.hidden = true; cont.remove(); return; }

  const { data, error } = await sb.rpc('fn_fiscal_series');
  if (error) { cont.hidden = true; cont.innerHTML = ''; return; }

  const filas = data || [];
  if (!filas.length) {
    cont.innerHTML = `<div class="kardex-head"><div><h2>Números de control</h2>
      <p class="ayuda">No hay un rango autorizado cargado: por ahora el número de control lo pone el proveedor.</p></div></div>`;
    return;
  }

  const num = (v, pref) => (pref || '') + String(v).padStart(8, '0');
  cont.innerHTML = `<div class="kardex-head"><div><h2>Números de control</h2>
      <p class="ayuda">El rango que autorizó la imprenta. Si se agota no se puede facturar hasta cargar el siguiente talonario.</p></div></div>
    ${filas.map(s => {
      const alerta = s.estado === 'agotada'
        ? '<p class="error" style="padding:0 16px 12px;font-weight:600">Se agotó el rango autorizado. Cargá el siguiente talonario antes de facturar.</p>'
        : s.estado === 'por_agotarse'
          ? `<p class="error" style="padding:0 16px 12px;font-weight:600">Quedan pocos: ${fmtNum(s.restantes, 0)}. Pedí el siguiente talonario.</p>`
          : '';
      return `<div style="padding:6px 16px 10px">
        <p style="margin:0 0 4px"><strong>${s.tipo_documento === 'factura' ? 'Facturas' : escapar(s.tipo_documento)}</strong>
          · rango ${num(s.rango_desde, s.prefijo)} a ${num(s.rango_hasta, s.prefijo)}</p>
        <p class="hint" style="margin:0">Próximo: <strong>${num(s.siguiente, s.prefijo)}</strong>
          · usados ${fmtNum(s.consumidos, 0)} · quedan <strong>${fmtNum(s.restantes, 0)}</strong></p>
        ${alerta}</div>`;
    }).join('')}`;
}
