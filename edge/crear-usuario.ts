// Bolívar Gas · alta de usuarios del sistema
// Crea la cuenta de acceso con la service_role (que solo vive aquí, en el servidor) y
// hace el alta en la base con la sesión de quien llama, para que valgan las mismas
// reglas que en el panel (fn_usuario_crear verifica rol, rango y planta).
// Si el alta en la base falla, borra la cuenta de acceso: no quedan cuentas huérfanas.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const responder = (cuerpo: unknown, estado = 200) =>
  new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { ...cors, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return responder({ error: "Método no permitido" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !serviceKey || !anonKey) return responder({ error: "Falta configuración del servidor" }, 500);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  const cabecera = req.headers.get("Authorization") ?? "";
  const token = cabecera.startsWith("Bearer ") ? cabecera.slice(7) : "";
  if (!token) return responder({ error: "Falta la sesión del usuario" }, 401);

  const { data: usuarioAuth, error: errorAuth } = await admin.auth.getUser(token);
  if (errorAuth || !usuarioAuth?.user) return responder({ error: "Sesión inválida o vencida" }, 401);

  // El cliente con la sesión de quien llama: así valen RLS y las funciones de la base.
  const comoUsuario = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });

  let cuerpo: { email?: string; password?: string; nombre?: string; rol?: string; planta_id?: string | null };
  try {
    cuerpo = await req.json();
  } catch {
    return responder({ error: "Cuerpo inválido" }, 400);
  }

  const email = String(cuerpo?.email ?? "").trim().toLowerCase();
  const password = String(cuerpo?.password ?? "");
  const nombre = String(cuerpo?.nombre ?? "").trim();
  const rol = String(cuerpo?.rol ?? "").trim();
  const plantaId = cuerpo?.planta_id ? String(cuerpo.planta_id) : null;

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return responder({ error: "Correo inválido" }, 400);
  if (password.length < 6) return responder({ error: "La clave necesita al menos 6 caracteres" }, 400);
  if (nombre.length < 3) return responder({ error: "Falta el nombre completo" }, 400);
  if (!rol) return responder({ error: "Falta el rol del usuario" }, 400);

  // Quien llama tiene que poder crear ese rol (lo decide la base, no el panel).
  const { data: puede, error: errorPuede } = await comoUsuario.rpc("fn_puede_crear_usuario", { p_rol_codigo: rol });
  if (errorPuede) return responder({ error: "No se pudo verificar el permiso: " + errorPuede.message }, 500);
  if (puede !== true) return responder({ error: "No tenés permiso para crear un usuario con ese rol." }, 403);

  const { data: creado, error: errorCrear } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });

  if (errorCrear) {
    const m = errorCrear.message ?? "";
    if (/already|exist/i.test(m)) return responder({ error: "Ya existe una cuenta con ese correo" }, 409);
    return responder({ error: "No se pudo crear la cuenta: " + m }, 400);
  }

  const { error: errorAlta } = await comoUsuario.rpc("fn_usuario_crear", {
    p_auth_id: creado.user.id,
    p_nombre: nombre,
    p_correo: email,
    p_rol_codigo: rol,
    p_planta_id: plantaId,
  });

  if (errorAlta) {
    // No queda cuenta de acceso sin perfil.
    await admin.auth.admin.deleteUser(creado.user.id);
    return responder({ error: "No se pudo registrar el usuario: " + errorAlta.message }, 400);
  }

  return responder({ id: creado.user.id, email: creado.user.email }, 201);
});
