ALTER TABLE consultas ADD COLUMN estado_contacto text NOT NULL DEFAULT 'pendiente',
  ADD CONSTRAINT consulta_estado_contacto_valido CHECK (
    estado_contacto = 'pendiente' OR (tipo = 'contacto' AND estado_contacto = 'contactada')
  );

ALTER TABLE citas DROP CONSTRAINT cita_estado_valido,
  ADD CONSTRAINT cita_estado_valido CHECK (estado IN ('reservada', 'asistida', 'cancelada'));

CREATE TABLE avisos_retiro (
  casa_id uuid PRIMARY KEY REFERENCES casas(id),
  creada_en timestamptz NOT NULL,
  citas_pendientes integer NOT NULL CHECK (citas_pendientes > 0)
);
