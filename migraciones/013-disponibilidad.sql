ALTER TABLE anuncios ADD COLUMN situacion text NOT NULL DEFAULT 'activa'
  CHECK (situacion IN ('activa', 'pausada', 'vendida', 'alquilada', 'retirada'));
ALTER TABLE anuncios ADD CONSTRAINT anuncio_situacion_visible
  CHECK (NOT disponible OR situacion = 'activa');
CREATE TABLE cambios_disponibilidad (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  casa_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  situacion text NOT NULL CHECK (situacion IN ('pausada', 'vendida', 'alquilada', 'retirada')),
  motivo text NOT NULL CHECK (char_length(motivo) BETWEEN 5 AND 500),
  aplicada_en timestamptz NOT NULL,
  UNIQUE (casa_id, situacion),
  FOREIGN KEY (casa_id, actor_id) REFERENCES casas(id, cuenta_id)
);
