CREATE TABLE control_consumo_medios (
  id boolean PRIMARY KEY DEFAULT true CHECK (id)
);
INSERT INTO control_consumo_medios DEFAULT VALUES;

ALTER TABLE medios ADD COLUMN reserva_bytes bigint NOT NULL DEFAULT 0 CHECK (reserva_bytes >= 0);
ALTER TABLE medios ADD COLUMN bytes_guardados bigint NOT NULL DEFAULT 0 CHECK (bytes_guardados >= 0);
ALTER TABLE medios ADD COLUMN bytes_derivados bigint NOT NULL DEFAULT 0 CHECK (bytes_derivados >= 0);
ALTER TABLE medios ADD COLUMN limpiado_en timestamptz;

-- Los medios antiguos conservan presupuesto preventivo para sus derivados.
UPDATE medios SET
  bytes_guardados = CASE WHEN estado = 'subiendo' THEN 0 ELSE bytes END,
  reserva_bytes = CASE WHEN estado = 'subiendo' THEN bytes ELSE 0 END +
    CASE WHEN tipo = 'foto' THEN 6291456 ELSE 429916160 END;
