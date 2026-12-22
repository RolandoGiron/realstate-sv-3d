CREATE TABLE fotos_procesadas (
  medio_id uuid PRIMARY KEY REFERENCES medios(id),
  version_id uuid NOT NULL REFERENCES versiones_anuncio(id),
  huella text NOT NULL CHECK (huella ~ '^[0-9a-f]{64}$'),
  variantes jsonb NOT NULL,
  UNIQUE (version_id, huella)
);
CREATE TABLE galeria_fotos (
  version_id uuid NOT NULL REFERENCES versiones_anuncio(id),
  medio_id uuid NOT NULL REFERENCES fotos_procesadas(medio_id),
  posicion integer NOT NULL CHECK (posicion BETWEEN 0 AND 11),
  portada boolean NOT NULL,
  PRIMARY KEY (version_id, medio_id),
  UNIQUE (version_id, posicion)
);
CREATE UNIQUE INDEX galeria_portada_unica ON galeria_fotos (version_id) WHERE portada;
