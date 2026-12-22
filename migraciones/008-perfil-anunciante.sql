-- T-014: perfil del anunciante.
-- El tipo de perfil y el nombre visible son campos públicos que podrán mostrarse en la
-- ficha; el correo y el móvil de contacto son datos privados que nunca se proyectan al
-- público. La cuenta se resuelve siempre desde la sesión, por eso el perfil vive en la
-- misma fila de la cuenta y no admite un propietario elegido por el cliente.
-- El tipo y el nombre visible se guardan juntos: un perfil sin nombre visible no puede
-- publicarse y un nombre visible sin tipo no identifica al anunciante.
ALTER TABLE cuentas
  ADD COLUMN perfil_tipo text,
  ADD COLUMN nombre_visible text,
  ADD COLUMN descripcion_publica text,
  ADD COLUMN contacto_correo text,
  ADD COLUMN contacto_movil text,
  ADD COLUMN perfil_actualizado_en timestamptz;

ALTER TABLE cuentas
  ADD CONSTRAINT cuenta_perfil_tipo_valido CHECK (
    perfil_tipo IS NULL OR perfil_tipo IN ('propietario', 'corredor', 'inmobiliaria')
  ),
  ADD CONSTRAINT cuenta_nombre_visible_valido CHECK (
    nombre_visible IS NULL OR char_length(btrim(nombre_visible)) BETWEEN 2 AND 80
  ),
  ADD CONSTRAINT cuenta_perfil_coherente CHECK (
    (perfil_tipo IS NULL) = (nombre_visible IS NULL)
  ),
  ADD CONSTRAINT cuenta_descripcion_publica_valida CHECK (
    descripcion_publica IS NULL OR char_length(descripcion_publica) <= 500
  ),
  ADD CONSTRAINT cuenta_contacto_correo_valido CHECK (
    contacto_correo IS NULL OR (
      contacto_correo = lower(contacto_correo)
      AND contacto_correo ~ '^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$'
    )
  ),
  ADD CONSTRAINT cuenta_contacto_movil_valido CHECK (
    contacto_movil IS NULL OR contacto_movil ~ '^\+[1-9][0-9]{7,14}$'
  );
