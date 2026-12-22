-- 3.12b  Permisos por tipo de usuario: rol master, rango, alta atómica y guardas
-- Rollback: 3.12b-permisos-rollback.sql

begin;

-- 1) El rol master existe y lo tiene la cuenta del usuario
insert into public.rol (codigo, nombre, solo_lectura)
select 'master', 'Master', false
where not exists (select 1 from public.rol where codigo = 'master');

insert into public.usuario_rol (usuario_id, rol_id, planta_id)
select u.id, r.id, null
  from public.usuario u, public.rol r
 where lower(u.correo) = 'minllercano@gmail.com' and r.codigo = 'master'
   and not exists (select 1 from public.usuario_rol x where x.usuario_id = u.id and x.rol_id = r.id);

-- 2) Rango de cada cuenta y del que está usando el sistema
create or replace function public.fn_rango_usuario(p_usuario_id uuid)
returns integer language sql stable security definer set search_path to 'public','pg_temp' as $$
  select coalesce(max(case r.codigo
      when 'master' then 100
      when 'administrador_general' then 80
      when 'administrador_planta' then 60
      when 'usuario_planta' then 40
      else 20 end), 0)
    from public.usuario_rol ur join public.rol r on r.id = ur.rol_id
   where ur.usuario_id = p_usuario_id;
$$;

create or replace function public.fn_mi_rango()
returns integer language sql stable security definer set search_path to 'public','pg_temp' as $$
  select public.fn_rango_usuario(auth.uid());
$$;

create or replace function public.fn_es_master()
returns boolean language sql stable security definer set search_path to 'public','pg_temp' as $$
  select public.fn_tiene_rol('master');
$$;

-- El master cuenta como administrador general para todo lo que ya usa esta función.
create or replace function public.fn_es_admin_general()
returns boolean language sql stable security definer set search_path to 'public','pg_temp' as $$
  select public.fn_tiene_rol('administrador_general') or public.fn_tiene_rol('master');
$$;

-- 3) Quién puede crear usuarios y con qué rol
create or replace function public.fn_puede_crear_usuario(p_rol_codigo text)
returns boolean language plpgsql stable security definer set search_path to 'public','pg_temp' as $$
declare v_mio integer; v_rol integer;
begin
  if not public.fn_usuario_activo() then return false; end if;
  v_mio := public.fn_mi_rango();
  if v_mio < 80 then return false; end if;              -- sólo master y administrador general crean
  v_rol := case p_rol_codigo
             when 'master' then 100
             when 'administrador_general' then 80
             when 'administrador_planta' then 60
             when 'usuario_planta' then 40
             else 20 end;
  if v_rol >= 80 then return public.fn_es_master(); end if;  -- sólo el master crea master o administrador general
  return true;
end $$;

-- 4) Quién puede editar, desactivar o cambiarle el rol a otro
create or replace function public.fn_puede_gestionar_usuario(p_usuario_id uuid)
returns boolean language plpgsql stable security definer set search_path to 'public','pg_temp' as $$
declare v_mio integer; v_otro integer;
begin
  if not public.fn_usuario_activo() then return false; end if;
  if p_usuario_id = auth.uid() then return false; end if;   -- nadie se toca a sí mismo
  v_mio := public.fn_mi_rango();
  v_otro := public.fn_rango_usuario(p_usuario_id);
  if v_mio < 60 then return false; end if;
  if v_otro >= v_mio then return false; end if;             -- ni igual ni mayor
  if public.fn_es_master() or public.fn_es_admin_general() then return true; end if;
  -- administrador de planta: sólo usuarios de su planta
  return exists (select 1 from public.usuario_rol ur
                  where ur.usuario_id = p_usuario_id and ur.planta_id = any (public.fn_mis_plantas()));
end $$;

-- 5) Alta atómica: perfil y rol juntos, o nada
create or replace function public.fn_usuario_crear(p_auth_id uuid, p_nombre text, p_correo text, p_rol_codigo text, p_planta_id uuid)
returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_rol uuid;
begin
  if not public.fn_puede_crear_usuario(p_rol_codigo) then
    raise exception 'No tenés permiso para crear un usuario con rol %.', p_rol_codigo using errcode = '42501';
  end if;
  select id into v_rol from public.rol where codigo = p_rol_codigo::public.rol_codigo;
  if v_rol is null then
    raise exception 'El rol % no existe', p_rol_codigo using errcode = '23503';
  end if;
  if p_auth_id is null or coalesce(trim(p_nombre),'') = '' or coalesce(trim(p_correo),'') = '' then
    raise exception 'Faltan el nombre o el correo del usuario' using errcode = '23514';
  end if;

  insert into public.usuario (id, nombre, correo, activo) values (p_auth_id, trim(p_nombre), lower(trim(p_correo)), true);
  insert into public.usuario_rol (usuario_id, rol_id, planta_id) values (p_auth_id, v_rol, p_planta_id);
  return p_auth_id;
end $$;

-- 6) Cambiar rol y activar/desactivar
create or replace function public.fn_usuario_rol_cambiar(p_usuario_id uuid, p_rol_codigo text, p_planta_id uuid)
returns void language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_rol uuid;
begin
  if p_usuario_id = auth.uid() then
    raise exception 'No te podés cambiar el rol a vos mismo.' using errcode = '42501';
  end if;
  if not public.fn_puede_gestionar_usuario(p_usuario_id) then
    raise exception 'No podés cambiarle el rol a ese usuario.' using errcode = '42501';
  end if;
  if not public.fn_puede_crear_usuario(p_rol_codigo) then
    raise exception 'No podés asignar el rol %.', p_rol_codigo using errcode = '42501';
  end if;
  select id into v_rol from public.rol where codigo = p_rol_codigo::public.rol_codigo;
  if v_rol is null then raise exception 'El rol % no existe', p_rol_codigo using errcode = '23503'; end if;

  delete from public.usuario_rol where usuario_id = p_usuario_id;
  insert into public.usuario_rol (usuario_id, rol_id, planta_id) values (p_usuario_id, v_rol, p_planta_id);
end $$;

create or replace function public.fn_usuario_activar(p_usuario_id uuid, p_activo boolean)
returns void language plpgsql security definer set search_path to 'public','pg_temp' as $$
begin
  if not public.fn_puede_gestionar_usuario(p_usuario_id) then
    raise exception 'No podés cambiar el estado de ese usuario.' using errcode = '42501';
  end if;
  update public.usuario set activo = p_activo where id = p_usuario_id;
end $$;

-- 7) Guardas en las tablas, por si alguien escribe directo por la API
create or replace function public.fn_usuario_guardas()
returns trigger language plpgsql security definer set search_path to 'public','pg_temp' as $$
begin
  if auth.uid() is null then
    return coalesce(new, old);            -- service_role o SQL directo
  end if;
  if tg_op = 'UPDATE' then
    if old.id = auth.uid() then
      if new.activo is distinct from old.activo then
        raise exception 'No podés desactivarte a vos mismo.' using errcode = '42501';
      end if;
    elsif not public.fn_puede_gestionar_usuario(old.id) then
      raise exception 'No podés modificar a ese usuario.' using errcode = '42501';
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    if not public.fn_puede_gestionar_usuario(old.id) then
      raise exception 'No podés borrar a ese usuario.' using errcode = '42501';
    end if;
    return old;
  end if;
  return new;
end $$;

drop trigger if exists tr_usuario_guardas on public.usuario;
create trigger tr_usuario_guardas before update or delete on public.usuario
  for each row execute function public.fn_usuario_guardas();

create or replace function public.fn_usuario_rol_guardas()
returns trigger language plpgsql security definer set search_path to 'public','pg_temp' as $$
declare v_codigo text;
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;
  if tg_op = 'INSERT' then
    if new.usuario_id = auth.uid() then
      raise exception 'No te podés dar un rol a vos mismo.' using errcode = '42501';
    end if;
    select codigo::text into v_codigo from public.rol where id = new.rol_id;
    if not (public.fn_puede_crear_usuario(v_codigo) or public.fn_puede_gestionar_usuario(new.usuario_id)) then
      raise exception 'No podés asignar ese rol.' using errcode = '42501';
    end if;
    return new;
  else
    if not public.fn_puede_gestionar_usuario(coalesce(old.usuario_id, new.usuario_id)) then
      raise exception 'No podés cambiar el rol de ese usuario.' using errcode = '42501';
    end if;
    return coalesce(new, old);
  end if;
end $$;

drop trigger if exists tr_usuario_rol_guardas on public.usuario_rol;
create trigger tr_usuario_rol_guardas before insert or update or delete on public.usuario_rol
  for each row execute function public.fn_usuario_rol_guardas();

-- 8) Nadie queda sin rol: se revisa al cerrar la operación
create or replace function public.fn_usuario_exige_rol()
returns trigger language plpgsql security definer set search_path to 'public','pg_temp' as $$
begin
  if not exists (select 1 from public.usuario_rol ur where ur.usuario_id = new.id) then
    raise exception 'El usuario % quedaría sin rol.', new.correo using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists tr_usuario_exige_rol on public.usuario;
create constraint trigger tr_usuario_exige_rol after insert on public.usuario
  deferrable initially deferred for each row execute function public.fn_usuario_exige_rol();

-- 9) Permisos de ejecución
revoke all on function public.fn_usuario_crear(uuid, text, text, text, uuid) from public, anon;
revoke all on function public.fn_usuario_rol_cambiar(uuid, text, uuid) from public, anon;
revoke all on function public.fn_usuario_activar(uuid, boolean) from public, anon;
grant execute on function public.fn_usuario_crear(uuid, text, text, text, uuid) to authenticated, service_role;
grant execute on function public.fn_usuario_rol_cambiar(uuid, text, uuid) to authenticated, service_role;
grant execute on function public.fn_usuario_activar(uuid, boolean) to authenticated, service_role;

commit;
