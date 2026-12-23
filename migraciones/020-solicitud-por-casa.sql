ALTER TABLE consultas DROP CONSTRAINT consultas_solicitud_key,
  ADD CONSTRAINT consulta_solicitud_por_casa UNIQUE (casa_id, solicitud);
