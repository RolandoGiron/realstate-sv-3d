ALTER TABLE versiones_anuncio
  ADD COLUMN ambientes jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT ambientes_de_version_validos
    CHECK (jsonb_typeof(ambientes) = 'array' AND jsonb_array_length(ambientes) <= 30);
