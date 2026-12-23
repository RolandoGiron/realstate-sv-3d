ALTER TABLE historial_premium
  ADD COLUMN peticion jsonb,
  ADD CONSTRAINT historial_premium_peticion_objeto
    CHECK (peticion IS NULL OR jsonb_typeof(peticion) = 'object');
