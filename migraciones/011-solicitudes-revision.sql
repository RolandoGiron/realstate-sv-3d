CREATE TABLE solicitudes_revision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL UNIQUE,
  casa_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  enviada_en timestamptz NOT NULL,
  condiciones jsonb NOT NULL,
  FOREIGN KEY (version_id, casa_id) REFERENCES versiones_anuncio(id, casa_id),
  FOREIGN KEY (casa_id, actor_id) REFERENCES casas(id, cuenta_id)
);
