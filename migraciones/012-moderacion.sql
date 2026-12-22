CREATE TABLE decisiones_revision (
  version_id uuid PRIMARY KEY REFERENCES solicitudes_revision(version_id),
  actor_id uuid NOT NULL REFERENCES cuentas(id),
  decision text NOT NULL CHECK (decision IN ('aprobar', 'corregir')),
  motivo text NOT NULL,
  decidida_en timestamptz NOT NULL
);
CREATE TABLE reportes_anuncio (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  casa_id uuid NOT NULL,
  version_id uuid NOT NULL,
  motivo text NOT NULL CHECK (char_length(motivo) BETWEEN 5 AND 500),
  recibido_en timestamptz NOT NULL,
  atendido_en timestamptz,
  FOREIGN KEY (version_id, casa_id) REFERENCES versiones_anuncio(id, casa_id)
);
CREATE TABLE acciones_moderacion (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES cuentas(id),
  reporte_id uuid NOT NULL UNIQUE REFERENCES reportes_anuncio(id),
  accion text NOT NULL CHECK (accion IN ('cerrar', 'ocultar', 'suspender')),
  motivo text NOT NULL,
  aplicada_en timestamptz NOT NULL
);
