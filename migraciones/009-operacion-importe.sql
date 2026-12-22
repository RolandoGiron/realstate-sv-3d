-- T-016: operación e importe del anuncio.
-- El importe se guarda en centavos enteros de dólar: la conversión desde el texto decimal
-- ocurre en app/propiedades.mjs con los dígitos del valor, sin aritmética binaria, y aquí
-- solo se comprueba que sea positivo y que quepa en un entero seguro de JavaScript.
-- La unidad no se recibe del cliente: se deriva de la operación (venta → total,
-- alquiler → mensual) y la restricción impide que una versión guarde otra combinación.
-- `revision` es el contador de la versión editable que T-018 incrementará al guardar un
-- borrador; una versión recién creada empieza en 1.
-- Las versiones anteriores a esta migración (la ficha importada por T-009 y los borradores
-- iniciales del disparador) conservan la operación y el importe sin definir hasta que el
-- anunciante los complete, por eso las columnas admiten NULL.
ALTER TABLE versiones_anuncio
  ADD COLUMN operacion text,
  ADD COLUMN importe_centavos bigint,
  ADD COLUMN unidad text,
  ADD COLUMN moneda text NOT NULL DEFAULT 'USD',
  ADD COLUMN revision integer NOT NULL DEFAULT 1;

ALTER TABLE versiones_anuncio
  ADD CONSTRAINT version_operacion_valida CHECK (
    operacion IS NULL OR operacion IN ('venta', 'alquiler')
  ),
  ADD CONSTRAINT version_unidad_valida CHECK (
    unidad IS NULL OR unidad IN ('total', 'mensual')
  ),
  ADD CONSTRAINT version_moneda_valida CHECK (moneda = 'USD'),
  ADD CONSTRAINT version_revision_valida CHECK (revision >= 1),
  ADD CONSTRAINT version_importe_positivo CHECK (
    importe_centavos IS NULL
    OR (importe_centavos > 0 AND importe_centavos <= 9999999999999)
  ),
  ADD CONSTRAINT version_importe_coherente CHECK (
    (operacion IS NULL) = (importe_centavos IS NULL)
    AND (operacion IS NULL) = (unidad IS NULL)
  ),
  ADD CONSTRAINT version_unidad_de_operacion CHECK (
    operacion IS NULL
    OR unidad = CASE operacion WHEN 'venta' THEN 'total' WHEN 'alquiler' THEN 'mensual' END
  );
