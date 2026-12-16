import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool, databaseUrl } from '../app/db.mjs';
import { bloqueoMigraciones, leerMigraciones, migrar } from '../tools/migrar.mjs';

// T-008 usa PostgreSQL de ensayo con TEST_DATABASE_URL y aísla cada prueba en un
// esquema desechable con nombre aleatorio. Sin esa configuración las pruebas de base
// quedan omitidas con el comando pendiente; las de contrato de archivos siguen activas.
const root = fileURLToPath(new URL('../', import.meta.url));
const urlBase = process.env.TEST_DATABASE_URL?.trim();
const sinBase = !urlBase;
const pendienteBase = 'Falta TEST_DATABASE_URL con un PostgreSQL de ensayo. Pendiente: preparar la base y ejecutar node --test tests/T-008.test.mjs.';
const tablas = ['cuentas', 'responsables', 'casas', 'consultas', 'citas'];
const huella = texto => createHash('sha256').update(texto).digest('hex');

const docker = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8', windowsHide: true }).status === 0 ? 'docker' : null;
const pendienteDocker = 'Docker Compose no está disponible. Pendiente: validar compose.yaml con docker compose config.';
let temporalCompose;
after(() => { if (temporalCompose) rmSync(temporalCompose, { recursive: true, force: true }); });

function bloqueServicio(yaml, nombre) {
  const lineas = yaml.split(/\r?\n/);
  const inicio = lineas.findIndex(linea => linea === `  ${nombre}:`);
  assert.notEqual(inicio, -1, `Falta el servicio ${nombre} en compose.yaml`);
  let fin = lineas.length;
  for (let i = inicio + 1; i < lineas.length; i++) {
    if (/^  [a-zA-Z0-9_-]+:\s*$/.test(lineas[i]) || /^[a-zA-Z]/.test(lineas[i])) { fin = i; break; }
  }
  return lineas.slice(inicio, fin).join('\n');
}

async function conEsquema(trabajo) {
  const nombre = 't008_' + randomBytes(6).toString('hex');
  const admin = createPool(urlBase);
  const db = createPool({ connectionString: urlBase, options: `-c search_path=${nombre},public` });
  let creado = false;
  try {
    await admin.query(`CREATE SCHEMA ${nombre}`);
    creado = true;
    return await trabajo({ nombre, admin, db });
  } finally {
    await db.close().catch(() => {});
    if (creado) await admin.query(`DROP SCHEMA ${nombre} CASCADE`);
    await admin.close().catch(() => {});
  }
}

const qDe = db => (text, params = []) => db.query(text, params);

async function insertarCuenta(q, correo = 'anunciante@ejemplo.test') {
  const { rows: [fila] } = await q('INSERT INTO cuentas (correo) VALUES ($1) RETURNING *', [correo]);
  return fila;
}

async function insertarResponsable(q, cuentaId, nombre = 'Responsable Ficticio') {
  const { rows: [fila] } = await q(
    'INSERT INTO responsables (cuenta_id, nombre) VALUES ($1, $2) RETURNING *', [cuentaId, nombre]);
  return fila;
}

async function insertarCasa(q, cuentaId, titulo = 'Casa Ficticia') {
  const { rows: [fila] } = await q(
    'INSERT INTO casas (cuenta_id, titulo) VALUES ($1, $2) RETURNING *', [cuentaId, titulo]);
  return fila;
}

async function insertarConsulta(q, casaId, responsableId, extra = {}) {
  const datos = {
    solicitud: randomUUID(), huella: huella(randomUUID()), tipo: 'visita', nombre: 'Persona Ficticia',
    correo: 'persona@ejemplo.test', movil: '+50370000001', consentimiento: 'consentimiento ficticio',
    aviso: 'aviso-1', fuente: 'directo', medio: '', campana: '', contenido: '', ...extra
  };
  const { rows: [fila] } = await q(
    `INSERT INTO consultas (solicitud, casa_id, responsable_id, huella, tipo, nombre, correo, movil,
       consentimiento, aviso, fuente, medio, campana, contenido)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
    [datos.solicitud, casaId, responsableId, datos.huella, datos.tipo, datos.nombre, datos.correo,
      datos.movil, datos.consentimiento, datos.aviso, datos.fuente, datos.medio, datos.campana, datos.contenido]);
  return fila;
}

async function insertarCita(q, consulta, { inicio, fin, estado = 'reservada', canceladaEn = null }) {
  const { rows: [fila] } = await q(
    `INSERT INTO citas (consulta_id, casa_id, responsable_id, inicio, fin, estado, cancelada_en)
     VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, $6, $7::timestamptz) RETURNING *`,
    [consulta.id, consulta.casa_id, consulta.responsable_id, inicio, fin, estado, canceladaEn]);
  return fila;
}

async function fotoEsquema(admin, esquema) {
  const tablasFila = await admin.query(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relkind = 'r' ORDER BY c.relname`, [esquema]);
  const columnas = await admin.query(
    `SELECT table_name, column_name, ordinal_position, data_type, udt_name, is_nullable,
            column_default, character_maximum_length
     FROM information_schema.columns WHERE table_schema = $1
     ORDER BY table_name, ordinal_position`, [esquema]);
  const restricciones = await admin.query(
    `SELECT c.relname AS tabla, con.conname AS nombre, con.contype AS tipo,
            pg_get_constraintdef(con.oid) AS definicion
     FROM pg_constraint con
     JOIN pg_class c ON c.oid = con.conrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 ORDER BY c.relname, con.conname`, [esquema]);
  const indices = await admin.query(
    `SELECT tablename, indexname, indexdef FROM pg_indexes
     WHERE schemaname = $1 ORDER BY tablename, indexname`, [esquema]);
  return { tablas: tablasFila.rows, columnas: columnas.rows, restricciones: restricciones.rows, indices: indices.rows };
}

async function fotoDatos(q) {
  const foto = {};
  for (const tabla of tablas) foto[tabla] = (await q(`SELECT * FROM ${tabla} ORDER BY id`)).rows;
  return foto;
}

async function historial(q) {
  return (await q(
    'SELECT version, nombre, sha256, aplicada_en, duracion_ms FROM migraciones ORDER BY version')).rows;
}

test('contrato de imagen y Compose: migraciones incluidas, PostgreSQL con volumen y red privada sin puerto', () => {
  const dockerfile = readFileSync(join(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /npm ci --omit=dev\b/);
  assert.match(dockerfile, /package\.json package-lock\.json/);
  assert.match(dockerfile, /tools\/gestionar\.mjs tools\/migrar\.mjs/);
  assert.match(dockerfile, /COPY --chown=node:node migraciones \.\/migraciones/);
  assert.match(dockerfile, /^USER node$/m);

  const ignore = readFileSync(join(root, '.dockerignore'), 'utf8').split(/\r?\n/);
  for (const patron of ['!tools/migrar.mjs', '!migraciones/', '!migraciones/**', '!package-lock.json']) {
    assert.ok(ignore.includes(patron), 'Falta en .dockerignore: ' + patron);
  }

  const paquete = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.match(paquete.dependencies.pg, /^\^?8\./);
  assert.equal(paquete.scripts.migrar, 'node tools/migrar.mjs');
  const bloqueo = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  assert.ok(bloqueo.packages['node_modules/pg']?.version);

  const yaml = readFileSync(join(root, 'compose.yaml'), 'utf8').replaceAll('\r\n', '\n');
  const postgres = bloqueServicio(yaml, 'postgres');
  assert.match(postgres, /image: postgres:/);
  assert.match(postgres, /postgres_data:\/var\/lib\/postgresql/);
  assert.match(postgres, /POSTGRES_PASSWORD: "\$\{POSTGRES_PASSWORD:\?/);
  assert.match(postgres, /pg_isready -h 127\.0\.0\.1/);
  assert.doesNotMatch(postgres, /^\s+ports:/m, 'La base no debe publicar puertos');
  assert.match(postgres, /^\s+- privada$/m);
  assert.doesNotMatch(postgres, /default/, 'La base solo debe estar en la red privada');

  const app = bloqueServicio(yaml, 'app');
  assert.match(app, /DATABASE_URL: "postgresql:\/\/\$\{POSTGRES_USER:-casa\}:\$\{POSTGRES_PASSWORD:\?[^}]+\}@postgres:5432\/\$\{POSTGRES_DB:-casa_abierta\}"/);
  assert.match(app, /depends_on:\s*\n\s+postgres:\s*\n\s+condition: service_healthy/);
  assert.match(app, /^\s+- default$/m);
  assert.match(app, /^\s+- privada$/m);

  const web = bloqueServicio(yaml, 'web');
  assert.doesNotMatch(web, /privada|postgres/, 'El proxy no debe compartir red con la base');
  assert.doesNotMatch(web, /^\s+networks:/m, 'web usa solo la red por omisión');

  assert.match(yaml, /^volumes:\s*\n(?:.|\n)*?^  postgres_data:\s*$/m);
  assert.match(yaml, /^networks:\s*\n  privada:\s*\n    internal: true\s*$/m);
  assert.match(yaml, /SITE_ORIGIN: "https:\/\/\$\{SITE_DOMAIN:\?/);
});

test('Compose valida compose.yaml y mantiene PostgreSQL aislado en la red interna', { skip: docker ? false : pendienteDocker }, () => {
  if (!temporalCompose) {
    temporalCompose = mkdtempSync(join(tmpdir(), 't008-compose-'));
    writeFileSync(join(temporalCompose, 'vacia.env'), '');
  }
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([clave]) => !/^(SITE_DOMAIN|POSTGRES_|CASA_CONFIG|COMPOSE_|DATABASE_URL)/.test(clave)));
  const ejecutar = (variables, args) => spawnSync(docker,
    ['compose', '-f', join(root, 'compose.yaml'), '--env-file', join(temporalCompose, 'vacia.env'), ...args],
    { cwd: root, env: { ...env, ...variables }, encoding: 'utf8', windowsHide: true, timeout: 60_000 });

  const base = ejecutar({ SITE_DOMAIN: 'casa.ejemplo.test', POSTGRES_PASSWORD: 'ClaveFicticia0001' }, ['config', '--format', 'json']);
  assert.equal(base.error, undefined);
  assert.equal(base.status, 0, base.stderr);
  const config = JSON.parse(base.stdout);
  assert.deepEqual(Object.keys(config.services.postgres.networks), ['privada']);
  assert.equal(config.networks.privada.internal, true);
  assert.ok(!config.services.postgres.ports || config.services.postgres.ports.length === 0);
  assert.deepEqual(Object.keys(config.services.app.networks).sort(), ['default', 'privada']);
  assert.deepEqual(Object.keys(config.services.web.networks || {}), ['default']);
  assert.equal(config.services.app.environment.DATABASE_URL,
    'postgresql://casa:ClaveFicticia0001@postgres:5432/casa_abierta');
  assert.equal(config.services.postgres.volumes[0].target, '/var/lib/postgresql');
  assert.ok(config.volumes.postgres_data);

  const sinClave = ejecutar({ SITE_DOMAIN: 'casa.ejemplo.test' }, ['config', '--quiet']);
  assert.notEqual(sinClave.status, 0);
  assert.match(sinClave.stderr, /POSTGRES_PASSWORD/);
});

test('app/db.mjs no abre conexiones al importarse y valida DATABASE_URL y los parámetros', () => {
  const resultado = spawnSync(process.execPath, ['--input-type=module', '-e', "import('./app/db.mjs').then(m => { console.log(typeof m.createPool, typeof m.databaseUrl); })"], {
    cwd: root, env: { ...process.env, DATABASE_URL: '' }, encoding: 'utf8', windowsHide: true, timeout: 30_000
  });
  assert.equal(resultado.status, 0, resultado.stderr);
  assert.equal(resultado.stdout.trim(), 'function function');

  assert.throws(() => createPool(''), /Falta la dirección de PostgreSQL/);
  assert.throws(() => createPool({}), /Falta la dirección de PostgreSQL/);
  assert.throws(() => createPool({ connectionString: '' }), /Falta la dirección de PostgreSQL/);
});

test('migración inicial, datos ficticios y reaplicación paralela conservan esquema, historial y datos', { skip: sinBase ? pendienteBase : false }, async () => {
  await conEsquema(async ({ nombre, admin, db }) => {
    const migraciones = leerMigraciones();
    assert.ok(migraciones.length >= 1);
    assert.equal(migraciones[0].version, 1);
    const inicial = await migrar(db);
    assert.deepEqual(inicial.aplicadas, [1]);
    assert.deepEqual(inicial.previas, []);

    const historiaInicial = await historial(qDe(db));
    assert.equal(historiaInicial.length, 1);
    assert.equal(historiaInicial[0].version, 1);
    assert.equal(historiaInicial[0].nombre, migraciones[0].nombre);
    assert.equal(historiaInicial[0].sha256, migraciones[0].sha256);
    assert.match(historiaInicial[0].sha256, /^[0-9a-f]{64}$/);
    assert.equal(historiaInicial[0].aplicada_en instanceof Date, true);

    const q = qDe(db);
    const cuenta = await insertarCuenta(q);
    const respA = await insertarResponsable(q, cuenta.id, 'Ana Ficticia');
    const respB = await insertarResponsable(q, cuenta.id, 'Beto Ficticio');
    const casaA = await insertarCasa(q, cuenta.id, 'Casa Ficticia A');
    const casaB = await insertarCasa(q, cuenta.id, 'Casa Ficticia B');
    const consultaA = await insertarConsulta(q, casaA.id, respA.id);
    const consultaB = await insertarConsulta(q, casaB.id, respA.id);
    await insertarCita(q, consultaA, { inicio: '2026-12-20T10:00:00Z', fin: '2026-12-20T11:00:00Z' });
    await insertarCita(q, consultaB, {
      inicio: '2026-12-20T10:30:00Z', fin: '2026-12-20T11:30:00Z',
      estado: 'cancelada', canceladaEn: '2026-12-19T15:00:00Z'
    });

    const esquemaAntes = await fotoEsquema(admin, nombre);
    const datosAntes = await fotoDatos(q);
    for (const tabla of tablas) assert.ok(esquemaAntes.tablas.some(fila => fila.relname === tabla), tabla);
    assert.ok(esquemaAntes.restricciones.some(fila => fila.nombre === 'cita_sin_solape' && fila.tipo === 'x'));
    assert.ok(esquemaAntes.restricciones.some(fila => fila.tipo === 'f'));
    assert.ok(esquemaAntes.restricciones.some(fila => fila.tipo === 'p'));
    assert.ok(esquemaAntes.restricciones.some(fila => fila.tipo === 'u'));
    assert.ok(esquemaAntes.indices.some(fila => fila.indexname === 'casas_por_cuenta'));
    assert.ok(esquemaAntes.columnas.some(fila => fila.table_name === 'citas' && fila.column_name === 'inicio' && fila.udt_name === 'timestamptz'));

    const paralelo = await Promise.all(Array.from({ length: 4 }, () => migrar(db)));
    for (const resultado of paralelo) {
      assert.deepEqual(resultado.aplicadas, []);
      assert.deepEqual(resultado.previas, [1]);
    }

    assert.deepEqual(await fotoEsquema(admin, nombre), esquemaAntes);
    assert.deepEqual(await fotoDatos(q), datosAntes);
    assert.deepEqual(await historial(q), historiaInicial);
  });
});

test('el bloqueo de ejecución espera y las migraciones concurrentes en base vacía aplican una sola vez', { skip: sinBase ? pendienteBase : false }, async () => {
  await conEsquema(async ({ db }) => {
    const bloqueador = await db.connect();
    try {
      await bloqueador.query('SELECT pg_advisory_lock($1, $2)', bloqueoMigraciones);
      await assert.rejects(() => migrar(db, { esperaBloqueoMs: 250 }), /Otra migración está en curso en esta base/);
    } finally {
      await bloqueador.query('SELECT pg_advisory_unlock($1, $2)', bloqueoMigraciones).catch(() => {});
      bloqueador.release();
    }

    const resultados = await Promise.all(Array.from({ length: 4 }, () => migrar(db)));
    const conAplicadas = resultados.filter(resultado => resultado.aplicadas.length > 0);
    assert.equal(conAplicadas.length, 1);
    assert.deepEqual(conAplicadas[0].aplicadas, [1]);
    assert.deepEqual(conAplicadas[0].previas, []);
    for (const resultado of resultados.filter(fila => fila.aplicadas.length === 0)) {
      assert.deepEqual(resultado.aplicadas, []);
      assert.deepEqual(resultado.previas, [1]);
    }
    const historia = await historial(qDe(db));
    assert.equal(historia.length, 1);
    assert.equal(historia[0].version, 1);
    const { rows: [tabla] } = await db.query("SELECT to_regclass('citas') IS NOT NULL AS existe");
    assert.equal(tabla.existe, true);
  });
});

test('un error intermedio revierte la migración, conserva los datos y detecta cambios de huella', { skip: sinBase ? pendienteBase : false }, async () => {
  const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't008-migraciones-'));
  try {
    await conEsquema(async ({ nombre, admin, db }) => {
      await migrar(db);
      const q = qDe(db);
      const cuenta = await insertarCuenta(q);
      const responsable = await insertarResponsable(q, cuenta.id);
      const casa = await insertarCasa(q, cuenta.id);
      const consulta = await insertarConsulta(q, casa.id, responsable.id);
      await insertarCita(q, consulta, { inicio: '2026-12-22T10:00:00Z', fin: '2026-12-22T11:00:00Z' });

      const esquemaAntes = await fotoEsquema(admin, nombre);
      const datosAntes = await fotoDatos(q);
      const historiaAntes = await historial(q);

      copyFileSync(join(root, 'migraciones', '001-inicial.sql'), join(directorio, '001-inicial.sql'));
      writeFileSync(join(directorio, '002-fallida.sql'), [
        'CREATE TABLE t008_parcial (id integer PRIMARY KEY);',
        "INSERT INTO cuentas (correo) VALUES ('revertida@ejemplo.test');",
        'SELECT * FROM tabla_inexistente_t008;',
        ''
      ].join('\n'));

      let fallo;
      await assert.rejects(() => migrar(db, { directorio }), error => {
        fallo = error;
        assert.match(error.message, /002-fallida\.sql falló y no se aplicó/);
        assert.equal(error.cause?.code, '42P01');
        return true;
      });
      assert.ok(fallo);

      const { rows: [parcial] } = await db.query("SELECT to_regclass('t008_parcial') AS existente");
      assert.equal(parcial.existente, null);
      const { rows: [revertida] } = await db.query(
        'SELECT count(*)::int AS n FROM cuentas WHERE correo = $1', ['revertida@ejemplo.test']);
      assert.equal(revertida.n, 0);
      assert.deepEqual(await fotoEsquema(admin, nombre), esquemaAntes);
      assert.deepEqual(await fotoDatos(q), datosAntes);
      assert.deepEqual(await historial(q), historiaAntes);

      unlinkSync(join(directorio, '002-fallida.sql'));
      writeFileSync(join(directorio, '002-reparada.sql'), 'CREATE TABLE t008_parcial (id integer PRIMARY KEY);\n');
      const recuperada = await migrar(db, { directorio });
      assert.deepEqual(recuperada.aplicadas, [2]);
      assert.deepEqual(recuperada.previas, [1]);
      const { rows: [reparada] } = await db.query("SELECT to_regclass('t008_parcial') IS NOT NULL AS existe");
      assert.equal(reparada.existe, true);
      assert.deepEqual(await fotoDatos(q), datosAntes);
      const historiaFinal = await historial(qDe(db));
      assert.deepEqual(historiaFinal.map(fila => fila.version), [1, 2]);
      assert.notEqual(historiaFinal[0].sha256, historiaFinal[1].sha256);

      appendFileSync(join(directorio, '001-inicial.sql'), '\n-- alteración posterior de prueba\n');
      await assert.rejects(() => migrar(db, { directorio }), /cambió después de aplicarse/);
      assert.deepEqual((await historial(qDe(db))).map(fila => fila.version), [1, 2]);
    });
  } finally {
    rmSync(directorio, { recursive: true, force: true });
  }
});

test('reservas: solape parcial por responsable en casas distintas, contiguas, otro responsable y cancelación', { skip: sinBase ? pendienteBase : false }, async () => {
  await conEsquema(async ({ db }) => {
    await migrar(db);
    const q = qDe(db);
    const cuenta = await insertarCuenta(q);
    const respA = await insertarResponsable(q, cuenta.id, 'Ana Ficticia');
    const respB = await insertarResponsable(q, cuenta.id, 'Beto Ficticio');
    const casaA = await insertarCasa(q, cuenta.id, 'Casa Ficticia A');
    const casaB = await insertarCasa(q, cuenta.id, 'Casa Ficticia B');

    async function reservar(casaId, responsableId, inicio, fin, opciones = {}) {
      return db.transaction(async consulta => {
        const consultaFila = await insertarConsulta(consulta, casaId, responsableId);
        const cita = await insertarCita(consulta, consultaFila, { inicio, fin, ...opciones });
        return { consulta: consultaFila, cita };
      });
    }

    const primera = await reservar(casaA.id, respA.id, '2026-12-20T10:00:00Z', '2026-12-20T11:00:00Z');
    await assert.rejects(
      () => reservar(casaB.id, respA.id, '2026-12-20T10:30:00Z', '2026-12-20T11:30:00Z'),
      error => {
        assert.equal(error.code, '23P01');
        assert.equal(error.constraint, 'cita_sin_solape');
        return true;
      });

    const anterior = await reservar(casaA.id, respA.id, '2026-12-20T09:00:00Z', '2026-12-20T10:00:00Z');
    const siguiente = await reservar(casaB.id, respA.id, '2026-12-20T11:00:00Z', '2026-12-20T12:00:00Z');
    const mismoTurnoOtro = await reservar(casaA.id, respB.id, '2026-12-20T10:00:00Z', '2026-12-20T11:00:00Z');
    assert.ok(anterior.cita.id && siguiente.cita.id && mismoTurnoOtro.cita.id);

    const [carreraA, carreraB] = await Promise.allSettled([
      reservar(casaA.id, respA.id, '2026-12-21T10:00:00Z', '2026-12-21T11:00:00Z'),
      reservar(casaB.id, respA.id, '2026-12-21T10:30:00Z', '2026-12-21T11:30:00Z')
    ]);
    const ganadoras = [carreraA, carreraB].filter(resultado => resultado.status === 'fulfilled');
    const perdedoras = [carreraA, carreraB].filter(resultado => resultado.status === 'rejected');
    assert.equal(ganadoras.length, 1);
    assert.equal(perdedoras.length, 1);
    assert.equal(perdedoras[0].reason.code, '23P01');
    assert.equal(perdedoras[0].reason.constraint, 'cita_sin_solape');
    const { rows: [activasCarrera] } = await db.query(
      `SELECT count(*)::int AS n FROM citas WHERE responsable_id = $1 AND estado = 'reservada'
       AND inicio >= '2026-12-21T00:00:00Z' AND fin <= '2026-12-22T00:00:00Z'`, [respA.id]);
    assert.equal(activasCarrera.n, 1);

    const cancelada = await db.query(
      `UPDATE citas SET estado = 'cancelada', cancelada_en = now() WHERE id = $1 RETURNING *`, [primera.cita.id]);
    assert.equal(cancelada.rows[0].estado, 'cancelada');
    const reutilizada = await reservar(casaB.id, respA.id, '2026-12-20T10:00:00Z', '2026-12-20T11:00:00Z');
    assert.ok(reutilizada.cita.id);

    await assert.rejects(
      () => db.query(`UPDATE citas SET estado = 'reservada', cancelada_en = NULL WHERE id = $1`, [primera.cita.id]),
      error => error.code === '23P01' && error.constraint === 'cita_sin_solape');

    const { rows: [reservadasDia] } = await db.query(
      `SELECT count(*)::int AS n FROM citas WHERE responsable_id = $1 AND estado = 'reservada'
       AND inicio >= '2026-12-20T00:00:00Z' AND fin <= '2026-12-21T00:00:00Z'`, [respA.id]);
    assert.equal(reservadasDia.n, 3);
  });
});

test('integridad referencial y restricciones de dominio de cuentas, casas, consultas y citas', { skip: sinBase ? pendienteBase : false }, async () => {
  await conEsquema(async ({ db }) => {
    await migrar(db);
    const q = qDe(db);
    const cuenta = await insertarCuenta(q, 'anunciante@ejemplo.test');
    const responsable = await insertarResponsable(q, cuenta.id);
    const casaA = await insertarCasa(q, cuenta.id, 'Casa Ficticia A');
    const casaB = await insertarCasa(q, cuenta.id, 'Casa Ficticia B');
    const consulta = await insertarConsulta(q, casaA.id, responsable.id);
    await insertarCita(q, consulta, { inicio: '2026-12-23T10:00:00Z', fin: '2026-12-23T11:00:00Z' });

    await assert.rejects(() => insertarCuenta(q, 'anunciante@ejemplo.test'), error => error.code === '23505');
    await assert.rejects(() => insertarCuenta(q, 'Mayusculas@ejemplo.test'),
      error => error.code === '23514' && error.constraint === 'cuenta_correo_valido');
    await assert.rejects(() => insertarCasa(q, randomUUID(), 'Casa huérfana'), error => error.code === '23503');
    await assert.rejects(() => insertarResponsable(q, randomUUID(), 'Responsable huérfano'), error => error.code === '23503');

    await assert.rejects(() => insertarConsulta(q, randomUUID(), responsable.id), error => error.code === '23503');
    await assert.rejects(() => insertarConsulta(q, casaA.id, randomUUID()), error => error.code === '23503');
    await assert.rejects(() => insertarConsulta(q, casaA.id, responsable.id, { huella: 'abc' }),
      error => error.code === '23514' && error.constraint === 'consulta_huella_valida');
    await assert.rejects(() => insertarConsulta(q, casaA.id, responsable.id, { movil: '7000' }),
      error => error.code === '23514' && error.constraint === 'consulta_movil_valido');
    await assert.rejects(() => insertarConsulta(q, casaA.id, responsable.id, { solicitud: consulta.solicitud }),
      error => error.code === '23505');

    const consultaMismatch = await insertarConsulta(q, casaA.id, responsable.id);
    await assert.rejects(
      () => q(`INSERT INTO citas (consulta_id, casa_id, responsable_id, inicio, fin)
               VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz) RETURNING *`,
        [consultaMismatch.id, casaB.id, responsable.id, '2026-12-23T12:00:00Z', '2026-12-23T13:00:00Z']),
      error => error.code === '23503' && error.constraint === 'cita_de_consulta');

    const consultaOtra = await insertarConsulta(q, casaA.id, responsable.id);
    await assert.rejects(
      () => insertarCita(q, consultaOtra, { inicio: '2026-12-23T13:00:00Z', fin: '2026-12-23T13:00:00Z' }),
      error => error.code === '23514' && error.constraint === 'cita_intervalo_valido');
    await assert.rejects(
      () => insertarCita(q, consultaOtra, { inicio: '2026-12-23T13:00:00Z', fin: '2026-12-23T14:00:00Z', estado: 'otro' }),
      error => error.code === '23514' && error.constraint === 'cita_estado_valido');
    await assert.rejects(
      () => insertarCita(q, consultaOtra, { inicio: '2026-12-23T13:00:00Z', fin: '2026-12-23T14:00:00Z', estado: 'cancelada' }),
      error => error.code === '23514' && error.constraint === 'cita_cancelacion_coherente');
    await assert.rejects(
      () => insertarCita(q, consulta, { inicio: '2026-12-23T15:00:00Z', fin: '2026-12-23T16:00:00Z' }),
      error => error.code === '23505');

    await assert.rejects(() => q('DELETE FROM cuentas WHERE id = $1', [cuenta.id]),
      error => error.code === '23001' && error.constraint === 'responsables_cuenta_id_fkey');
    await assert.rejects(() => q('DELETE FROM casas WHERE id = $1', [casaA.id]),
      error => error.code === '23001' && error.constraint === 'consultas_casa_id_fkey');
  });
});

test('el grupo de conexiones parametriza, revierte transacciones y se cierra ordenadamente', { skip: sinBase ? pendienteBase : false }, async () => {
  await conEsquema(async ({ db }) => {
    await migrar(db);
    const { rows: [literal] } = await db.query('SELECT $1::text AS valor', ["x'); DROP TABLE cuentas; --"]);
    assert.equal(literal.valor, "x'); DROP TABLE cuentas; --");
    await assert.rejects(() => db.query('SELECT $1::int', 5), /arreglo/);
    await assert.rejects(() => db.query('', []), /texto SQL/);
    await assert.rejects(() => db.query('SELECT $1::int', ['no-numero']), error => error.code === '22P02');

    const resultado = await db.transaction(async consulta => {
      const { rows: [fila] } = await consulta('SELECT $1::int AS n', [42]);
      return fila.n;
    });
    assert.equal(resultado, 42);

    await assert.rejects(() => db.transaction(async consulta => {
      await consulta('INSERT INTO cuentas (correo) VALUES ($1)', ['revertida@ejemplo.test']);
      throw new Error('fallo ficticio');
    }), /fallo ficticio/);
    const { rows: [ausente] } = await db.query(
      'SELECT count(*)::int AS n FROM cuentas WHERE correo = $1', ['revertida@ejemplo.test']);
    assert.equal(ausente.n, 0);

    await assert.rejects(() => db.transaction(async consulta => {
      await consulta('INSERT INTO cuentas (correo) VALUES ($1)', ['error-sql@ejemplo.test']);
      await consulta('SELECT * FROM tabla_inexistente_t008');
    }), error => error.code === '42P01');
    const { rows: [ausenteSql] } = await db.query(
      'SELECT count(*)::int AS n FROM cuentas WHERE correo = $1', ['error-sql@ejemplo.test']);
    assert.equal(ausenteSql.n, 0);
    const { rows: [sigue] } = await db.query('SELECT 1 AS uno');
    assert.equal(sigue.uno, 1);

    await db.close();
    assert.equal(db.cerrado, true);
    await assert.rejects(() => db.query('SELECT 1'), /cerrado/);
    await assert.rejects(() => db.transaction(async () => 1), /cerrado/);
    assert.throws(() => db.connect(), /cerrado/);
    await db.close();
  });
});

test('databaseUrl exige una dirección PostgreSQL válida', () => {
  assert.throws(() => databaseUrl({}), /Falta DATABASE_URL/);
  assert.throws(() => databaseUrl({ DATABASE_URL: 'http://ejemplo.test' }), /postgresql/);
  assert.throws(() => databaseUrl({ DATABASE_URL: 'no es una url' }), /no es una dirección válida/);
  assert.equal(databaseUrl({ DATABASE_URL: 'postgresql://persona:clave@localhost:5432/base' }),
    'postgresql://persona:clave@localhost:5432/base');
  assert.equal(databaseUrl({ DATABASE_URL: 'postgres://persona:clave@localhost:5432/base' }),
    'postgres://persona:clave@localhost:5432/base');
});
