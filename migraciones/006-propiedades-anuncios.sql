-- T-015: modelo de propiedades y anuncios.
-- Cada casa conserva su identificador estable y se enlaza con su anunciante mediante un
-- anuncio único con alias público único. Las versiones del anuncio son independientes: la
-- publicación apunta a la versión aprobada y puede conservar otra versión pendiente sin
-- reemplazar la ficha pública. Las referencias compuestas impiden enlazar una versión de
-- otra casa, incluso desde consultas.
CREATE TABLE versiones_anuncio (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  casa_id uuid NOT NULL,
  cuenta_id uuid NOT NULL,
  numero integer NOT NULL,
  estado text NOT NULL DEFAULT 'borrador',
  titulo text NOT NULL,
  descripcion text NOT NULL DEFAULT '',
  responsable_id uuid,
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  aprobada_en timestamptz,
  CONSTRAINT version_numero_valido CHECK (numero >= 1),
  CONSTRAINT version_estado_valido CHECK (estado IN ('borrador', 'pendiente', 'aprobada', 'rechazada')),
  CONSTRAINT version_titulo_valido CHECK (char_length(btrim(titulo)) BETWEEN 1 AND 120),
  CONSTRAINT version_descripcion_valida CHECK (char_length(descripcion) <= 10000),
  CONSTRAINT version_numero_unico UNIQUE (casa_id, numero),
  CONSTRAINT version_identidad_casa UNIQUE (id, casa_id),
  CONSTRAINT version_casa_cuenta FOREIGN KEY (casa_id, cuenta_id)
    REFERENCES casas(id, cuenta_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT version_responsable_cuenta FOREIGN KEY (responsable_id, cuenta_id)
    REFERENCES responsables(id, cuenta_id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX versiones_anuncio_por_casa ON versiones_anuncio(casa_id, numero DESC);

CREATE TABLE anuncios (
  casa_id uuid PRIMARY KEY REFERENCES casas(id) ON DELETE RESTRICT,
  cuenta_id uuid NOT NULL,
  alias text NOT NULL UNIQUE,
  version_aprobada_id uuid,
  version_pendiente_id uuid,
  disponible boolean NOT NULL DEFAULT false,
  creado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT anuncio_alias_valido CHECK (
    char_length(alias) BETWEEN 3 AND 80
    AND alias ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  ),
  CONSTRAINT anuncio_casa_cuenta FOREIGN KEY (casa_id, cuenta_id)
    REFERENCES casas(id, cuenta_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT anuncio_version_aprobada_casa FOREIGN KEY (version_aprobada_id, casa_id)
    REFERENCES versiones_anuncio(id, casa_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT anuncio_version_pendiente_casa FOREIGN KEY (version_pendiente_id, casa_id)
    REFERENCES versiones_anuncio(id, casa_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT anuncio_versiones_distintas CHECK (
    version_aprobada_id IS NULL OR version_pendiente_id IS NULL
    OR version_aprobada_id <> version_pendiente_id
  )
);
CREATE INDEX anuncios_por_cuenta ON anuncios(cuenta_id);
CREATE INDEX anuncios_version_aprobada ON anuncios(version_aprobada_id);
CREATE INDEX anuncios_version_pendiente ON anuncios(version_pendiente_id);

-- Registro explícito de la importación del piloto por casa. T-009 lo escribe también antes
-- de que exista esta migración para que ambos órdenes conserven la ficha importada, incluso
-- cuando el respaldo válido tiene cero registros.
CREATE TABLE IF NOT EXISTS importaciones_piloto (
  casa_id uuid PRIMARY KEY,
  cuenta_id uuid NOT NULL,
  responsable_id uuid NOT NULL,
  importada_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT importacion_casa_cuenta FOREIGN KEY (casa_id, cuenta_id)
    REFERENCES casas(id, cuenta_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT importacion_responsable_cuenta FOREIGN KEY (responsable_id, cuenta_id)
    REFERENCES responsables(id, cuenta_id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

-- Transición desde importaciones ejecutadas con T-009 antes de esta corrección, cuando
-- todavía no existía la tabla de marcas. Si hay consultas, se reconoce cada casa importada
-- por el responsable de sus consultas. Si el respaldo era válido pero tenía cero registros,
-- la importación no dejó filas; en un esquema legado sin marcas ni consultas se conserva la
-- ficha con el responsable disponible de la cuenta. Si ya existen marcas explícitas, no se
-- infiere nada.
INSERT INTO importaciones_piloto (casa_id, cuenta_id, responsable_id)
SELECT ca.id, ca.cuenta_id,
  COALESCE(importada.responsable_id, primer_responsable.id)
FROM casas ca
LEFT JOIN LATERAL (
  SELECT co.responsable_id
  FROM consultas co
  WHERE co.casa_id = ca.id
  ORDER BY co.creado_en, co.id
  LIMIT 1
) importada ON true
LEFT JOIN LATERAL (
  SELECT re.id
  FROM responsables re
  WHERE re.cuenta_id = ca.cuenta_id
  ORDER BY re.creado_en, re.id
  LIMIT 1
) primer_responsable ON true
WHERE NOT EXISTS (SELECT 1 FROM importaciones_piloto)
  AND COALESCE(importada.responsable_id, primer_responsable.id) IS NOT NULL
  AND (
    importada.responsable_id IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM consultas)
  );

-- Toda casa existente recibe su anuncio con el alias derivado de su identificador estable.
-- Solo la ficha importada autorizada (la registrada por T-009) se vincula a una versión
-- inicial aprobada y disponible; las demás casas preexistentes conservan un borrador
-- privado. El responsable inicial es el responsable registrado en la importación.
INSERT INTO anuncios (casa_id, cuenta_id, alias)
SELECT ca.id, ca.cuenta_id, 'casa-' || replace(ca.id::text, '-', '')
FROM casas ca;

INSERT INTO versiones_anuncio
  (casa_id, cuenta_id, numero, estado, titulo, descripcion, responsable_id, aprobada_en)
SELECT ca.id, ca.cuenta_id, 1,
  CASE WHEN importada.casa_id IS NULL THEN 'borrador' ELSE 'aprobada' END,
  ca.titulo, '',
  COALESCE(importada.responsable_id, primer_responsable.id),
  CASE WHEN importada.casa_id IS NULL THEN NULL ELSE now() END
FROM casas ca
LEFT JOIN importaciones_piloto importada ON importada.casa_id = ca.id
LEFT JOIN LATERAL (
  SELECT re.id
  FROM responsables re
  WHERE re.cuenta_id = ca.cuenta_id
  ORDER BY re.creado_en, re.id
  LIMIT 1
) primer_responsable ON true;

UPDATE anuncios an
SET version_aprobada_id = ve.id, disponible = true
FROM versiones_anuncio ve
WHERE ve.casa_id = an.casa_id AND ve.numero = 1 AND ve.estado = 'aprobada';

-- La consulta de interesados guarda la casa y la versión concreta que observó. La clave
-- compuesta impide que una consulta de una casa referencie una versión de otra.
ALTER TABLE consultas ADD COLUMN version_id uuid;
UPDATE consultas co
SET version_id = an.version_aprobada_id
FROM anuncios an
WHERE an.casa_id = co.casa_id;
ALTER TABLE consultas ALTER COLUMN version_id SET NOT NULL;
ALTER TABLE consultas
  ADD CONSTRAINT consulta_pertenencia_version
    FOREIGN KEY (version_id, casa_id) REFERENCES versiones_anuncio(id, casa_id)
    ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Toda casa nueva nace con su anuncio y un primer borrador editable; no se publica hasta
-- enlazarlo con una versión aprobada. El alias se deriva del identificador estable.
CREATE FUNCTION casa_anuncio_inicial() RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
DECLARE
  responsable uuid;
BEGIN
  INSERT INTO anuncios (casa_id, cuenta_id, alias)
  VALUES (NEW.id, NEW.cuenta_id, 'casa-' || replace(NEW.id::text, '-', ''));
  SELECT re.id INTO responsable
  FROM responsables re
  WHERE re.cuenta_id = NEW.cuenta_id
  ORDER BY re.creado_en, re.id
  LIMIT 1;
  INSERT INTO versiones_anuncio
    (casa_id, cuenta_id, numero, estado, titulo, responsable_id)
  VALUES (NEW.id, NEW.cuenta_id, 1, 'borrador', NEW.titulo, responsable);
  RETURN NEW;
END
$$;

CREATE TRIGGER casa_anuncio_inicial
AFTER INSERT ON casas
FOR EACH ROW EXECUTE FUNCTION casa_anuncio_inicial();

-- El alias público es una dirección estable: no puede cambiar después de asignarse.
CREATE FUNCTION anuncio_alias_estable() RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
BEGIN
  IF NEW.alias IS DISTINCT FROM OLD.alias THEN
    RAISE EXCEPTION USING
      ERRCODE = 'check_violation',
      CONSTRAINT = 'anuncio_alias_estable',
      MESSAGE = 'El alias público del anuncio es estable y no se puede modificar.';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER anuncio_alias_estable
BEFORE UPDATE OF alias ON anuncios
FOR EACH ROW EXECUTE FUNCTION anuncio_alias_estable();

-- Si una consulta no indica versión, se vincula a la versión publicada de su casa o, si
-- aún no existe, a su versión inicial. Si la indica, la clave compuesta valida la casa.
CREATE FUNCTION consulta_version_de_casa() RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $$
BEGIN
  IF NEW.version_id IS NULL THEN
    SELECT COALESCE(an.version_aprobada_id, ultima.id)
    INTO NEW.version_id
    FROM anuncios an
    LEFT JOIN LATERAL (
      SELECT ve.id FROM versiones_anuncio ve
      WHERE ve.casa_id = an.casa_id
      ORDER BY ve.numero DESC, ve.id DESC
      LIMIT 1
    ) ultima ON true
    WHERE an.casa_id = NEW.casa_id;
  END IF;
  IF NEW.version_id IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = 'foreign_key_violation',
      CONSTRAINT = 'consulta_pertenencia_version',
      MESSAGE = 'La consulta requiere una versión de su casa.';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER consulta_version_de_casa
BEFORE INSERT OR UPDATE OF casa_id, version_id ON consultas
FOR EACH ROW EXECUTE FUNCTION consulta_version_de_casa();
