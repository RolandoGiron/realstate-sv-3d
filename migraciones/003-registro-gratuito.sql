-- T-010: registro gratuito de anunciantes.
-- La contraseña se guarda únicamente como cadena PHC Argon2id con sal aleatoria.
-- Las cuentas importadas del piloto pueden conservar contrasena_hash nulo hasta contar con
-- una contraseña propia; los altos nuevos siempre escriben el hash y los permisos.
ALTER TABLE cuentas
  ADD COLUMN contrasena_hash text,
  ADD COLUMN rol text NOT NULL DEFAULT 'anunciante',
  ADD COLUMN permisos text[] NOT NULL DEFAULT ARRAY[
    'publicar', 'gestionar-propiedades', 'recibir-consultas', 'gestionar-citas'
  ]::text[];

ALTER TABLE cuentas
  ADD CONSTRAINT cuenta_contrasena_argon2id CHECK (
    contrasena_hash IS NULL
    OR contrasena_hash ~ '^\$argon2id\$v=19\$m=[0-9]+,t=[0-9]+,p=[0-9]+\$[A-Za-z0-9_-]{16,}\$[A-Za-z0-9_-]{16,}$'
  ),
  ADD CONSTRAINT cuenta_rol_valido CHECK (rol IN ('anunciante', 'administrador')),
  ADD CONSTRAINT cuenta_permisos_validos CHECK (
    permisos <@ ARRAY['publicar', 'gestionar-propiedades', 'recibir-consultas', 'gestionar-citas']::text[]
    AND array_length(permisos, 1) >= 1
  );

-- La unicidad de correo ya existe desde 001 y el CHECK exige minúsculas; los altos
-- simultáneos se resuelven con ON CONFLICT (correo) DO NOTHING.
