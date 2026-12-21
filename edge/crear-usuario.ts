// Bolívar Gas · alta de usuarios del sistema
// Crea la cuenta en auth.users con la service_role (que solo vive aquí, en el servidor)
// y solo si quien llama es administrador_general en public.usuario_rol.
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
  if (!url || !serviceKey) return responder({ error: "Falta configuración del servidor" }, 500);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  const cabecera = req.headers.get("Authorization") ?? "";
  const token = cabecera.startsWith("Bearer ") ? cabecera.slice(7) : "";
  if (!token) return responder({ error: "Falta la sesión del usuario" }, 401);

  const { data: usuarioAuth, error: errorAuth } = await admin.auth.getUser(token);
  if (errorAuth || !usuarioAuth?.user) return responder({ error: "Sesión inválida o vencida" }, 401);

  const { data: filas, error: errorRol } = await admin
    .from("usuario_rol")
    .select("rol:rol_id(codigo)")
    .eq("usuario_id", usuarioAuth.user.id);

  if (errorRol) return responder({ error: "No se pudo verificar el rol" }, 500);

  const esAdminGeneral = (filas ?? []).some(
    (f: { rol: { codigo: string } | null }) => f.rol?.codigo === "administrador_general",
  );
  if (!esAdminGeneral) {
    return responder({ error: "Solo el administrador general puede crear usuarios" }, 403);
  }

  let cuerpo: { email?: string; password?: string };
  try {
    cuerpo = await req.json();
  } catch {
    return responder({ error: "Cuerpo inválido" }, 400);
  }

  const email = String(cuerpo?.email ?? "").trim().toLowerCase();
  const password = String(cuerpo?.password ?? "");

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return responder({ error: "Correo inválido" }, 400);
  if (password.length < 6) return responder({ error: "La clave necesita al menos 6 caracteres" }, 400);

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

  return responder({ id: creado.user.id, email: creado.user.email }, 201);
});
