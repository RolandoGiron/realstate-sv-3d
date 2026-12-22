CREATE TABLE trabajos_medios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  medio_id uuid NOT NULL REFERENCES medios(id),
  version_id uuid NOT NULL REFERENCES versiones_anuncio(id),
  operacion text NOT NULL CHECK (operacion = 'procesar-video'),
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','ejecutando','listo','fallido','requiere_revision')),
  intentos integer NOT NULL DEFAULT 0 CHECK (intentos BETWEEN 0 AND 3),
  propietario text,
  turno uuid,
  vence_en timestamptz,
  disponible_en timestamptz NOT NULL DEFAULT now(),
  creado_en timestamptz NOT NULL DEFAULT now(),
  resultado jsonb,
  error text,
  UNIQUE (medio_id, version_id, operacion),
  CHECK ((estado = 'ejecutando') = (propietario IS NOT NULL AND turno IS NOT NULL AND vence_en IS NOT NULL))
);
CREATE INDEX trabajos_medios_cola ON trabajos_medios (estado, disponible_en, creado_en);
