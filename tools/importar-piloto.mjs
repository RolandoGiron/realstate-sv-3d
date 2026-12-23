import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { basename } from 'node:path';
import { createPool, esPoolEnsayo } from '../app/db.mjs';
import { fromSlot } from '../app/agenda.mjs';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/;
const columns = [
  'referencia', 'solicitud', 'huella', 'creado', 'nombre', 'correo', 'movil', 'tipo',
  'horario', 'duracion', 'estado', 'consentimiento', 'aviso', 'fuente', 'medio', 'campana', 'contenido'
];

class ImportConflict extends Error {}

function quoteSchema(value, sample) {
  if (typeof value !== 'string' || !/^[a-z_][a-z0-9_]{0,62}$/i.test(value)
    || (sample ? !value.startsWith('muestra_') : value.startsWith('muestra_'))) {
    throw new Error('El esquema de destino no corresponde al modo de importación.');
  }
  return '"' + value + '"';
}

function readBackup(path, sample) {
  if (basename(path) !== (sample ? 'muestra.sqlite' : 'casa.sqlite')) {
    throw new Error('La copia no corresponde al tipo de casa indicado.');
  }
  const sqlite = new DatabaseSync(path, { readOnly: true });
  try {
    const checks = sqlite.prepare('PRAGMA integrity_check').all();
    if (checks.length !== 1 || checks[0].integrity_check !== 'ok'
      || sqlite.prepare('PRAGMA foreign_key_check').all().length) {
      throw new Error('La copia SQLite no pasó sus comprobaciones de integridad.');
    }
    const actual = sqlite.prepare('PRAGMA table_info(registros)').all().map(column => column.name);
    if (actual.length !== columns.length || !columns.every(column => actual.includes(column))) {
      throw new Error('La copia no tiene el esquema de registros esperado.');
    }
    const records = sqlite.prepare('SELECT * FROM registros ORDER BY referencia').all();
    if (new Set(records.map(row => row.referencia)).size !== records.length
      || new Set(records.map(row => row.solicitud)).size !== records.length) {
      throw new Error('La copia contiene referencias o claves de reintento repetidas.');
    }
    return records.map(row => validateRecord(row));
  } finally {
    sqlite.close();
  }
}

function validateRecord(row) {
  if (typeof row.referencia !== 'string' || !uuid.test(row.referencia)
    || typeof row.solicitud !== 'string' || !uuid.test(row.solicitud)
    || typeof row.huella !== 'string' || !digest.test(row.huella)
    || typeof row.creado !== 'string' || !Number.isFinite(Date.parse(row.creado))
    || columns.filter(column => !['horario', 'duracion'].includes(column))
      .some(column => typeof row[column] !== 'string')
    || !['contacto', 'visita'].includes(row.tipo)
    || !['pendiente', 'reservada', 'cancelada'].includes(row.estado)) {
    throw new Error('La copia contiene un registro inválido.');
  }
  if (row.tipo === 'contacto') {
    if (row.estado !== 'pendiente' || row.horario !== null || row.duracion !== null) {
      throw new Error('La copia contiene un estado de contacto incompatible.');
    }
  } else {
    if (typeof row.horario !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(row.horario)
      || !Number.isInteger(row.duracion) || row.duracion < 10 || row.duracion > 240
      || !['reservada', 'cancelada'].includes(row.estado)) {
      throw new Error('La copia contiene un turno inválido.');
    }
    const instante = fromSlot(row.horario);
    const local = new Date(instante.getTime() - 6 * 60 * 60_000).toISOString().slice(0, 16);
    if (local !== row.horario) throw new Error('La copia contiene una fecha de turno inválida.');
  }
  return {
    ...row,
    referencia: row.referencia.toLowerCase(),
    solicitud: row.solicitud.toLowerCase(),
    creadoMs: Date.parse(row.creado)
  };
}

function sameConsultation(actual, record, houseId, managerId) {
  const expected = [record.referencia, record.solicitud, houseId, managerId, record.huella, record.tipo,
    record.nombre, record.correo, record.movil, record.consentimiento, record.aviso, record.fuente,
    record.medio, record.campana, record.contenido, String(record.creadoMs)];
  const got = [actual.id, actual.solicitud, actual.casa_id, actual.responsable_id, actual.huella,
    actual.tipo, actual.nombre, actual.correo, actual.movil, actual.consentimiento, actual.aviso,
    actual.fuente, actual.medio, actual.campana, actual.contenido, actual.creado_ms];
  return got.slice(0, -1).every((value, index) => String(value ?? '') === expected[index])
    && Number(got.at(-1)) === Number(expected.at(-1));
}

function sameAppointment(actual, record, houseId, managerId) {
  const start = fromSlot(record.horario).getTime();
  const expectedEnd = start + record.duracion * 60_000;
  return actual && actual.casa_id === houseId && actual.responsable_id === managerId
    && Number(actual.inicio_ms) === start && Number(actual.fin_ms) === expectedEnd
    && actual.estado === record.estado
    && actual.cancelada_en === (record.estado === 'cancelada' ? '-infinity' : null)
    && Number(actual.creado_ms) === record.creadoMs;
}

// En esquemas anteriores a 006 el propietario puede preparar esta tabla una vez
// y conceder SELECT, INSERT y UPDATE al importador sin darle CREATE en el esquema.
export async function prepararMarcasPiloto(query, esquema, muestra = false) {
  const prefix = quoteSchema(esquema, muestra) + '.';
  await query(`CREATE TABLE IF NOT EXISTS ${prefix}importaciones_piloto (
    casa_id uuid PRIMARY KEY,
    cuenta_id uuid NOT NULL,
    responsable_id uuid NOT NULL,
    importada_en timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT importacion_casa_cuenta FOREIGN KEY (casa_id, cuenta_id)
      REFERENCES ${prefix}casas(id, cuenta_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT importacion_responsable_cuenta FOREIGN KEY (responsable_id, cuenta_id)
      REFERENCES ${prefix}responsables(id, cuenta_id) ON DELETE RESTRICT ON UPDATE RESTRICT
  )`);
}

export async function importarPiloto(db, {
  respaldo, casaId, responsableId, esquema = 'public', muestra = false
}) {
  if (muestra && !esPoolEnsayo(db)) {
    throw new Error('La muestra requiere un grupo de conexiones creado con TEST_DATABASE_URL.');
  }
  if (!uuid.test(casaId) || !uuid.test(responsableId)) {
    throw new Error('Indica identificadores UUID válidos de casa y responsable.');
  }
  const schema = quoteSchema(esquema, muestra);
  const records = readBackup(respaldo, muestra);
  const casa = casaId.toLowerCase();
  const responsable = responsableId.toLowerCase();
  const prefix = schema + '.';

  try {
    return await db.transaction(async query => {
      const { rows: casas } = await query(
        `SELECT cuenta_id, titulo FROM ${prefix}casas WHERE id = $1::uuid FOR SHARE`, [casa]);
      const { rows: responsables } = await query(
        `SELECT cuenta_id FROM ${prefix}responsables WHERE id = $1::uuid`, [responsable]);
      if (!casas.length || !responsables.length || casas[0].cuenta_id !== responsables[0].cuenta_id) {
        throw new Error('La casa y el responsable deben existir y pertenecer a la misma cuenta.');
      }

      // Registra explícitamente la importación de la ficha aunque el respaldo tenga cero
      // registros. La tabla se crea aquí si T-015 aún no se ha aplicado; la migración 006
      // usa la misma definición y conserva el registro para aprobar la ficha importada.
      const { rows: [tablas] } = await query(
        'SELECT to_regclass($1) AS marcas, to_regclass($2) AS versiones',
        [prefix + 'importaciones_piloto', prefix + 'versiones_anuncio']
      );
      if (!tablas.marcas) await prepararMarcasPiloto(query, esquema, muestra);
      const marca = await query(`INSERT INTO ${prefix}importaciones_piloto AS previa (casa_id, cuenta_id, responsable_id)
        VALUES ($1::uuid, $2::uuid, $3::uuid)
        ON CONFLICT (casa_id) DO UPDATE
        SET importada_en = now()
        WHERE previa.responsable_id = EXCLUDED.responsable_id
        RETURNING casa_id`,
      [casa, casas[0].cuenta_id, responsable]);

      if (!marca.rows.length) {
        throw new ImportConflict('La importación anterior y la actual tienen responsables incompatibles.');
      }

      // Sobre el esquema ampliado por T-015, la ficha importada conserva su versión inicial
      // enlazada al responsable indicado en la importación y queda autorizada como publicada.
      let versionInicial;
      if (tablas.versiones) {
        const { rows: anuncios } = await query(
          `SELECT version_aprobada_id::text AS version_aprobada_id
           FROM ${prefix}anuncios WHERE casa_id = $1::uuid FOR UPDATE`, [casa]);
        if (!anuncios.length) throw new Error('La casa no tiene anuncio en el esquema ampliado.');
        const { rows: iniciales } = await query(
          `SELECT id::text, estado, titulo, descripcion, aprobada_en
           FROM ${prefix}versiones_anuncio
           WHERE casa_id = $1::uuid AND numero = 1 FOR UPDATE`, [casa]);
        if (!iniciales.length) throw new Error('La casa no tiene versión inicial en el esquema ampliado.');
        const inicial = iniciales[0];
        versionInicial = inicial.id;
        const intacta = inicial.estado === 'borrador' && inicial.aprobada_en === null
          && inicial.titulo === casas[0].titulo && inicial.descripcion === '';
        if (!anuncios[0].version_aprobada_id && intacta) {
          await query(
            `UPDATE ${prefix}versiones_anuncio
             SET responsable_id = $1::uuid, estado = 'aprobada', aprobada_en = now(), actualizado_en = now()
             WHERE id = $2::uuid`, [responsable, inicial.id]);
          await query(
            `UPDATE ${prefix}anuncios
             SET version_aprobada_id = $1::uuid, disponible = true, actualizado_en = now()
             WHERE casa_id = $2::uuid`, [inicial.id, casa]);
        }
      }

      const pendientes = [];
      let existentes = 0;
      for (const record of records) {
        const { rows } = await query(`SELECT id::text, solicitud::text, casa_id::text, responsable_id::text,
          huella, tipo, nombre, correo, movil, consentimiento, aviso, fuente, medio, campana, contenido,
          (extract(epoch FROM creado_en) * 1000)::numeric::text AS creado_ms
          ${versionInicial ? ', version_id' : ''}
          FROM ${prefix}consultas WHERE id = $1::uuid OR (casa_id = $3::uuid AND solicitud = $2::uuid) FOR UPDATE`,
        [record.referencia, record.solicitud, casa]);
        if (!rows.length) {
          pendientes.push(record);
          continue;
        }
        if (rows.length !== 1 || (versionInicial && rows[0].version_id !== versionInicial)
            || !sameConsultation(rows[0], record, casa, responsable)) {
          throw new ImportConflict('La copia tiene referencias o claves de reintento incompatibles con el destino.');
        }
        if (record.tipo === 'visita') {
          const { rows: citas } = await query(`SELECT casa_id::text, responsable_id::text,
            (extract(epoch FROM inicio) * 1000)::numeric::text AS inicio_ms,
            (extract(epoch FROM fin) * 1000)::numeric::text AS fin_ms,
            estado, cancelada_en::text, (extract(epoch FROM creado_en) * 1000)::numeric::text AS creado_ms
            FROM ${prefix}citas WHERE consulta_id = $1::uuid`, [record.referencia]);
          if (citas.length !== 1 || !sameAppointment(citas[0], record, casa, responsable)) {
            throw new ImportConflict('La copia y el destino tienen estados de visita incompatibles.');
          }
        } else {
          const { rows: citas } = await query(
            `SELECT 1 FROM ${prefix}citas WHERE consulta_id = $1::uuid`, [record.referencia]);
          if (citas.length) throw new ImportConflict('La copia y el destino tienen registros incompatibles.');
        }
        existentes++;
      }

      for (const record of pendientes) {
        await query(`INSERT INTO ${prefix}consultas
          (id, solicitud, casa_id, responsable_id, huella, tipo, nombre, correo, movil,
           consentimiento, aviso, fuente, medio, campana, contenido, creado_en${versionInicial ? ', version_id' : ''})
          VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, $8, $9,
            $10, $11, $12, $13, $14, $15, $16::timestamptz${versionInicial ? ', $17::uuid' : ''})`,
        [record.referencia, record.solicitud, casa, responsable, record.huella, record.tipo,
          record.nombre, record.correo, record.movil, record.consentimiento, record.aviso,
          record.fuente, record.medio, record.campana, record.contenido, record.creado,
          ...(versionInicial ? [versionInicial] : [])]);
        if (record.tipo === 'visita') {
          await query(`INSERT INTO ${prefix}citas
            (consulta_id, casa_id, responsable_id, inicio, fin, estado, cancelada_en, creado_en)
            VALUES ($1::uuid, $2::uuid, $3::uuid, $4::timestamptz,
              $4::timestamptz + ($5 * interval '1 minute'), $6,
              CASE WHEN $6 = 'cancelada' THEN '-infinity'::timestamptz ELSE NULL END,
              $7::timestamptz)`,
          [record.referencia, casa, responsable, fromSlot(record.horario).toISOString(),
            record.duracion, record.estado, record.creado]);
        }
      }
      return {
        leidos: records.length,
        importados: pendientes.length,
        existentes,
        estados: records.reduce((counts, record) => {
          counts[record.estado]++;
          return counts;
        }, { pendiente: 0, reservada: 0, cancelada: 0 })
      };
    });
  } catch (error) {
    if (error instanceof ImportConflict) throw error;
    throw new Error('La transacción se revirtió por integridad o error SQL. No se muestran datos personales.');
  }
}

function argumentos(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (!['--respaldo', '--configuracion'].includes(key) || !argv[index + 1] || result[key]) {
      throw new Error('Uso: node tools/importar-piloto.mjs --respaldo casa.sqlite --configuracion migracion.json');
    }
    result[key] = argv[++index];
  }
  if (!result['--respaldo'] || !result['--configuracion']) {
    throw new Error('Uso: node tools/importar-piloto.mjs --respaldo casa.sqlite --configuracion migracion.json');
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let db;
  try {
    const args = argumentos(process.argv.slice(2));
    const config = JSON.parse(readFileSync(args['--configuracion'], 'utf8'));
    const allowed = ['casaId', 'responsableId', 'esquema', 'muestra'];
    if (!config || typeof config !== 'object' || Array.isArray(config)
      || Object.keys(config).some(key => !allowed.includes(key))
      || typeof config.muestra !== 'boolean') throw new Error('La configuración de importación no es válida.');
    if (config.muestra && (!process.env.TEST_DATABASE_URL || process.env.DATABASE_URL)) {
      throw new Error('La muestra requiere exclusivamente TEST_DATABASE_URL.');
    }
    const url = config.muestra ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;
    if (!url) throw new Error('Indica DATABASE_URL o TEST_DATABASE_URL según el modo de ensayo.');
    db = createPool(url);
    const inicio = performance.now();
    const resultado = await importarPiloto(db, {
      respaldo: args['--respaldo'], casaId: config.casaId, responsableId: config.responsableId,
      esquema: config.esquema ?? 'public', muestra: config.muestra
    });
    console.log(JSON.stringify({ ...resultado, restauracion_ms: Math.round(performance.now() - inicio) }));
  } catch (error) {
    console.error(error instanceof ImportConflict ? error.message : error.message || 'La importación falló.');
    process.exitCode = 1;
  } finally {
    await db?.close();
  }
}
