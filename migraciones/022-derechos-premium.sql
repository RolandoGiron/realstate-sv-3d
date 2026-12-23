-- T-039: derechos Premium por casa.
-- Cada casa puede tener a lo sumo una vigencia vigente en derechos_premium. El intervalo
-- de acceso es [inicio, vence_en) en UTC; revocado_en, cuando existe, acorta el fin al
-- instante de la revocación. La referencia de operación es única y el historial conserva
-- cada cambio con su actor, motivo, fechas y la misma referencia.
CREATE TABLE derechos_premium (
  casa_id uuid PRIMARY KEY,
  inicio timestamptz NOT NULL,
  vence_en timestamptz NOT NULL,
  revocado_en timestamptz,
  actor_id uuid NOT NULL,
  motivo text NOT NULL,
  referencia text NOT NULL UNIQUE,
  actualizado_en timestamptz NOT NULL,
  CONSTRAINT derecho_premium_casa FOREIGN KEY (casa_id)
    REFERENCES casas(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT derecho_premium_actor FOREIGN KEY (actor_id)
    REFERENCES cuentas(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT derecho_premium_intervalo CHECK (vence_en > inicio),
  CONSTRAINT derecho_premium_fechas_finitas CHECK (
    isfinite(inicio) AND isfinite(vence_en) AND isfinite(actualizado_en)
    AND (revocado_en IS NULL OR isfinite(revocado_en))
  ),
  CONSTRAINT derecho_premium_motivo_valido CHECK (char_length(btrim(motivo)) BETWEEN 5 AND 500),
  CONSTRAINT derecho_premium_referencia_valida CHECK (char_length(btrim(referencia)) BETWEEN 1 AND 200)
);

CREATE TABLE historial_premium (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  casa_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  accion text NOT NULL CHECK (accion IN ('activar', 'renovar', 'revocar')),
  inicio timestamptz NOT NULL,
  vence_en timestamptz NOT NULL,
  revocado_en timestamptz,
  motivo text NOT NULL,
  referencia text NOT NULL UNIQUE,
  registrado_en timestamptz NOT NULL,
  CONSTRAINT historial_premium_casa FOREIGN KEY (casa_id)
    REFERENCES casas(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT historial_premium_actor FOREIGN KEY (actor_id)
    REFERENCES cuentas(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT historial_premium_intervalo CHECK (vence_en > inicio),
  CONSTRAINT historial_premium_fechas_finitas CHECK (
    isfinite(inicio) AND isfinite(vence_en) AND isfinite(registrado_en)
    AND (revocado_en IS NULL OR isfinite(revocado_en))
  ),
  CONSTRAINT historial_premium_revocacion CHECK ((accion = 'revocar') = (revocado_en IS NOT NULL)),
  CONSTRAINT historial_premium_motivo_valido CHECK (char_length(btrim(motivo)) BETWEEN 5 AND 500),
  CONSTRAINT historial_premium_referencia_valida CHECK (char_length(btrim(referencia)) BETWEEN 1 AND 200)
);

CREATE INDEX historial_premium_por_casa
  ON historial_premium (casa_id, registrado_en DESC, id DESC);
