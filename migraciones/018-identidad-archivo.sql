ALTER TABLE medios ADD COLUMN huella_archivo text
  CHECK (huella_archivo IS NULL OR huella_archivo ~ '^[a-f0-9]{64}$');
