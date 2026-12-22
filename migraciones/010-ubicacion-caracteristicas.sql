-- T-017: ubicación aproximada y características de la versión del anuncio.
-- La ubicación guarda departamento, municipio y zona aproximada como un solo bloque: o se
-- informan los tres o quedan pendientes (NULL). La relación departamento–municipio se valida
-- en app/propiedades.mjs contra la fuente territorial versionada de app/territorio.mjs; aquí
-- solo se comprueba el dominio de los textos, para que la base no acepte valores vacíos.
-- Las cantidades (dormitorios, baños y parqueos) admiten cero y NULL: el cero es un dato
-- informado y NULL significa pendiente. Las superficies informadas deben ser positivas y se
-- conservan por separado: terreno y construcción son columnas independientes.
ALTER TABLE versiones_anuncio
  ADD COLUMN departamento text,
  ADD COLUMN municipio text,
  ADD COLUMN zona text,
  ADD COLUMN dormitorios integer,
  ADD COLUMN banos integer,
  ADD COLUMN parqueos integer,
  ADD COLUMN area_terreno_m2 numeric(12,2),
  ADD COLUMN area_construccion_m2 numeric(12,2);

ALTER TABLE versiones_anuncio
  ADD CONSTRAINT version_ubicacion_coherente CHECK (
    (departamento IS NULL AND municipio IS NULL AND zona IS NULL)
    OR (departamento IS NOT NULL AND municipio IS NOT NULL AND zona IS NOT NULL)
  ),
  ADD CONSTRAINT version_departamento_valido CHECK (
    departamento IS NULL OR char_length(btrim(departamento)) BETWEEN 1 AND 80
  ),
  ADD CONSTRAINT version_municipio_valido CHECK (
    municipio IS NULL OR char_length(btrim(municipio)) BETWEEN 1 AND 80
  ),
  ADD CONSTRAINT version_zona_valida CHECK (
    zona IS NULL OR char_length(btrim(zona)) BETWEEN 1 AND 120
  ),
  ADD CONSTRAINT version_dormitorios_validos CHECK (
    dormitorios IS NULL OR dormitorios BETWEEN 0 AND 99
  ),
  ADD CONSTRAINT version_banos_validos CHECK (
    banos IS NULL OR banos BETWEEN 0 AND 99
  ),
  ADD CONSTRAINT version_parqueos_validos CHECK (
    parqueos IS NULL OR parqueos BETWEEN 0 AND 99
  ),
  ADD CONSTRAINT version_area_terreno_positiva CHECK (
    area_terreno_m2 IS NULL OR area_terreno_m2 > 0
  ),
  ADD CONSTRAINT version_area_construccion_positiva CHECK (
    area_construccion_m2 IS NULL OR area_construccion_m2 > 0
  );
