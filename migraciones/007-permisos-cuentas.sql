-- T-013: estado de cuenta para suspensión administrativa.
-- Las cuentas nuevas nacen activas. La suspensión se registra con su instante para que
-- las comprobaciones de permisos puedan negar acceso sin confiar solo en la sesión.
ALTER TABLE cuentas
  ADD COLUMN estado text NOT NULL DEFAULT 'activa',
  ADD COLUMN suspendida_en timestamptz;

ALTER TABLE cuentas
  ADD CONSTRAINT cuenta_estado_valido CHECK (estado IN ('activa', 'suspendida')),
  ADD CONSTRAINT cuenta_suspension_coherente CHECK (
    (estado = 'suspendida') = (suspendida_en IS NOT NULL)
  );
