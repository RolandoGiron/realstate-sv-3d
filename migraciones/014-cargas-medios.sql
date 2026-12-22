CREATE TABLE medios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  casa_id uuid NOT NULL,
  cuenta_id uuid NOT NULL,
  version_id uuid NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('foto','video')),
  nombre text NOT NULL CHECK (char_length(nombre) BETWEEN 1 AND 180),
  bytes bigint NOT NULL CHECK (bytes BETWEEN 1 AND 209715200),
  clave text NOT NULL UNIQUE,
  carga_id text NOT NULL,
  estado text NOT NULL DEFAULT 'subiendo'
    CHECK (estado IN ('subiendo','cargado','cancelado')),
  creado_en timestamptz NOT NULL,
  actualizado_en timestamptz NOT NULL,
  FOREIGN KEY (casa_id, cuenta_id) REFERENCES casas(id, cuenta_id),
  FOREIGN KEY (version_id, casa_id) REFERENCES versiones_anuncio(id, casa_id)
);
CREATE INDEX medios_por_version ON medios (version_id, estado);
