-- Esquema inicial de Casa Abierta. Los identificadores son UUID y los instantes se guardan en UTC.
-- btree_gist permite comparar el responsable dentro de la restricción de exclusión de citas.
-- Se instala en public para que las migraciones de cualquier esquema de ensayo encuentren sus clases de operador.
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

-- Cuenta de anunciante. El correo se guarda normalizado en minúsculas.
CREATE TABLE cuentas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  correo text NOT NULL UNIQUE,
  creado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cuenta_correo_valido CHECK (
    correo = lower(correo)
    AND char_length(correo) <= 254
    AND correo ~ '^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$'
  )
);

-- Persona que atiende las visitas de una cuenta. Dos citas activas del mismo responsable no se solapan.
CREATE TABLE responsables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cuenta_id uuid NOT NULL REFERENCES cuentas(id) ON DELETE RESTRICT,
  nombre text NOT NULL,
  correo text,
  creado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT responsable_nombre_valido CHECK (char_length(btrim(nombre)) BETWEEN 1 AND 100),
  CONSTRAINT responsable_correo_valido CHECK (
    correo IS NULL OR correo ~ '^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$'
  )
);

-- Casa perteneciente a una cuenta.
CREATE TABLE casas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cuenta_id uuid NOT NULL REFERENCES cuentas(id) ON DELETE RESTRICT,
  titulo text NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT casa_titulo_valido CHECK (char_length(btrim(titulo)) BETWEEN 1 AND 120)
);
CREATE INDEX casas_por_cuenta ON casas(cuenta_id);

-- Consulta de una persona interesada. `solicitud` es la clave de reintento y `huella` permite
-- detectar un reintento con datos distintos. Los datos de contacto son privados.
CREATE TABLE consultas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  solicitud uuid NOT NULL UNIQUE,
  casa_id uuid NOT NULL REFERENCES casas(id) ON DELETE RESTRICT,
  responsable_id uuid NOT NULL REFERENCES responsables(id) ON DELETE RESTRICT,
  huella text NOT NULL,
  tipo text NOT NULL,
  nombre text NOT NULL,
  correo text NOT NULL,
  movil text NOT NULL,
  consentimiento text NOT NULL,
  aviso text NOT NULL,
  fuente text NOT NULL DEFAULT 'directo',
  medio text NOT NULL DEFAULT '',
  campana text NOT NULL DEFAULT '',
  contenido text NOT NULL DEFAULT '',
  creado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT consulta_huella_valida CHECK (huella ~ '^[0-9a-f]{64}$'),
  CONSTRAINT consulta_tipo_valido CHECK (tipo IN ('contacto', 'visita')),
  CONSTRAINT consulta_nombre_valido CHECK (char_length(nombre) BETWEEN 2 AND 100),
  CONSTRAINT consulta_correo_valido CHECK (correo ~ '^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$'),
  CONSTRAINT consulta_movil_valido CHECK (movil ~ '^\+[1-9][0-9]{7,14}$'),
  -- Una cita solo puede repetir la casa y el responsable de su consulta.
  CONSTRAINT consulta_identidad UNIQUE (id, casa_id, responsable_id)
);
CREATE INDEX consultas_por_casa ON consultas(casa_id, creado_en);
CREATE INDEX consultas_por_responsable ON consultas(responsable_id);

-- Cita de visita. El intervalo [inicio, fin) se compara en UTC y por responsable, no por casa:
-- una persona no puede atender dos casas a la vez, y responsables distintos sí pueden coincidir.
-- Solo las citas «reservadas» se excluyen entre sí; una cita cancelada libera el turno.
CREATE TABLE citas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consulta_id uuid NOT NULL UNIQUE,
  casa_id uuid NOT NULL,
  responsable_id uuid NOT NULL,
  inicio timestamptz NOT NULL,
  fin timestamptz NOT NULL,
  estado text NOT NULL DEFAULT 'reservada',
  cancelada_en timestamptz,
  creado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cita_intervalo_valido CHECK (fin > inicio),
  CONSTRAINT cita_estado_valido CHECK (estado IN ('reservada', 'cancelada')),
  CONSTRAINT cita_cancelacion_coherente CHECK ((estado = 'cancelada') = (cancelada_en IS NOT NULL)),
  CONSTRAINT cita_de_consulta FOREIGN KEY (consulta_id, casa_id, responsable_id)
    REFERENCES consultas(id, casa_id, responsable_id) ON DELETE RESTRICT,
  CONSTRAINT cita_sin_solape EXCLUDE USING gist (
    responsable_id WITH =,
    tstzrange(inicio, fin, '[)') WITH &&
  ) WHERE (estado = 'reservada')
);
CREATE INDEX citas_por_casa ON citas(casa_id, inicio);
