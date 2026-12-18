-- T-011: verificación de correo y recuperación de contraseña.
-- Las cuentas conservan la verificación del correo y un contador de versión de sesiones que
-- aumenta al restablecer la contraseña. Los tokens se guardan solo por su huella SHA-256,
-- con propósito, caducidad y consumo; nunca se almacena el valor enviado por correo.
ALTER TABLE cuentas
  ADD COLUMN correo_verificado_en timestamptz,
  ADD COLUMN version_sesiones integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT cuenta_version_sesiones_valida CHECK (version_sesiones >= 0);

CREATE TABLE tokens_cuenta (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cuenta_id uuid NOT NULL REFERENCES cuentas(id) ON DELETE CASCADE,
  proposito text NOT NULL,
  huella text NOT NULL UNIQUE,
  creado_en timestamptz NOT NULL,
  expira_en timestamptz NOT NULL,
  consumido_en timestamptz,
  CONSTRAINT token_cuenta_proposito_valido CHECK (proposito IN ('verificacion', 'recuperacion')),
  CONSTRAINT token_cuenta_huella_valida CHECK (huella ~ '^[0-9a-f]{64}$'),
  CONSTRAINT token_cuenta_vigencia_valida CHECK (expira_en > creado_en),
  CONSTRAINT token_cuenta_consumo_valido CHECK (consumido_en IS NULL OR consumido_en >= creado_en)
);
CREATE INDEX tokens_cuenta_por_cuenta ON tokens_cuenta(cuenta_id, proposito, creado_en DESC);
