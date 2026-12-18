import test from 'node:test';
import assert from 'node:assert/strict';
import { backup } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, copyFileSync, mkdtempSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createPool, esPoolEnsayo } from '../app/db.mjs';
import { readSettings } from '../app/config.mjs';
import { availableSlots } from '../app/agenda.mjs';
import { openRecords } from '../app/registro.mjs';
import { importarPiloto } from '../tools/importar-piloto.mjs';
import { migrar } from '../tools/migrar.mjs';

const baseUrl = process.env.TEST_DATABASE_URL;
const sinBase = !baseUrl;
const pendiente = 'Falta TEST_DATABASE_URL. Prepara PostgreSQL con bash tools/casa.sh ensayo abrir.';
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const records = [
  {
    referencia: uid(1), solicitud: uid(11), huella: '1'.repeat(64),
    creado: '2026-12-17T12:00:00.000Z', nombre: 'Persona Contacto Ficticia',
    correo: 'contacto@example.test', movil: '+50370000001', tipo: 'contacto',
    horario: null, duracion: null, estado: 'pendiente',
    consentimiento: 'Autorizo el contacto de prueba.', aviso: 'casa-v1',
    fuente: 'instagram', medio: 'social', campana: 'venta_casa', contenido: 'historia'
  },
  {
    referencia: uid(2), solicitud: uid(12), huella: '2'.repeat(64),
    creado: '2026-12-17T12:01:00.000Z', nombre: 'Persona Reserva Ficticia',
    correo: 'reserva@example.test', movil: '+50370000002', tipo: 'visita',
    horario: '2026-12-19T10:00', duracion: 45, estado: 'reservada',
    consentimiento: 'Autorizo la visita de prueba.', aviso: 'casa-v1',
    fuente: 'facebook', medio: 'social', campana: 'venta_casa', contenido: 'publicacion'
  },
  {
    referencia: uid(3), solicitud: uid(13), huella: '3'.repeat(64),
    creado: '2026-12-17T12:02:00.000Z', nombre: 'Persona Cancelada Ficticia',
    correo: 'cancelada@example.test', movil: '+50370000003', tipo: 'visita',
    horario: '2026-12-19T09:00', duracion: 45, estado: 'cancelada',
    consentimiento: 'Autorizo la visita de prueba.', aviso: 'casa-v1',
    fuente: 'directo', medio: '', campana: '', contenido: ''
  }
];
const campos = Object.keys(records[0]);

test('rechaza parámetros PostgreSQL repetidos al autorizar la muestra', async () => {
  const original = process.env.TEST_DATABASE_URL;
  const autorizada = new URL('postgresql://ensayo:clave@localhost:5432/casa?host=ensayo&host=otro');
  process.env.TEST_DATABASE_URL = autorizada.href;
  const desviada = new URL('postgresql://ensayo:clave@localhost:5432/casa?host=otro&host=ensayo');
  const pool = createPool(desviada.href);
  try {
    assert.equal(esPoolEnsayo(pool), false);
  } finally {
    await pool.close();
    if (original === undefined) delete process.env.TEST_DATABASE_URL;
    else process.env.TEST_DATABASE_URL = original;
  }
});

test('una URL de ensayo válida autoriza el pool directo y rechaza un stream personalizado', async () => {
  const original = process.env.TEST_DATABASE_URL;
  const autorizada = 'postgresql://ensayo:clave@localhost:5432/casa';
  process.env.TEST_DATABASE_URL = autorizada;
  const directo = createPool(autorizada);
  const alternativo = createPool({ connectionString: autorizada, stream: {} });
  try {
    assert.equal(esPoolEnsayo(directo), true);
    assert.equal(esPoolEnsayo(alternativo), false);
  } finally {
    await directo.close();
    await alternativo.close();
    if (original === undefined) delete process.env.TEST_DATABASE_URL;
    else process.env.TEST_DATABASE_URL = original;
  }
});

function crearRespaldo(directorio, filas = records, nombre = 'casa.sqlite') {
  mkdirSync(directorio, { recursive: true });
  const db = openRecords({ dir: directorio, house: { demostracion: nombre === 'muestra.sqlite' } });
  const origen = join(directorio, nombre);
  const insert = db.prepare(`INSERT INTO registros (${campos.join(', ')}) VALUES (${campos.map(() => '?').join(', ')})`);
  for (const row of filas) insert.run(...campos.map(campo => row[campo]));
  const wal = origen + '-wal';
  assert.ok(statSync(wal).size > 0, 'La copia fuente debe conservar cambios pendientes en WAL.');
  return { db, origen };
}

async function respaldoConsistente(directorio, filas = records, nombre = 'casa.sqlite') {
  const source = crearRespaldo(join(directorio, 'fuente'), filas, nombre);
  const destino = join(directorio, 'respaldo');
  mkdirSync(destino);
  const path = join(destino, nombre);
  try {
    await backup(source.db, path);
    return path;
  } finally {
    source.db.close();
  }
}

async function withSchema(t, callback, prefix = 't009_') {
  const name = prefix + randomBytes(5).toString('hex');
  const admin = createPool(baseUrl);
  const url = new URL(baseUrl);
  url.searchParams.set('options', `-c search_path=${name},public`);
  const db = createPool(url.href);
  try {
    await admin.query(`CREATE SCHEMA "${name}"`);
    await migrar(db);
    const { rows: [cuenta] } = await db.query(
      'INSERT INTO cuentas (correo) VALUES ($1) RETURNING id', [`cuenta-${name}@example.test`]);
    const { rows: [responsable] } = await db.query(
      'INSERT INTO responsables (cuenta_id, nombre) VALUES ($1, $2) RETURNING id',
      [cuenta.id, 'Responsable Ficticio']);
    const { rows: [casa] } = await db.query(
      'INSERT INTO casas (cuenta_id, titulo) VALUES ($1, $2) RETURNING id', [cuenta.id, 'Casa Ficticia']);
    await callback({ name, db, admin, cuenta: cuenta.id, responsable: responsable.id, casa: casa.id, url: url.href });
  } finally {
    await db.close().catch(() => {});
    await admin.query(`DROP SCHEMA "${name}" CASCADE`).catch(() => {});
    await admin.close();
  }
}

async function withDatabase(t, callback) {
  const name = 't009_restore_' + randomBytes(5).toString('hex');
  const admin = createPool(baseUrl);
  await admin.query(`CREATE DATABASE "${name}"`);
  const url = new URL(baseUrl);
  url.pathname = '/' + name;
  url.searchParams.delete('options');
  const db = createPool(url.href);
  try {
    await migrar(db);
    const { rows: [cuenta] } = await db.query(
      'INSERT INTO cuentas (correo) VALUES ($1) RETURNING id', [`${name}@example.test`]);
    const { rows: [responsable] } = await db.query(
      'INSERT INTO responsables (cuenta_id, nombre) VALUES ($1, $2) RETURNING id',
      [cuenta.id, 'Responsable de restauración']);
    const { rows: [casa] } = await db.query(
      'INSERT INTO casas (cuenta_id, titulo) VALUES ($1, $2) RETURNING id', [cuenta.id, 'Casa de restauración']);
    await callback({ name, db, admin, cuenta: cuenta.id, responsable: responsable.id, casa: casa.id });
  } finally {
    await db.close().catch(() => {});
    await admin.query(`DROP DATABASE "${name}"`).catch(() => {});
    await admin.close();
  }
}

async function filasImportadas(db, schema = 'public') {
  const consultas = await db.query(`SELECT id::text, solicitud::text, casa_id::text, responsable_id::text,
    huella, tipo, nombre, correo, movil, consentimiento, aviso, fuente, medio, campana, contenido,
    creado_en::text FROM "${schema}".consultas ORDER BY id`);
  const citas = await db.query(`SELECT consulta_id::text, inicio::text, fin::text, estado,
    cancelada_en::text FROM "${schema}".citas ORDER BY consulta_id`);
  return { consultas: consultas.rows, citas: citas.rows };
}

test('importa dos veces la copia WAL y conserva referencias, reintentos, consentimientos y agenda', {
  skip: sinBase ? pendiente : false
}, async t => {
  const directory = mkdtempSync(join(tmpdir(), 't009-importar-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const backupPath = await respaldoConsistente(directory);

  await withSchema(t, async target => {
    const primera = await importarPiloto(target.db, {
      respaldo: backupPath, casaId: target.casa, responsableId: target.responsable, esquema: target.name
    });
    const antes = await filasImportadas(target.db, target.name);
    const segunda = await importarPiloto(target.db, {
      respaldo: backupPath, casaId: target.casa, responsableId: target.responsable, esquema: target.name
    });
    const despues = await filasImportadas(target.db, target.name);
    assert.deepEqual(primera, {
      leidos: 3, importados: 3, existentes: 0, estados: { pendiente: 1, reservada: 1, cancelada: 1 }
    });
    assert.deepEqual(segunda, {
      leidos: 3, importados: 0, existentes: 3, estados: { pendiente: 1, reservada: 1, cancelada: 1 }
    });
    assert.deepEqual(despues, antes);
    assert.deepEqual(antes.consultas.map(row => row.id), records.map(row => row.referencia));
    assert.deepEqual(antes.consultas.map(row => row.solicitud), records.map(row => row.solicitud));
    assert.deepEqual(antes.consultas.map(row => row.huella), records.map(row => row.huella));
    assert.deepEqual(antes.consultas.map(row => row.consentimiento), records.map(row => row.consentimiento));
    assert.deepEqual(antes.consultas.map(row => row.creado_en).map(value => new Date(value).toISOString()),
      records.map(row => new Date(row.creado).toISOString()));
    assert.deepEqual(antes.consultas.map(row => row.fuente), records.map(row => row.fuente));
    assert.deepEqual(antes.consultas.map(row => row.medio), records.map(row => row.medio));
    assert.deepEqual(antes.consultas.map(row => row.campana), records.map(row => row.campana));
    assert.deepEqual(antes.consultas.map(row => row.contenido), records.map(row => row.contenido));
    assert.equal(new Date(antes.citas.find(row => row.estado === 'reservada').inicio).toISOString(),
      '2026-12-19T16:00:00.000Z');
    assert.equal(antes.citas.find(row => row.estado === 'cancelada').cancelada_en, '-infinity');

    const citasActivas = await target.db.query(
      `SELECT inicio::text AS inicio, extract(epoch FROM fin - inicio)::int / 60 AS duracion
       FROM "${target.name}".citas WHERE estado = 'reservada'`);
    const busy = citasActivas.rows.map(row => ({
      horario: new Date(new Date(row.inicio).getTime() - 6 * 60 * 60_000).toISOString().slice(0, 16),
      duracion: row.duracion
    }));
    const slots = availableSlots(readSettings().house.visitas, busy, new Date('2026-12-18T00:00:00.000Z'));
    assert.ok(!slots.some(slot => slot.id === '2026-12-19T10:00'));
    assert.ok(slots.some(slot => slot.id === '2026-12-19T09:00'), 'La cita cancelada debe liberar su turno.');
    t.diagnostic('Primera importación: 3 registros y 2 citas. Reaplicación: 0 nuevos y 3 coincidentes. Diferencias entre lecturas: 0. Turno reservado convertido a UTC y cita cancelada disponible.');

    const configuration = join(directory, 'configuracion.json');
    writeFileSync(configuration, JSON.stringify({
      casaId: target.casa, responsableId: target.responsable, esquema: target.name, muestra: false
    }));
    const cli = spawnSync(process.execPath, [
      'tools/importar-piloto.mjs', '--respaldo', backupPath, '--configuracion', configuration
    ], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: target.url }, windowsHide: true });
    assert.equal(cli.status, 0, cli.stderr);
    const informe = JSON.parse(cli.stdout);
    assert.equal(informe.leidos, 3);
    assert.equal(informe.importados, 0);
    assert.equal(informe.existentes, 3);
    assert.ok(Number.isFinite(informe.restauracion_ms) && informe.restauracion_ms >= 0);
    assert.doesNotMatch(cli.stdout + cli.stderr, /Persona Contacto|contacto@example\.test/);
  });
});

test('la imagen de la aplicación incluye la herramienta de importación y las migraciones', () => {
  assert.match(readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8'),
    /tools\/gestionar\.mjs tools\/migrar\.mjs tools\/importar-piloto\.mjs/);
  assert.match(readFileSync(new URL('../.dockerignore', import.meta.url), 'utf8'),
    /^!tools\/importar-piloto\.mjs$/m);
});

test('restaura en otra base y mantiene la muestra en un esquema de ensayo separado', {
  skip: sinBase ? pendiente : false
}, async t => {
  const directory = mkdtempSync(join(tmpdir(), 't009-restaurar-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const backupPath = await respaldoConsistente(directory);
  const samplePath = join(directory, 'respaldo', 'muestra.sqlite');
  copyFileSync(backupPath, samplePath);

  await withDatabase(t, async target => {
    const inicio = performance.now();
    const restaurado = await importarPiloto(target.db, {
      respaldo: backupPath, casaId: target.casa, responsableId: target.responsable
    });
    const segundos = Math.round((performance.now() - inicio) / 1000 * 1000) / 1000;
    assert.deepEqual(restaurado, {
      leidos: 3, importados: 3, existentes: 0, estados: { pendiente: 1, reservada: 1, cancelada: 1 }
    });
    assert.equal((await target.db.query('SELECT count(*)::int AS n FROM consultas')).rows[0].n, 3);
    assert.equal((await target.db.query('SELECT count(*)::int AS n FROM citas')).rows[0].n, 2);
    assert.deepEqual((await target.db.query('SELECT estado, count(*)::int AS n FROM citas GROUP BY estado ORDER BY estado')).rows,
      [{ estado: 'cancelada', n: 1 }, { estado: 'reservada', n: 1 }]);
    assert.ok(segundos >= 0);
    const turnos = await target.db.query(`SELECT inicio::text AS inicio,
      extract(epoch FROM fin - inicio)::int / 60 AS duracion
      FROM citas WHERE estado = 'reservada'`);
    const ocupados = turnos.rows.map(row => ({
      horario: new Date(new Date(row.inicio).getTime() - 6 * 60 * 60_000).toISOString().slice(0, 16),
      duracion: row.duracion
    }));
    const restaurada = availableSlots(readSettings().house.visitas, ocupados,
      new Date('2026-12-18T00:00:00.000Z'));
    assert.ok(!restaurada.some(slot => slot.id === '2026-12-19T10:00'));
    assert.ok(restaurada.some(slot => slot.id === '2026-12-19T09:00'));
    t.diagnostic(`Base nueva: 3 consultas y 2 citas restauradas en ${segundos}s.`);

    const sampleSchema = 'muestra_' + randomBytes(5).toString('hex');
    await target.admin.query(`CREATE SCHEMA "${sampleSchema}"`);
    const sampleUrl = new URL(baseUrl);
    sampleUrl.searchParams.set('options', `-c search_path=${sampleSchema},public`);
    const sampleDb = createPool(sampleUrl.href);
    try {
      await migrar(sampleDb);
      const { rows: [cuenta] } = await sampleDb.query(
        'INSERT INTO cuentas (correo) VALUES ($1) RETURNING id', [`muestra-${sampleSchema}@example.test`]);
      const { rows: [responsable] } = await sampleDb.query(
        'INSERT INTO responsables (cuenta_id, nombre) VALUES ($1, $2) RETURNING id',
        [cuenta.id, 'Responsable de muestra']);
      const { rows: [casa] } = await sampleDb.query(
        'INSERT INTO casas (cuenta_id, titulo) VALUES ($1, $2) RETURNING id',
        [cuenta.id, 'Casa de muestra']);
      await assert.rejects(() => importarPiloto(target.db, {
        respaldo: samplePath, casaId: casa.id, responsableId: responsable.id,
        esquema: sampleSchema, muestra: true
      }), /TEST_DATABASE_URL/);
      for (const [key, value] of [['host', 'servidor-ajeno.example.test'], ['port', '1']]) {
        const desviada = new URL(sampleUrl);
        desviada.searchParams.set(key, value);
        const poolDesviado = createPool(desviada.href);
        try {
          await assert.rejects(() => importarPiloto(poolDesviado, {
            respaldo: samplePath, casaId: casa.id, responsableId: responsable.id,
            esquema: sampleSchema, muestra: true
          }), /TEST_DATABASE_URL/);
        } finally {
          await poolDesviado.close();
        }
      }
      const importada = await importarPiloto(sampleDb, {
        respaldo: samplePath, casaId: casa.id, responsableId: responsable.id,
        esquema: sampleSchema, muestra: true
      });
      assert.equal(importada.importados, 3);
      assert.equal((await sampleDb.query(`SELECT count(*)::int AS n FROM "${sampleSchema}".consultas`)).rows[0].n, 3);
      assert.equal((await target.db.query('SELECT count(*)::int AS n FROM consultas')).rows[0].n, 3);
      const { rows: [{ base: baseReal }] } = await target.db.query('SELECT current_database() AS base');
      const { rows: [{ base: baseMuestra }] } = await sampleDb.query('SELECT current_database() AS base');
      assert.notEqual(baseMuestra, baseReal);
      t.diagnostic('Muestra: 3 consultas en esquema aislado. La base principal conserva sus 3 consultas.');
    } finally {
      await sampleDb.close();
      await target.admin.query(`DROP SCHEMA "${sampleSchema}" CASCADE`);
    }
  });
});

test('una colisión incompatible revierte toda la importación y omite datos personales del error', {
  skip: sinBase ? pendiente : false
}, async t => {
  const directory = mkdtempSync(join(tmpdir(), 't009-conflicto-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const partial = await respaldoConsistente(directory, [records[1]]);
  const full = await respaldoConsistente(join(directory, 'completo'), [
    records[0], { ...records[1], nombre: 'Nombre incompatible privado' }, records[2]
  ]);
  await withSchema(t, async target => {
    await importarPiloto(target.db, {
      respaldo: partial, casaId: target.casa, responsableId: target.responsable, esquema: target.name
    });
    await assert.rejects(() => importarPiloto(target.db, {
      respaldo: full, casaId: target.casa, responsableId: target.responsable, esquema: target.name
    }), error => {
      assert.match(error.message, /incompatibles/);
      assert.doesNotMatch(error.message, /Nombre incompatible|example\.test|Persona/);
      return true;
    });
    assert.equal((await target.db.query(`SELECT count(*)::int AS n FROM "${target.name}".consultas`)).rows[0].n, 1);
    assert.equal((await target.db.query(`SELECT count(*)::int AS n FROM "${target.name}".citas`)).rows[0].n, 1);
    t.diagnostic('La colisión incompatible revirtió el lote. El destino conserva la consulta original y no añadió registros.');
  });
});
