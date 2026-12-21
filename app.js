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
  plantas: []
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
  }

  sb.auth.onAuthStateChange((evento, sesion) => {
    if (evento === 'SIGNED_OUT') mostrarLogin();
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

  $('#user-nombre').textContent = estado.perfil.nombre || sesion.user.email;
  const principal = estado.roles[0];
  $('#user-rol').textContent = principal
    ? (principal.planta ? `${principal.nombre} · ${principal.planta}` : principal.nombre)
    : 'Sin rol asignado';

  await cargarCatalogos();
  pintarVista();
}

async function cargarCatalogos() {
  const [{ data: roles }, { data: plantas }] = await Promise.all([
    sb.from('rol').select('id, codigo, nombre, solo_lectura').order('nombre'),
    sb.from('planta').select('id, codigo, nombre').order('nombre')
  ]);
  estado.catalogoRoles = roles || [];
  estado.plantas = plantas || [];
}

/* -------------------------------------------------------------------- vistas */

function pintarVista() {
  if (estado.vista === 'usuarios') pintarUsuarios();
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

  const { data, error } = await sb
    .from('usuario')
    .select('id, nombre, correo, activo, usuario_rol(rol:rol_id(codigo, nombre), planta:planta_id(nombre))')
    .order('nombre');

  if (error) {
    cont.innerHTML = `<div class="empty">No se pudieron cargar los usuarios.<br><small>${traducirError(error)}</small></div>`;
    return;
  }
  estado.usuarios = data || [];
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
    const esGlobal = roles.some(r => ['administrador_general', 'presidencia', 'gerencia'].includes(r.codigo));

    const badgesRol = roles.length
      ? roles.map(r => `<span class="badge${r.codigo === 'presidencia' || r.codigo === 'gerencia' ? ' solo' : ''}">${r.nombre}</span>`).join(' ')
      : '<span class="badge neutral">Sin rol</span>';

    const txtPlanta = esGlobal ? 'Todas las plantas'
      : (plantas.length ? [...new Set(plantas)].join(', ') : '—');

    const esUnoMismo = estado.sesion && u.id === estado.sesion.user.id;
    const accion = estado.esAdmin
      ? (esUnoMismo && u.activo
          ? `<button class="btn btn-sm btn-outline" disabled title="No puedes desactivar tu propia cuenta">Tu cuenta</button>`
          : `<button class="btn btn-sm ${u.activo ? 'btn-danger' : 'btn-outline'}" data-accion="${u.activo ? 'desactivar' : 'activar'}" data-id="${u.id}">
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
}

async function cambiarEstado(id, activo) {
  const { error } = await sb.from('usuario').update({ activo }).eq('id', id);
  if (error) { toast(traducirError(error), 'err'); return; }
  toast(activo ? 'Usuario activado.' : 'Usuario desactivado.');
  cargarUsuarios();
}

function escapar(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/* ----------------------------------------------------------- nuevo usuario */

const ROLES_CON_PLANTA = ['administrador_planta', 'usuario_planta'];

function abrirModalUsuario() {
  const dlg = $('#dlg-usuario');
  mostrarError($('#nu-error'), '');
  $('#nu-nombre').value = '';
  $('#nu-correo').value = '';
  $('#nu-clave').value = '';

  $('#nu-rol').innerHTML = estado.catalogoRoles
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
      body: { email: correo, password: clave }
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

    // 2) perfil del sistema
    const { error: e1 } = await sb.from('usuario').insert({
      id: nuevoId, nombre, correo, activo: true
    });
    if (e1) throw new Error('La cuenta se creó, pero no se pudo guardar el perfil: ' + traducirError(e1));

    // 3) rol y planta
    const { error: e2 } = await sb.from('usuario_rol').insert({
      usuario_id: nuevoId, rol_id: rolId, planta_id: plantaId
    });
    if (e2) throw new Error('La cuenta y el perfil se crearon, pero no se pudo asignar el rol: ' + traducirError(e2));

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
  $('#nu-guardar').addEventListener('click', guardarUsuario);
  $('#form-usuario').addEventListener('submit', (e) => e.preventDefault());
  iniciar();
});
