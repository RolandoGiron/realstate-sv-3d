import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as moneda from '../public/moneda.js';
import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { readSettings } from '../app/config.mjs';
import { createPool } from '../app/db.mjs';
import { migrar } from '../tools/migrar.mjs';
import { CAMPOS_CASA, MENSAJES_CASA, validarCasa } from '../app/propiedades.mjs';
import {
  ETIQUETA_OPERACION, ETIQUETA_UNIDAD, OPERACIONES, analizarImporte,
  formatearImporte, importeDeCentavos, unidadDeOperacion
} from '../public/moneda.js';

// T-016 usa PostgreSQL de ensayo con TEST_DATABASE_URL y un esquema desechable por prueba.
// Todas las cuentas, casas e importes son ficticios; nunca se imprimen cookies ni tokens.
const urlBase = process.env.TEST_DATABASE_URL?.trim();
const sinBase = !urlBase;
const pendiente = 'Falta TEST_DATABASE_URL con un PostgreSQL de ensayo. Pendiente: ejecutar bash tools/casa.sh ensayo pruebas tests/T-016.test.mjs.';
const CLAVE = 'Clave-Ficticia-2026';
const ORIGEN = 'https://casa.ejemplo.test';
const REMITENTE = 'Casa Abierta <no-responder@casa.ejemplo.test>';
const RELOJ = '2026-12-21T12:00:00.000Z';

const VENTA = Object.freeze({
  titulo: 'Casa ficticia en venta',
  descripcion: 'Casa de prueba con patio y dos dormitorios.',
  operacion: 'venta',
  importe: '185000.50'
});

const ALQUILER = Object.freeze({
  titulo: 'Casa ficticia en alquiler',
  descripcion: 'Casa de prueba amueblada.',
  operacion: 'alquiler',
  importe: '1250.75'
});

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
  const dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't016-'));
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
  const nombre = 't016_' + randomBytes(6).toString('hex');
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
      body: JSON.stringify(payload)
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

async function filaVersion(entorno, versionId) {
  const { rows: [fila] } = await entorno.pool.query(`
    SELECT ve.id::text AS "versionId",
           ve.casa_id::text AS "casaId",
           ve.cuenta_id::text AS "cuentaId",
           ve.numero,
           ve.estado,
           ve.titulo,
           ve.descripcion,
           ve.operacion,
           ve.importe_centavos::text AS "importeCentavos",
           ve.unidad,
           ve.moneda,
           ve.revision,
           ve.responsable_id::text AS "responsableId",
           ca.titulo AS "casaTitulo",
           an.alias,
           an.disponible,
           an.version_aprobada_id::text AS "versionAprobadaId",
           an.version_pendiente_id::text AS "versionPendienteId"
    FROM versiones_anuncio ve
    JOIN casas ca ON ca.id = ve.casa_id AND ca.cuenta_id = ve.cuenta_id
    JOIN anuncios an ON an.casa_id = ve.casa_id AND an.cuenta_id = ve.cuenta_id
    WHERE ve.id = $1::uuid`, [versionId]);
  return fila;
}

async function contarCasas(entorno, cuentaId) {
  const { rows: [{ n }] } = await entorno.pool.query(
    'SELECT count(*)::int AS n FROM casas WHERE cuenta_id = $1::uuid', [cuentaId]);
  return n;
}

test('sin sesión el formulario y el alta responden 401 y el importe se convierte por sus dígitos', async () => {
  const { server, request, dir } = crearServidor();
  try {
    const formulario = await request('/publicar');
    assert.equal(formulario.status, 401);
    assert.deepEqual(await formulario.json(), { error: 'Inicia sesión para continuar.' });
    assert.equal(formulario.headers.get('cache-control'), 'no-store');

    const escritura = await request('/api/casas', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGEN },
      body: JSON.stringify(VENTA)
    });
    assert.equal(escritura.status, 401);
    assert.deepEqual(await escritura.json(), { error: 'Inicia sesión para continuar.' });

    for (const ruta of ['/publicar.js', '/moneda.js']) {
      assert.equal((await request(ruta)).status, 200, ruta);
    }

    // El formato compartido convierte el importe con sus dígitos, sin redondeos binarios.
    assert.deepEqual([...OPERACIONES], ['venta', 'alquiler']);
    assert.deepEqual([...CAMPOS_CASA], ['titulo', 'descripcion', 'operacion', 'importe']);
    assert.equal(unidadDeOperacion('venta'), 'total');
    assert.equal(unidadDeOperacion('alquiler'), 'mensual');
    assert.equal(unidadDeOperacion('trueque'), null);
    for (const [entrada, centavos] of [
      ['1250.50', 125050], ['1.05', 105], ['0.1', 10], ['185000', 18500000],
      ['  99.99  ', 9999], ['007.5', 750], ['.5', 50], ['12.', 1200]
    ]) {
      assert.deepEqual(analizarImporte(entrada), { centavos }, String(entrada));
    }
    for (const [entrada, motivo] of [
      ['0', 'cero'], ['0.00', 'cero'], [0, 'formato'], ['-0', 'cero'],
      ['-0.01', 'negativo'], ['-1250', 'negativo'], [-1250.5, 'formato'], [0.07, 'formato'],
      ['1250.555', 'decimales'], ['0.001', 'decimales'], ['1.2345', 'decimales'],
      ['', 'vacio'], ['   ', 'vacio'], [null, 'vacio'], [undefined, 'vacio'],
      ['abc', 'formato'], ['1,250.50', 'formato'], ['1e3', 'formato'], ['$50', 'formato'],
      [true, 'formato'], [{}, 'formato'], ['999999999999', 'rango']
    ]) {
      assert.deepEqual(analizarImporte(entrada), { error: motivo }, String(entrada));
    }
    assert.equal(importeDeCentavos(125050), '1250.50');
    assert.equal(importeDeCentavos(5), '0.05');
    assert.equal(formatearImporte(18500050, 'venta'), '$185,000.50');
    assert.equal(formatearImporte(125075, 'alquiler'), '$1,250.75 al mes');
    assert.equal(formatearImporte(0, 'venta'), '');
    assert.equal(ETIQUETA_UNIDAD[unidadDeOperacion('venta')], 'Importe total de venta');
    assert.equal(ETIQUETA_UNIDAD[unidadDeOperacion('alquiler')], 'Renta mensual');

    // La validación conserva las entradas y asocia un mensaje a cada campo con problema.
    const venta = validarCasa({ ...VENTA, titulo: '  Casa   ficticia  ', operacion: 'VENTA' });
    assert.deepEqual(venta.campos, {});
    assert.deepEqual(venta.valores, {
      titulo: 'Casa ficticia',
      descripcion: VENTA.descripcion,
      operacion: 'venta',
      importe: '185000.50',
      importeCentavos: 18500050,
      unidad: 'total'
    });
    const alquiler = validarCasa(ALQUILER);
    assert.deepEqual(alquiler.campos, {});
    assert.equal(alquiler.valores.importeCentavos, 125075);
    assert.equal(alquiler.valores.unidad, 'mensual');

    const invalido = validarCasa({
      titulo: '', descripcion: 'Descripción válida', operacion: 'trueque', importe: '-1250.555'
    });
    assert.deepEqual(invalido.campos, {
      titulo: MENSAJES_CASA.titulo,
      operacion: MENSAJES_CASA.operacion,
      importe: MENSAJES_CASA.importe
    });
    assert.equal(invalido.valores.titulo, '');
    assert.equal(invalido.valores.descripcion, 'Descripción válida');
    assert.equal(invalido.valores.operacion, 'trueque');
    assert.equal(invalido.valores.importe, '-1250.555');
    assert.equal('importeCentavos' in invalido.valores, false);
    assert.equal('unidad' in invalido.valores, false);

    // La cuenta, el responsable y la unidad no se aceptan del cliente.
    const inyectado = validarCasa({
      ...VENTA,
      cuentaId: '00000000-0000-4000-8000-000000000001',
      propietario: 'otra@example.test',
      responsableId: '00000000-0000-4000-8000-000000000002',
      rol: 'administrador',
      permisos: ['administrar'],
      estado: 'aprobada',
      unidad: 'mensual',
      revision: 99,
      versionId: '00000000-0000-4000-8000-000000000003',
      casaId: '00000000-0000-4000-8000-000000000004',
      alias: 'alias-inyectado'
    });
    assert.deepEqual(inyectado.campos, { propietario: MENSAJES_CASA.propietario });
    assert.deepEqual(Object.keys(inyectado.valores).sort(),
      ['descripcion', 'importe', 'importeCentavos', 'operacion', 'titulo', 'unidad']);
    assert.equal(inyectado.valores.unidad, 'total');

    for (const entrada of [null, 'texto', 42, ['venta'], undefined]) {
      assert.throws(() => validarCasa(entrada), error => error.status === 422);
    }
  } finally {
    server.emit('close');
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guarda venta y alquiler en centavos, deriva su unidad y devuelve 201 con la revisión', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correo = 'anunciante.t016@example.test';
    const cuenta = await crearCuenta(entorno, correo);
    const responsable = await insertarResponsable(entorno, cuenta.id, 'Responsable Ficticio');
    const sesion = await abrirSesion(entorno, correo);

    const formulario = await entorno.request('/publicar', { headers: { cookie: sesion.cookie } });
    assert.equal(formulario.status, 200);
    assert.equal(formulario.headers.get('cache-control'), 'no-store');
    const html = await formulario.text();
    assert.match(html, /<form id="publicar-formulario"/);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(ids.length, new Set(ids).size);
    assert.match(html, /action="\/api\/casas"/);
    assert.match(html, /name="titulo"/);
    assert.match(html, /name="descripcion"/);
    assert.match(html, /name="operacion"/);
    assert.match(html, /name="importe"/);
    assert.match(html, /Importe total de venta/);
    assert.match(html, /Renta mensual/);
    assert.match(html, /id="previa-importe"/);
    assert.equal(html.includes(sesion.token), false, 'La vista no debe incluir el identificador de sesión.');
    assert.match(html, new RegExp('data-csrf="' + sesion.csrf + '"'));

    // Ejecuta el script servido con los identificadores del HTML y la API real de ensayo.
    const elementos = new Map(ids.map(id => [id, { textContent: '' }]));
    const datos = Object.fromEntries(CAMPOS_CASA.map(nombre => [nombre, {
      value: nombre === 'importe' ? '1.999' : ALQUILER[nombre],
      setAttribute() {}, removeAttribute() {}, focus() { enfocado = nombre; }
    }]));
    let enfocado;
    const eventos = {};
    const boton = { disabled: false };
    Object.assign(elementos.get('publicar-formulario'), {
      dataset: { api: '/api/casas', csrf: html.match(/data-csrf="([^"]+)"/)[1] },
      elements: { namedItem: nombre => datos[nombre] },
      querySelector: () => boton,
      addEventListener: (evento, fn) => { eventos[evento] = fn; }
    });
    const fuente = readFileSync(new URL('../public/publicar.js', import.meta.url), 'utf8');
    runInNewContext(fuente.replace(/import\s*\{[^}]+\}\s*from '\/moneda\.js';/, ''), {
      ...moneda,
      document: { getElementById: id => elementos.get(id) },
      FormData: class { entries() { return Object.entries(datos).map(([k, v]) => [k, v.value]); } },
      fetch: (ruta, opciones) => entorno.request(ruta, {
        ...opciones,
        headers: { ...Object.fromEntries(new Headers(opciones.headers)), origin: entorno.settings.origin, cookie: sesion.cookie }
      })
    });
    await eventos.submit({ preventDefault() {} });
    assert.equal(enfocado, 'importe');
    assert.equal(datos.importe.value, '1.999');
    assert.equal(elementos.get('publicar-error-importe').textContent, MENSAJES_CASA.importe);
    datos.importe.value = ALQUILER.importe;
    eventos.input();
    assert.equal(elementos.get('previa-importe').textContent, '$1,250.75 al mes');

    const descripcion = '🏠'.repeat(10000);
    const exceso = await publicar(entorno, sesion, { ...VENTA, descripcion: descripcion + 'a' });
    assert.equal(exceso.status, 422);
    assert.deepEqual((await exceso.json()).campos, { descripcion: MENSAJES_CASA.descripcion });
    const venta = await publicar(entorno, sesion, { ...VENTA, descripcion });
    assert.equal(venta.status, 201);
    const creada = await venta.json();
    assert.deepEqual(Object.keys(creada).sort(), ['casaId', 'revision', 'versionId']);
    assert.equal(creada.revision, 1);
    assert.match(creada.casaId, /^[0-9a-f-]{36}$/);
    assert.match(creada.versionId, /^[0-9a-f-]{36}$/);

    const filaVenta = await filaVersion(entorno, creada.versionId);
    assert.equal(filaVenta.casaId, creada.casaId);
    assert.equal(filaVenta.cuentaId, cuenta.id);
    assert.equal(filaVenta.numero, 1);
    assert.equal(filaVenta.estado, 'borrador');
    assert.equal(filaVenta.titulo, VENTA.titulo);
    assert.equal(filaVenta.casaTitulo, VENTA.titulo);
    assert.equal(filaVenta.descripcion, descripcion);
    assert.equal(filaVenta.operacion, 'venta');
    assert.equal(filaVenta.importeCentavos, '18500050');
    assert.equal(filaVenta.unidad, 'total');
    assert.equal(filaVenta.moneda, 'USD');
    assert.equal(filaVenta.revision, 1);
    assert.equal(filaVenta.responsableId, responsable);
    assert.equal(filaVenta.disponible, false);
    assert.equal(filaVenta.versionAprobadaId, null);
    assert.equal(filaVenta.versionPendienteId, null);
    assert.match(filaVenta.alias, /^casa-[0-9a-f]{32}$/);

    const alquiler = await publicar(entorno, sesion, ALQUILER);
    assert.equal(alquiler.status, 201);
    const creadaAlquiler = await alquiler.json();
    assert.equal(creadaAlquiler.revision, 1);
    const filaAlquiler = await filaVersion(entorno, creadaAlquiler.versionId);
    assert.equal(filaAlquiler.operacion, 'alquiler');
    assert.equal(filaAlquiler.importeCentavos, '125075');
    assert.equal(filaAlquiler.unidad, 'mensual');
    assert.equal(filaAlquiler.moneda, 'USD');
    assert.equal(filaAlquiler.estado, 'borrador');

    // Dos casas distintas de la misma cuenta, cada una con su alias estable.
    assert.notEqual(creada.casaId, creadaAlquiler.casaId);
    assert.notEqual(creada.versionId, creadaAlquiler.versionId);
    assert.notEqual(filaVenta.alias, filaAlquiler.alias);
    assert.equal(await contarCasas(entorno, cuenta.id), 2);

    // El borrador es privado: la lectura pública sigue respondiendo 404.
    const publica = await entorno.request('/api/casas/' + creada.casaId);
    assert.equal(publica.status, 404);
    await publica.text();

    // El importe guardado y el mostrado comparten el mismo formato monetario.
    const mostradoVenta = formatearImporte(Number(filaVenta.importeCentavos), filaVenta.operacion);
    const mostradoAlquiler = formatearImporte(Number(filaAlquiler.importeCentavos), filaAlquiler.operacion);
    assert.equal(mostradoVenta, '$185,000.50');
    assert.equal(mostradoAlquiler, '$1,250.75 al mes');
    assert.equal(importeDeCentavos(Number(filaVenta.importeCentavos)), VENTA.importe);
    assert.equal(importeDeCentavos(Number(filaAlquiler.importeCentavos)), ALQUILER.importe);
    assert.notEqual(mostradoVenta, mostradoAlquiler);

    t.diagnostic('T-016 venta ficticia: guardado 18500050 centavos USD con unidad total; '
      + 'mostrado ' + mostradoVenta + ' (' + ETIQUETA_UNIDAD.total + ').');
    t.diagnostic('T-016 alquiler ficticio: guardado 125075 centavos USD con unidad mensual; '
      + 'mostrado ' + mostradoAlquiler + ' (' + ETIQUETA_UNIDAD.mensual + ').');
  });
});

test('rechaza cero, negativos, decimales excesivos y operación desconocida sin guardar nada', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correo = 'rechazos.t016@example.test';
    const cuenta = await crearCuenta(entorno, correo);
    await insertarResponsable(entorno, cuenta.id);
    const sesion = await abrirSesion(entorno, correo);

    for (const importe of ['0', '0.00', '0.0', 0, '-1', '-1250.50', -1250.5, '1250.555', '0.001']) {
      const respuesta = await publicar(entorno, sesion, { ...VENTA, importe });
      assert.equal(respuesta.status, 422, String(importe));
      const cuerpo = await respuesta.json();
      assert.equal(cuerpo.error, 'Revisa los datos de la casa.');
      assert.deepEqual(cuerpo.campos, { importe: MENSAJES_CASA.importe });
      assert.equal(cuerpo.valores.importe, String(importe));
      assert.equal(cuerpo.valores.titulo, VENTA.titulo);
    }

    const literal = await entorno.request('/api/casas', {
      method: 'POST',
      headers: {
        origin: entorno.settings.origin, 'content-type': 'application/json',
        cookie: sesion.cookie, 'x-csrf-token': sesion.csrf
      },
      body: JSON.stringify({ ...VENTA, importe: 'NUMERO' }).replace('"NUMERO"', '1.0000000000000001')
    });
    assert.equal(literal.status, 422);
    assert.deepEqual((await literal.json()).campos, { importe: MENSAJES_CASA.importe });

    for (const operacion of ['trueque', '', 'alquiler con opción', 'VENTA2', null, 7]) {
      const respuesta = await publicar(entorno, sesion, { ...VENTA, operacion });
      assert.equal(respuesta.status, 422, String(operacion));
      const cuerpo = await respuesta.json();
      assert.deepEqual(cuerpo.campos, { operacion: MENSAJES_CASA.operacion });
      assert.equal(cuerpo.valores.operacion, operacion === null ? '' : String(operacion));
    }

    // Varios campos con problema a la vez conservan cada entrada escrita.
    const varios = await publicar(entorno, sesion, {
      titulo: '   ', descripcion: 'Descripción conservada', operacion: 'trueque', importe: '-1250.555'
    });
    assert.equal(varios.status, 422);
    const cuerpoVarios = await varios.json();
    assert.deepEqual(cuerpoVarios.campos, {
      titulo: MENSAJES_CASA.titulo,
      operacion: MENSAJES_CASA.operacion,
      importe: MENSAJES_CASA.importe
    });
    assert.deepEqual(cuerpoVarios.valores, {
      titulo: '   ',
      descripcion: 'Descripción conservada',
      operacion: 'trueque',
      importe: '-1250.555'
    });

    for (const cuerpo of [null, 'texto', 42, ['venta']]) {
      const respuesta = await publicar(entorno, sesion, cuerpo);
      assert.equal(respuesta.status, 422, JSON.stringify(cuerpo));
      await respuesta.text();
    }

    const sinJson = await entorno.request('/api/casas', {
      method: 'POST',
      headers: { origin: ORIGEN, cookie: sesion.cookie, 'x-csrf-token': sesion.csrf, 'content-type': 'text/plain' },
      body: 'titulo=1'
    });
    assert.equal(sinJson.status, 415);
    await sinJson.text();

    assert.equal(await contarCasas(entorno, cuenta.id), 0, 'Un rechazo no debe crear ninguna casa.');
    const { rows: [{ n: versiones }] } = await entorno.pool.query(
      'SELECT count(*)::int AS n FROM versiones_anuncio WHERE cuenta_id = $1::uuid', [cuenta.id]);
    assert.equal(versiones, 0);

    t.diagnostic('T-016 rechazos: 0, negativos, decimales excesivos y operación desconocida '
      + 'respondieron 422 conservando las entradas; 0 casas y 0 versiones guardadas.');
  });
});

test('rechaza un propietario inyectado, asigna la cuenta de la sesión y protege la escritura', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correoA = 'propietaria.t016@example.test';
    const correoB = 'ajena.t016@example.test';
    const cuentaA = await crearCuenta(entorno, correoA, '198.51.100.31');
    const cuentaB = await crearCuenta(entorno, correoB, '198.51.100.32');
    const responsableA = await insertarResponsable(entorno, cuentaA.id, 'Responsable Ficticio A');
    const responsableB = await insertarResponsable(entorno, cuentaB.id, 'Responsable Ficticio B');
    const sesionA = await abrirSesion(entorno, correoA, { ip: '203.0.113.41' });
    const sesionB = await abrirSesion(entorno, correoB, { ip: '203.0.113.42' });

    const inyectada = await publicar(entorno, sesionA, {
      ...VENTA,
      cuentaId: cuentaB.id,
      propietario: correoB,
      anunciante: correoB,
      responsableId: responsableB,
      rol: 'administrador',
      permisos: ['administrar'],
      estado: 'aprobada',
      unidad: 'mensual',
      moneda: 'EUR',
      revision: 99,
      versionId: '00000000-0000-4000-8000-000000000003',
      casaId: '00000000-0000-4000-8000-000000000004',
      alias: 'alias-inyectado'
    });
    assert.equal(inyectada.status, 422);
    assert.deepEqual((await inyectada.json()).campos, { propietario: MENSAJES_CASA.propietario });
    assert.equal(await contarCasas(entorno, cuentaA.id), 0);
    const { rows: [conteo] } = await entorno.pool.query('SELECT count(*)::int AS total FROM versiones_anuncio');
    assert.equal(conteo.total, 0);
    const valida = await publicar(entorno, sesionA, VENTA);
    assert.equal(valida.status, 201);
    const creada = await valida.json();
    assert.equal(creada.revision, 1);
    const fila = await filaVersion(entorno, creada.versionId);
    assert.equal(fila.cuentaId, cuentaA.id, 'La casa pertenece a la cuenta de la sesión.');
    assert.equal(fila.responsableId, responsableA, 'El responsable sale de la propia cuenta.');
    assert.equal(fila.unidad, 'total', 'La unidad se deriva de la operación.');
    assert.equal(fila.moneda, 'USD');
    assert.equal(fila.estado, 'borrador');
    assert.equal(fila.revision, 1);
    assert.equal(fila.alias === 'alias-inyectado', false);
    assert.match(fila.alias, /^casa-[0-9a-f]{32}$/);
    assert.equal(await contarCasas(entorno, cuentaB.id), 0, 'La cuenta ajena no recibe casas.');
    assert.equal(await contarCasas(entorno, cuentaA.id), 1);

    // Fronteras de acceso de la escritura autenticada.
    const sinCsrf = await entorno.json('/api/casas', 'POST', VENTA, {
      headers: { cookie: sesionA.cookie }
    });
    assert.equal(sinCsrf.status, 403);
    assert.deepEqual(await sinCsrf.json(), { error: 'Falta o no coincide el token CSRF.' });

    const csrfAjeno = await entorno.json('/api/casas', 'POST', VENTA, {
      headers: { cookie: sesionA.cookie, 'x-csrf-token': sesionB.csrf }
    });
    assert.equal(csrfAjeno.status, 403);
    await csrfAjeno.text();

    const origenAjeno = await entorno.request('/api/casas', {
      method: 'POST',
      headers: {
        origin: 'https://otro.example.test', 'content-type': 'application/json',
        cookie: sesionA.cookie, 'x-csrf-token': sesionA.csrf
      },
      body: JSON.stringify(VENTA)
    });
    assert.equal(origenAjeno.status, 403);
    await origenAjeno.text();

    const sinSesion = await entorno.json('/api/casas', 'POST', VENTA, { headers: {} });
    assert.equal(sinSesion.status, 401);
    await sinSesion.text();

    // Una cuenta suspendida o sin permiso de gestionar propiedades no crea casas.
    await entorno.pool.query("UPDATE cuentas SET estado = 'suspendida', suspendida_en = $2 WHERE id = $1::uuid",
      [cuentaA.id, new Date(RELOJ)]);
    const suspendida = await publicar(entorno, sesionA, ALQUILER);
    assert.equal(suspendida.status, 403);
    assert.deepEqual(await suspendida.json(), { error: 'La cuenta no está activa.' });
    const vistaSuspendida = await entorno.request('/publicar', { headers: { cookie: sesionA.cookie } });
    assert.equal(vistaSuspendida.status, 403);
    await vistaSuspendida.text();

    await entorno.pool.query("UPDATE cuentas SET estado = 'activa', suspendida_en = NULL WHERE id = $1::uuid",
      [cuentaA.id]);
    await entorno.pool.query('UPDATE cuentas SET permisos = $2::text[] WHERE id = $1::uuid',
      [cuentaA.id, ['recibir-consultas']]);
    const sinPermiso = await publicar(entorno, sesionA, ALQUILER);
    assert.equal(sinPermiso.status, 403);
    assert.deepEqual(await sinPermiso.json(), { error: 'No tienes permisos para realizar esta acción.' });

    assert.equal(await contarCasas(entorno, cuentaA.id), 1, 'Ninguna escritura rechazada crea casas.');

    t.diagnostic('T-016 aislamiento: el propietario inyectado se rechazó sin insertar; '
      + 'la petición válida quedó en la cuenta de la sesión con unidad total. '
      + 'Sin CSRF, con CSRF ajeno, con origen ajeno, sin sesión, con cuenta suspendida y sin '
      + 'permiso la escritura se rechazó sin crear casas.');
  });
});
