-- T-008 R2: integridad de pertenencia entre casa, responsable y consulta.
-- Primero se revisan los datos existentes: si una consulta mezcla una casa y un responsable
-- de cuentas distintas, la migración informa y aborta sin reasignar ni borrar registros.
DO $$
DECLARE
  incompatibles integer;
BEGIN
  SELECT count(*) INTO incompatibles
  FROM consultas co
  JOIN casas ca ON ca.id = co.casa_id
  JOIN responsables re ON re.id = co.responsable_id
  WHERE ca.cuenta_id <> re.cuenta_id;
  IF incompatibles > 0 THEN
    RAISE EXCEPTION 'Hay % consultas con casa y responsable de cuentas distintas; corrige los datos antes de aplicar 002-integridad-pertenencia', incompatibles
      USING ERRCODE = '23514';
  END IF;
END
$$;

-- Claves compuestas para que consultas referencie casa y responsable junto a su cuenta.
ALTER TABLE casas
  ADD CONSTRAINT casa_identidad_cuenta UNIQUE (id, cuenta_id);
ALTER TABLE responsables
  ADD CONSTRAINT responsable_identidad_cuenta UNIQUE (id, cuenta_id);

ALTER TABLE consultas ADD COLUMN cuenta_id uuid;

-- Se deriva de la casa; las claves compuestas con el responsable rechazan combinaciones cruzadas.
UPDATE consultas co
SET cuenta_id = ca.cuenta_id
FROM casas ca
WHERE ca.id = co.casa_id;

ALTER TABLE consultas ALTER COLUMN cuenta_id SET NOT NULL;

ALTER TABLE consultas
  ADD CONSTRAINT consulta_pertenencia_casa
    FOREIGN KEY (casa_id, cuenta_id) REFERENCES casas(id, cuenta_id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT consulta_pertenencia_responsable
    FOREIGN KEY (responsable_id, cuenta_id) REFERENCES responsables(id, cuenta_id)
    ON DELETE RESTRICT ON UPDATE RESTRICT;

-- La cuenta de una consulta siempre se obtiene de su casa al insertar o cambiar referencias.
CREATE FUNCTION consulta_cuenta_desde_casa() RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
BEGIN
  SELECT ca.cuenta_id INTO NEW.cuenta_id
  FROM casas ca
  WHERE ca.id = NEW.casa_id;
  IF NEW.cuenta_id IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = 'foreign_key_violation',
      CONSTRAINT = 'consulta_pertenencia_casa',
      MESSAGE = 'La consulta referencia una casa inexistente.';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER consulta_cuenta_desde_casa
BEFORE INSERT OR UPDATE OF casa_id, responsable_id, cuenta_id ON consultas
FOR EACH ROW EXECUTE FUNCTION consulta_cuenta_desde_casa();
