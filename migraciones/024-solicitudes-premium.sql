CREATE TABLE solicitudes_premium (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  casa_id uuid NOT NULL,
  version_id uuid NOT NULL,
  enviada_en timestamptz NOT NULL,
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aprobada', 'corregir')),
  actor_id uuid REFERENCES cuentas(id),
  motivo text,
  decidida_en timestamptz,
  FOREIGN KEY (version_id, casa_id) REFERENCES versiones_anuncio(id, casa_id),
  CHECK (
    (estado = 'pendiente' AND actor_id IS NULL AND motivo IS NULL AND decidida_en IS NULL)
    OR (estado <> 'pendiente' AND actor_id IS NOT NULL AND motivo IS NOT NULL
        AND char_length(btrim(motivo)) BETWEEN 5 AND 500 AND decidida_en IS NOT NULL)
  )
);
CREATE UNIQUE INDEX solicitud_premium_abierta ON solicitudes_premium(casa_id, version_id) WHERE estado = 'pendiente';
CREATE INDEX solicitudes_premium_por_casa ON solicitudes_premium(casa_id, enviada_en DESC, id);
