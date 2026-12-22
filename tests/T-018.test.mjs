import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { readSettings } from '../app/config.mjs';
import { createPool } from '../app/db.mjs';
import { migrar } from '../tools/migrar.mjs';
import { MENSAJES_CASA, MENSAJES_BORRADOR } from '../app/propiedades.mjs';

// T-018 usa PostgreSQL de ensayo con TEST_DATABASE_URL y un esquema desechable por prueba.
// Todas las cuentas, casas y datos son ficticios; nunca se imprimen cookies ni tokens.
const urlBase = process.env.TEST_DATABASE_URL?.trim();
const sinBase = !urlBase;
const pendiente = 'Falta TEST_DATABASE_URL con un PostgreSQL de ensayo. Pendiente: ejecutar bash tools/casa.sh ensayo pruebas tests/T-018.test.mjs.';
const CLAVE = 'Clave-Ficticia-2026';
const ORIGEN = 'https://casa.ejemplo.test';
const REMITENTE = 'Casa Abierta <no-responder@casa.ejemplo.test>';
const RELOJ = '2026-12-21T12:00:00.000Z';

const COMPLETA = Object.freeze({
  titulo: 'Casa ficticia para borrador',
  descripcion: 'Casa de prueba con patio y dos dormitorios.',
  operacion: 'venta',
  importe: '185000.50',
  departamento: 'La Libertad',
  municipio: 'La Libertad Centro',
  zona: 'Colonia San Benito, cerca del parque',
  dormitorios: '3',
  banos: '2',
  parqueos: '1',
  areaTerrenoM2: '120.5',
  areaConstruccionM2: '85.75'
});

const CAMPOS_BORRADOR = Object.freeze([
  'casaId', 'versionId', 'revision',
  'titulo', 'descripcion', 'operacion', 'importe',
  'departamento', 'municipio', 'zona',
  'dormitorios', 'banos', 'parqueos',
  'areaTerrenoM2', 'areaConstruccionM2'
]);

function peticion(server) {
  return async function request(url, { method = 'GET', headers = {}, body, ip = '203.0.113.10' } = {}) {
    const req = Readable.from(body !== undefined ? [Buffer.from(body)] : []);
    Object.assign(req, { url, method, headers, socket: { remoteAddress: ip } });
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

function crearServidor({ pool = null } = {}) {
  const dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't018-'));
  const settings = readSettings({ DATA_DIR: dir, SITE_ORIGIN: ORIGEN, MAIL_FROM: REMITENTE });
  const correo = {
    async enviarVerificacion() {},
    async enviarRecuperacion() {}
  };
  const server = createApp(settings, {
    clock: () => new Date(RELOJ),
    cuentasPool: pool,
    correo
  });
  return { dir, settings, server, request: peticion(server) };
}

async function conEntorno(trabajo) {
  const nombre = 't018_' + randomBytes(6).toString('hex');
  const admin = createPool(urlBase);
  const direccion = new URL(urlBase);
  direccion.searchParams.set('options', `-c search_path=${nombre},public`);
  let pool;
  let creado = false;
  let contexto;
  try {
    await admin.query(`CREATE SCHEMA "${nombre}"`);
    creado = true;
    pool = createPool({ connectionString: direccion.href, max: 12 });
    await migrar(pool);
    contexto = crearServidor({ pool });
    const { request, settings } = contexto;
    const json = (ruta, metodo, payload, { ip = '203.0.113.10', headers = {} } = {}) => request(ruta, {
      method: metodo,
      ip,
      headers: { 'content-type': 'application/json', origin: settings.origin, ...headers },
      body: typeof payload === 'string' ? payload : JSON.stringify(payload)
    });
    return await trabajo({
      nombre, admin, pool, settings, request, json,
      registrar: (correo, ip = '198.51.100.10') => json('/api/registro', 'POST', { correo, contrasena: CLAVE }, { ip }),
      ingresar: (correo, opciones = {}) => json('/api/sesiones', 'POST', { correo, contrasena: CLAVE }, opciones)
    });
  } finally {
    if (contexto) {
      contexto.server.emit('close');
      rmSync(contexto.dir, { recursive: true, force: true });
    }
    if (pool) await pool.close().catch(() => {});
    if (creado) await admin.query(`DROP SCHEMA "${nombre}" CASCADE`).catch(() => {});
    await admin.close().catch(() => {});
  }
}

function cabeceraCookie(setCookie) {
  assert.ok(setCookie, 'La respuesta debe incluir Set-Cookie.');
  const par = setCookie.split(';')[0];
  const indice = par.indexOf('=');
  assert.ok(indice > 0);
  return par;
}

function valorCookie(setCookie) {
  const par = cabeceraCookie(setCookie);
  return par.slice(par.indexOf('=') + 1);
}

async function crearCuenta(entorno, correo, ip = '198.51.100.10') {
  const respuesta = await entorno.registrar(correo, ip);
  assert.equal(respuesta.status, 202);
  await respuesta.text();
  const { rows: [cuenta] } = await entorno.pool.query(
    `SELECT id::text AS id, correo, rol, permisos, estado FROM cuentas WHERE correo = $1`,
    [correo.toLowerCase()]
  );
  assert.ok(cuenta, 'La cuenta debe existir tras el registro.');
  return cuenta;
}

async function abrirSesion(entorno, correo, { ip = '203.0.113.20' } = {}) {
  const respuesta = await entorno.ingresar(correo, { ip });
  assert.equal(respuesta.status, 200);
  const setCookie = respuesta.headers.get('set-cookie');
  const cuerpo = await respuesta.json();
  return {
    cookie: cabeceraCookie(setCookie),
    token: valorCookie(setCookie),
    csrf: cuerpo.csrfToken,
    usuario: cuerpo.usuario
  };
}

async function cerrarSesion(entorno, sesion) {
  const respuesta = await entorno.request('/api/sesiones/actual', {
    method: 'DELETE',
    headers: {
      origin: entorno.settings.origin,
      cookie: sesion.cookie,
      'x-csrf-token': sesion.csrf
    }
  });
  assert.equal(respuesta.status, 200);
  await respuesta.text();
}

async function insertarResponsable(entorno, cuentaId, nombre = 'Responsable Ficticio') {
  const { rows: [fila] } = await entorno.pool.query(
    'INSERT INTO responsables (cuenta_id, nombre) VALUES ($1::uuid, $2) RETURNING id::text AS id',
    [cuentaId, nombre]
  );
  return fila.id;
}

function publicar(entorno, sesion, datos, { ip = '203.0.113.50', headers = {} } = {}) {
  return entorno.json('/api/casas', 'POST', datos, {
    ip,
    headers: { cookie: sesion.cookie, 'x-csrf-token': sesion.csrf, ...headers }
  });
}

function leerBorrador(entorno, sesion, casaId, { headers = {} } = {}) {
  const cabeceras = { ...headers };
  if (sesion) cabeceras.cookie = sesion.cookie;
  return entorno.request('/api/casas/' + casaId + '/borrador', { headers: cabeceras });
}

function editarBorrador(entorno, sesion, casaId, datos, { headers = {} } = {}) {
  const cabeceras = { ...headers };
  if (sesion) {
    cabeceras.cookie ??= sesion.cookie;
    cabeceras['x-csrf-token'] ??= sesion.csrf;
  }
  return entorno.json('/api/casas/' + casaId, 'PATCH', datos, { headers: cabeceras });
}

async function filaVersion(entorno, versionId) {
  const { rows: [fila] } = await entorno.pool.query(`
    SELECT ve.id::text AS "versionId",
           ve.casa_id::text AS "casaId",
           ve.estado,
           ve.titulo,
           ve.descripcion,
           ve.operacion,
           ve.importe_centavos::text AS "importeCentavos",
           ve.unidad,
           ve.revision,
           ve.departamento,
           ve.municipio,
           ve.zona,
           ve.dormitorios,
           ve.banos,
           ve.parqueos,
           ve.area_terreno_m2::text AS "areaTerrenoM2",
           ve.area_construccion_m2::text AS "areaConstruccionM2"
    FROM versiones_anuncio ve
    WHERE ve.id = $1::uuid`, [versionId]);
  return fila;
}

async function conteoVersiones(entorno, casaId) {
  const { rows: [{ n }] } = await entorno.pool.query(
    'SELECT count(*)::int AS n FROM versiones_anuncio WHERE casa_id = $1::uuid', [casaId]);
  return n;
}

test('sin sesión la lectura y la escritura del borrador responden 401 sin caché', async () => {
  const { server, request, dir } = crearServidor();
  try {
    const casaId = '00000000-0000-4000-8000-000000000001';
    const versionId = '00000000-0000-4000-8000-000000000002';

    const lectura = await request('/api/casas/' + casaId + '/borrador');
    assert.equal(lectura.status, 401);
    assert.equal(lectura.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await lectura.json(), { error: 'Inicia sesión para continuar.' });

    const escritura = await request('/api/casas/' + casaId, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', origin: ORIGEN },
      body: JSON.stringify({ versionId, revision: 1, titulo: 'Edición sin sesión' })
    });
    assert.equal(escritura.status, 401);
    assert.equal(escritura.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await escritura.json(), { error: 'Inicia sesión para continuar.' });
  } finally {
    server.emit('close');
    rmSync(dir, { recursive: true, force: true });
  }
});

test('recupera el borrador al volver a ingresar y acepta ediciones parciales válidas', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correo = 'borrador.t018@example.test';
    const cuenta = await crearCuenta(entorno, correo);
    await insertarResponsable(entorno, cuenta.id, 'Responsable Ficticio');
    const sesion = await abrirSesion(entorno, correo);

    const creadaRespuesta = await publicar(entorno, sesion, COMPLETA);
    assert.equal(creadaRespuesta.status, 201);
    const creada = await creadaRespuesta.json();
    assert.equal(creada.revision, 1);
    const { casaId, versionId } = creada;

    // La lectura privada devuelve la copia completa del borrador y no se cachea.
    const inicial = await leerBorrador(entorno, sesion, casaId);
    assert.equal(inicial.status, 200);
    assert.equal(inicial.headers.get('cache-control'), 'no-store');
    const datosIniciales = await inicial.json();
    assert.deepEqual(Object.keys(datosIniciales).sort(), [...CAMPOS_BORRADOR].sort());
    assert.deepEqual(datosIniciales, {
      casaId,
      versionId,
      revision: 1,
      titulo: COMPLETA.titulo,
      descripcion: COMPLETA.descripcion,
      operacion: 'venta',
      importe: '185000.50',
      departamento: 'La Libertad',
      municipio: 'La Libertad Centro',
      zona: COMPLETA.zona,
      dormitorios: 3,
      banos: 2,
      parqueos: 1,
      areaTerrenoM2: '120.50',
      areaConstruccionM2: '85.75'
    });

    // El borrador sigue siendo privado: la ficha pública no lo expone.
    const publica = await entorno.request('/api/casas/' + casaId);
    assert.equal(publica.status, 404);
    await publica.text();

    // Edición parcial 1: solo el título; el resto de campos permanece igual.
    const primera = await editarBorrador(entorno, sesion, casaId, {
      versionId, revision: 1, titulo: 'Casa ficticia con título editado'
    });
    assert.equal(primera.status, 200);
    assert.equal(primera.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await primera.json(), { casaId, versionId, revision: 2 });
    const trasPrimera = await (await leerBorrador(entorno, sesion, casaId)).json();
    assert.equal(trasPrimera.revision, 2);
    assert.equal(trasPrimera.titulo, 'Casa ficticia con título editado');
    assert.equal(trasPrimera.descripcion, COMPLETA.descripcion);
    assert.equal(trasPrimera.operacion, 'venta');
    assert.equal(trasPrimera.importe, '185000.50');
    assert.equal(trasPrimera.departamento, 'La Libertad');
    assert.equal(trasPrimera.municipio, 'La Libertad Centro');
    assert.equal(trasPrimera.zona, COMPLETA.zona);
    assert.equal(trasPrimera.dormitorios, 3);
    assert.equal(trasPrimera.banos, 2);
    assert.equal(trasPrimera.parqueos, 1);
    assert.equal(trasPrimera.areaTerrenoM2, '120.50');
    assert.equal(trasPrimera.areaConstruccionM2, '85.75');

    // Edición parcial 2: cero parqueos; el contador avanza de 2 a 3.
    const segunda = await editarBorrador(entorno, sesion, casaId, {
      versionId, revision: 2, parqueos: '0'
    });
    assert.equal(segunda.status, 200);
    assert.equal((await segunda.json()).revision, 3);
    const trasSegunda = await (await leerBorrador(entorno, sesion, casaId)).json();
    assert.equal(trasSegunda.revision, 3);
    assert.equal(trasSegunda.parqueos, 0);
    assert.equal(trasSegunda.dormitorios, 3);
    assert.equal(trasSegunda.titulo, 'Casa ficticia con título editado');

    // Edición parcial 3: solo la zona, conservando departamento y municipio guardados.
    const tercera = await editarBorrador(entorno, sesion, casaId, {
      versionId, revision: 3, zona: 'Colonia Ficticia Norte'
    });
    assert.equal(tercera.status, 200);
    assert.equal((await tercera.json()).revision, 4);
    const trasTercera = await (await leerBorrador(entorno, sesion, casaId)).json();
    assert.equal(trasTercera.revision, 4);
    assert.equal(trasTercera.zona, 'Colonia Ficticia Norte');
    assert.equal(trasTercera.departamento, 'La Libertad');
    assert.equal(trasTercera.municipio, 'La Libertad Centro');

    // Edición parcial 4: vaciar un área la deja pendiente sin tocar la otra.
    const cuarta = await editarBorrador(entorno, sesion, casaId, {
      versionId, revision: 4, areaTerrenoM2: ''
    });
    assert.equal(cuarta.status, 200);
    assert.equal((await cuarta.json()).revision, 5);
    const trasCuarta = await (await leerBorrador(entorno, sesion, casaId)).json();
    assert.equal(trasCuarta.revision, 5);
    assert.equal(trasCuarta.areaTerrenoM2, null);
    assert.equal(trasCuarta.areaConstruccionM2, '85.75');

    // Cierre de sesión y nuevo ingreso desde otra sesión: el progreso se recupera.
    await cerrarSesion(entorno, sesion);
    const cookieCerrada = await leerBorrador(entorno, sesion, casaId);
    assert.equal(cookieCerrada.status, 401);
    await cookieCerrada.text();
    const sesionNueva = await abrirSesion(entorno, correo, { ip: '203.0.113.21' });
    const recuperadoRespuesta = await leerBorrador(entorno, sesionNueva, casaId);
    assert.equal(recuperadoRespuesta.status, 200);
    const recuperado = await recuperadoRespuesta.json();
    assert.equal(recuperado.revision, 5);
    assert.equal(recuperado.versionId, versionId);
    assert.equal(recuperado.titulo, 'Casa ficticia con título editado');
    assert.equal(recuperado.parqueos, 0);
    assert.equal(recuperado.zona, 'Colonia Ficticia Norte');
    assert.equal(recuperado.areaTerrenoM2, null);
    assert.equal(recuperado.areaConstruccionM2, '85.75');

    // Una edición antigua (revisión 4) no pisa la revisión 5: responde 409 con la copia actual.
    const conflictoRespuesta = await editarBorrador(entorno, sesionNueva, casaId, {
      versionId, revision: 4, titulo: 'Intento antiguo que no debe pisar'
    });
    assert.equal(conflictoRespuesta.status, 409);
    assert.equal(conflictoRespuesta.headers.get('cache-control'), 'no-store');
    const conflicto = await conflictoRespuesta.json();
    assert.match(conflicto.error, /Recupera la copia actual sin perder tus cambios pendientes/);
    assert.equal(conflicto.recuperarCopiaActual, true);
    assert.equal(conflicto.conservarEntradasLocales, true);
    assert.deepEqual(conflicto.conflicto, {
      tipo: 'revision',
      esperada: { versionId, revision: 4 },
      actual: { versionId, revision: 5, estado: 'borrador' }
    });
    assert.equal(conflicto.borrador.revision, 5);
    assert.equal(conflicto.borrador.titulo, 'Casa ficticia con título editado');
    assert.equal(conflicto.borrador.zona, 'Colonia Ficticia Norte');
    const filaTrasConflicto = await filaVersion(entorno, versionId);
    assert.equal(filaTrasConflicto.revision, 5);
    assert.equal(filaTrasConflicto.titulo, 'Casa ficticia con título editado');

    // Tras recuperar la copia, la edición continúa desde la revisión vigente.
    const quinta = await editarBorrador(entorno, sesionNueva, casaId, {
      versionId, revision: 5, descripcion: 'Descripción ficticia tras volver a ingresar.'
    });
    assert.equal(quinta.status, 200);
    assert.equal((await quinta.json()).revision, 6);
    const final = await filaVersion(entorno, versionId);
    assert.equal(final.revision, 6);
    assert.equal(final.descripcion, 'Descripción ficticia tras volver a ingresar.');
    assert.equal(final.titulo, 'Casa ficticia con título editado');

    t.diagnostic('T-018 recuperación: revisiones 1 → 2 (título) → 3 (parqueos 0) → 4 (zona) → '
      + '5 (área de terreno pendiente); cierre de sesión y nuevo ingreso leyó revisión 5; '
      + `la edición antigua con revisión 4 recibió 409 con conflicto revision `
      + `esperada ${conflicto.conflicto.esperada.revision} y actual ${conflicto.conflicto.actual.revision}, `
      + `copia actual revisión ${conflicto.borrador.revision}, recuperarCopiaActual ${conflicto.recuperarCopiaActual} `
      + `y conservarEntradasLocales ${conflicto.conservarEntradasLocales}; `
      + `la edición válida posterior avanzó a revisión 6.`);
  });
});

test('simula dos ediciones concurrentes y verifica una sola ganadora', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correo = 'concurrente.t018@example.test';
    const cuenta = await crearCuenta(entorno, correo);
    await insertarResponsable(entorno, cuenta.id);
    const sesion = await abrirSesion(entorno, correo);

    const creadaRespuesta = await publicar(entorno, sesion, COMPLETA);
    assert.equal(creadaRespuesta.status, 201);
    const { casaId, versionId, revision } = await creadaRespuesta.json();
    assert.equal(revision, 1);

    const titulos = ['Edición concurrente A', 'Edición concurrente B'];
    const respuestas = await Promise.all(titulos.map(titulo =>
      editarBorrador(entorno, sesion, casaId, { versionId, revision: 1, titulo })));
    assert.deepEqual(respuestas.map(r => r.status).sort(), [200, 409]);

    const ganadora = respuestas.find(r => r.status === 200);
    const perdedora = respuestas.find(r => r.status === 409);
    const indiceGanador = respuestas.indexOf(ganadora);
    const tituloGanador = titulos[indiceGanador];
    const tituloPerdedor = titulos[1 - indiceGanador];

    const cuerpoGanador = await ganadora.json();
    assert.deepEqual(cuerpoGanador, { casaId, versionId, revision: 2 });
    assert.equal(perdedora.headers.get('cache-control'), 'no-store');
    const cuerpoPerdedor = await perdedora.json();
    assert.match(cuerpoPerdedor.error, /cambió en otra sesión/);
    assert.equal(cuerpoPerdedor.recuperarCopiaActual, true);
    assert.equal(cuerpoPerdedor.conservarEntradasLocales, true);
    assert.deepEqual(cuerpoPerdedor.conflicto, {
      tipo: 'revision',
      esperada: { versionId, revision: 1 },
      actual: { versionId, revision: 2, estado: 'borrador' }
    });
    assert.equal(cuerpoPerdedor.borrador.revision, 2);
    assert.equal(cuerpoPerdedor.borrador.titulo, tituloGanador);
    assert.equal(cuerpoPerdedor.borrador.titulo === tituloPerdedor, false);

    // Una sola versión conserva el título de la ganadora y la revisión 2.
    const fila = await filaVersion(entorno, versionId);
    assert.equal(fila.revision, 2);
    assert.equal(fila.titulo, tituloGanador);
    assert.equal(await conteoVersiones(entorno, casaId), 1);
    const leido = await (await leerBorrador(entorno, sesion, casaId)).json();
    assert.equal(leido.revision, 2);
    assert.equal(leido.titulo, tituloGanador);

    // La edición perdedora puede reintentarse con la revisión nueva sin crear otra versión.
    const reintento = await editarBorrador(entorno, sesion, casaId, {
      versionId, revision: 2, titulo: tituloPerdedor
    });
    assert.equal(reintento.status, 200);
    assert.equal((await reintento.json()).revision, 3);
    assert.equal(await conteoVersiones(entorno, casaId), 1);

    t.diagnostic(`T-018 concurrencia: 2 ediciones simultáneas con versión ${versionId} y revisión 1 `
      + `produjeron 1 ganadora (revisión 1 → 2, título «${tituloGanador}») y 1 conflicto 409 `
      + `con copia actual revisión ${cuerpoPerdedor.borrador.revision} y título «${cuerpoPerdedor.borrador.titulo}»; `
      + `la fila guardó revision 2 con el título ganador, 1 sola versión en la casa; `
      + `el reintento desde la revisión 2 avanzó a revisión 3.`);
  });
});

test('rechaza accesos cruzados, validaciones inválidas y cambios sobre una versión enviada', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correoA = 'propietaria.t018@example.test';
    const correoB = 'ajena.t018@example.test';
    const cuentaA = await crearCuenta(entorno, correoA, '198.51.100.31');
    const cuentaB = await crearCuenta(entorno, correoB, '198.51.100.32');
    await insertarResponsable(entorno, cuentaA.id, 'Responsable Ficticio A');
    await insertarResponsable(entorno, cuentaB.id, 'Responsable Ficticio B');
    const sesionA = await abrirSesion(entorno, correoA, { ip: '203.0.113.41' });
    const sesionB = await abrirSesion(entorno, correoB, { ip: '203.0.113.42' });

    const creadaRespuesta = await publicar(entorno, sesionA, COMPLETA);
    assert.equal(creadaRespuesta.status, 201);
    const { casaId, versionId } = await creadaRespuesta.json();

    // Accesos cruzados: la cuenta ajena recibe 404 en lectura y escritura, sin cambios.
    const lecturaB = await leerBorrador(entorno, sesionB, casaId);
    assert.equal(lecturaB.status, 404);
    assert.deepEqual(await lecturaB.json(), { error: 'Casa no encontrada.' });
    const escrituraB = await editarBorrador(entorno, sesionB, casaId, {
      versionId, revision: 1, titulo: 'Intrusión de otra cuenta'
    });
    assert.equal(escrituraB.status, 404);
    await escrituraB.text();
    const intacta = await filaVersion(entorno, versionId);
    assert.equal(intacta.revision, 1);
    assert.equal(intacta.titulo, COMPLETA.titulo);

    // Protección de la escritura autenticada: origen, sesión y token CSRF.
    let rechazos403 = 0;
    const origenAjeno = await editarBorrador(entorno, sesionA, casaId, {
      versionId, revision: 1, titulo: 'Origen ajeno'
    }, { headers: { origin: 'https://otro.example.test' } });
    assert.equal(origenAjeno.status, 403);
    await origenAjeno.text();
    rechazos403++;
    const sinCsrf = await entorno.json('/api/casas/' + casaId, 'PATCH', {
      versionId, revision: 1, titulo: 'Sin token'
    }, { headers: { cookie: sesionA.cookie } });
    assert.equal(sinCsrf.status, 403);
    assert.deepEqual(await sinCsrf.json(), { error: 'Falta o no coincide el token CSRF.' });
    rechazos403++;
    const csrfAjeno = await editarBorrador(entorno, sesionA, casaId, {
      versionId, revision: 1, titulo: 'Token ajeno'
    }, { headers: { 'x-csrf-token': sesionB.csrf } });
    assert.equal(csrfAjeno.status, 403);
    await csrfAjeno.text();
    rechazos403++;
    assert.equal((await filaVersion(entorno, versionId)).revision, 1);

    // Metadatos de control ausentes o inválidos: 422 y la revisión no avanza.
    let rechazos422 = 0;
    for (const [datos, campo] of [
      [{ revision: 1, titulo: 'Sin versión' }, 'versionId'],
      [{ versionId: 'no-es-uuid', revision: 1, titulo: 'Versión inválida' }, 'versionId'],
      [{ versionId, titulo: 'Sin revisión' }, 'revision'],
      [{ versionId, revision: '1', titulo: 'Revisión de texto' }, 'revision'],
      [{ versionId, revision: 0, titulo: 'Revisión cero' }, 'revision'],
      [{ versionId, revision: 1 }, 'campos']
    ]) {
      const respuesta = await editarBorrador(entorno, sesionA, casaId, datos);
      assert.equal(respuesta.status, 422, JSON.stringify(datos));
      const cuerpo = await respuesta.json();
      assert.equal(cuerpo.error, 'Revisa los datos de la casa.');
      assert.ok(cuerpo.campos[campo], `Debe señalar ${campo}.`);
      if (campo === 'revision') assert.equal(cuerpo.campos.revision, 'Indica la revisión del borrador.');
      rechazos422++;
    }
    const cuerpoNulo = await entorno.json('/api/casas/' + casaId, 'PATCH', 'null', {
      headers: { cookie: sesionA.cookie, 'x-csrf-token': sesionA.csrf }
    });
    assert.equal(cuerpoNulo.status, 422);
    await cuerpoNulo.text();
    rechazos422++;

    // Contenido parcial inválido: conserva las entradas y no modifica la versión.
    for (const [datos, campo, mensaje, valor] of [
      [{ versionId, revision: 1, titulo: '' }, 'titulo', MENSAJES_CASA.titulo, ''],
      [{ versionId, revision: 1, parqueos: '-1' }, 'parqueos', MENSAJES_CASA.parqueos, '-1'],
      [{ versionId, revision: 1, importe: '0' }, 'importe', MENSAJES_CASA.importe, '0'],
      [{ versionId, revision: 1, titulo: COMPLETA.titulo, direccion: 'Calle Ficticia 5, casa 12' }, 'ubicacionPrivada', MENSAJES_CASA.ubicacionPrivada, undefined],
      [{ versionId, revision: 1, titulo: COMPLETA.titulo, propietario: correoB }, 'propietario', MENSAJES_CASA.propietario, undefined],
      [{ versionId, revision: 1, departamento: 'Santa Ana' }, 'municipio', MENSAJES_CASA.municipio, 'La Libertad Centro']
    ]) {
      const respuesta = await editarBorrador(entorno, sesionA, casaId, datos);
      assert.equal(respuesta.status, 422, JSON.stringify(datos));
      const cuerpo = await respuesta.json();
      assert.equal(cuerpo.error, 'Revisa los datos de la casa.');
      assert.deepEqual(cuerpo.campos, { [campo]: mensaje }, JSON.stringify(datos));
      if (valor !== undefined) assert.equal(cuerpo.valores[campo], valor);
      rechazos422++;
    }
    const trasRechazos = await filaVersion(entorno, versionId);
    assert.equal(trasRechazos.revision, 1);
    assert.equal(trasRechazos.titulo, COMPLETA.titulo);
    assert.equal(trasRechazos.parqueos, 1);
    assert.equal(trasRechazos.departamento, 'La Libertad');
    assert.equal(trasRechazos.municipio, 'La Libertad Centro');

    // Versión distinta de la editable: 409 con la copia actual y sin cambios.
    const versionAjena = randomUUID();
    const conflictoVersion = await editarBorrador(entorno, sesionA, casaId, {
      versionId: versionAjena, revision: 1, titulo: 'Versión equivocada'
    });
    assert.equal(conflictoVersion.status, 409);
    const cuerpoVersion = await conflictoVersion.json();
    assert.deepEqual(cuerpoVersion.conflicto, {
      tipo: 'version',
      esperada: { versionId: versionAjena, revision: 1 },
      actual: { versionId, revision: 1, estado: 'borrador' }
    });
    assert.equal(cuerpoVersion.borrador.revision, 1);
    assert.equal(cuerpoVersion.borrador.titulo, COMPLETA.titulo);
    assert.equal(cuerpoVersion.recuperarCopiaActual, true);
    assert.equal(cuerpoVersion.conservarEntradasLocales, true);
    assert.equal((await filaVersion(entorno, versionId)).revision, 1);

    // Versión enviada a revisión: ya no es editable ni se puede leer como borrador.
    await entorno.pool.query(
      "UPDATE versiones_anuncio SET estado = 'pendiente' WHERE id = $1::uuid", [versionId]);
    await entorno.pool.query(
      'UPDATE anuncios SET version_pendiente_id = $1::uuid WHERE casa_id = $2::uuid', [versionId, casaId]);
    let conflictos409 = 1;
    const sobreEnviada = await editarBorrador(entorno, sesionA, casaId, {
      versionId, revision: 1, titulo: 'Cambio sobre versión enviada'
    });
    assert.equal(sobreEnviada.status, 409);
    const cuerpoEnviada = await sobreEnviada.json();
    assert.equal(cuerpoEnviada.error, MENSAJES_BORRADOR.noEditable);
    assert.deepEqual(cuerpoEnviada.conflicto, {
      tipo: 'no-editable',
      esperada: { versionId, revision: 1 },
      actual: { versionId, revision: 1, estado: 'pendiente' }
    });
    assert.equal(cuerpoEnviada.borrador, null);
    assert.equal('recuperarCopiaActual' in cuerpoEnviada, false);
    conflictos409++;
    const lecturaEnviada = await leerBorrador(entorno, sesionA, casaId);
    assert.equal(lecturaEnviada.status, 409);
    assert.equal(lecturaEnviada.headers.get('cache-control'), 'no-store');
    const cuerpoLecturaEnviada = await lecturaEnviada.json();
    assert.equal(cuerpoLecturaEnviada.error, MENSAJES_BORRADOR.noEditable);
    assert.equal(cuerpoLecturaEnviada.conflicto.tipo, 'no-editable');
    assert.equal(cuerpoLecturaEnviada.borrador, null);
    conflictos409++;

    const enviadaIntacta = await filaVersion(entorno, versionId);
    assert.equal(enviadaIntacta.estado, 'pendiente');
    assert.equal(enviadaIntacta.revision, 1);
    assert.equal(enviadaIntacta.titulo, COMPLETA.titulo);
    assert.equal(await conteoVersiones(entorno, casaId), 1);

    t.diagnostic(`T-018 rechazos: 2 accesos cruzados 404 (lectura y escritura ajenas), `
      + `${rechazos403} protecciones 403 (origen, CSRF ausente y CSRF ajeno), `
      + `${rechazos422} validaciones 422 sin avanzar revisión, `
      + `${conflictos409} conflictos 409 (versión distinta, escritura sobre versión pendiente y lectura de versión pendiente); `
      + 'la versión enviada conservó estado pendiente, revisión 1 y título original.');
  });
});

test('edita un borrador legado sin operación ni importe y permite completarlos después', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const correo = 'legado.t018@example.test';
    const cuenta = await crearCuenta(entorno, correo);
    await insertarResponsable(entorno, cuenta.id);
    const sesion = await abrirSesion(entorno, correo);
    const { rows: [{ id: casaId }] } = await entorno.pool.query(
      'INSERT INTO casas (cuenta_id, titulo) VALUES ($1, $2) RETURNING id',
      [cuenta.id, 'Borrador legado']
    );
    const inicial = await leerBorrador(entorno, sesion, casaId);
    assert.equal(inicial.status, 200);
    const { versionId, revision, operacion, importe } = await inicial.json();
    assert.equal(revision, 1);
    assert.equal(operacion, null);
    assert.equal(importe, null);

    const editada = await editarBorrador(entorno, sesion, casaId, {
      versionId, revision, titulo: 'Borrador legado editado'
    });
    assert.equal(editada.status, 200);
    assert.equal((await editada.json()).revision, 2);
    const lectura = await leerBorrador(entorno, sesion, casaId);
    const borrador = await lectura.json();
    assert.equal(borrador.titulo, 'Borrador legado editado');
    assert.equal(borrador.operacion, null);
    assert.equal(borrador.importe, null);

    const incompleta = await editarBorrador(entorno, sesion, casaId, {
      versionId, revision: 2, operacion: 'venta'
    });
    assert.equal(incompleta.status, 422);
    assert.equal((await incompleta.json()).campos.importe, MENSAJES_CASA.importe);
    const completa = await editarBorrador(entorno, sesion, casaId, {
      versionId, revision: 2, operacion: 'venta', importe: '100.50'
    });
    assert.equal(completa.status, 200);
    assert.equal((await completa.json()).revision, 3);
    const final = await leerBorrador(entorno, sesion, casaId);
    assert.equal((await final.json()).importe, '100.50');
  });
});
