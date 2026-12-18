-- T-011: sesiones vinculadas a la versión de sesiones de la cuenta.
-- La huella identifica una sesión emitida; la versión guardada debe coincidir con la cuenta
-- en cada lectura para que restablecer la contraseña invalide las sesiones anteriores.
CREATE TABLE sesiones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cuenta_id uuid NOT NULL REFERENCES cuentas(id) ON DELETE CASCADE,
  huella text NOT NULL UNIQUE,
  version_sesiones integer NOT NULL,
  creado_en timestamptz NOT NULL,
  expira_en timestamptz NOT NULL,
  revocada_en timestamptz,
  CONSTRAINT sesion_huella_valida CHECK (huella ~ '^[0-9a-f]{64}$'),
  CONSTRAINT sesion_version_valida CHECK (version_sesiones >= 0),
  CONSTRAINT sesion_vigencia_valida CHECK (expira_en > creado_en),
  CONSTRAINT sesion_revocacion_valida CHECK (revocada_en IS NULL OR revocada_en >= creado_en)
);
CREATE INDEX sesiones_por_cuenta ON sesiones(cuenta_id, expira_en DESC);
