-- 3.12a  Agregar 'master' al tipo de roles (tiene que ir solo: un valor nuevo del
-- tipo no se puede usar en la misma transacción en que se agrega)
alter type public.rol_codigo add value if not exists 'master';
