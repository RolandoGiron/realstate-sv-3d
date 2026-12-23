import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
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
const tablasCompletas = [...tablas, 'anuncios', 'versiones_anuncio', 'importaciones_piloto', 'tokens_cuenta', 'sesiones', 'solicitudes_revision', 'decisiones_revision', 'reportes_anuncio', 'acciones_moderacion', 'cambios_disponibilidad', 'medios', 'fotos_procesadas', 'galeria_fotos', 'trabajos_medios', 'control_consumo_medios', 'avisos_retiro', 'derechos_premium', 'historial_premium', 'solicitudes_premium'];
const huella = texto => createHash('sha256').update(texto).digest('hex');
const mensajeConexion = 'La dirección de conexión de la aplicación no coincide con la definida en Compose.';
// Compara dentro del contenedor sin devolver nunca la dirección: solo un booleano JSON.
const scriptConexion = `let datos = '';
for await (const parte of process.stdin) datos += parte;
const esperada = JSON.parse(datos);
process.stdout.write(JSON.stringify({ coincide: process.env.DATABASE_URL === esperada }));`;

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

async function conEsquema(trabajo, { max = 10, url = urlBase } = {}) {
  const nombre = 't008_' + randomBytes(6).toString('hex');
  const admin = createPool(url);
  const direccion = new URL(url);
  direccion.searchParams.set('options', `-c search_path=${nombre},public`);
  const db = createPool({ connectionString: direccion.href, max });
  let creado = false;
  try {
    await admin.query(`CREATE SCHEMA ${nombre}`);
    creado = true;
    const { rows: [{ esquema }] } = await db.query('SELECT current_schema() AS esquema');
    assert.equal(esquema, nombre, 'La prueba debe escribir en su propio esquema.');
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

function copiarMigraciones(destino, { hastaVersion } = {}) {
  const archivos = readdirSync(join(root, 'migraciones')).filter(archivo => archivo.endsWith('.sql')).sort();
  for (const archivo of archivos) {
    if (hastaVersion && Number(archivo.slice(0, 3)) > hastaVersion) continue;
    copyFileSync(join(root, 'migraciones', archivo), join(destino, archivo));
  }
}

function siguienteVersion() {
  return Math.max(...leerMigraciones().map(migracion => migracion.version)) + 1;
}

const nombreMigracion = (version, descripcion) => `${String(version).padStart(3, '0')}-${descripcion}.sql`;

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
  assert.match(app, /DATABASE_URL: "postgresql:\/\/casa_app:\$\{POSTGRES_APP_PASSWORD:\?/);
  assert.match(app, /depends_on:\s*\n\s+migrar:\s*\n\s+condition: service_completed_successfully/);
  assert.match(app, /^\s+- default$/m);
  assert.match(app, /^\s+- privada$/m);

  const web = bloqueServicio(yaml, 'web');
  assert.doesNotMatch(web, /privada|postgres/, 'El proxy no debe compartir red con la base');
  assert.doesNotMatch(web, /^\s+networks:/m, 'web usa solo la red por omisión');

  assert.match(yaml, /^volumes:\s*\n(?:.|\n)*?^  postgres_data:\s*$/m);
  assert.match(yaml, /^networks:\s*\n  privada:\s*\n    internal: true\s*$/m);
  assert.match(yaml, /SITE_ORIGIN: "https:\/\/\$\{SITE_DOMAIN:\?/);

  // R3: la variante Traefik usada en el VPS recibe PostgreSQL privado mediante un complemento versionado.
  const traefik = readFileSync(join(root, 'compose.traefik.yaml'), 'utf8').replaceAll('\r\n', '\n');
  const traefikOverlay = readFileSync(join(root, 'compose.traefik.postgres.yaml'), 'utf8').replaceAll('\r\n', '\n');
  const postgresTraefik = bloqueServicio(traefikOverlay, 'postgres');
  assert.match(postgresTraefik, /image: postgres:/);
  assert.match(postgresTraefik, /postgres_data:\/var\/lib\/postgresql/);
  assert.match(postgresTraefik, /POSTGRES_PASSWORD: "\$\{POSTGRES_PASSWORD:\?/);
  assert.match(postgresTraefik, /pg_isready -h 127\.0\.0\.1/);
  assert.doesNotMatch(postgresTraefik, /^\s+ports:/m, 'La base de Traefik no debe publicar puertos');
  assert.match(postgresTraefik, /^\s+- privada$/m);
  assert.doesNotMatch(postgresTraefik, /default/, 'La base de Traefik solo debe estar en la red privada');
  const appTraefik = bloqueServicio(traefikOverlay, 'app');
  assert.match(appTraefik, /DATABASE_URL: "postgresql:\/\/casa_app:\$\{POSTGRES_APP_PASSWORD:\?/);
  assert.match(appTraefik, /depends_on:\s*\n\s+migrar:\s*\n\s+condition: service_completed_successfully/);
  assert.match(appTraefik, /^\s+- default$/m);
  assert.match(appTraefik, /^\s+- privada$/m);
  assert.match(traefikOverlay, /^volumes:\s*\n(?:.|\n)*?^  postgres_data:\s*$/m);
  assert.match(traefikOverlay, /^networks:\s*\n  privada:\s*\n    internal: true\s*$/m);
  assert.match(traefik, /^name: realstate-sv-3d-ensayo$/m);
  assert.match(traefik, /traefik\.http\.routers\.realstate-sv-3d-ensayo\.rule:/);
  assert.doesNotMatch(traefikOverlay, /^\s+(caddy|web|proxy):/m, 'El complemento no debe añadir otro proxy');
  const ejemplo = readFileSync(join(root, '.env.example'), 'utf8');
  assert.match(ejemplo, /^POSTGRES_PASSWORD=\S+/m);
  assert.match(ejemplo, /^POSTGRES_APP_PASSWORD=\S+/m);
  assert.match(ejemplo, /compose\.traefik\.yaml -f compose\.traefik\.postgres\.yaml run --rm migrar/);
});

function comprobarRolesCompose(servicios) {
  const { app, migrar, postgres } = servicios;
  assert.deepEqual(app.environment.DATABASE_URL, 'postgresql://casa_app:ClaveAppFicticia0002@postgres:5432/casa_abierta');
  assert.ok(!Object.values(app.environment).some(valor => valor.includes('ClaveFicticia0001')));
  assert.equal(migrar.environment.DATABASE_URL, 'postgresql://casa:ClaveFicticia0001@postgres:5432/casa_abierta');
  assert.equal(migrar.environment.POSTGRES_APP_PASSWORD, 'ClaveAppFicticia0002');
  assert.deepEqual(migrar.command, ['node', 'tools/migrar.mjs', '--configurar-app']);
  assert.deepEqual(Object.keys(migrar.networks), ['privada']);
  assert.equal(migrar.depends_on.postgres.condition, 'service_healthy');
  assert.equal(app.depends_on.migrar.condition, 'service_completed_successfully');
  assert.equal(postgres.environment.POSTGRES_PASSWORD, 'ClaveFicticia0001');
}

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

  const variables = { SITE_DOMAIN: 'casa.ejemplo.test', POSTGRES_PASSWORD: 'ClaveFicticia0001', POSTGRES_APP_PASSWORD: 'ClaveAppFicticia0002' };
  const base = ejecutar(variables, ['config', '--format', 'json']);
  assert.equal(base.error, undefined);
  assert.equal(base.status, 0, base.stderr);
  const config = JSON.parse(base.stdout);
  assert.deepEqual(Object.keys(config.services.postgres.networks), ['privada']);
  assert.equal(config.networks.privada.internal, true);
  assert.ok(!config.services.postgres.ports || config.services.postgres.ports.length === 0);
  assert.deepEqual(Object.keys(config.services.app.networks).sort(), ['default', 'privada']);
  assert.deepEqual(Object.keys(config.services.web.networks || {}), ['default']);
  comprobarRolesCompose(config.services);
  assert.equal(config.services.postgres.volumes[0].target, '/var/lib/postgresql');
  assert.ok(config.volumes.postgres_data);

  const sinClave = ejecutar({ ...variables, POSTGRES_PASSWORD: '' }, ['config', '--quiet']);
  assert.notEqual(sinClave.status, 0);
  assert.match(sinClave.stderr, /POSTGRES_PASSWORD/);
  const sinClaveApp = ejecutar({ ...variables, POSTGRES_APP_PASSWORD: '' }, ['config', '--quiet']);
  assert.notEqual(sinClaveApp.status, 0);
  assert.match(sinClaveApp.stderr, /POSTGRES_APP_PASSWORD/);
});

test('R3: Compose valida la variante Traefik con PostgreSQL privado, volumen y DATABASE_URL', { skip: docker ? false : pendienteDocker }, () => {
  if (!temporalCompose) {
    temporalCompose = mkdtempSync(join(tmpdir(), 't008-compose-'));
    writeFileSync(join(temporalCompose, 'vacia.env'), '');
  }
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([clave]) => !/^(SITE_DOMAIN|APP_IMAGE|POSTGRES_|CASA_CONFIG|COMPOSE_|DATABASE_URL|TRAEFIK_NETWORK)/.test(clave)));
  const ejecutar = (variables, args) => spawnSync(docker,
    ['compose', '-f', join(root, 'compose.traefik.yaml'), '-f', join(root, 'compose.traefik.postgres.yaml'),
      '--env-file', join(temporalCompose, 'vacia.env'), ...args],
    { cwd: root, env: { ...env, ...variables }, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  const variables = {
    SITE_DOMAIN: 'ensayo.casa.ejemplo.test',
    APP_IMAGE: 'realstate-sv-3d:ensayo-0123456789abcdef0123456789abcdef01234567',
    POSTGRES_PASSWORD: 'ClaveFicticia0001',
    POSTGRES_APP_PASSWORD: 'ClaveAppFicticia0002'
  };
  const base = ejecutar(variables, ['config', '--format', 'json']);
  assert.equal(base.error, undefined);
  assert.equal(base.status, 0, base.stderr);
  const config = JSON.parse(base.stdout);
  assert.equal(config.name, 'realstate-sv-3d-ensayo');
  assert.deepEqual(Object.keys(config.services).sort(), ['app', 'migrar', 'postgres']);
  assert.equal(config.services.postgres.image, 'postgres:18-alpine');
  assert.deepEqual(Object.keys(config.services.postgres.networks), ['privada']);
  assert.equal(config.networks.privada.internal, true);
  assert.ok(!config.services.postgres.ports || config.services.postgres.ports.length === 0);
  assert.equal(config.services.postgres.volumes[0].target, '/var/lib/postgresql');
  assert.ok(config.volumes.postgres_data);
  assert.deepEqual(Object.keys(config.services.app.networks).sort(), ['default', 'privada']);
  assert.equal(config.services.app.environment.SITE_ORIGIN, 'https://ensayo.casa.ejemplo.test');
  assert.equal(config.services.app.environment.TRUST_CADDY, '1');
  comprobarRolesCompose(config.services);
  assert.equal(config.services.migrar.labels['traefik.enable'], 'false');
  assert.equal(config.services.app.labels['traefik.docker.network'], config.networks.default.name);
  assert.equal(config.services.app.environment.APP_IMAGE, undefined);
  assert.match(config.services.app.labels['traefik.http.routers.realstate-sv-3d-ensayo.rule'],
    /Host\(`ensayo\.casa\.ejemplo\.test`\)/);
  const sinClave = ejecutar({ ...variables, POSTGRES_PASSWORD: '' }, ['config', '--quiet']);
  assert.notEqual(sinClave.status, 0);
  assert.match(sinClave.stderr, /POSTGRES_PASSWORD/);
  const sinImagen = ejecutar({ ...variables, APP_IMAGE: '' }, ['config', '--quiet']);
  assert.notEqual(sinImagen.status, 0);
  assert.match(sinImagen.stderr, /APP_IMAGE/);
});

const pendienteEnsayo = 'Pendiente: despliega compose.traefik.yaml y compose.traefik.postgres.yaml en ensayo y repite con T008_ENSAYO=1, SITE_DOMAIN, APP_IMAGE, POSTGRES_PASSWORD y POSTGRES_APP_PASSWORD.';
const ensayo = { skip: process.env.T008_ENSAYO !== '1' ? pendienteEnsayo : (docker ? false : pendienteDocker) };

function comprobarVolumen(volumen, proyecto, clave) {
  assert.equal(volumen.Driver, 'local');
  assert.equal(volumen.Scope, 'local');
  assert.equal(Object.keys(volumen.Options ?? {}).length, 0, 'El volumen de ensayo no puede tener opciones de montaje compartido.');
  assert.equal(volumen.Labels?.['com.docker.compose.project'], proyecto);
  assert.equal(volumen.Labels?.['com.docker.compose.volume'], clave);
}

test('R3 ensayo: HTTPS llega al contenedor recreado y la base privada conserva sus datos', ensayo, async t => {
  const variables = {
    SITE_DOMAIN: process.env.SITE_DOMAIN ?? '',
    APP_IMAGE: process.env.APP_IMAGE ?? '',
    POSTGRES_PASSWORD: process.env.POSTGRES_PASSWORD ?? '',
    POSTGRES_APP_PASSWORD: process.env.POSTGRES_APP_PASSWORD ?? ''
  };
  assert.ok(Object.values(variables).every(Boolean),
    'La comprobación de ensayo necesita SITE_DOMAIN, APP_IMAGE y ambas claves.');
  const env = { ...process.env, ...variables };
  const revisar = resultado => {
    assert.ifError(resultado.error);
    assert.equal(resultado.status, 0, resultado.stderr);
    return resultado.stdout.trim();
  };
  const dockerSalida = (args, timeout = 60_000) => revisar(
    spawnSync(docker, args, { encoding: 'utf8', windowsHide: true, timeout }));
  const compose = (args, timeout = 120_000) => spawnSync(docker,
    ['compose', '-f', join(root, 'compose.traefik.yaml'), '-f', join(root, 'compose.traefik.postgres.yaml'), ...args],
    { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout });
  const config = JSON.parse(revisar(compose(['config', '--format', 'json'])));
  assert.equal(config.name, 'realstate-sv-3d-ensayo');
  assert.equal(config.networks.privada.internal, true);
  assert.ok(!config.services.postgres.ports || config.services.postgres.ports.length === 0);
  const nombreRed = key => config.networks[key]?.name ?? `${config.name}_${key}`;
  const nombreVolumen = config.volumes.postgres_data?.name ?? `${config.name}_postgres_data`;
  const idServicio = servicio => dockerSalida(['ps', '--no-trunc', '-q',
    '--filter', 'label=com.docker.compose.project=' + config.name,
    '--filter', 'label=com.docker.compose.service=' + servicio]);
  const idApp = idServicio('app');
  const idPostgres = idServicio('postgres');
  assert.match(idApp, /^[0-9a-f]{64}$/);
  assert.match(idPostgres, /^[0-9a-f]{64}$/);
  const montajes = id => dockerSalida(['inspect', id, '--format',
    '{{range .Mounts}}{{.Type}} {{.Name}} {{.Destination}}\n{{end}}']).split('\n').filter(Boolean);
  function comprobarMontajes(id, clave, destino) {
    const volumen = config.volumes[clave].name;
    assert.deepEqual(montajes(id), [`volume ${volumen} ${destino}`]);
    comprobarVolumen(JSON.parse(dockerSalida(['volume', 'inspect', volumen]))[0], config.name, clave);
  }
  comprobarMontajes(idApp, 'casa_data', '/app/data');
  comprobarMontajes(idPostgres, 'postgres_data', '/var/lib/postgresql');
  const volumenConOpciones = dockerSalida(['volume', 'create', '--driver', 'local', '--opt', 'type=none',
    '--opt', 'o=bind', '--opt', 'device=' + tmpdir(), 't008-volumen-' + randomBytes(6).toString('hex')]);
  try {
    const [volumen] = JSON.parse(dockerSalida(['volume', 'inspect', volumenConOpciones]));
    assert.throws(() => comprobarVolumen(volumen, config.name, 'postgres_data'), /montaje compartido/);
  } finally {
    dockerSalida(['volume', 'rm', volumenConOpciones]);
  }

  const redTraefik = config.services.app.labels['traefik.docker.network'];
  assert.equal(redTraefik, nombreRed('default'));
  const comprobarTraefik = async id => {
    assert.equal(dockerSalida(['inspect', id, '--format', '{{.Config.Image}}']), variables.APP_IMAGE);
    assert.equal(dockerSalida(['inspect', id, '--format', '{{index .Config.Labels "traefik.docker.network"}}']), redTraefik);
    const origen = `https://${variables.SITE_DOMAIN}`;
    const consultar = ruta => fetch(origen + ruta, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    for (let intento = 1; ; intento++) {
      try {
        const salud = await consultar('/salud');
        assert.equal(salud.status, 200);
        assert.deepEqual(await salud.json(), { estado: 'ok' });
        break;
      } catch (error) {
        if (intento === 8) throw error;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    // Igual que en T-007, una marca en la portada distingue al candidato de otro backend sano.
    const marca = randomBytes(16).toString('hex');
    const foto = '/app/media/muestra/portada.jpg';
    const preparar = "const fs=require('node:fs'); const [foto,marca]=process.argv.slice(1); const tamano=fs.statSync(foto).size; fs.appendFileSync(foto,marca); console.log(tamano);";
    const restaurar = "require('node:fs').truncateSync(process.argv[1],Number(process.argv[2]));";
    const tamano = dockerSalida(['exec', id, 'node', '-e', preparar, foto, marca]);
    try {
      const portada = await consultar(`/media/muestra/portada.jpg?t008=${marca}`);
      assert.equal(portada.status, 200);
      const bytes = Buffer.from(await portada.arrayBuffer());
      assert.equal(bytes.subarray(-marca.length).toString(), marca, 'HTTPS debe llegar al contenedor inspeccionado.');
    } finally {
      dockerSalida(['exec', id, 'node', '-e', restaurar, foto, tamano]);
    }
  };
  await comprobarTraefik(idApp);

  assert.equal(dockerSalida(['inspect', idApp, '--format', '{{.State.Health.Status}}']), 'healthy');
  assert.equal(dockerSalida(['inspect', idPostgres, '--format', '{{.State.Health.Status}}']), 'healthy');
  const enlacesPuerto = JSON.parse(dockerSalida(['inspect', idPostgres, '--format', '{{json .HostConfig.PortBindings}}']) || 'null');
  assert.ok(!enlacesPuerto || Object.keys(enlacesPuerto).length === 0, 'PostgreSQL no debe publicar puertos');
  const puertosRed = JSON.parse(dockerSalida(['inspect', idPostgres, '--format', '{{json .NetworkSettings.Ports}}']) || 'null');
  for (const destinos of Object.values(puertosRed ?? {})) {
    assert.ok(destinos == null || destinos.length === 0, 'PostgreSQL no debe tener destinos de puerto');
  }
  const redesPostgres = Object.keys(JSON.parse(
    dockerSalida(['inspect', idPostgres, '--format', '{{json .NetworkSettings.Networks}}'])));
  const redesApp = Object.keys(JSON.parse(
    dockerSalida(['inspect', idApp, '--format', '{{json .NetworkSettings.Networks}}'])));
  assert.deepEqual(redesPostgres, [nombreRed('privada')]);
  assert.deepEqual(redesApp.sort(), [nombreRed('default'), nombreRed('privada')].sort());
  const [redPrivada] = JSON.parse(dockerSalida(['network', 'inspect', nombreRed('privada')]));
  assert.equal(redPrivada.Internal, true);
  assert.deepEqual(Object.keys(redPrivada.Containers ?? {}).sort(), [idApp, idPostgres].sort());

  const comparacionConexion = spawnSync(docker,
    ['exec', '-i', idApp, 'node', '--input-type=module', '-e', scriptConexion], {
      input: JSON.stringify(config.services.app.environment.DATABASE_URL),
      encoding: 'utf8', windowsHide: true, timeout: 60_000
    });
  assert.ifError(comparacionConexion.error);
  assert.equal(comparacionConexion.status, 0);
  const coincideConexion = JSON.parse(comparacionConexion.stdout.trim()).coincide === true;
  assert.equal(coincideConexion, true, mensajeConexion);
  const sqlPostgres = sql => dockerSalida(['exec', idPostgres, 'sh', '-c',
    'exec psql -XAtq -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"', 'psql', sql]);
  const accesoHistorial = "SELECT has_table_privilege('casa_app', 'public.migraciones', 'SELECT')";
  const accesoTruncate = "SELECT has_table_privilege('casa_app', 'public.citas', 'TRUNCATE')";
  // Ejercita la configuración de permisos con el rol y la clave del ensayo
  // aislado, sin alterar el rol global de la base indicada por TEST_DATABASE_URL.
  const destino = 't008_permisos_' + randomBytes(6).toString('hex');
  sqlPostgres(`CREATE SCHEMA ${destino}`);
  try {
    revisar(compose(['run', '--rm', '--no-deps', '-e', `PGOPTIONS=-c search_path=${destino},public`, 'migrar']));
    assert.equal(sqlPostgres(`SELECT has_schema_privilege('casa_app', '${destino}', 'USAGE')
      AND NOT has_schema_privilege('casa_app', '${destino}', 'CREATE')
      AND has_table_privilege('casa_app', '${destino}.cuentas', 'INSERT')
      AND NOT has_table_privilege('casa_app', '${destino}.migraciones', 'SELECT')`), 't');
    assert.equal(sqlPostgres(`SELECT count(*) FROM ${destino}.migraciones`), String(leerMigraciones().length));
  } finally {
    sqlPostgres(`DROP SCHEMA ${destino} CASCADE`);
  }
  function conPermisosDirectos(trabajo) {
    assert.equal(sqlPostgres(accesoHistorial), 'f');
    assert.equal(sqlPostgres(accesoTruncate), 'f');
    sqlPostgres('GRANT SELECT ON public.migraciones TO casa_app; GRANT TRUNCATE ON public.citas TO casa_app');
    try {
      assert.equal(sqlPostgres(accesoHistorial), 't');
      assert.equal(sqlPostgres(accesoTruncate), 't');
      return trabajo();
    } finally {
      sqlPostgres('REVOKE SELECT ON public.migraciones FROM casa_app; REVOKE TRUNCATE ON public.citas FROM casa_app');
    }
  }
  const migracion = conPermisosDirectos(() => {
    const ejecucion = compose(['run', '--rm', '--no-deps', 'migrar']);
    assert.equal(ejecucion.status, 0, ejecucion.stderr);
    assert.equal(sqlPostgres(accesoHistorial), 'f');
    assert.equal(sqlPostgres(accesoTruncate), 'f');
    return ejecucion;
  });
  assert.equal(migracion.error, undefined);
  assert.equal(migracion.status, 0, migracion.stderr);
  const lineaJson = migracion.stdout.split(/\r?\n/).map(linea => linea.trim())
    .filter(linea => linea.startsWith('{')).at(-1);
  assert.ok(lineaJson, 'La migración debe informar su resultado JSON.');
  const resultado = JSON.parse(lineaJson);
  assert.deepEqual(resultado, { aplicadas: [], versiones: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25] });
  assert.equal(sqlPostgres(accesoHistorial), 'f');
  assert.equal(sqlPostgres(accesoTruncate), 'f');

  sqlPostgres('GRANT SELECT (version) ON public.migraciones TO PUBLIC');
  try {
    conPermisosDirectos(() => {
      const permisosHeredados = compose(['run', '--rm', '--no-deps', 'migrar']);
      assert.ifError(permisosHeredados.error);
      assert.equal(permisosHeredados.status, 1);
      assert.match(permisosHeredados.stderr, /conserva permisos sobre el historial/);
      assert.equal(sqlPostgres(accesoHistorial), 't');
      assert.equal(sqlPostgres(accesoTruncate), 't');
    });
    assert.equal(sqlPostgres(accesoHistorial), 'f');
    assert.equal(sqlPostgres(accesoTruncate), 'f');
  } finally {
    sqlPostgres('REVOKE SELECT (version) ON public.migraciones FROM PUBLIC');
  }

  sqlPostgres('GRANT TRUNCATE ON public.citas TO PUBLIC');
  try {
    const permisosHeredados = compose(['run', '--rm', '--no-deps', 'migrar']);
    assert.ifError(permisosHeredados.error);
    assert.equal(permisosHeredados.status, 1);
    assert.match(permisosHeredados.stderr, /conserva permisos adicionales sobre las tablas de negocio/);
  } finally {
    sqlPostgres('REVOKE TRUNCATE ON public.citas FROM PUBLIC');
  }

  const scriptApp = `import { createPool } from './app/db.mjs';
const db = createPool();
try {
  const { rows: [rol] } = await db.query('SELECT current_user AS nombre, rolsuper FROM pg_roles WHERE rolname = current_user');
  const { rows } = await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name");
  const codigos = [];
  for (const sql of ['CREATE TABLE public.t008_no_autorizada (id int)',
    'ALTER TABLE public.cuentas ADD COLUMN t008_no_autorizada int', 'SELECT version FROM public.migraciones',
    'TRUNCATE public.citas']) {
    try {
      await db.transaction(async q => { await q(sql); throw new Error('La operación no fue rechazada'); });
    } catch (error) { codigos.push(error.code); }
  }
  console.log(JSON.stringify({ rol, tablas: rows.map(fila => fila.table_name), codigos }));
} finally { await db.close(); }`;
  const tablasApp = JSON.parse(dockerSalida(['exec', idApp, 'node', '--input-type=module', '-e', scriptApp]));
  assert.deepEqual(tablasApp, {
    rol: { nombre: 'casa_app', rolsuper: false }, tablas: [...tablasCompletas].sort(), codigos: Array(4).fill('42501')
  });

  const correo = `ensayo-${randomBytes(6).toString('hex')}@ejemplo.test`;
  const ejecutarSqlApp = sql => dockerSalida(['exec', idApp, 'node', '--input-type=module', '-e',
    `import { createPool } from './app/db.mjs';
const db = createPool();
const r = await db.query(${JSON.stringify(sql.text)}, ${JSON.stringify(sql.params)});
console.log(JSON.stringify(r.rows));
await db.close();`]);
  try {
    ejecutarSqlApp({ text: 'INSERT INTO cuentas (correo) VALUES ($1)', params: [correo] });
    revisar(compose(['up', '-d', '--no-deps', '--force-recreate', '--wait', 'postgres']));
    const nuevoPostgres = idServicio('postgres');
    assert.notEqual(nuevoPostgres, idPostgres);
    comprobarMontajes(nuevoPostgres, 'postgres_data', '/var/lib/postgresql');
    const [filaPersistida] = JSON.parse(ejecutarSqlApp({
      text: 'SELECT count(*)::int AS n FROM cuentas WHERE correo = $1', params: [correo]
    }));
    assert.equal(filaPersistida.n, 1, 'La cuenta ficticia debe persistir tras recrear PostgreSQL');
  } finally {
    ejecutarSqlApp({ text: 'DELETE FROM cuentas WHERE correo = $1', params: [correo] });
  }
  revisar(compose(['up', '-d', '--no-deps', '--force-recreate', '--wait', 'app']));
  const appRecreada = idServicio('app');
  assert.match(appRecreada, /^[0-9a-f]{64}$/);
  assert.notEqual(appRecreada, idApp);
  comprobarMontajes(appRecreada, 'casa_data', '/app/data');
  await comprobarTraefik(appRecreada);
  t.diagnostic(`HTTPS /salud y portada identificada antes y después de recrear app ${idApp.slice(0, 12)} a ${appRecreada.slice(0, 12)} por ${redTraefik}`);
  t.diagnostic(`Ensayo ${config.name}: app ${idApp.slice(0, 12)} y PostgreSQL ${idPostgres.slice(0, 12)} sanos · redes app ${redesApp.join(',')} y base ${redesPostgres.join(',')} · sin puertos publicados · volumen ${nombreVolumen} persistente · migración desde imagen ${resultado.versiones.join(',')} · escritura como casa_app y CREATE, ALTER, lectura del historial y TRUNCATE denegados con 42501`);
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

test('las opciones de la URL de ensayo no pueden eludir el esquema desechable', { skip: sinBase ? pendienteBase : false }, async () => {
  const url = new URL(urlBase);
  url.searchParams.set('options', '-c search_path=public');
  await conEsquema(async ({ nombre, db }) => {
    const { rows: [{ esquema }] } = await db.query('SELECT current_schema() AS esquema');
    assert.equal(esquema, nombre);
  }, { url: url.href });
});

test('el historial y el archivo siguiente siguen en el esquema original tras SET LOCAL y SET', { skip: sinBase ? pendienteBase : false }, async t => {
  const directorio = mkdtempSync(join(tmpdir(), 't008-esquemas-'));
  t.after(() => rmSync(directorio, { recursive: true, force: true }));
  copiarMigraciones(directorio);
  const version = siguienteVersion();
  await conEsquema(async a => {
    await conEsquema(async b => {
      await migrar(a.db);
      await migrar(b.db);
      const antes = await historial(qDe(b.db));
      writeFileSync(join(directorio, nombreMigracion(version, 'local')),
        `CREATE TABLE marca_local (id int); SET LOCAL search_path = ${b.nombre};`);
      writeFileSync(join(directorio, nombreMigracion(version + 1, 'sesion')),
        `CREATE TABLE marca_sesion (id int); SET search_path = ${b.nombre};`);
      writeFileSync(join(directorio, nombreMigracion(version + 2, 'siguiente')), 'CREATE TABLE marca_siguiente (id int);');
      const { aplicadas } = await migrar(a.db, { directorio });
      assert.deepEqual(aplicadas, [version, version + 1, version + 2]);
      assert.deepEqual((await historial(qDe(a.db))).slice(-3).map(fila => fila.version), aplicadas);
      assert.deepEqual(await historial(qDe(b.db)), antes);
      const { rows } = await a.admin.query(`SELECT table_schema, table_name FROM information_schema.tables
        WHERE table_schema IN ($1, $2) AND table_name LIKE 'marca_%' ORDER BY table_name`, [a.nombre, b.nombre]);
      assert.deepEqual(rows, ['marca_local', 'marca_sesion', 'marca_siguiente'].map(table_name => ({
        table_schema: a.nombre, table_name
      })));
      assert.deepEqual((await migrar(a.db, { directorio })).aplicadas, []);

      // La función conserva el esquema capturado al aplicar 002 aunque una conexión
      // posterior cambie su search_path a otro esquema con las mismas tablas.
      const { rows: [cuenta] } = await a.admin.query(
        `INSERT INTO ${a.nombre}.cuentas (correo) VALUES ($1) RETURNING id`,
        [`esquema-${randomUUID()}@ejemplo.test`]);
      const { rows: [responsable] } = await a.admin.query(
        `INSERT INTO ${a.nombre}.responsables (cuenta_id, nombre) VALUES ($1, $2) RETURNING id`,
        [cuenta.id, 'Responsable de esquema']);
      const { rows: [casa] } = await a.admin.query(
        `INSERT INTO ${a.nombre}.casas (cuenta_id, titulo) VALUES ($1, $2) RETURNING id`,
        [cuenta.id, 'Casa de esquema']);
      const consultaId = randomUUID();
      await a.db.transaction(async query => {
        await query(`SET LOCAL search_path = ${b.nombre}, public`);
        await query(`INSERT INTO ${a.nombre}.consultas
          (id, solicitud, casa_id, responsable_id, huella, tipo, nombre, correo, movil, consentimiento, aviso)
          VALUES ($1, $2, $3, $4, $5, 'contacto', 'Persona de prueba', 'persona@ejemplo.test',
            '+50370000000', 'Consentimiento de prueba', 'v1')`,
        [consultaId, randomUUID(), casa.id, responsable.id, 'a'.repeat(64)]);
      });
      const { rows: [consulta] } = await a.admin.query(
        `SELECT cuenta_id FROM ${a.nombre}.consultas WHERE id = $1`, [consultaId]);
      assert.equal(consulta.cuenta_id, cuenta.id);
    });
  });
});

test('migración inicial, datos ficticios y reaplicación paralela conservan esquema, historial y datos', { skip: sinBase ? pendienteBase : false }, async () => {
  await conEsquema(async ({ nombre, admin, db }) => {
    const migraciones = leerMigraciones();
    assert.deepEqual(migraciones.map(migracion => migracion.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    const inicial = await migrar(db);
    assert.deepEqual(inicial.aplicadas, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    assert.deepEqual(inicial.previas, []);

    const historiaInicial = await historial(qDe(db));
    assert.equal(historiaInicial.length, 25);
    for (const [indice, fila] of historiaInicial.entries()) {
      assert.equal(fila.version, migraciones[indice].version);
      assert.equal(fila.nombre, migraciones[indice].nombre);
      assert.equal(fila.sha256, migraciones[indice].sha256);
      assert.match(fila.sha256, /^[0-9a-f]{64}$/);
      assert.equal(fila.aplicada_en instanceof Date, true);
    }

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
    for (const tabla of tablasCompletas) assert.ok(esquemaAntes.tablas.some(fila => fila.relname === tabla), tabla);
    assert.ok(esquemaAntes.restricciones.some(fila => fila.nombre === 'cita_sin_solape' && fila.tipo === 'x'));
    for (const nombre of ['consulta_pertenencia_casa', 'consulta_pertenencia_responsable']) {
      assert.ok(esquemaAntes.restricciones.some(fila => fila.nombre === nombre && fila.tipo === 'f'), nombre);
    }
    for (const nombre of ['casa_identidad_cuenta', 'responsable_identidad_cuenta']) {
      assert.ok(esquemaAntes.restricciones.some(fila => fila.nombre === nombre && fila.tipo === 'u'), nombre);
    }
    assert.ok(esquemaAntes.restricciones.some(fila => fila.tipo === 'f'));
    assert.ok(esquemaAntes.restricciones.some(fila => fila.tipo === 'p'));
    assert.ok(esquemaAntes.restricciones.some(fila => fila.tipo === 'u'));
    assert.ok(esquemaAntes.indices.some(fila => fila.indexname === 'casas_por_cuenta'));
    assert.ok(esquemaAntes.columnas.some(fila => fila.table_name === 'citas' && fila.column_name === 'inicio' && fila.udt_name === 'timestamptz'));
    assert.ok(esquemaAntes.columnas.some(fila => fila.table_name === 'consultas' && fila.column_name === 'cuenta_id' && fila.udt_name === 'uuid' && fila.is_nullable === 'NO'));

    const paralelo = await Promise.all(Array.from({ length: 4 }, () => migrar(db)));
    for (const resultado of paralelo) {
      assert.deepEqual(resultado.aplicadas, []);
      assert.deepEqual(resultado.previas, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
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
    assert.deepEqual(conAplicadas[0].aplicadas, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    assert.deepEqual(conAplicadas[0].previas, []);
    for (const resultado of resultados.filter(fila => fila.aplicadas.length === 0)) {
      assert.deepEqual(resultado.aplicadas, []);
      assert.deepEqual(resultado.previas, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    }
    const historia = await historial(qDe(db));
    assert.equal(historia.length, 25);
    assert.deepEqual(historia.map(fila => fila.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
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

      copiarMigraciones(directorio);
      const version = siguienteVersion();
      const fallida = nombreMigracion(version, 'fallida');
      const reparada = nombreMigracion(version, 'reparada');
      writeFileSync(join(directorio, fallida), [
        'CREATE TABLE t008_parcial (id integer PRIMARY KEY);',
        "INSERT INTO cuentas (correo) VALUES ('revertida@ejemplo.test');",
        'SELECT * FROM tabla_inexistente_t008;',
        ''
      ].join('\n'));

      let fallo;
      await assert.rejects(() => migrar(db, { directorio }), error => {
        fallo = error;
        assert.match(error.message, new RegExp(`${fallida} falló y no se aplicó`));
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

      unlinkSync(join(directorio, fallida));
      writeFileSync(join(directorio, reparada), 'CREATE TABLE t008_parcial (id integer PRIMARY KEY);\n');
      const recuperada = await migrar(db, { directorio });
      assert.deepEqual(recuperada.aplicadas, [version]);
      assert.deepEqual(recuperada.previas, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
      const { rows: [reparadaTabla] } = await db.query("SELECT to_regclass('t008_parcial') IS NOT NULL AS existe");
      assert.equal(reparadaTabla.existe, true);
      assert.deepEqual(await fotoDatos(q), datosAntes);
      const historiaFinal = await historial(qDe(db));
      assert.deepEqual(historiaFinal.map(fila => fila.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, version]);
      assert.notEqual(historiaFinal[0].sha256, historiaFinal[1].sha256);
      assert.notEqual(historiaFinal[1].sha256, historiaFinal[2].sha256);

      appendFileSync(join(directorio, '001-inicial.sql'), '\n-- alteración posterior de prueba\n');
      await assert.rejects(() => migrar(db, { directorio }), /cambió después de aplicarse/);
      assert.deepEqual((await historial(qDe(db))).map(fila => fila.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, version]);
    });
  } finally {
    rmSync(directorio, { recursive: true, force: true });
  }
});

test('R1/R1b/R1c: PostgreSQL rechaza control transaccional en DO/EXECUTE, conserva esquema, datos e historial y acepta SQL válido', { skip: sinBase ? pendienteBase : false }, async () => {
  const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't008-r1-'));
  try {
    await conEsquema(async ({ nombre, admin, db }) => {
      await migrar(db);
      const q = qDe(db);
      const cuenta = await insertarCuenta(q, 'r1@ejemplo.test');
      const responsable = await insertarResponsable(q, cuenta.id);
      const casa = await insertarCasa(q, cuenta.id);
      const consulta = await insertarConsulta(q, casa.id, responsable.id);
      await insertarCita(q, consulta, { inicio: '2026-12-24T10:00:00Z', fin: '2026-12-24T11:00:00Z' });

      copiarMigraciones(directorio);
      const version = siguienteVersion();
      const esquemaAntes = await fotoEsquema(admin, nombre);
      const datosAntes = await fotoDatos(q);
      const historiaAntes = await historial(q);

      async function rechazarSeguro(descripcion, contenido, tablasParciales = []) {
        const archivo = nombreMigracion(version, descripcion);
        writeFileSync(join(directorio, archivo), contenido);
        await assert.rejects(() => migrar(db, { directorio }), error => {
          assert.match(error.message, new RegExp(`${archivo} falló y no se aplicó`));
          // La decisión transaccional la toma PostgreSQL dentro de DO/EXECUTE, no un validador JS.
          assert.equal(error.cause?.code, '0A000', `El rechazo de ${descripcion} debe venir de PostgreSQL`);
          return true;
        });
        for (const tabla of tablasParciales) {
          const { rows: [parcial] } = await db.query('SELECT to_regclass($1) AS existente', [tabla]);
          assert.equal(parcial.existente, null, `No debe quedar la tabla parcial ${tabla} (${descripcion})`);
        }
        const { rows: [ficticia] } = await db.query(
          'SELECT count(*)::int AS n FROM cuentas WHERE correo = $1', ['parcial@ejemplo.test']);
        assert.equal(ficticia.n, 0, `No debe quedar la cuenta ficticia (${descripcion})`);
        assert.deepEqual(await fotoEsquema(admin, nombre), esquemaAntes, `Esquema intacto (${descripcion})`);
        assert.deepEqual(await fotoDatos(q), datosAntes, `Datos intactos (${descripcion})`);
        assert.deepEqual(await historial(q), historiaAntes, `Historial intacto (${descripcion})`);
        unlinkSync(join(directorio, archivo));
      }

      // Matriz de control transaccional directo: COMMIT, END y ROLLBACK.
      for (const [etiqueta, sentencia] of [['commit', 'COMMIT;'], ['end', 'END;'], ['rollback', 'ROLLBACK;']]) {
        await rechazarSeguro(`${etiqueta}-directo`, [
          'CREATE TABLE cambio_parcial_t008 (id integer PRIMARY KEY);',
          "INSERT INTO cuentas (correo) VALUES ('parcial@ejemplo.test');",
          sentencia,
          'SELECT * FROM tabla_faltante_t008;',
          ''
        ].join('\n'), ['cambio_parcial_t008']);
      }

      // Comentarios terminados en LF, CR o CRLF no ocultan un COMMIT al motor.
      for (const [etiqueta, terminador] of [['LF', '\n'], ['CR', '\r'], ['CRLF', '\r\n']]) {
        await rechazarSeguro(`commit-oculto-${etiqueta.toLowerCase()}`, [
          'CREATE TABLE cambio_parcial_t008 (id integer PRIMARY KEY);',
          "INSERT INTO cuentas (correo) VALUES ('parcial@ejemplo.test');",
          `-- nota con ${etiqueta}${terminador}COMMIT;`,
          'SELECT * FROM tabla_faltante_t008;',
          ''
        ].join('\n'), ['cambio_parcial_t008']);
      }

      // Un SELECT con palabras begin y atomic no abre un cuerpo BEGIN ATOMIC falso ni oculta un COMMIT.
      await rechazarSeguro('begin-atomic-falso', [
        'CREATE TABLE cambio_parcial_atomic_t008 (id integer PRIMARY KEY);',
        "INSERT INTO cuentas (correo) VALUES ('parcial@ejemplo.test');",
        'SELECT begin, atomic FROM (VALUES (1, 2)) AS palabras(begin, atomic);',
        'COMMIT;',
        'SELECT * FROM tabla_faltante_t008;',
        ''
      ].join('\n'), ['cambio_parcial_atomic_t008']);

      // R1c: función BEGIN ATOMIC válida con SELECT begin + atomic seguida de un END transaccional.
      await rechazarSeguro('atomic-bad', [
        'CREATE FUNCTION atomic_bad() RETURNS integer LANGUAGE SQL BEGIN ATOMIC',
        '  SELECT begin + atomic FROM (VALUES(1,2)) AS t(begin,atomic);',
        'END;',
        'CREATE TABLE parcial_atomic (id integer);',
        'END;',
        'SELECT * FROM tabla_faltante;',
        ''
      ].join('\n'), ['parcial_atomic']);

      // Comentarios (incluido uno terminado en CR), cadenas, bloques de dólar y CASE ... END no son control transaccional.
      const valida = nombreMigracion(version, 'valida');
      writeFileSync(join(directorio, valida), [
        '-- COMMIT; ROLLBACK; END;',
        '/* START TRANSACTION; /* BEGIN; anidado */ SAVEPOINT x; */',
        'CREATE TABLE t008_valida (id integer PRIMARY KEY, texto text NOT NULL);',
        "-- COMMIT; nota terminada en CR\rINSERT INTO t008_valida (id, texto) VALUES (1, 'COMMIT; ROLLBACK; BEGIN; END;');",
        'SELECT begin, atomic FROM (VALUES (1, 2)) AS palabras(begin, atomic);',
        'CREATE FUNCTION t008_suma_valida(a integer, b integer) RETURNS integer LANGUAGE SQL BEGIN ATOMIC SELECT a + b; END;',
        'DO $$',
        'BEGIN',
        "  INSERT INTO t008_valida (id, texto) VALUES (2, 'bloque');",
        'END',
        '$$;',
        "SELECT CASE WHEN 1 = 1 THEN 'ok' ELSE 'END' END AS resultado;",
        '-- R1c: CASE ... END dentro de BEGIN ATOMIC debe aceptarse.',
        'CREATE FUNCTION atomic_case() RETURNS integer LANGUAGE SQL BEGIN ATOMIC',
        '  SELECT CASE WHEN true THEN 1 ELSE 2 END;',
        'END;',
        ''
      ].join('\n'));
      const aplicada = await migrar(db, { directorio });
      assert.deepEqual(aplicada.aplicadas, [version]);
      assert.deepEqual(aplicada.previas, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
      const { rows: filasValidas } = await db.query('SELECT id, texto FROM t008_valida ORDER BY id');
      assert.deepEqual(filasValidas, [{ id: 1, texto: 'COMMIT; ROLLBACK; BEGIN; END;' }, { id: 2, texto: 'bloque' }]);
      const { rows: [resultadoCase] } = await db.query('SELECT atomic_case() AS valor');
      assert.equal(resultadoCase.valor, 1);
      const { rows: [suma] } = await db.query('SELECT t008_suma_valida(2, 3) AS valor');
      assert.equal(suma.valor, 5);
      assert.deepEqual(await fotoDatos(q), datosAntes);
      assert.deepEqual((await historial(q)).map(fila => fila.version), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, version]);
    });
  } finally {
    rmSync(directorio, { recursive: true, force: true });
  }
});

test('R2: la migración 002 aborta con combinaciones incompatibles sin reasignar ni borrar datos', { skip: sinBase ? pendienteBase : false }, async () => {
  const directorio = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't008-r2-'));
  try {
    await conEsquema(async ({ nombre, admin, db }) => {
      copiarMigraciones(directorio, { hastaVersion: 1 });
      const inicial = await migrar(db, { directorio });
      assert.deepEqual(inicial.aplicadas, [1]);
      const q = qDe(db);
      const cuentaA = await insertarCuenta(q, 'cuenta-a@ejemplo.test');
      const cuentaB = await insertarCuenta(q, 'cuenta-b@ejemplo.test');
      const casaA = await insertarCasa(q, cuentaA.id, 'Casa ficticia A');
      const responsableB = await insertarResponsable(q, cuentaB.id, 'Responsable ficticio B');
      const cruzada = await insertarConsulta(q, casaA.id, responsableB.id);

      const esquemaAntes = await fotoEsquema(admin, nombre);
      const datosAntes = await fotoDatos(q);
      const historiaAntes = await historial(q);

      await assert.rejects(() => migrar(db), error => {
        assert.match(error.message, /002-integridad-pertenencia\.sql falló y no se aplicó/);
        assert.match(error.message, /1 consultas con casa y responsable de cuentas distintas/);
        return true;
      });
      assert.deepEqual(await fotoEsquema(admin, nombre), esquemaAntes);
      assert.deepEqual(await fotoDatos(q), datosAntes);
      assert.deepEqual(await historial(q), historiaAntes);
      const { rows: [columna] } = await db.query(
        `SELECT count(*)::int AS n FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = 'consultas' AND column_name = 'cuenta_id'`, [nombre]);
      assert.equal(columna.n, 0);
      const { rows: [fila] } = await db.query(
        'SELECT casa_id, responsable_id FROM consultas WHERE id = $1', [cruzada.id]);
      assert.deepEqual(fila, { casa_id: casaA.id, responsable_id: responsableB.id });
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

test('R2: consultas aceptan solo casa y responsable de la misma cuenta y niegan cambios posteriores de pertenencia', { skip: sinBase ? pendienteBase : false }, async () => {
  await conEsquema(async ({ db }) => {
    await migrar(db);
    const q = qDe(db);
    const cuentaA = await insertarCuenta(q, 'cuenta-a@ejemplo.test');
    const cuentaB = await insertarCuenta(q, 'cuenta-b@ejemplo.test');
    const responsableA = await insertarResponsable(q, cuentaA.id, 'Responsable ficticio A');
    const responsableB = await insertarResponsable(q, cuentaB.id, 'Responsable ficticio B');
    const casaA = await insertarCasa(q, cuentaA.id, 'Casa ficticia A');
    const casaB = await insertarCasa(q, cuentaB.id, 'Casa ficticia B');
    const casaA2 = await insertarCasa(q, cuentaA.id, 'Casa ficticia A2');

    const propiaA = await insertarConsulta(q, casaA.id, responsableA.id);
    const propiaB = await insertarConsulta(q, casaB.id, responsableB.id);
    assert.equal(propiaA.cuenta_id, cuentaA.id);
    assert.equal(propiaB.cuenta_id, cuentaB.id);

    await assert.rejects(() => insertarConsulta(q, casaA.id, responsableB.id),
      error => error.code === '23503' && error.constraint === 'consulta_pertenencia_responsable');
    await assert.rejects(() => insertarConsulta(q, casaB.id, responsableA.id),
      error => error.code === '23503' && error.constraint === 'consulta_pertenencia_responsable');

    await assert.rejects(() => q('UPDATE consultas SET casa_id = $1 WHERE id = $2', [casaB.id, propiaA.id]),
      error => error.code === '23503' && error.constraint === 'consulta_pertenencia_responsable');
    await assert.rejects(() => q('UPDATE consultas SET responsable_id = $1 WHERE id = $2', [responsableB.id, propiaA.id]),
      error => error.code === '23503' && error.constraint === 'consulta_pertenencia_responsable');

    await assert.rejects(() => q('UPDATE casas SET cuenta_id = $1 WHERE id = $2', [cuentaB.id, casaA.id]),
      error => error.code === '23001' && error.constraint === 'consulta_pertenencia_casa');
    await assert.rejects(() => q('UPDATE responsables SET cuenta_id = $1 WHERE id = $2', [cuentaB.id, responsableA.id]),
      error => error.code === '23001' && error.constraint === 'consulta_pertenencia_responsable');

    await assert.rejects(() => q('UPDATE casas SET cuenta_id = $1 WHERE id = $2', [cuentaB.id, casaA2.id]),
      error => error.code === '23001'
        && ['anuncio_casa_cuenta', 'version_casa_cuenta'].includes(error.constraint));

    const { rows: [propias] } = await q(
      'SELECT count(*)::int AS n FROM consultas WHERE cuenta_id = $1', [cuentaA.id]);
    assert.equal(propias.n, 1);
    const { rows: [otras] } = await q(
      'SELECT count(*)::int AS n FROM consultas WHERE cuenta_id = $1', [cuentaB.id]);
    assert.equal(otras.n, 1);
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
    await assert.rejects(() => db.transaction(async consulta => {
      await consulta('INSERT INTO cuentas (correo) VALUES ($1)', ['error-capturado@ejemplo.test']);
      await assert.rejects(() => consulta('SELECT * FROM tabla_inexistente_t008'), error => error.code === '42P01');
      return 'éxito aparente';
    }), /revirtió la transacción sin confirmarla/);
    const { rows: [ausenteCapturada] } = await db.query(
      'SELECT count(*)::int AS n FROM cuentas WHERE correo = $1', ['error-capturado@ejemplo.test']);
    assert.equal(ausenteCapturada.n, 0);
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

test('solo el pool puede cerrar la transacción y una consulta del callback ejecuta una sola sentencia', { skip: sinBase ? pendienteBase : false }, async () => {
  await conEsquema(async ({ db }) => {
    await migrar(db);
    const correo = 'sin-confirmar@ejemplo.test';
    for (const sql of ['COMMIT', ';; /* -- /* anidado */ */ -- comentario\r\n End',
      'ABORT', 'ROLLBACK AND CHAIN', "PREPARE /* comentario */ TRANSACTION 't008'"]) {
      await assert.rejects(() => db.transaction(async q => {
        await insertarCuenta(q, correo);
        await q(sql);
        throw new Error('fallo después del control transaccional');
      }), /grupo de conexiones controla la transacción/);
    }
    await assert.rejects(() => db.transaction(async q => {
      await insertarCuenta(q, correo);
      await q('SELECT 1; COMMIT');
    }), error => error.code === '42601');
    const { rows } = await db.query('SELECT correo FROM cuentas WHERE correo = $1', [correo]);
    assert.deepEqual(rows, []);

    let consultaAnterior;
    await db.transaction(async q => {
      consultaAnterior = q;
      await q('SAVEPOINT t008');
      await assert.rejects(() => q('SELECT 1 / 0'), error => error.code === '22012');
      await q('ROLLBACK /* comentario */ WORK TO SAVEPOINT t008');
      await insertarCuenta(q, correo);
    });
    await assert.rejects(() => consultaAnterior('SELECT 1'), /ya no está activa/);
    assert.deepEqual((await db.query('SELECT correo FROM cuentas')).rows, [{ correo }]);
  });
});

test('el pool no reutiliza una transacción abierta al consultar o liberar una sesión reservada', { skip: sinBase ? pendienteBase : false }, async () => {
  await conEsquema(async ({ nombre, admin, db }) => {
    await migrar(db);
    await assert.rejects(() => db.query('/* sesión pública */ BEGIN'), /grupo de conexiones controla la transacción/);
    await assert.rejects(() => db.query('SELECT 1; BEGIN'), error => error.code === '42601');

    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('INSERT INTO cuentas (correo) VALUES ($1)', ['reservada@ejemplo.test']);
    } finally {
      client.release();
    }
    await db.query('INSERT INTO cuentas (correo) VALUES ($1)', ['confirmada@ejemplo.test']);
    await db.close();
    const { rows } = await admin.query(`SELECT correo FROM ${nombre}.cuentas ORDER BY correo`);
    assert.deepEqual(rows, [{ correo: 'confirmada@ejemplo.test' }]);
  }, { max: 1 });
});

test('el cierre espera las consultas, transacciones y conexiones pedidas antes de cerrar', { skip: sinBase ? pendienteBase : false }, async () => {
  await conEsquema(async ({ nombre, admin, db }) => {
    await migrar(db);
    const reservada = await db.connect();
    const consulta = db.query('INSERT INTO cuentas (correo) VALUES ($1)', ['consulta@ejemplo.test']);
    const transaccion = db.transaction(q => insertarCuenta(q, 'transaccion@ejemplo.test'));
    const ultima = db.connect().then(async client => {
      try { await insertarCuenta(client.query.bind(client), 'reservada@ejemplo.test'); }
      finally { client.release(); }
    });
    const cierre = db.close();
    assert.equal(db.close(), cierre);
    reservada.release();
    await Promise.all([consulta, transaccion, ultima, cierre]);
    await assert.rejects(() => db.query('SELECT 1'), /cerrado/);
    const { rows } = await admin.query(`SELECT correo FROM ${nombre}.cuentas ORDER BY correo`);
    assert.deepEqual(rows.map(fila => fila.correo), ['consulta@ejemplo.test', 'reservada@ejemplo.test', 'transaccion@ejemplo.test']);
  }, { max: 1 });
});

test('una desconexión durante una transacción o una reserva revierte la escritura y el pool se recupera', { skip: sinBase ? pendienteBase : false }, async () => {
  await conEsquema(async ({ admin, db }) => {
    await migrar(db);
    async function interrumpir(consulta, correo) {
      await insertarCuenta(consulta, correo);
      const { rows: [{ pid }] } = await consulta('SELECT pg_backend_pid() AS pid');
      const { rows: [{ terminada }] } = await admin.query('SELECT pg_terminate_backend($1, 5000) AS terminada', [pid]);
      assert.equal(terminada, true);
      // La conexión pierde su sesión mientras la aplicación está entre consultas.
      await new Promise(resolve => setTimeout(resolve, 50));
    }

    const errorConexion = /Connection terminated|terminating connection|not queryable/i;
    await assert.rejects(() => db.transaction(q => interrumpir(q, 'transaccion-perdida@ejemplo.test')), errorConexion);
    const reservada = await db.connect();
    try {
      await reservada.query('BEGIN');
      await interrumpir(reservada.query.bind(reservada), 'reserva-perdida@ejemplo.test');
      await assert.rejects(() => reservada.query('SELECT 1'), errorConexion);
    } finally {
      reservada.release();
    }
    await insertarCuenta(qDe(db), 'recuperada@ejemplo.test');
    assert.deepEqual((await db.query('SELECT correo FROM cuentas')).rows, [{ correo: 'recuperada@ejemplo.test' }]);
  }, { max: 1 });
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

test('R4: la comparación de DATABASE_URL dentro del contenedor no expone contraseñas ni URL completas', () => {
  const claveEsperada = 'ClaveFicticiaSoloPruebaA1';
  const claveReal = 'ClaveFicticiaSoloPruebaB2';
  const urlEsperada = `postgresql://casa:${claveEsperada}@postgres:5432/casa_abierta`;
  const urlReal = `postgresql://casa:${claveReal}@postgres:5432/casa_abierta`;
  const ejecucion = spawnSync(process.execPath, ['--input-type=module', '-e', scriptConexion], {
    input: JSON.stringify(urlEsperada),
    env: { ...process.env, DATABASE_URL: urlReal },
    encoding: 'utf8', windowsHide: true, timeout: 30_000
  });
  assert.equal(ejecucion.error, undefined);
  assert.equal(ejecucion.status, 0);
  assert.equal(ejecucion.stderr, '');
  assert.deepEqual(JSON.parse(ejecucion.stdout), { coincide: false });

  let fallo;
  try {
    assert.equal(JSON.parse(ejecucion.stdout).coincide, true, mensajeConexion);
  } catch (error) {
    fallo = error;
  }
  assert.ok(fallo instanceof Error, 'La comparación debe fallar con direcciones distintas.');
  assert.match(fallo.message, /no coincide/);
  const visible = [ejecucion.stdout, ejecucion.stderr, fallo.message, fallo.stack].join('\n');
  for (const oculto of [claveEsperada, claveReal, urlEsperada, urlReal]) {
    assert.equal(visible.includes(oculto), false, 'Los logs y la aserción deben omitir credenciales y URL completas.');
  }
});
