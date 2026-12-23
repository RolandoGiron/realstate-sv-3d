import test from 'node:test';
import assert from 'node:assert/strict';
import { backup } from 'node:sqlite';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { createPool } from '../app/db.mjs';
import { readSettings } from '../app/config.mjs';
import { fromSlot } from '../app/agenda.mjs';
import { openRecords } from '../app/registro.mjs';
import {
  CAMPOS_PUBLICOS_CASA,
  obtenerCasaPublica,
  vistaPublicaCasa
} from '../app/propiedades.mjs';
import { createApp } from '../server.mjs';
import { importarPiloto, prepararMarcasPiloto } from '../tools/importar-piloto.mjs';
import { migrar } from '../tools/migrar.mjs';

// T-015 usa PostgreSQL de ensayo con TEST_DATABASE_URL y un esquema desechable por prueba.
// Todas las cuentas, casas y registros son ficticios.
const root = fileURLToPath(new URL('../', import.meta.url));
const urlBase = process.env.TEST_DATABASE_URL?.trim();
const sinBase = !urlBase;
const pendiente = 'Falta TEST_DATABASE_URL con un PostgreSQL de ensayo. Pendiente: ejecutar bash tools/casa.sh ensayo pruebas tests/T-015.test.mjs.';
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const registros = [
  {
    referencia: uid(101), solicitud: uid(111), huella: '1'.repeat(64),
    creado: '2026-12-17T12:00:00.000Z', nombre: 'Persona Contacto Ficticia',
    correo: 'contacto.t015@example.test', movil: '+50370000101', tipo: 'contacto',
    horario: null, duracion: null, estado: 'pendiente',
    consentimiento: 'Autorizo el contacto de prueba.', aviso: 'casa-v1',
    fuente: 'instagram', medio: 'social', campana: 'venta_casa', contenido: 'historia'
  },
  {
    referencia: uid(102), solicitud: uid(112), huella: '2'.repeat(64),
    creado: '2026-12-17T12:01:00.000Z', nombre: 'Persona Visita Ficticia',
    correo: 'visita.t015@example.test', movil: '+50370000102', tipo: 'visita',
    horario: '2026-12-19T10:00', duracion: 45, estado: 'reservada',
    consentimiento: 'Autorizo la visita de prueba.', aviso: 'casa-v1',
    fuente: 'facebook', medio: 'social', campana: 'venta_casa', contenido: 'publicacion'
  }
];
const camposRegistro = Object.keys(registros[0]);

function peticion(server) {
  return async function request(url, { method = 'GET', headers = {} } = {}) {
    const req = Readable.from([]);
    Object.assign(req, { url, method, headers, socket: { remoteAddress: '203.0.113.15' } });
    const chunks = [];
    const meta = new Headers();
    let status = 200;
    const res = new Writable({
      write(chunk, encoding, done) { chunks.push(Buffer.from(chunk)); done(); }
    });
    res.setHeader = (name, value) => meta.set(name, value);
    res.writeHead = (code, extra = {}) => {
      status = code;
      for (const [key, value] of Object.entries(extra)) meta.set(key, value);
      res.headersSent = true;
    };
    const fin = once(res, 'finish');
    server.emit('request', req, res);
    await fin;
    return new Response(Buffer.concat(chunks), { status, headers: meta });
  };
}

function copiarMigraciones(destino, hastaVersion = null) {
  mkdirSync(destino, { recursive: true });
  for (const archivo of readdirSync(join(root, 'migraciones')).filter(nombre => nombre.endsWith('.sql')).sort()) {
    if (hastaVersion !== null && Number(archivo.slice(0, 3)) > hastaVersion) continue;
    copyFileSync(join(root, 'migraciones', archivo), join(destino, archivo));
  }
}

async function conEsquema(trabajo, { soloBaseline = false, muestra = false } = {}) {
  const nombre = (muestra ? 'muestra_' : 't015_') + randomBytes(6).toString('hex');
  const admin = createPool(urlBase);
  const direccion = new URL(urlBase);
  direccion.searchParams.set('options', `-c search_path=${nombre},public`);
  const db = createPool({ connectionString: direccion.href, max: 10 });
  let creado = false;
  let directorio = null;
  try {
    await admin.query(`CREATE SCHEMA "${nombre}"`);
    creado = true;
    if (soloBaseline) {
      directorio = mkdtempSync(join(tmpdir(), 't015-migraciones-'));
      copiarMigraciones(directorio, 5);
      await migrar(db, { directorio });
    } else {
      await migrar(db);
    }
    const completar = async () => {
      if (!directorio) return null;
      copiarMigraciones(directorio);
      return migrar(db, { directorio });
    };
    return await trabajo({ nombre, admin, db, url: direccion.href, completar });
  } finally {
    await db.close().catch(() => {});
    if (directorio) rmSync(directorio, { recursive: true, force: true });
    if (creado) await admin.query(`DROP SCHEMA "${nombre}" CASCADE`).catch(() => {});
    await admin.close().catch(() => {});
  }
}

async function insertarCuenta(db, nombre, sufijo = '') {
  const { rows: [fila] } = await db.query(
    'INSERT INTO cuentas (correo) VALUES ($1) RETURNING id',
    [`anunciante-${nombre}${sufijo}@example.test`]
  );
  return fila.id;
}

async function insertarResponsable(db, cuentaId, nombre = 'Responsable Ficticio') {
  const { rows: [fila] } = await db.query(
    'INSERT INTO responsables (cuenta_id, nombre) VALUES ($1, $2) RETURNING id',
    [cuentaId, nombre]
  );
  return fila.id;
}

async function insertarCasa(db, cuentaId, titulo) {
  const { rows: [fila] } = await db.query(
    'INSERT INTO casas (cuenta_id, titulo) VALUES ($1, $2) RETURNING id, cuenta_id, titulo, creado_en',
    [cuentaId, titulo]
  );
  return fila;
}

async function crearRespaldo(directorio, filas = registros, espacio = 'respaldo') {
  const base = join(directorio, espacio);
  const fuente = join(base, 'fuente');
  mkdirSync(fuente, { recursive: true });
  const db = openRecords({ dir: fuente, house: { demostracion: false } });
  try {
    const insert = db.prepare(`INSERT INTO registros (${camposRegistro.join(', ')})
      VALUES (${camposRegistro.map(() => '?').join(', ')})`);
    for (const registro of filas) insert.run(...camposRegistro.map(campo => registro[campo]));
    const destino = join(base, 'respaldo', 'casa.sqlite');
    mkdirSync(join(base, 'respaldo'), { recursive: true });
    await backup(db, destino);
    return destino;
  } finally {
    db.close();
  }
}

async function rechazar404(promesa) {
  await assert.rejects(promesa, error => {
    assert.equal(error.status, 404);
    return true;
  });
}

// Reproduce la importación de T-009 en la base f63ba21: inserta consultas y citas en una
// transacción, pero no crea ni escribe importaciones_piloto. Con cero filas no deja rastro.
async function importarLegadoF63ba21(db, { esquema, casaId, responsableId, filas = registros }) {
  const prefix = '"' + esquema + '".';
  return db.transaction(async query => {
    const { rows: casas } = await query(
      `SELECT cuenta_id FROM ${prefix}casas WHERE id = $1::uuid`, [casaId]);
    const { rows: responsables } = await query(
      `SELECT cuenta_id FROM ${prefix}responsables WHERE id = $1::uuid`, [responsableId]);
    if (!casas.length || !responsables.length || casas[0].cuenta_id !== responsables[0].cuenta_id) {
      throw new Error('La casa y el responsable deben existir y pertenecer a la misma cuenta.');
    }
    for (const record of filas) {
      await query(`INSERT INTO ${prefix}consultas
        (id, solicitud, casa_id, responsable_id, huella, tipo, nombre, correo, movil,
         consentimiento, aviso, fuente, medio, campana, contenido, creado_en)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, $8, $9,
          $10, $11, $12, $13, $14, $15, $16::timestamptz)`,
      [record.referencia, record.solicitud, casaId, responsableId, record.huella, record.tipo,
        record.nombre, record.correo, record.movil, record.consentimiento, record.aviso,
        record.fuente, record.medio, record.campana, record.contenido, record.creado]);
      if (record.tipo === 'visita') {
        await query(`INSERT INTO ${prefix}citas
          (consulta_id, casa_id, responsable_id, inicio, fin, estado, cancelada_en, creado_en)
          VALUES ($1::uuid, $2::uuid, $3::uuid, $4::timestamptz,
            $4::timestamptz + ($5 * interval '1 minute'), $6,
            CASE WHEN $6 = 'cancelada' THEN '-infinity'::timestamptz ELSE NULL END,
            $7::timestamptz)`,
        [record.referencia, casaId, responsableId, fromSlot(record.horario).toISOString(),
          record.duracion, record.estado, record.creado]);
      }
    }
    return {
      leidos: filas.length,
      importados: filas.length,
      existentes: 0,
      estados: filas.reduce((counts, record) => {
        counts[record.estado]++;
        return counts;
      }, { pendiente: 0, reservada: 0, cancelada: 0 })
    };
  });
}

test('cada casa enlaza a su anunciante, mantiene identificador y alias único, y admite dos casas por cuenta', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEsquema(async ({ nombre, db }) => {
    const cuentaA = await insertarCuenta(db, nombre);
    const responsableA = await insertarResponsable(db, cuentaA, 'Responsable Cuenta A');
    const cuentaB = await insertarCuenta(db, nombre, '-b');
    const responsableB = await insertarResponsable(db, cuentaB, 'Responsable Cuenta B');
    const casaA1 = await insertarCasa(db, cuentaA, 'Casa Ficticia A1');
    const casaA2 = await insertarCasa(db, cuentaA, 'Casa Ficticia A2');
    const casaB = await insertarCasa(db, cuentaB, 'Casa Ficticia B');

    assert.notEqual(casaA1.id, casaA2.id);
    assert.equal(casaA1.cuenta_id, casaA2.cuenta_id);
    assert.equal(casaA2.cuenta_id, cuentaA);
    assert.equal(casaB.cuenta_id, cuentaB);

    const { rows: anuncios } = await db.query(
      'SELECT casa_id::text, cuenta_id::text, alias, disponible FROM anuncios ORDER BY casa_id'
    );
    assert.equal(anuncios.length, 3);
    const porCasa = new Map(anuncios.map(anuncio => [anuncio.casa_id, anuncio]));
    for (const casa of [casaA1, casaA2, casaB]) {
      const anuncio = porCasa.get(casa.id);
      assert.ok(anuncio, 'Toda casa debe tener anuncio');
      assert.equal(anuncio.cuenta_id, casa.cuenta_id);
      assert.match(anuncio.alias, /^casa-[0-9a-f]{32}$/);
      assert.equal(anuncio.disponible, false);
    }
    assert.equal(new Set(anuncios.map(anuncio => anuncio.alias)).size, 3, 'Los alias deben ser únicos');

    const { rows: versiones } = await db.query(
      `SELECT casa_id::text, cuenta_id::text, numero, estado, titulo, responsable_id::text
       FROM versiones_anuncio ORDER BY casa_id, numero`
    );
    assert.equal(versiones.length, 3);
    const versionPorCasa = new Map(versiones.map(version => [version.casa_id, version]));
    for (const [casa, responsable] of [[casaA1, responsableA], [casaA2, responsableA], [casaB, responsableB]]) {
      const version = versionPorCasa.get(casa.id);
      assert.equal(version.cuenta_id, casa.cuenta_id);
      assert.equal(version.numero, 1);
      assert.equal(version.estado, 'borrador');
      assert.equal(version.titulo, casa.titulo);
      assert.equal(version.responsable_id, responsable);
    }

    const { rows: [{ alias: aliasA1 }] } = await db.query(
      'SELECT alias FROM anuncios WHERE casa_id = $1', [casaA1.id]
    );
    const { rows: [{ alias: aliasA2 }] } = await db.query(
      'SELECT alias FROM anuncios WHERE casa_id = $1', [casaA2.id]
    );
    await assert.rejects(() => db.query(
      'UPDATE anuncios SET alias = $1 WHERE casa_id = $2', ['alias-publico-libre-t015', casaA1.id]
    ), error => {
      assert.equal(error.code, '23514');
      assert.equal(error.constraint, 'anuncio_alias_estable');
      return true;
    });
    const { rows: [{ alias: aliasTrasCambio }] } = await db.query(
      'SELECT alias FROM anuncios WHERE casa_id = $1', [casaA1.id]
    );
    assert.equal(aliasTrasCambio, aliasA1, 'El alias estable no debe cambiar con un UPDATE');

    await assert.rejects(db.query('DELETE FROM anuncios WHERE casa_id = $1', [casaB.id]),
      { code: '23514', constraint: 'anuncio_alias_estable' });
    await assert.rejects(db.query('UPDATE anuncios SET casa_id = $1 WHERE casa_id = $2',
      [casaA1.id, casaB.id]), { code: '23514', constraint: 'anuncio_alias_estable' });

    // El constraint de unicidad sigue rechazando un alias repetido al insertar.
    await assert.rejects(() => db.transaction(async q => {
      await q('INSERT INTO anuncios (casa_id, cuenta_id, alias) VALUES ($1, $2, $3)',
        [randomUUID(), casaB.cuenta_id, aliasA1]);
    }), error => {
      assert.equal(error.code, '23505');
      return true;
    });
    const { rows: despues } = await db.query(
      'SELECT casa_id::text, alias FROM anuncios ORDER BY casa_id'
    );
    assert.equal(despues.find(fila => fila.casa_id === casaA1.id).alias, aliasA1);
    assert.equal(despues.find(fila => fila.casa_id === casaB.id).alias, porCasa.get(casaB.id).alias);
    assert.equal(new Set(despues.map(fila => fila.alias)).size, 3);
    assert.equal(despues.some(fila => fila.alias === aliasA2 && fila.casa_id === casaA1.id), false);
    t.diagnostic('Identidad: 3 casas con anuncio y versión inicial; 2 casas en la misma cuenta con identificadores distintos; cambio de alias rechazado con 23514 y alias repetido rechazado con 23505, con 0 cambios.');
  });
});

test('la versión aprobada se publica sin exponer la edición pendiente ni el borrador privado', {
  skip: sinBase ? pendiente : false
}, async t => {
  const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't015-ficha-'));
  let server;
  t.after(() => {
    if (server) server.emit('close');
    rmSync(directorio, { recursive: true, force: true });
  });
  await conEsquema(async ({ nombre, db, url }) => {
    const cuenta = await insertarCuenta(db, nombre);
    const responsable = await insertarResponsable(db, cuenta, 'Responsable Ficticio');
    const casa = await insertarCasa(db, cuenta, 'Título inicial ficticio');
    const { rows: [inicial] } = await db.query(
      `SELECT id::text, estado, numero, casa_id::text, cuenta_id::text
       FROM versiones_anuncio WHERE casa_id = $1 AND numero = 1`, [casa.id]
    );
    const { rows: [{ alias }] } = await db.query(
      'SELECT alias FROM anuncios WHERE casa_id = $1', [casa.id]
    );

    await db.query(
      `UPDATE versiones_anuncio
       SET estado = 'aprobada', titulo = $1, descripcion = $2, aprobada_en = now(), actualizado_en = now()
       WHERE id = $3`,
      ['Casa aprobada ficticia', 'Descripción pública ficticia de la versión aprobada.', inicial.id]
    );
    await db.query(
      `UPDATE anuncios SET version_aprobada_id = $1, disponible = true, actualizado_en = now()
       WHERE casa_id = $2`, [inicial.id, casa.id]
    );

    const { rows: [pendienteVersion] } = await db.query(
      `INSERT INTO versiones_anuncio
         (casa_id, cuenta_id, numero, estado, titulo, descripcion, responsable_id)
       VALUES ($1, $2, 2, 'pendiente', $3, $4, $5)
       RETURNING id::text`,
      [casa.id, cuenta, 'Título pendiente confidencial', 'Contenido pendiente que no debe publicarse.', responsable]
    );
    await db.query(
      'UPDATE anuncios SET version_pendiente_id = $1, actualizado_en = now() WHERE casa_id = $2',
      [pendienteVersion.id, casa.id]
    );
    const { rows: [borrador] } = await db.query(
      `INSERT INTO versiones_anuncio
         (casa_id, cuenta_id, numero, estado, titulo, descripcion)
       VALUES ($1, $2, 3, 'borrador', $3, $4)
       RETURNING id::text`,
      [casa.id, cuenta, 'Borrador privado secreto', 'Borrador privado que no debe salir.']
    );

    const publica = await obtenerCasaPublica(db, casa.id);
    assert.deepEqual(publica, {
      casaId: casa.id,
      versionId: inicial.id,
      responsableId: responsable,
      textoRevisado: false,
      alias,
      titulo: 'Casa aprobada ficticia',
      descripcion: 'Descripción pública ficticia de la versión aprobada.',
      departamento: null,
      municipio: null,
      zona: null,
      dormitorios: null,
      banos: null,
      parqueos: null,
      areaTerrenoM2: null,
      areaConstruccionM2: null
    });
    assert.equal(publica.versionId === pendienteVersion.id, false);
    assert.equal(publica.versionId === borrador.id, false);
    assert.equal('versionPendienteId' in publica, false);

    // La firma documentada obtenerCasaPublica(casaId) usa DATABASE_URL para crear su propio grupo.
    const anterior = process.env.DATABASE_URL;
    process.env.DATABASE_URL = url;
    try {
      assert.deepEqual(await obtenerCasaPublica(casa.id), publica);
    } finally {
      if (anterior === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = anterior;
    }

    const { rows: [{ alias: aliasDespues }] } = await db.query(
      'SELECT alias FROM anuncios WHERE casa_id = $1', [casa.id]
    );
    assert.equal(aliasDespues, alias, 'El alias público debe permanecer estable al editar versiones');

    const settings = readSettings({ DATA_DIR: directorio });
    server = createApp(settings, { cuentasPool: db });
    const request = peticion(server);

    const respuesta = await request(`/api/casas/${casa.id}`);
    assert.equal(respuesta.status, 200);
    const cuerpo = await respuesta.json();
    assert.deepEqual(cuerpo, {
      casaId: casa.id,
      versionId: inicial.id,
      alias,
      titulo: 'Casa aprobada ficticia',
      descripcion: 'Descripción pública ficticia de la versión aprobada.',
      departamento: null,
      municipio: null,
      zona: null,
      dormitorios: null,
      banos: null,
      parqueos: null,
      areaTerrenoM2: null,
      areaConstruccionM2: null
    });
    assert.deepEqual(Object.keys(cuerpo).sort(), [...CAMPOS_PUBLICOS_CASA].sort());
    for (const prohibido of ['responsableId', 'cuentaId', 'versionPendienteId', 'estado', 'disponible']) {
      assert.equal(prohibido in cuerpo, false, `No debe exponerse ${prohibido}`);
    }
    const texto = JSON.stringify(cuerpo);
    assert.doesNotMatch(texto, /pendiente confidencial|Borrador privado|responsable/i);

    // Borrador privado sin versión aprobada: ni la función ni la ruta lo exponen.
    const casaBorrador = await insertarCasa(db, cuenta, 'Borrador privado ficticio');
    await rechazar404(obtenerCasaPublica(db, casaBorrador.id));
    const respuestaBorrador = await request(`/api/casas/${casaBorrador.id}`);
    assert.equal(respuestaBorrador.status, 404);
    const cuerpoBorrador = await respuestaBorrador.json();
    assert.doesNotMatch(JSON.stringify(cuerpoBorrador), /Borrador privado ficticio/);

    // Una casa no disponible deja de ser pública aunque conserve versión aprobada.
    await db.query('UPDATE anuncios SET disponible = false WHERE casa_id = $1', [casa.id]);
    await rechazar404(obtenerCasaPublica(db, casa.id));
    assert.equal((await request(`/api/casas/${casa.id}`)).status, 404);

    assert.equal((await request('/api/casas/no-es-un-uuid')).status, 404);
    await rechazar404(obtenerCasaPublica(db, 'no-es-un-uuid'));
    assert.deepEqual(vistaPublicaCasa(publica), cuerpo);
    t.diagnostic('Versión aprobada y pendiente independientes: la función devuelve casaId, versionId y responsableId internos; GET /api/casas/:id devuelve 13 campos públicos sin responsableId ni textos pendientes o privados; borrador y casa no disponible responden 404.');
  });
});

test('impide referencias a versiones de otra casa en anuncios y consultas', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEsquema(async ({ nombre, db }) => {
    const cuentaA = await insertarCuenta(db, nombre);
    const responsableA = await insertarResponsable(db, cuentaA);
    const cuentaB = await insertarCuenta(db, nombre, '-b');
    const responsableB = await insertarResponsable(db, cuentaB);
    const casaA = await insertarCasa(db, cuentaA, 'Casa Ficticia A');
    const casaB = await insertarCasa(db, cuentaB, 'Casa Ficticia B');
    const { rows: versiones } = await db.query(
      'SELECT id::text, casa_id::text, cuenta_id::text FROM versiones_anuncio'
    );
    const versionA = versiones.find(fila => fila.casa_id === casaA.id);
    const versionB = versiones.find(fila => fila.casa_id === casaB.id);

    for (const columna of ['version_aprobada_id', 'version_pendiente_id']) {
      await assert.rejects(() => db.query(
        `UPDATE anuncios SET ${columna} = $1 WHERE casa_id = $2`,
        [versionB.id, casaA.id]
      ), error => {
        assert.equal(error.code, '23503');
        return true;
      });
    }
    const { rows: [anuncioA] } = await db.query(
      'SELECT version_aprobada_id::text, version_pendiente_id::text FROM anuncios WHERE casa_id = $1',
      [casaA.id]
    );
    assert.deepEqual(anuncioA, { version_aprobada_id: null, version_pendiente_id: null });

    const consultaBase = {
      solicitud: randomUUID(), huella: 'a'.repeat(64), tipo: 'contacto',
      nombre: 'Persona Ficticia', correo: 'persona.t015@example.test',
      movil: '+50370000103', consentimiento: 'Consentimiento ficticio', aviso: 'casa-v1'
    };
    await assert.rejects(() => db.query(
      `INSERT INTO consultas
         (solicitud, casa_id, responsable_id, version_id, huella, tipo, nombre, correo, movil, consentimiento, aviso)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [consultaBase.solicitud, casaA.id, responsableA, versionB.id, consultaBase.huella,
        consultaBase.tipo, consultaBase.nombre, consultaBase.correo, consultaBase.movil,
        consultaBase.consentimiento, consultaBase.aviso]
    ), error => {
      assert.equal(error.code, '23503');
      return true;
    });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM consultas')).rows[0].n, 0);

    await assert.rejects(() => db.query(
      `INSERT INTO versiones_anuncio (casa_id, cuenta_id, numero, titulo, responsable_id)
       VALUES ($1, $2, 2, 'Versión ajena', $3)`,
      [casaA.id, cuentaB, responsableB]
    ), error => {
      assert.equal(error.code, '23503');
      return true;
    });

    // Una consulta con la versión de su propia casa sí se conserva.
    const { rows: [consulta] } = await db.query(
      `INSERT INTO consultas
         (solicitud, casa_id, responsable_id, version_id, huella, tipo, nombre, correo, movil, consentimiento, aviso)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING version_id::text`,
      [consultaBase.solicitud, casaA.id, responsableA, versionA.id, consultaBase.huella,
        consultaBase.tipo, consultaBase.nombre, consultaBase.correo, consultaBase.movil,
        consultaBase.consentimiento, consultaBase.aviso]
    );
    assert.equal(consulta.version_id, versionA.id);
    t.diagnostic('Integridad: referencias aprobada y pendiente a versión de otra casa rechazadas con 23503; consulta con versión ajena rechazada sin insertar; versión propia aceptada.');
  });
});

test('importación del piloto antes de la migración: 006 vincula versión inicial y conserva referencias', {
  skip: sinBase ? pendiente : false
}, async t => {
  const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't015-orden-antiguo-'));
  let server;
  t.after(() => {
    if (server) server.emit('close');
    rmSync(directorio, { recursive: true, force: true });
  });
  const respaldo = await crearRespaldo(directorio);
  await conEsquema(async ({ nombre, db, completar }) => {
    const cuenta = await insertarCuenta(db, nombre);
    const responsablePrimero = await insertarResponsable(db, cuenta, 'Responsable Primero');
    const responsable = await insertarResponsable(db, cuenta, 'Responsable Importado');
    assert.notEqual(responsablePrimero, responsable);
    const casa = await insertarCasa(db, cuenta, 'Casa importada ficticia');
    const casaPrivada = await insertarCasa(db, cuenta, 'Casa preexistente no importada');

    const primera = await importarLegadoF63ba21(db, {
      esquema: nombre, casaId: casa.id, responsableId: responsable
    });
    assert.deepEqual(primera, {
      leidos: 2, importados: 2, existentes: 0, estados: { pendiente: 1, reservada: 1, cancelada: 0 }
    });
    const { rows: [{ tabla: tablaPrevia }] } = await db.query(
      "SELECT to_regclass('importaciones_piloto') AS tabla");
    assert.equal(tablaPrevia, null, 'La importación legada de f63ba21 no crea la tabla de marcas');
    const { rows: consultasAntes } = await db.query(
      `SELECT id::text, solicitud::text, casa_id::text, responsable_id::text,
              huella, tipo, nombre, correo, movil, consentimiento, aviso, fuente, medio, campana, contenido
       FROM consultas ORDER BY id`
    );
    const { rows: citasAntes } = await db.query(
      'SELECT consulta_id::text, casa_id::text, responsable_id::text, estado, inicio::text, fin::text FROM citas ORDER BY consulta_id'
    );
    assert.equal(consultasAntes.length, 2);
    assert.equal(citasAntes.length, 1);

    const aplicada = await completar();
    assert.deepEqual(aplicada.aplicadas, [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    assert.deepEqual(aplicada.previas, [1, 2, 3, 4, 5]);

    const { rows: [anuncio] } = await db.query(
      `SELECT casa_id::text, cuenta_id::text, alias, version_aprobada_id::text,
              version_pendiente_id::text, disponible
       FROM anuncios WHERE casa_id = $1`, [casa.id]
    );
    const { rows: [version] } = await db.query(
      `SELECT id::text, casa_id::text, cuenta_id::text, numero, estado, titulo,
              responsable_id::text, aprobada_en
       FROM versiones_anuncio WHERE casa_id = $1 AND numero = 1`, [casa.id]
    );
    assert.ok(anuncio);
    assert.equal(anuncio.cuenta_id, cuenta);
    assert.match(anuncio.alias, /^casa-[0-9a-f]{32}$/);
    assert.equal(anuncio.version_aprobada_id, version.id);
    assert.equal(anuncio.version_pendiente_id, null);
    assert.equal(anuncio.disponible, true);
    assert.equal(version.numero, 1);
    assert.equal(version.estado, 'aprobada');
    assert.equal(version.titulo, 'Casa importada ficticia');
    assert.equal(version.cuenta_id, cuenta);
    assert.equal(version.responsable_id, responsable);
    assert.ok(version.aprobada_en instanceof Date);

    const { rows: [anuncioPrivado] } = await db.query(
      `SELECT cuenta_id::text, alias, version_aprobada_id::text, version_pendiente_id::text, disponible
       FROM anuncios WHERE casa_id = $1`, [casaPrivada.id]
    );
    const { rows: [versionPrivada] } = await db.query(
      `SELECT numero, estado, aprobada_en, responsable_id::text
       FROM versiones_anuncio WHERE casa_id = $1 AND numero = 1`, [casaPrivada.id]
    );
    assert.ok(anuncioPrivado);
    assert.equal(anuncioPrivado.cuenta_id, cuenta);
    assert.match(anuncioPrivado.alias, /^casa-[0-9a-f]{32}$/);
    assert.equal(anuncioPrivado.version_aprobada_id, null);
    assert.equal(anuncioPrivado.version_pendiente_id, null);
    assert.equal(anuncioPrivado.disponible, false);
    assert.equal(versionPrivada.numero, 1);
    assert.equal(versionPrivada.estado, 'borrador');
    assert.equal(versionPrivada.aprobada_en, null);
    assert.equal(versionPrivada.responsable_id, responsablePrimero);
    await rechazar404(obtenerCasaPublica(db, casaPrivada.id));

    const settings = readSettings({ DATA_DIR: join(directorio, 'datos-app') });
    server = createApp(settings, { cuentasPool: db });
    const request = peticion(server);
    const respuestaImportada = await request(`/api/casas/${casa.id}`);
    assert.equal(respuestaImportada.status, 200);
    const cuerpoImportado = await respuestaImportada.json();
    assert.equal(cuerpoImportado.casaId, casa.id);
    assert.equal(cuerpoImportado.titulo, 'Casa importada ficticia');
    assert.equal('responsableId' in cuerpoImportado, false);
    const respuestaPrivada = await request(`/api/casas/${casaPrivada.id}`);
    assert.equal(respuestaPrivada.status, 404);
    const cuerpoPrivado = await respuestaPrivada.json();
    assert.doesNotMatch(JSON.stringify(cuerpoPrivado), /Casa preexistente no importada/);

    const { rows: consultasDespues } = await db.query(
      `SELECT id::text, solicitud::text, casa_id::text, responsable_id::text,
              huella, tipo, nombre, correo, movil, consentimiento, aviso, fuente, medio, campana, contenido,
              version_id::text
       FROM consultas ORDER BY id`
    );
    const { rows: citasDespues } = await db.query(
      'SELECT consulta_id::text, casa_id::text, responsable_id::text, estado, inicio::text, fin::text FROM citas ORDER BY consulta_id'
    );
    assert.equal(consultasDespues.length, consultasAntes.length);
    assert.deepEqual(citasDespues, citasAntes, 'Las citas y sus referencias deben conservarse');
    for (const [indice, fila] of consultasDespues.entries()) {
      const { version_id: versionId, ...resto } = fila;
      assert.deepEqual(resto, consultasAntes[indice], 'La consulta importada conserva todas sus referencias y campos');
      assert.equal(versionId, version.id, 'La consulta queda vinculada a la versión inicial de su casa');
    }

    const publica = await obtenerCasaPublica(db, casa.id);
    assert.equal(publica.casaId, casa.id);
    assert.equal(publica.versionId, version.id);
    assert.equal(publica.responsableId, responsable);
    assert.equal(publica.titulo, 'Casa importada ficticia');
    assert.equal(publica.alias, anuncio.alias);

    const repetida = await importarPiloto(db, {
      respaldo, casaId: casa.id, responsableId: responsable, esquema: nombre
    });
    assert.deepEqual(repetida, {
      leidos: 2, importados: 0, existentes: 2, estados: { pendiente: 1, reservada: 1, cancelada: 0 }
    });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM consultas')).rows[0].n, 2);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM citas')).rows[0].n, 1);
    assert.equal((await db.query(
      'SELECT count(*)::int AS n FROM consultas WHERE version_id = $1', [version.id]
    )).rows[0].n, 2);
    assert.equal((await db.query(
      'SELECT responsable_id::text FROM versiones_anuncio WHERE id = $1', [version.id]
    )).rows[0].responsable_id, responsable);
    t.diagnostic('Orden T-009→T-015 con importación legada f63ba21 sin tabla de marcas: migración 006 aplicada sobre 2 consultas y 1 cita importadas; versión inicial aprobada enlazada al responsable importado, 2 consultas vinculadas y 0 campos o referencias perdidas; casa preexistente no importada permanece en borrador privado con GET 404; repetición 0 nuevos y 2 existentes.');
  }, { soloBaseline: true });
});

test('la importación funciona sobre el esquema ampliado y conserva las referencias', {
  skip: sinBase ? pendiente : false
}, async t => {
  const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't015-orden-nuevo-'));
  t.after(() => rmSync(directorio, { recursive: true, force: true }));
  const respaldo = await crearRespaldo(directorio);
  await conEsquema(async ({ nombre, db }) => {
    const cuenta = await insertarCuenta(db, nombre);
    const responsablePrimero = await insertarResponsable(db, cuenta, 'Responsable Primero Ampliado');
    const responsable = await insertarResponsable(db, cuenta, 'Responsable Importado Ampliado');
    assert.notEqual(responsablePrimero, responsable);
    const casa = await insertarCasa(db, cuenta, 'Casa ampliada ficticia');
    const casaPrivada = await insertarCasa(db, cuenta, 'Casa ampliada no importada');
    const { rows: [anuncio] } = await db.query(
      'SELECT alias, cuenta_id::text, version_aprobada_id::text FROM anuncios WHERE casa_id = $1',
      [casa.id]
    );
    const { rows: [version] } = await db.query(
      'SELECT id::text, numero, estado, responsable_id::text FROM versiones_anuncio WHERE casa_id = $1',
      [casa.id]
    );
    assert.equal(anuncio.cuenta_id, cuenta);
    assert.equal(anuncio.version_aprobada_id, null);
    assert.equal(version.numero, 1);
    assert.equal(version.estado, 'borrador');
    assert.equal(version.responsable_id, responsablePrimero);
    await rechazar404(obtenerCasaPublica(db, casa.id));
    await rechazar404(obtenerCasaPublica(db, casaPrivada.id));

    const importada = await importarPiloto(db, {
      respaldo, casaId: casa.id, responsableId: responsable, esquema: nombre
    });
    assert.deepEqual(importada, {
      leidos: 2, importados: 2, existentes: 0, estados: { pendiente: 1, reservada: 1, cancelada: 0 }
    });
    const { rows: consultas } = await db.query(
      'SELECT id::text, solicitud::text, casa_id::text, responsable_id::text, version_id::text FROM consultas ORDER BY id'
    );
    assert.deepEqual(consultas.map(fila => fila.id), registros.map(registro => registro.referencia));
    assert.deepEqual(consultas.map(fila => fila.solicitud), registros.map(registro => registro.solicitud));
    assert.ok(consultas.every(fila => fila.casa_id === casa.id && fila.responsable_id === responsable));
    assert.ok(consultas.every(fila => fila.version_id === version.id));
    const { rows: citas } = await db.query(
      'SELECT consulta_id::text, casa_id::text, responsable_id::text, estado FROM citas'
    );
    assert.deepEqual(citas, [{
      consulta_id: registros[1].referencia, casa_id: casa.id,
      responsable_id: responsable, estado: 'reservada'
    }]);

    const { rows: [versionDespues] } = await db.query(
      'SELECT estado, responsable_id::text, aprobada_en FROM versiones_anuncio WHERE id = $1',
      [version.id]
    );
    const { rows: [anuncioDespues] } = await db.query(
      'SELECT version_aprobada_id::text, disponible FROM anuncios WHERE casa_id = $1', [casa.id]
    );
    assert.equal(versionDespues.estado, 'aprobada');
    assert.equal(versionDespues.responsable_id, responsable);
    assert.ok(versionDespues.aprobada_en instanceof Date);
    assert.equal(anuncioDespues.version_aprobada_id, version.id);
    assert.equal(anuncioDespues.disponible, true);

    const publica = await obtenerCasaPublica(db, casa.id);
    assert.equal(publica.versionId, version.id);
    assert.equal(publica.responsableId, responsable);
    assert.equal(publica.titulo, 'Casa ampliada ficticia');
    await rechazar404(obtenerCasaPublica(db, casaPrivada.id));
    const { rows: [anuncioPrivado] } = await db.query(
      'SELECT version_aprobada_id::text, disponible FROM anuncios WHERE casa_id = $1', [casaPrivada.id]
    );
    assert.deepEqual(anuncioPrivado, { version_aprobada_id: null, disponible: false });

    const repetida = await importarPiloto(db, {
      respaldo, casaId: casa.id, responsableId: responsable, esquema: nombre
    });
    assert.deepEqual(repetida, {
      leidos: 2, importados: 0, existentes: 2, estados: { pendiente: 1, reservada: 1, cancelada: 0 }
    });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM consultas')).rows[0].n, 2);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM citas')).rows[0].n, 1);
    assert.equal((await obtenerCasaPublica(db, casa.id)).responsableId, responsable);
    t.diagnostic('Orden T-015→T-009: importación sobre esquema ampliado con 2 consultas y 1 cita; versión inicial aprobada y enlazada al responsable importado (segundo de la cuenta), 2 consultas vinculadas, otra casa no importada privada con 404 y repetición idempotente.');
  });
});

test('la importación con respaldo vacío registra la ficha importada en ambos órdenes', {
  skip: sinBase ? pendiente : false
}, async t => {
  const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't015-vacio-'));
  t.after(() => rmSync(directorio, { recursive: true, force: true }));
  const respaldo = await crearRespaldo(directorio, [], 'vacio');
  async function comprobarConflicto(db, nombre, casa, responsablePrimero) {
    const marcaAntes = await db.query('SELECT * FROM importaciones_piloto');
    const antes = await db.query("SELECT to_regclass('versiones_anuncio') AS tabla");
    const publicada = antes.rows[0].tabla ? await obtenerCasaPublica(db, casa.id) : null;
    await assert.rejects(importarPiloto(db, {
      respaldo, casaId: casa.id, responsableId: responsablePrimero, esquema: nombre
    }), /responsables incompatibles/);
    assert.deepEqual((await db.query('SELECT * FROM importaciones_piloto')).rows, marcaAntes.rows);
    if (publicada) assert.deepEqual(await obtenerCasaPublica(db, casa.id), publicada);
  }
  const sinRegistros = {
    leidos: 0, importados: 0, existentes: 0, estados: { pendiente: 0, reservada: 0, cancelada: 0 }
  };

  await conEsquema(async ({ nombre, db, completar }) => {
    const cuenta = await insertarCuenta(db, nombre);
    const responsablePrimero = await insertarResponsable(db, cuenta, 'Responsable Primero Vacio');
    const responsable = await insertarResponsable(db, cuenta, 'Responsable Importado Vacio');
    assert.notEqual(responsablePrimero, responsable);
    const casa = await insertarCasa(db, cuenta, 'Casa importada vacia antigua');

    const importada = await importarPiloto(db, {
      respaldo, casaId: casa.id, responsableId: responsable, esquema: nombre
    });
    assert.deepEqual(importada, sinRegistros);
    await comprobarConflicto(db, nombre, casa, responsablePrimero);
    const { rows: [marca] } = await db.query(
      `SELECT casa_id::text, cuenta_id::text, responsable_id::text
       FROM importaciones_piloto WHERE casa_id = $1`, [casa.id]
    );
    assert.deepEqual(marca, { casa_id: casa.id, cuenta_id: cuenta, responsable_id: responsable });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM consultas')).rows[0].n, 0);

    const aplicada = await completar();
    assert.deepEqual(aplicada.aplicadas, [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    const { rows: [anuncio] } = await db.query(
      'SELECT version_aprobada_id::text, disponible FROM anuncios WHERE casa_id = $1', [casa.id]
    );
    const { rows: [version] } = await db.query(
      `SELECT id::text, estado, responsable_id::text
       FROM versiones_anuncio WHERE casa_id = $1 AND numero = 1`, [casa.id]
    );
    assert.equal(anuncio.disponible, true);
    assert.equal(anuncio.version_aprobada_id, version.id);
    assert.equal(version.estado, 'aprobada');
    assert.equal(version.responsable_id, responsable);
    const publica = await obtenerCasaPublica(db, casa.id);
    assert.equal(publica.casaId, casa.id);
    assert.equal(publica.versionId, version.id);
    assert.equal(publica.responsableId, responsable);
    assert.equal(publica.titulo, 'Casa importada vacia antigua');
  }, { soloBaseline: true });

  await conEsquema(async ({ nombre, db }) => {
    const cuenta = await insertarCuenta(db, nombre);
    const responsablePrimero = await insertarResponsable(db, cuenta, 'Responsable Primero Vacio Ampliado');
    const responsable = await insertarResponsable(db, cuenta, 'Responsable Importado Vacio Ampliado');
    assert.notEqual(responsablePrimero, responsable);
    const casa = await insertarCasa(db, cuenta, 'Casa importada vacia ampliada');
    await rechazar404(obtenerCasaPublica(db, casa.id));

    const importada = await importarPiloto(db, {
      respaldo, casaId: casa.id, responsableId: responsable, esquema: nombre
    });
    assert.deepEqual(importada, sinRegistros);
    await comprobarConflicto(db, nombre, casa, responsablePrimero);
    const { rows: [marca] } = await db.query(
      `SELECT casa_id::text, cuenta_id::text, responsable_id::text
       FROM importaciones_piloto WHERE casa_id = $1`, [casa.id]
    );
    assert.deepEqual(marca, { casa_id: casa.id, cuenta_id: cuenta, responsable_id: responsable });
    const { rows: [anuncio] } = await db.query(
      'SELECT version_aprobada_id::text, disponible FROM anuncios WHERE casa_id = $1', [casa.id]
    );
    const { rows: [version] } = await db.query(
      `SELECT id::text, estado, responsable_id::text
       FROM versiones_anuncio WHERE casa_id = $1 AND numero = 1`, [casa.id]
    );
    assert.equal(anuncio.disponible, true);
    assert.equal(anuncio.version_aprobada_id, version.id);
    assert.equal(version.estado, 'aprobada');
    assert.equal(version.responsable_id, responsable);
    const publica = await obtenerCasaPublica(db, casa.id);
    assert.equal(publica.casaId, casa.id);
    assert.equal(publica.versionId, version.id);
    assert.equal(publica.responsableId, responsable);
    assert.equal(publica.titulo, 'Casa importada vacia ampliada');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM consultas')).rows[0].n, 0);
  });

  t.diagnostic('Respaldo vacío con 0 registros: ambos órdenes registraron la importación, aprobaron y publicaron la ficha importada con el responsable indicado (segundo de la cuenta) y 0 consultas.');
});

test('el respaldo legado vacío requiere identificar expresamente la casa y su responsable', {
  skip: sinBase ? pendiente : false
}, async t => {
  const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't015-legado-'));
  t.after(() => rmSync(directorio, { recursive: true, force: true }));
  const respaldo = await crearRespaldo(directorio, [], 'vacio');
  await conEsquema(async ({ nombre, db, completar }) => {
    const cuenta = await insertarCuenta(db, nombre);
    await insertarResponsable(db, cuenta, 'Otro responsable');
    const privada = await insertarCasa(db, cuenta, 'Casa sin importar');
    const responsable = await insertarResponsable(db, cuenta, 'Responsable Legado Vacio');
    const casa = await insertarCasa(db, cuenta, 'Casa importada vacia legada');

    const legada = await importarLegadoF63ba21(db, {
      esquema: nombre, casaId: casa.id, responsableId: responsable, filas: []
    });
    assert.deepEqual(legada, {
      leidos: 0, importados: 0, existentes: 0, estados: { pendiente: 0, reservada: 0, cancelada: 0 }
    });
    const { rows: [{ tabla: tablaPrevia }] } = await db.query(
      "SELECT to_regclass('importaciones_piloto') AS tabla");
    assert.equal(tablaPrevia, null, 'La importación legada de f63ba21 no deja tabla de marcas');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM consultas')).rows[0].n, 0);

    const aplicada = await completar();
    assert.deepEqual(aplicada.aplicadas, [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    const server = createApp(readSettings({ DATA_DIR: join(directorio, 'datos') }), { cuentasPool: db });
    t.after(() => server.emit('close'));
    const request = peticion(server);
    for (const id of [casa.id, privada.id]) {
      assert.equal((await request(`/api/casas/${id}`)).status, 404);
    }
    assert.equal((await db.query('SELECT * FROM importaciones_piloto')).rowCount, 0);
    await importarPiloto(db, { respaldo, casaId: casa.id, responsableId: responsable, esquema: nombre });
    assert.equal((await request(`/api/casas/${casa.id}`)).status, 200);
    assert.equal((await request(`/api/casas/${privada.id}`)).status, 404);
    const { rows: [marca] } = await db.query(
      `SELECT casa_id::text, cuenta_id::text, responsable_id::text
       FROM importaciones_piloto WHERE casa_id = $1`, [casa.id]
    );
    assert.deepEqual(marca, { casa_id: casa.id, cuenta_id: cuenta, responsable_id: responsable });
    const { rows: [anuncio] } = await db.query(
      'SELECT version_aprobada_id::text, disponible FROM anuncios WHERE casa_id = $1', [casa.id]
    );
    const { rows: [version] } = await db.query(
      `SELECT id::text, estado, responsable_id::text
       FROM versiones_anuncio WHERE casa_id = $1 AND numero = 1`, [casa.id]
    );
    assert.equal(anuncio.disponible, true);
    assert.equal(anuncio.version_aprobada_id, version.id);
    assert.equal(version.estado, 'aprobada');
    assert.equal(version.responsable_id, responsable);
    const publica = await obtenerCasaPublica(db, casa.id);
    assert.equal(publica.casaId, casa.id);
    assert.equal(publica.versionId, version.id);
    assert.equal(publica.responsableId, responsable);
    assert.equal(publica.titulo, 'Casa importada vacia legada');
  }, { soloBaseline: true });
});

test('006 reconoce las consultas legadas aunque otra casa ya tenga marca explícita', {
  skip: sinBase ? pendiente : false
}, async t => {
  const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't015-mixto-'));
  t.after(() => rmSync(directorio, { recursive: true, force: true }));
  const respaldo = await crearRespaldo(directorio, [], 'vacio');
  await conEsquema(async ({ nombre, db, completar }) => {
    const cuenta = await insertarCuenta(db, nombre);
    const primero = await insertarResponsable(db, cuenta, 'Primero');
    const segundo = await insertarResponsable(db, cuenta, 'Segundo');
    const antigua = await insertarCasa(db, cuenta, 'Casa antigua');
    const nueva = await insertarCasa(db, cuenta, 'Casa nueva');
    await importarLegadoF63ba21(db, { esquema: nombre, casaId: antigua.id, responsableId: segundo });
    await importarPiloto(db, { respaldo, esquema: nombre, casaId: nueva.id, responsableId: primero });
    await completar();
    const publica = await obtenerCasaPublica(db, antigua.id);
    assert.equal(publica.responsableId, segundo);
    assert.equal((await obtenerCasaPublica(db, nueva.id)).responsableId, primero);
    const consultas = await db.query('SELECT version_id FROM consultas WHERE casa_id = $1', [antigua.id]);
    assert.deepEqual(consultas.rows.map(c => c.version_id), [publica.versionId, publica.versionId]);
  }, { soloBaseline: true });
});

test('006 conserva consultas con responsables distintos sin publicar la casa', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEsquema(async ({ nombre, db, completar }) => {
    const cuenta = await insertarCuenta(db, nombre);
    const casa = await insertarCasa(db, cuenta, 'Casa sin responsable confirmado');
    for (const [i, fila] of registros.entries()) {
      const responsableId = await insertarResponsable(db, cuenta, `Responsable ${i}`);
      await importarLegadoF63ba21(db, {
        esquema: nombre, casaId: casa.id, responsableId, filas: [fila]
      });
    }
    await completar();
    await rechazar404(obtenerCasaPublica(db, casa.id));
    assert.equal((await db.query('SELECT * FROM importaciones_piloto')).rowCount, 0);
    const consultas = await db.query(`
      SELECT co.id FROM consultas co
      JOIN versiones_anuncio ve ON ve.id = co.version_id AND ve.casa_id = co.casa_id
      WHERE ve.casa_id = $1 AND ve.estado = 'borrador'`, [casa.id]);
    assert.equal(consultas.rowCount, 2);
  }, { soloBaseline: true });
});

for (const muestra of [false, true]) {
  test(`importar ${muestra ? 'muestra' : 'piloto'} sin CREATE en ambos órdenes respeta el rechazo`, {
    skip: sinBase ? pendiente : false
  }, async t => {
    const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't015-permisos-'));
    t.after(() => rmSync(directorio, { recursive: true, force: true }));
    const original = await crearRespaldo(directorio, [], 'vacio');
    const respaldo = muestra ? join(directorio, 'muestra.sqlite') : original;
    if (muestra) copyFileSync(original, respaldo);
    for (const soloBaseline of [true, false]) {
      await conEsquema(async ({ nombre, db, completar, url }) => {
        const cuenta = await insertarCuenta(db, nombre);
        const responsableId = await insertarResponsable(db, cuenta);
        const casa = await insertarCasa(db, cuenta, 'Casa con permisos mínimos');
        if (soloBaseline) await db.transaction(q => prepararMarcasPiloto(q, nombre, muestra));
        const rol = nombre + '_app';
        await db.query(`CREATE ROLE ${rol} NOLOGIN`);
        const destino = new URL(url);
        destino.searchParams.set('options', `-c search_path=${nombre} -c role=${rol}`);
        const app = createPool(destino.href);
        try {
          await db.query(`GRANT USAGE ON SCHEMA ${nombre} TO ${rol}`);
          const conceder = () => db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON
            casas, responsables, importaciones_piloto, consultas, citas TO ${rol}`);
          await conceder();
          const concederAnuncios = () => db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON
            anuncios, versiones_anuncio TO ${rol}`);
          if (!soloBaseline) await concederAnuncios();
          const { rows: [permisos] } = await app.query(
            "SELECT has_schema_privilege(current_user, $1, 'CREATE') AS crear", [nombre]);
          assert.equal(permisos.crear, false);
          const opciones = { muestra, respaldo, casaId: casa.id, responsableId, esquema: nombre };
          await importarPiloto(app, opciones);
          if (soloBaseline) {
            await completar();
            await concederAnuncios();
          }
          const publica = await obtenerCasaPublica(db, casa.id);
          await db.query('UPDATE anuncios SET version_aprobada_id = NULL, disponible = false');
          await db.query("UPDATE versiones_anuncio SET estado = 'rechazada', aprobada_en = NULL");
          await importarPiloto(app, opciones);
          const version = await db.query('SELECT estado FROM versiones_anuncio WHERE id = $1', [publica.versionId]);
          assert.equal(version.rows[0].estado, 'rechazada');
          const server = createApp(readSettings({ DATA_DIR: join(directorio, nombre) }), { cuentasPool: db });
          t.after(() => server.emit('close'));
          assert.equal((await peticion(server)(`/api/casas/${casa.id}`)).status, 404);
        } finally {
          await app.close();
          await db.query(`DROP OWNED BY ${rol}`);
          await db.query(`DROP ROLE ${rol}`);
        }
      }, { soloBaseline, muestra });
    }
  });
}

test('el piloto conserva sus consultas en la versión inicial aunque GET publique la segunda', {
  skip: sinBase ? pendiente : false
}, async t => {
  const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't015-historial-'));
  t.after(() => rmSync(directorio, { recursive: true, force: true }));
  const respaldo = await crearRespaldo(directorio);
  await conEsquema(async ({ nombre, db }) => {
    const cuenta = await insertarCuenta(db, nombre);
    const responsableId = await insertarResponsable(db, cuenta);
    const casa = await insertarCasa(db, cuenta, 'Casa inicial');
    const { rows: [segunda] } = await db.query(`
      INSERT INTO versiones_anuncio (casa_id, cuenta_id, numero, estado, titulo, responsable_id, aprobada_en)
      VALUES ($1, $2, 2, 'aprobada', 'Casa vigente', $3, now()) RETURNING id`,
    [casa.id, cuenta, responsableId]);
    await db.query('UPDATE anuncios SET version_aprobada_id = $1, disponible = true', [segunda.id]);
    await importarPiloto(db, { respaldo, casaId: casa.id, responsableId, esquema: nombre });
    const { rows } = await db.query(`
      SELECT ve.numero FROM consultas co JOIN versiones_anuncio ve ON ve.id = co.version_id`);
    assert.deepEqual(rows, [{ numero: 1 }, { numero: 1 }]);
    const server = createApp(readSettings({ DATA_DIR: join(directorio, 'datos') }), { cuentasPool: db });
    t.after(() => server.emit('close'));
    const respuesta = await peticion(server)(`/api/casas/${casa.id}`);
    assert.equal(respuesta.status, 200);
    assert.equal((await respuesta.json()).titulo, 'Casa vigente');
    assert.equal((await obtenerCasaPublica(db, casa.id)).versionId, segunda.id);

    await db.query('UPDATE consultas SET version_id = $1 WHERE id = $2', [segunda.id, registros[0].referencia]);
    await db.query("UPDATE importaciones_piloto SET importada_en = '2000-01-01 00:00:00+00'");
    await assert.rejects(importarPiloto(db, {
      respaldo, casaId: casa.id, responsableId, esquema: nombre
    }), /incompatibles/);
    const marca = await db.query('SELECT importada_en FROM importaciones_piloto');
    assert.equal(marca.rows[0].importada_en.toISOString(), '2000-01-01T00:00:00.000Z');
    assert.equal((await obtenerCasaPublica(db, casa.id)).versionId, segunda.id);
    const conflicto = await db.query('SELECT version_id FROM consultas WHERE id = $1', [registros[0].referencia]);
    assert.equal(conflicto.rows[0].version_id, segunda.id);
  });
});

test('la muestra anterior a 006 puede crear su marca en el esquema de ensayo vacío', {
  skip: sinBase ? pendiente : false
}, async t => {
  const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't015-muestra-'));
  t.after(() => rmSync(directorio, { recursive: true, force: true }));
  const respaldo = join(directorio, 'muestra.sqlite');
  copyFileSync(await crearRespaldo(directorio), respaldo);
  await conEsquema(async ({ nombre, db, completar, url }) => {
    const cuenta = await insertarCuenta(db, nombre);
    const responsableId = await insertarResponsable(db, cuenta);
    const casa = await insertarCasa(db, cuenta, 'Casa de muestra');
    const propietario = createPool(url);
    try {
      const resultado = await importarPiloto(propietario, {
        respaldo, casaId: casa.id, responsableId, esquema: nombre, muestra: true
      });
      assert.equal(resultado.importados, 2);
    } finally {
      await propietario.close();
    }
    await completar();
    assert.equal((await obtenerCasaPublica(db, casa.id)).responsableId, responsableId);
  }, { soloBaseline: true, muestra: true });
});

test('un respaldo vacío no publica el título ni la descripción de un borrador editado', {
  skip: sinBase ? pendiente : false
}, async t => {
  const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't015-privado-'));
  t.after(() => rmSync(directorio, { recursive: true, force: true }));
  const respaldo = await crearRespaldo(directorio, [], 'vacio');
  await conEsquema(async ({ nombre, db }) => {
    const cuenta = await insertarCuenta(db, nombre);
    const responsableId = await insertarResponsable(db, cuenta);
    const server = createApp(readSettings({ DATA_DIR: join(directorio, 'datos') }), { cuentasPool: db });
    t.after(() => server.emit('close'));
    for (const campo of ['titulo', 'descripcion']) {
      const casa = await insertarCasa(db, cuenta, 'Casa original');
      await db.query(`UPDATE versiones_anuncio SET ${campo} = 'Edición privada' WHERE casa_id = $1`, [casa.id]);
      await importarPiloto(db, { respaldo, casaId: casa.id, responsableId, esquema: nombre });
      const respuesta = await peticion(server)(`/api/casas/${casa.id}`);
      assert.equal(respuesta.status, 404);
      assert.doesNotMatch(await respuesta.text(), /Edición privada/);
      const version = await db.query(`SELECT estado, ${campo} FROM versiones_anuncio WHERE casa_id = $1`, [casa.id]);
      assert.deepEqual(version.rows, [{ estado: 'borrador', [campo]: 'Edición privada' }]);
    }
  });
});
