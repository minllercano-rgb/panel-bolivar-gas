# Panel Bolívar Gas

Panel administrativo del sistema de gestión de Bolívar Gas.

- `index.html`, `styles.css`, `app.js`: el panel (sitio estático, sin compilación).
- `netlify.toml`: configuración de publicación.
- `edge/crear-usuario.ts`: función de Supabase que crea las cuentas de acceso en Auth.
  Se despliega aparte, en el proyecto de Supabase, no en Netlify.

El panel habla con el proyecto de Supabase `vpbbxsawtijryjppcmhw`. La llave que va
en el navegador es la publishable; nunca la service_role.

## Etapa actual

Login contra Supabase Auth, shell con navegación y pantalla de usuarios
(listar, crear con rol y planta, activar y desactivar).
