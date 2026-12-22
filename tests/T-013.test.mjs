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
import { usuarioDeSesion } from '../app/sesiones.mjs';
import { PERMISOS_INICIALES_ANUNCIANTE } from '../app/cuentas.mjs';
import {
  ACCIONES_CASA,
  autorizarAdministrador,
  autorizarCasa,
  exigirCuentaActiva
} from '../app/permisos.mjs';

// T-013 usa PostgreSQL de ensayo con TEST_DATABASE_URL y un esquema desechable por prueba.
// Todas las cuentas, casas, correos y valores son ficticios; nunca se imprimen cookies ni tokens.
const urlBase = process.env.TEST_DATABASE_URL?.trim();
const sinBase = !urlBase;
const pendiente = 'Falta TEST_DATABASE_URL con un PostgreSQL de ensayo. Pendiente: ejecutar bash tools/casa.sh ensayo pruebas tests/T-013.test.mjs.';
const CLAVE = 'Clave-Ficticia-2026';
const ORIGEN = 'https://casa.ejemplo.test';
const REMITENTE = 'Casa Abierta <no-responder@casa.ejemplo.test>';
const RELOJ_INICIAL = '2026-12-17T12:00:00.000Z';
const CASA_INEXISTENTE = '00000000-0000-4000-8000-000000000999';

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

async function conEntorno(trabajo) {
  const nombre = 't013_' + randomBytes(6).toString('hex');
  const admin = createPool(urlBase);
  const direccion = new URL(urlBase);
  direccion.searchParams.set('options', `-c search_path=${nombre},public`);
  let pool;
  let dir;
  let server;
  let creado = false;
  try {
    await admin.query(`CREATE SCHEMA "${nombre}"`);
    creado = true;
    pool = createPool({ connectionString: direccion.href, max: 12 });
    await migrar(pool);
    dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't013-'));
    const settings = readSettings({ DATA_DIR: dir, SITE_ORIGIN: ORIGEN, MAIL_FROM: REMITENTE });
    let ahora = new Date(RELOJ_INICIAL);
    const reloj = {
      ahora: () => new Date(ahora.getTime()),
      avanzar: ms => { ahora = new Date(ahora.getTime() + ms); }
    };
    server = createApp(settings, {
      clock: reloj.ahora,
      cuentasPool: pool,
      transporteCorreo: async () => {}
    });
    const request = peticion(server);
    const postJson = (ruta, payload, { ip = '203.0.113.10', headers = {} } = {}) => request(ruta, {
      method: 'POST',
      ip,
      headers: { 'content-type': 'application/json', origin: settings.origin, ...headers },
      body: JSON.stringify(payload)
    });
    const login = (correo, contrasena, { ip = '203.0.113.10', headers = {} } = {}) => postJson(
      '/api/sesiones', { correo, contrasena }, { ip, headers });
    return await trabajo({
      nombre, url: direccion.href, admin, pool, settings, request, reloj,
      postJson, login,
      enviar: (ruta, payload, opciones = {}) => postJson(ruta, payload, opciones)
    });
  } finally {
    if (server) server.emit('close');
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (pool) await pool.close().catch(() => {});
    if (creado) await admin.query(`DROP SCHEMA "${nombre}" CASCADE`).catch(() => {});
    await admin.close().catch(() => {});
  }
}

async function rechazo(promesa, status, patron = null) {
  await assert.rejects(promesa, error => {
    assert.equal(error.status, status, error.message);
    if (patron) assert.match(error.message, patron);
    return true;
  });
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

async function registrar(entorno, correo, extra = {}, ip = '198.51.100.10') {
  const respuesta = await entorno.enviar('/api/registro', { correo, contrasena: CLAVE, ...extra }, { ip });
  assert.equal(respuesta.status, 202);
  await respuesta.text();
  const { rows: [cuenta] } = await entorno.pool.query(
    `SELECT id::text AS id, correo, rol, permisos, estado, suspendida_en
     FROM cuentas WHERE correo = $1`, [correo.toLowerCase()]);
  assert.ok(cuenta, 'La cuenta debe existir tras el registro.');
  return cuenta;
}

async function marcarVerificada(entorno, cuentaId, verificado = true) {
  await entorno.pool.query(
    `UPDATE cuentas
     SET correo_verificado_en = CASE WHEN $2::boolean THEN $3::timestamptz ELSE NULL END
     WHERE id = $1`,
    [cuentaId, verificado, RELOJ_INICIAL]
  );
}

async function suspender(entorno, cuentaId) {
  await entorno.pool.query(
    `UPDATE cuentas SET estado = 'suspendida', suspendida_en = $2 WHERE id = $1`,
    [cuentaId, RELOJ_INICIAL]
  );
}

async function reactivar(entorno, cuentaId) {
  await entorno.pool.query(
    `UPDATE cuentas SET estado = 'activa', suspendida_en = NULL WHERE id = $1`,
    [cuentaId]
  );
}

async function promoverAdministrador(entorno, cuentaId) {
  await entorno.pool.query("UPDATE cuentas SET rol = 'administrador' WHERE id = $1", [cuentaId]);
}

async function insertarCasa(entorno, cuentaId, titulo) {
  const { rows: [casa] } = await entorno.pool.query(
    'INSERT INTO casas (cuenta_id, titulo) VALUES ($1, $2) RETURNING id::text AS id',
    [cuentaId, titulo]
  );
  return casa.id;
}

async function ingresar(entorno, correo, { ip = '203.0.113.20' } = {}) {
  const respuesta = await entorno.login(correo, CLAVE, { ip });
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

async function usuarioVigente(entorno, cookie) {
  return usuarioDeSesion({
    headers: { cookie },
    contextoSesiones: { pool: entorno.pool, ahora: entorno.reloj.ahora }
  });
}

test('sin sesión, autorizarCasa y autorizarAdministrador responden 401 antes de consultar la base', async () => {
  const casa = CASA_INEXISTENTE;
  for (const usuario of [null, undefined, {}, { cuentaId: 'no-es-uuid' }]) {
    await rechazo(autorizarCasa(usuario, casa, 'leer'), 401, /Inicia sesión/);
    await rechazo(autorizarAdministrador(usuario), 401, /Inicia sesión/);
    await rechazo(exigirCuentaActiva(usuario), 401, /Inicia sesión/);
  }
  assert.deepEqual(Object.keys(ACCIONES_CASA), ['leer', 'editar', 'medios', 'publicar', 'consultas', 'citas']);
});

test('matriz de aislamiento entre dos anunciantes y un administrador', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const { pool } = entorno;
    const cuentaA = await registrar(entorno, 'anunciante.a@example.test', {}, '198.51.100.11');
    const cuentaB = await registrar(entorno, 'anunciante.b@example.test', {}, '198.51.100.12');
    const cuentaAdmin = await registrar(entorno, 'admin.ficticio@example.test', {}, '198.51.100.13');
    for (const cuenta of [cuentaA, cuentaB, cuentaAdmin]) {
      await marcarVerificada(entorno, cuenta.id);
    }
    await promoverAdministrador(entorno, cuentaAdmin.id);

    const casaA1 = await insertarCasa(entorno, cuentaA.id, 'Casa Ficticia A1');
    const casaA2 = await insertarCasa(entorno, cuentaA.id, 'Casa Ficticia A2');
    const casaB1 = await insertarCasa(entorno, cuentaB.id, 'Casa Ficticia B1');

    const sesionA = await ingresar(entorno, cuentaA.correo, { ip: '203.0.113.21' });
    const sesionB = await ingresar(entorno, cuentaB.correo, { ip: '203.0.113.22' });
    const sesionAdmin = await ingresar(entorno, cuentaAdmin.correo, { ip: '203.0.113.23' });
    const usuarioA = await usuarioVigente(entorno, sesionA.cookie);
    const usuarioB = await usuarioVigente(entorno, sesionB.cookie);
    const usuarioAdmin = await usuarioVigente(entorno, sesionAdmin.cookie);
    assert.deepEqual(usuarioA, { cuentaId: cuentaA.id, rol: 'anunciante', correoVerificado: true });
    assert.deepEqual(usuarioB, { cuentaId: cuentaB.id, rol: 'anunciante', correoVerificado: true });
    assert.equal(usuarioAdmin.rol, 'administrador');

    const opciones = { db: pool };
    const permitida = async (usuario, casaId, accion) => {
      const recurso = await autorizarCasa(usuario, casaId, accion, opciones);
      assert.equal(recurso.casaId, casaId);
      assert.equal(recurso.cuentaId, usuario.cuentaId);
      assert.equal(recurso.accion, accion);
      assert.ok(recurso.versionId, 'El recurso autorizado debe incluir la versión vigente.');
      return recurso;
    };

    const recursoA = await permitida(usuarioA, casaA1, 'leer');
    assert.equal(recursoA.titulo, 'Casa Ficticia A1');
    assert.match(recursoA.alias, /^casa-[0-9a-f]{32}$/);
    assert.equal(recursoA.version.estado, 'borrador');
    assert.equal(recursoA.rol, 'anunciante');
    assert.deepEqual(recursoA.permisos, [...PERMISOS_INICIALES_ANUNCIANTE]);
    await permitida(usuarioA, casaA1, 'editar');
    await permitida(usuarioA, casaA1, 'publicar');
    await permitida(usuarioA, casaA2, 'leer');
    await permitida(usuarioB, casaB1, 'leer');
    await permitida(usuarioB, casaB1, 'editar');
    await permitida(usuarioB, casaB1, 'publicar');

    const matriz = [];
    const anotar = (perfil, accion, casa, status) => matriz.push(`${perfil}/${accion}/${casa}=${status}`);
    for (const [perfil, usuario, casaId, accion] of [
      ['anunciante A', usuarioA, casaB1, 'leer'],
      ['anunciante A', usuarioA, casaB1, 'editar'],
      ['anunciante A', usuarioA, casaB1, 'publicar'],
      ['anunciante A', usuarioA, casaB1, 'medios'],
      ['anunciante B', usuarioB, casaA1, 'leer'],
      ['anunciante B', usuarioB, casaA1, 'editar'],
      ['administrador', usuarioAdmin, casaB1, 'leer'],
      ['administrador', usuarioAdmin, casaB1, 'editar'],
      ['anunciante A', usuarioA, CASA_INEXISTENTE, 'leer'],
      ['anunciante A', usuarioA, 'id-invalido', 'editar']
    ]) {
      await rechazo(autorizarCasa(usuario, casaId, accion, opciones), 404, /Casa no encontrada/);
      anotar(perfil, accion, casaId.slice(0, 8), 404);
    }
    anotar('anunciante A', 'leer', 'propia A1', 200);
    anotar('anunciante A', 'editar', 'propia A1', 200);
    anotar('anunciante A', 'publicar', 'propia A1', 200);
    anotar('anunciante B', 'leer', 'propia B1', 200);
    anotar('administrador', 'admin', 'panel', 200);

    await rechazo(autorizarCasa(usuarioA, casaA1, 'accion-desconocida', opciones), 400, /Acción de casa no válida/);
    const administrador = await autorizarAdministrador(usuarioAdmin, opciones);
    assert.equal(administrador.rol, 'administrador');
    await rechazo(autorizarAdministrador(usuarioA, opciones), 403, /administración/);
    // El rol que afirme el objeto de usuario no sustituye al valor vigente en PostgreSQL.
    await rechazo(
      autorizarAdministrador({ ...usuarioA, rol: 'administrador' }, opciones),
      403,
      /administración/
    );

    // Retirar un permiso en PostgreSQL se refleja de inmediato en la siguiente autorización.
    await pool.query(
      `UPDATE cuentas SET permisos = ARRAY['gestionar-propiedades']::text[] WHERE id = $1`,
      [cuentaA.id]
    );
    await rechazo(autorizarCasa(usuarioA, casaA1, 'publicar', opciones), 403, /permisos/);
    await rechazo(autorizarCasa(usuarioA, casaA1, 'citas', opciones), 403, /permisos/);
    await permitida(usuarioA, casaA1, 'leer');
    anotar('anunciante A', 'publicar', 'sin permiso', 403);
    anotar('anunciante A', 'citas', 'sin permiso', 403);
    await pool.query(
      'UPDATE cuentas SET permisos = $2::text[] WHERE id = $1',
      [cuentaA.id, [...PERMISOS_INICIALES_ANUNCIANTE]]
    );

    // La firma documentada de tres argumentos usa DATABASE_URL y devuelve el mismo recurso.
    const anterior = process.env.DATABASE_URL;
    process.env.DATABASE_URL = entorno.url;
    try {
      const recurso = await autorizarCasa(usuarioA, casaA1, 'leer');
      assert.equal(recurso.casaId, casaA1);
      assert.equal(recurso.cuentaId, cuentaA.id);
    } finally {
      if (anterior === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = anterior;
    }

    t.diagnostic('Matriz T-013: ' + matriz.join('; '));
  });
});

test('la publicación exige correo verificado comprobado en PostgreSQL', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const cuenta = await registrar(entorno, 'sin.verificar@example.test', {}, '198.51.100.21');
    const casaId = await insertarCasa(entorno, cuenta.id, 'Casa sin verificar');
    const sesion = await ingresar(entorno, cuenta.correo, { ip: '203.0.113.31' });
    const usuario = await usuarioVigente(entorno, sesion.cookie);
    assert.equal(usuario.correoVerificado, false);
    const opciones = { db: entorno.pool };

    await rechazo(autorizarCasa(usuario, casaId, 'publicar', opciones), 403, /Verifica tu correo/);
    await rechazo(autorizarCasa(usuario, casaId, 'enviar', opciones), 403, /Verifica tu correo/);
    await rechazo(
      autorizarCasa({ ...usuario, correoVerificado: true }, casaId, 'publicar', opciones),
      403,
      /Verifica tu correo/
    );
    // Leer y editar no requieren verificación.
    await autorizarCasa(usuario, casaId, 'leer', opciones);
    await autorizarCasa(usuario, casaId, 'editar', opciones);

    await marcarVerificada(entorno, cuenta.id);
    const verificado = await usuarioVigente(entorno, sesion.cookie);
    assert.equal(verificado.correoVerificado, true);
    const recurso = await autorizarCasa(verificado, casaId, 'publicar', opciones);
    assert.equal(recurso.casaId, casaId);
    assert.equal(recurso.correoVerificado, true);
    await autorizarCasa(verificado, casaId, 'enviar', opciones);
    await rechazo(
      autorizarCasa({ ...verificado, correoVerificado: false }, casaId, 'publicar', opciones),
      403,
      /Verifica tu correo/
    );
  });
});

test('ignora rol, permisos y casa inyectados por el cliente y reserva la administración', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const correo = 'intento.escalar@example.test';
    const respuesta = await entorno.enviar('/api/registro', {
      correo,
      contrasena: CLAVE,
      rol: 'administrador',
      permisos: ['administrar', 'publicar'],
      perfil: 'inmobiliaria',
      casaId: CASA_INEXISTENTE,
      cuentaId: CASA_INEXISTENTE,
      propietario: true
    }, { ip: '198.51.100.31' });
    assert.equal(respuesta.status, 202);
    const cuerpoRegistro = await respuesta.json();
    assert.deepEqual(Object.keys(cuerpoRegistro), ['mensaje']);
    const cuenta = await registrar(entorno, 'otra.cuenta@example.test', {}, '198.51.100.32');
    await marcarVerificada(entorno, cuenta.id);
    const casaAjena = await insertarCasa(entorno, cuenta.id, 'Casa de la otra cuenta');

    const { rows: [creada] } = await entorno.pool.query(
      `SELECT id::text AS id, rol, permisos, estado FROM cuentas WHERE correo = $1`, [correo]);
    assert.equal(creada.rol, 'anunciante');
    assert.deepEqual(creada.permisos, [...PERMISOS_INICIALES_ANUNCIANTE]);
    assert.equal(creada.estado, 'activa');
    assert.equal((await entorno.pool.query(
      'SELECT count(*)::int AS n FROM casas WHERE cuenta_id = $1', [creada.id]
    )).rows[0].n, 0);

    const ingreso = await entorno.enviar('/api/sesiones', {
      correo, contrasena: CLAVE, rol: 'administrador', permisos: ['administrar'], casaId: CASA_INEXISTENTE
    }, { ip: '203.0.113.41' });
    assert.equal(ingreso.status, 200);
    const cuerpoIngreso = await ingreso.json();
    assert.equal(cuerpoIngreso.usuario.rol, 'anunciante');
    assert.equal(cuerpoIngreso.usuario.cuentaId, creada.id);
    const cookie = cabeceraCookie(ingreso.headers.get('set-cookie'));

    const panelAdmin = await entorno.request('/admin', { headers: { cookie } });
    assert.equal(panelAdmin.status, 403);
    assert.deepEqual(await panelAdmin.json(), { error: 'No tienes acceso a la administración.' });

    await rechazo(
      autorizarAdministrador({ cuentaId: creada.id, rol: 'administrador', correoVerificado: true },
        { db: entorno.pool }),
      403,
      /administración/
    );
    await rechazo(
      autorizarCasa(
        { cuentaId: creada.id, rol: 'administrador', correoVerificado: true },
        casaAjena,
        'editar',
        { db: entorno.pool }
      ),
      404,
      /Casa no encontrada/
    );
  });
});

test('restringe /admin y las operaciones administrativas al rol administrativo', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const anunciante = await registrar(entorno, 'panel.anunciante@example.test', {}, '198.51.100.41');
    const administrador = await registrar(entorno, 'panel.admin@example.test', {}, '198.51.100.42');
    await marcarVerificada(entorno, anunciante.id);
    await marcarVerificada(entorno, administrador.id);
    await promoverAdministrador(entorno, administrador.id);
    const sesionAnunciante = await ingresar(entorno, anunciante.correo, { ip: '203.0.113.51' });
    const sesionAdmin = await ingresar(entorno, administrador.correo, { ip: '203.0.113.52' });

    const sinSesion = await entorno.request('/admin');
    assert.equal(sinSesion.status, 401);
    assert.deepEqual(await sinSesion.json(), { error: 'Inicia sesión para continuar.' });
    assert.equal(sinSesion.headers.get('cache-control'), 'no-store');

    const prohibido = await entorno.request('/admin', { headers: { cookie: sesionAnunciante.cookie } });
    assert.equal(prohibido.status, 403);
    assert.deepEqual(await prohibido.json(), { error: 'No tienes acceso a la administración.' });
    assert.equal(prohibido.headers.get('cache-control'), 'no-store');

    const permitido = await entorno.request('/admin', { headers: { cookie: sesionAdmin.cookie } });
    assert.equal(permitido.status, 200);
    assert.match(permitido.headers.get('content-type'), /^text\/html; charset=utf-8/);
    assert.equal(permitido.headers.get('cache-control'), 'no-store');
    const html = await permitido.text();
    assert.match(html, /Panel administrativo/);
    assert.match(html, /Sesión administrativa activa para el rol administrador/);
    assert.equal(html.includes(sesionAdmin.token), false);
    assert.equal(html.includes(sesionAdmin.csrf), false);
    const head = await entorno.request('/admin', { method: 'HEAD', headers: { cookie: sesionAdmin.cookie } });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');

    const operacion = '/api/admin/revisiones/prueba';
    const operacionSinSesion = await entorno.request(operacion, {
      method: 'POST', headers: { origin: entorno.settings.origin }
    });
    assert.equal(operacionSinSesion.status, 401);
    const operacionAnunciante = await entorno.request(operacion, {
      method: 'POST',
      headers: { origin: entorno.settings.origin, cookie: sesionAnunciante.cookie }
    });
    assert.equal(operacionAnunciante.status, 403);
    assert.deepEqual(await operacionAnunciante.json(), { error: 'No tienes acceso a la administración.' });
    const sinCsrf = await entorno.request(operacion, {
      method: 'POST',
      headers: { origin: entorno.settings.origin, cookie: sesionAdmin.cookie }
    });
    assert.equal(sinCsrf.status, 403);
    assert.match((await sinCsrf.json()).error, /CSRF/);
    const origenAjeno = await entorno.request(operacion, {
      method: 'POST',
      headers: {
        origin: 'https://otro.example.test',
        cookie: sesionAdmin.cookie,
        'x-csrf-token': sesionAdmin.csrf
      }
    });
    assert.equal(origenAjeno.status, 403);
    assert.match((await origenAjeno.json()).error, /panel administrativo/);
    const operacionValida = await entorno.request(operacion, {
      method: 'POST',
      headers: {
        origin: entorno.settings.origin,
        cookie: sesionAdmin.cookie,
        'x-csrf-token': sesionAdmin.csrf
      }
    });
    assert.equal(operacionValida.status, 404);
    assert.deepEqual(await operacionValida.json(), { error: 'Página no encontrada.' });

    t.diagnostic('Admin T-013: sin sesion=401; anunciante=403; administrador=200 HEAD=200; operacion sin sesion=401 anunciante=403 sin CSRF=403 origen ajeno=403 admin valido=404.');
  });
});

test('una cuenta suspendida pierde permisos y no puede iniciar sesión', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const anunciante = await registrar(entorno, 'suspendida.anunciante@example.test', {}, '198.51.100.51');
    const administrador = await registrar(entorno, 'suspendida.admin@example.test', {}, '198.51.100.52');
    await marcarVerificada(entorno, anunciante.id);
    await marcarVerificada(entorno, administrador.id);
    await promoverAdministrador(entorno, administrador.id);
    const casaId = await insertarCasa(entorno, anunciante.id, 'Casa de cuenta suspendida');
    const sesionAnunciante = await ingresar(entorno, anunciante.correo, { ip: '203.0.113.61' });
    const sesionAdmin = await ingresar(entorno, administrador.correo, { ip: '203.0.113.62' });
    const usuarioAnunciante = await usuarioVigente(entorno, sesionAnunciante.cookie);
    const usuarioAdmin = await usuarioVigente(entorno, sesionAdmin.cookie);
    const opciones = { db: entorno.pool };

    await autorizarCasa(usuarioAnunciante, casaId, 'leer', opciones);
    await autorizarAdministrador(usuarioAdmin, opciones);

    await suspender(entorno, anunciante.id);
    await suspender(entorno, administrador.id);

    for (const accion of ['leer', 'editar', 'publicar']) {
      await rechazo(autorizarCasa(usuarioAnunciante, casaId, accion, opciones), 403, /cuenta no está activa/);
    }
    await rechazo(autorizarAdministrador(usuarioAdmin, opciones), 403, /cuenta no está activa/);
    await rechazo(exigirCuentaActiva(usuarioAnunciante, opciones), 403, /cuenta no está activa/);

    const panel = await entorno.request('/panel', { headers: { cookie: sesionAnunciante.cookie } });
    assert.equal(panel.status, 403);
    assert.deepEqual(await panel.json(), { error: 'La cuenta no está activa.' });
    const panelAdmin = await entorno.request('/admin', {
      headers: { cookie: sesionAdmin.cookie }
    });
    assert.equal(panelAdmin.status, 403);
    assert.deepEqual(await panelAdmin.json(), { error: 'La cuenta no está activa.' });

    const { rows: [{ n: sesionesAntes }] } = await entorno.pool.query(
      'SELECT count(*)::int AS n FROM sesiones WHERE cuenta_id = $1', [anunciante.id]);
    const loginSuspendida = await entorno.login(anunciante.correo, CLAVE, { ip: '203.0.113.63' });
    assert.equal(loginSuspendida.status, 401);
    assert.deepEqual(await loginSuspendida.json(), { error: 'Correo o contraseña incorrectos.' });
    const { rows: [{ n: sesionesDespues }] } = await entorno.pool.query(
      'SELECT count(*)::int AS n FROM sesiones WHERE cuenta_id = $1', [anunciante.id]);
    assert.equal(sesionesDespues, sesionesAntes);

    await reactivar(entorno, anunciante.id);
    await autorizarCasa(usuarioAnunciante, casaId, 'leer', opciones);
  });
});

test('revalida permisos y bloquea la cuenta dentro de una escritura crítica', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const cuenta = await registrar(entorno, 'critica.ficticia@example.test', {}, '198.51.100.61');
    await marcarVerificada(entorno, cuenta.id);
    const casaId = await insertarCasa(entorno, cuenta.id, 'Título original ficticio');
    const sesion = await ingresar(entorno, cuenta.correo, { ip: '203.0.113.71' });
    const usuario = await usuarioVigente(entorno, sesion.cookie);
    const opciones = (consulta) => ({ consulta, bloquear: true });

    // Autorización previa fuera de la transacción; después la cuenta se suspende.
    await autorizarCasa(usuario, casaId, 'editar', { db: entorno.pool });
    await suspender(entorno, cuenta.id);
    await assert.rejects(entorno.pool.transaction(async q => {
      await autorizarCasa(usuario, casaId, 'editar', opciones(q));
      await q('UPDATE casas SET titulo = $2 WHERE id = $1', [casaId, 'Cambio no autorizado']);
    }), error => {
      assert.equal(error.status, 403);
      assert.match(error.message, /cuenta no está activa/);
      return true;
    });
    const { rows: [sinCambio] } = await entorno.pool.query(
      'SELECT titulo FROM casas WHERE id = $1', [casaId]);
    assert.equal(sinCambio.titulo, 'Título original ficticio');

    // La transacción autorizada mantiene bloqueada la cuenta hasta confirmar; la suspensión espera.
    await reactivar(entorno, cuenta.id);
    let suspensionTerminada = false;
    let suspension;
    await entorno.pool.transaction(async q => {
      const recurso = await autorizarCasa(usuario, casaId, 'editar', opciones(q));
      assert.equal(recurso.casaId, casaId);
      suspension = entorno.pool.query(
        `UPDATE cuentas SET estado = 'suspendida', suspendida_en = $2 WHERE id = $1`,
        [cuenta.id, RELOJ_INICIAL]
      ).then(resultado => { suspensionTerminada = true; return resultado; });
      await new Promise(resolve => setTimeout(resolve, 75));
      assert.equal(suspensionTerminada, false, 'La suspensión debe esperar al bloqueo de la transacción.');
      await q('UPDATE casas SET titulo = $2 WHERE id = $1', [casaId, 'Cambio autorizado ficticio']);
    });
    await suspension;
    assert.equal(suspensionTerminada, true);
    const { rows: [cambiada] } = await entorno.pool.query(
      'SELECT titulo FROM casas WHERE id = $1', [casaId]);
    assert.equal(cambiada.titulo, 'Cambio autorizado ficticio');
    await rechazo(autorizarCasa(usuario, casaId, 'leer', { db: entorno.pool }), 403, /cuenta no está activa/);
  });
});
