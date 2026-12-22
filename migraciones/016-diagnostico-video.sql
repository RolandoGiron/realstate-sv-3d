ALTER TABLE medios DROP CONSTRAINT medios_tipo_check;
ALTER TABLE medios ADD CONSTRAINT medios_tipo_check CHECK (tipo IN ('foto', 'video', 'video360'));
ALTER TABLE medios ADD COLUMN diagnostico_video jsonb;
