import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { readSettings } from '../app/config.mjs';
import { createPool } from '../app/db.mjs';
import { migrar } from '../tools/migrar.mjs';
import {
  DURACION_SESION_MS,
  huellaSesion,
  tokenCsrfSesion,
  usuarioDeSesion
} from '../app/sesiones.mjs';

// T-012 usa PostgreSQL de ensayo con TEST_DATABASE_URL y un esquema desechable por prueba.
// Las credenciales, cuentas y mensajes son ficticios; los valores de cookie no se imprimen.
const urlBase = process.env.TEST_DATABASE_URL?.trim();
const sinBase = !urlBase;
const pendiente = 'Falta TEST_DATABASE_URL con un PostgreSQL de ensayo. Pendiente: ejecutar bash tools/casa.sh ensayo pruebas tests/T-012.test.mjs.';
const CLAVE = 'Clave-Ficticia-2026';
const CLAVE_NUEVA = 'Nueva-Clave-Ficticia-2026';
const ORIGEN = 'https://casa.ejemplo.test';
const REMITENTE = 'Casa Abierta <no-responder@casa.ejemplo.test>';
const RELOJ_INICIAL = '2026-12-17T12:00:00.000Z';
const ERROR_CREDENCIALES = 'Correo o contraseña incorrectos.';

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

async function conEntorno(trabajo, { max = 10 } = {}) {
  const nombre = 't012_' + randomBytes(6).toString('hex');
  const admin = createPool(urlBase);
  let pool;
  let dir;
  let server;
  let creado = false;
  try {
    await admin.query(`CREATE SCHEMA "${nombre}"`);
    creado = true;
    const direccion = new URL(urlBase);
    direccion.searchParams.set('options', `-c search_path=${nombre},public`);
    pool = createPool({ connectionString: direccion.href, max });
    await migrar(pool);
    dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't012-'));
    const settings = readSettings({ DATA_DIR: dir, SITE_ORIGIN: ORIGEN, MAIL_FROM: REMITENTE });
    let ahora = new Date(RELOJ_INICIAL);
    const reloj = {
      ahora: () => new Date(ahora.getTime()),
      avanzar: ms => { ahora = new Date(ahora.getTime() + ms); }
    };
    const buzon = [];
    server = createApp(settings, {
      clock: reloj.ahora,
      cuentasPool: pool,
      transporteCorreo: async mensaje => { buzon.push(mensaje); }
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
    const cerrar = ({ cookie, csrf, ip = '203.0.113.10', headers = {} } = {}) => request(
      '/api/sesiones/actual', {
        method: 'DELETE',
        ip,
        headers: {
          origin: settings.origin,
          ...(cookie ? { cookie } : {}),
          ...(csrf ? { 'x-csrf-token': csrf } : {}),
          ...headers
        }
      });
    const contexto = {
      nombre, admin, pool, settings, request, buzon, reloj, postJson, login, cerrar,
      enviar: (ruta, payload, opciones = {}) => postJson(ruta, payload, opciones)
    };
    return await trabajo(contexto);
  } finally {
    if (server) server.emit('close');
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (pool) await pool.close().catch(() => {});
    if (creado) await admin.query(`DROP SCHEMA "${nombre}" CASCADE`).catch(() => {});
    await admin.close().catch(() => {});
  }
}

async function registrar(entorno, correo = 'persona.sesion@example.test', contrasena = CLAVE) {
  const respuesta = await entorno.enviar('/api/registro', { correo, contrasena });
  assert.equal(respuesta.status, 202);
  await respuesta.text();
  const { rows: [cuenta] } = await entorno.pool.query('SELECT * FROM cuentas WHERE correo = $1', [correo.toLowerCase()]);
  assert.ok(cuenta);
  return cuenta;
}

function valorCookie(setCookie) {
  assert.ok(setCookie, 'La respuesta debe incluir Set-Cookie.');
  const par = setCookie.split(';')[0];
  const indice = par.indexOf('=');
  assert.ok(indice > 0);
  return par.slice(indice + 1);
}

function cabeceraCookie(setCookie) {
  const par = setCookie.split(';')[0];
  const indice = par.indexOf('=');
  assert.ok(indice > 0);
  return par.slice(0, indice) + '=' + valorCookie(setCookie);
}

function atributosOcultos(setCookie) {
  return setCookie.replace(/^([^=]+)=[^;]*/, '$1=<oculta>');
}

function tokenDeCorreo(mensaje, ruta) {
  assert.ok(mensaje, 'El buzón debe contener el mensaje.');
  const coincidencia = /https?:\/\/[^\s]+/.exec(mensaje.texto);
  assert.ok(coincidencia, 'El mensaje debe contener un enlace.');
  const enlace = new URL(coincidencia[0]);
  assert.equal(enlace.origin, ORIGEN);
  assert.equal(enlace.pathname, ruta);
  const token = enlace.searchParams.get('token');
  assert.match(token, /^[A-Za-z0-9_-]{32,128}$/);
  return token;
}

function solicitudConCookie(cookie, pool, reloj) {
  return {
    headers: { cookie },
    contextoSesiones: { pool, ahora: reloj.ahora }
  };
}

test('GET /ingresar ofrece la vista SSR y su script de ingreso', async () => {
  const dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't012-ssr-'));
  const settings = readSettings({ DATA_DIR: dir });
  const server = createApp(settings);
  try {
    const request = peticion(server);
    const pagina = await request('/ingresar');
    assert.equal(pagina.status, 200);
    assert.match(pagina.headers.get('content-type'), /^text\/html; charset=utf-8/);
    assert.equal(pagina.headers.get('cache-control'), 'no-cache');
    const html = await pagina.text();
    assert.match(html, /<form id="ingreso" method="post" action="\/api\/sesiones"/);
    assert.match(html, /<input type="email" name="correo" autocomplete="username" required maxlength="254"/);
    assert.match(html, /type="password" name="contrasena" autocomplete="current-password" required minlength="8" maxlength="128"/);
    assert.match(html, /<script type="module" src="\/sesion\.js"><\/script>/);
    assert.match(html, /Ingreso/);
    assert.match(html, /Iniciar sesión/);
    assert.match(html, /href="\/recuperar"/);
    assert.match(html, /href="\/registro"/);

    const script = await request('/sesion.js');
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /^text\/javascript; charset=utf-8/);
    const fuente = await script.text();
    assert.match(fuente, /fetch\(form\.dataset\.api \|\| form\.action/);
    assert.match(fuente, /JSON\.stringify\(\{ correo, contrasena \}\)/);

    const head = await request('/ingresar', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  } finally {
    server.emit('close');
    rmSync(dir, { recursive: true, force: true });
  }
});

test('inicia sesión con cookie segura, huella, versión y usuarioDeSesion', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, settings, buzon, reloj, login, enviar } = entorno;
    const cuenta = await registrar(entorno, 'persona.sesion@example.test');
    const respuesta = await login(' Persona.Sesion@Example.TEST ', CLAVE, { ip: '203.0.113.11' });
    assert.equal(respuesta.status, 200);
    const setCookie = respuesta.headers.get('set-cookie');
    const cuerpo = await respuesta.json();
    assert.equal(cuerpo.mensaje, 'Sesión iniciada.');
    assert.deepEqual(cuerpo.usuario, {
      cuentaId: cuenta.id,
      rol: 'anunciante',
      correoVerificado: false
    });
    assert.match(cuerpo.csrfToken, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(cuerpo.expiraEn, new Date(new Date(RELOJ_INICIAL).getTime() + DURACION_SESION_MS).toISOString());
    const token = valorCookie(setCookie);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(JSON.stringify(cuerpo).includes(token), false, 'El cuerpo no debe devolver el identificador de cookie.');
    assert.equal(Object.hasOwn(cuerpo, 'token'), false);

    const atributos = atributosOcultos(setCookie);
    assert.match(atributos, /^casa_sesion=<oculta>/);
    assert.match(atributos, /(?:^|; )Path=\/(?:;|$)/);
    assert.match(atributos, /(?:^|; )HttpOnly(?:;|$)/);
    assert.match(atributos, /(?:^|; )Secure(?:;|$)/);
    assert.match(atributos, /(?:^|; )SameSite=Lax(?:;|$)/);
    assert.match(atributos, /(?:^|; )Max-Age=2592000(?:;|$)/);
    assert.match(atributos, new RegExp(`(?:^|; )Expires=${new Date(cuerpo.expiraEn).toUTCString().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:;|$)`));

    const { rows: filas } = await pool.query(
      `SELECT cuenta_id, huella, version_sesiones, creado_en, expira_en, revocada_en
       FROM sesiones WHERE cuenta_id = $1`,
      [cuenta.id]
    );
    assert.equal(filas.length, 1);
    const fila = filas[0];
    assert.equal(fila.cuenta_id, cuenta.id);
    assert.equal(fila.huella, huellaSesion(token));
    assert.equal(fila.huella === token, false, 'La base guarda la huella, no el identificador.');
    assert.equal(fila.version_sesiones, 0);
    assert.equal(fila.creado_en.toISOString(), RELOJ_INICIAL);
    assert.equal(fila.expira_en.toISOString(), cuerpo.expiraEn);
    assert.equal(fila.revocada_en, null);
    assert.equal(cuerpo.csrfToken, tokenCsrfSesion(token));
    assert.equal(cuerpo.csrfToken === token, false);

    const req = solicitudConCookie(cabeceraCookie(setCookie), pool, reloj);
    assert.deepEqual(await usuarioDeSesion(req), {
      cuentaId: cuenta.id,
      rol: 'anunciante',
      correoVerificado: false
    });
    assert.equal(await usuarioDeSesion({ headers: {} }), null);
    assert.equal(await usuarioDeSesion({ headers: { cookie: 'casa_sesion=invalida' } }), null);

    const verificacion = await enviar('/api/verificacion/solicitar', { correo: cuenta.correo });
    assert.equal(verificacion.status, 202);
    await verificacion.text();
    const tokenVerificacion = tokenDeCorreo(buzon.shift(), '/verificar');
    const confirmacion = await enviar('/api/verificacion/confirmar', { token: tokenVerificacion });
    assert.equal(confirmacion.status, 200);
    await confirmacion.text();
    assert.deepEqual(await usuarioDeSesion(req), {
      cuentaId: cuenta.id,
      rol: 'anunciante',
      correoVerificado: true
    });
    assert.ok(settings.origin);
  });
});

test('credenciales inválidas responden 401 uniforme y los límites devuelven 429', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, login, enviar } = entorno;
    const correo = 'credenciales.ficticias@example.test';
    await registrar(entorno, correo);
    const casos = [
      { correo: 'no.existe@example.test', contrasena: CLAVE },
      { correo, contrasena: 'Otra-Clave-Ficticia-2026' },
      { correo, contrasena: '' },
      {},
      { correo: 'sin-arroba', contrasena: CLAVE },
      { correo, contrasena: 12345678 },
      null
    ];
    let cuerpoUniforme = null;
    for (const [indice, caso] of casos.entries()) {
      const respuesta = caso === null
        ? await entorno.postJson('/api/sesiones', null, { ip: `198.51.100.${indice + 1}` })
        : await login(caso.correo, caso.contrasena, { ip: `198.51.100.${indice + 1}` });
      assert.equal(respuesta.status, 401, `Caso inválido ${indice}`);
      const cuerpo = await respuesta.json();
      assert.deepEqual(cuerpo, { error: ERROR_CREDENCIALES });
      if (cuerpoUniforme === null) cuerpoUniforme = cuerpo;
      else assert.deepEqual(cuerpo, cuerpoUniforme);
      assert.equal(respuesta.headers.get('set-cookie'), null);
    }
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM sesiones')).rows[0].n, 0);

    const externo = await login(correo, CLAVE, {
      ip: '198.51.100.30',
      headers: { origin: 'https://otro.example.test' }
    });
    assert.equal(externo.status, 403);
    const cruzado = await login(correo, CLAVE, {
      ip: '198.51.100.31',
      headers: { 'sec-fetch-site': 'cross-site' }
    });
    assert.equal(cruzado.status, 403);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM sesiones')).rows[0].n, 0);

    const correoLimite = 'limite.cuenta@example.test';
    await registrar(entorno, correoLimite);
    for (let intento = 0; intento < 5; intento++) {
      const respuesta = await login(correoLimite, 'Clave-Incorrecta-Ficticia', { ip: `198.51.100.${40 + intento}` });
      assert.equal(respuesta.status, 401, `Intento de cuenta ${intento + 1}`);
      assert.deepEqual(await respuesta.json(), { error: ERROR_CREDENCIALES });
    }
    const limiteCuenta = await login(correoLimite, CLAVE, { ip: '198.51.100.50' });
    assert.equal(limiteCuenta.status, 429);
    assert.equal(limiteCuenta.headers.get('retry-after'), '900');
    await limiteCuenta.text();
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM sesiones')).rows[0].n, 0);

    const ipLimite = '203.0.113.90';
    for (let intento = 0; intento < 10; intento++) {
      const respuesta = await login(`sin-arroba-${intento}`, CLAVE, { ip: ipLimite });
      assert.equal(respuesta.status, 401, `Intento de origen ${intento + 1}`);
      await respuesta.text();
    }
    const limiteOrigen = await login('otra.cuenta@example.test', CLAVE, { ip: ipLimite });
    assert.equal(limiteOrigen.status, 429);
    assert.equal(limiteOrigen.headers.get('retry-after'), '900');
    await limiteOrigen.text();
    assert.equal((await enviar('/api/sesiones', { correo: 'otra.cuenta@example.test', contrasena: CLAVE }, { ip: '203.0.113.91' })).status, 401);
  });
});

test('volver a iniciar sesión rota el identificador y revoca la sesión anterior', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, reloj, login, cerrar } = entorno;
    const cuenta = await registrar(entorno, 'rotacion.ficticia@example.test');
    const primera = await login(cuenta.correo, CLAVE, { ip: '203.0.113.21' });
    assert.equal(primera.status, 200);
    const cookie1 = primera.headers.get('set-cookie');
    const token1 = valorCookie(cookie1);
    const cuerpo1 = await primera.json();

    const segunda = await login(cuenta.correo, CLAVE, {
      ip: '203.0.113.22',
      headers: { cookie: cabeceraCookie(cookie1) }
    });
    assert.equal(segunda.status, 200);
    const cookie2 = segunda.headers.get('set-cookie');
    const token2 = valorCookie(cookie2);
    const cuerpo2 = await segunda.json();
    assert.equal(token1 === token2, false, 'Cada ingreso emite un identificador nuevo.');
    assert.equal(cuerpo1.csrfToken === cuerpo2.csrfToken, false);
    assert.equal(cuerpo2.usuario.cuentaId, cuenta.id);

    const { rows: filas } = await pool.query(
      `SELECT huella, version_sesiones, revocada_en
       FROM sesiones WHERE cuenta_id = $1`,
      [cuenta.id]
    );
    assert.equal(filas.length, 2);
    const anterior = filas.find(fila => fila.huella === huellaSesion(token1));
    const nueva = filas.find(fila => fila.huella === huellaSesion(token2));
    assert.ok(anterior && nueva);
    assert.equal(anterior.version_sesiones, 0);
    assert.equal(anterior.revocada_en.toISOString(), RELOJ_INICIAL);
    assert.equal(nueva.version_sesiones, 0);
    assert.equal(nueva.revocada_en, null);

    assert.equal(await usuarioDeSesion(solicitudConCookie(cookie1, pool, reloj)), null);
    assert.deepEqual(await usuarioDeSesion(solicitudConCookie(cookie2, pool, reloj)), cuerpo2.usuario);
    const intentoViejo = await cerrar({ cookie: cabeceraCookie(cookie1), csrf: cuerpo1.csrfToken });
    assert.equal(intentoViejo.status, 401);
    await intentoViejo.text();
  });
});

test('cerrar sesión revoca en servidor, expira la cookie y rechaza su reutilización', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, reloj, login, cerrar } = entorno;
    const cuenta = await registrar(entorno, 'salida.ficticia@example.test');
    const ingreso = await login(cuenta.correo, CLAVE, { ip: '203.0.113.31' });
    assert.equal(ingreso.status, 200);
    const setCookie = ingreso.headers.get('set-cookie');
    const cookie = cabeceraCookie(setCookie);
    const token = valorCookie(setCookie);
    const cuerpo = await ingreso.json();

    const reqActiva = solicitudConCookie(cookie, pool, reloj);
    assert.deepEqual(await usuarioDeSesion(reqActiva), cuerpo.usuario);

    const salida = await cerrar({ cookie, csrf: cuerpo.csrfToken, ip: '203.0.113.31' });
    assert.equal(salida.status, 200);
    assert.deepEqual(await salida.json(), { mensaje: 'Sesión cerrada.' });
    const cookieExpirada = salida.headers.get('set-cookie');
    const atributos = atributosOcultos(cookieExpirada);
    assert.match(atributos, /^casa_sesion=<oculta>/);
    assert.match(atributos, /(?:^|; )Path=\/(?:;|$)/);
    assert.match(atributos, /(?:^|; )HttpOnly(?:;|$)/);
    assert.match(atributos, /(?:^|; )Secure(?:;|$)/);
    assert.match(atributos, /(?:^|; )SameSite=Lax(?:;|$)/);
    assert.match(atributos, /(?:^|; )Max-Age=0(?:;|$)/);
    assert.match(atributos, /(?:^|; )Expires=Thu, 01 Jan 1970 00:00:00 GMT(?:;|$)/);
    assert.equal(valorCookie(cookieExpirada), '');

    const { rows: [fila] } = await pool.query(
      'SELECT huella, revocada_en FROM sesiones WHERE cuenta_id = $1', [cuenta.id]);
    assert.equal(fila.huella, huellaSesion(token));
    assert.equal(fila.revocada_en.toISOString(), RELOJ_INICIAL);
    assert.equal(await usuarioDeSesion(reqActiva), null);

    reloj.avanzar(60_000);
    const reutilizada = await cerrar({ cookie, csrf: cuerpo.csrfToken, ip: '203.0.113.32' });
    assert.equal(reutilizada.status, 401);
    await reutilizada.text();
    assert.equal(await usuarioDeSesion(reqActiva), null);
    const { rows: [trasReutilizar] } = await pool.query(
      'SELECT revocada_en FROM sesiones WHERE cuenta_id = $1', [cuenta.id]);
    assert.equal(trasReutilizar.revocada_en.toISOString(), RELOJ_INICIAL,
      'Una cookie revocada no debe modificar de nuevo la revocación.');
  });
});

test('el panel privado exige sesión y pierde acceso al revocar o rotar la cookie', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { login, cerrar } = entorno;
    const cuenta = await registrar(entorno, 'panel.ficticio@example.test');

    const sinSesion = await entorno.request('/panel');
    assert.equal(sinSesion.status, 401);
    assert.deepEqual(await sinSesion.json(), { error: 'Inicia sesión para continuar.' });

    const ingreso = await login(cuenta.correo, CLAVE, { ip: '203.0.113.35' });
    assert.equal(ingreso.status, 200);
    const setCookie = ingreso.headers.get('set-cookie');
    const cookie = cabeceraCookie(setCookie);
    const cuerpo = await ingreso.json();

    const panel = await entorno.request('/panel', { headers: { cookie } });
    assert.equal(panel.status, 200);
    assert.match(panel.headers.get('content-type'), /^text\/html; charset=utf-8/);
    assert.equal(panel.headers.get('cache-control'), 'no-store');
    const html = await panel.text();
    assert.match(html, /Panel de anunciante/);
    assert.match(html, /Sesión activa para el rol anunciante/);
    assert.match(html, /correo electrónico aún no está verificado/);
    assert.equal(html.includes(valorCookie(setCookie)), false);
    assert.equal(html.includes(cuerpo.csrfToken), false);

    const head = await entorno.request('/panel', { method: 'HEAD', headers: { cookie } });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');

    const salida = await cerrar({ cookie, csrf: cuerpo.csrfToken, ip: '203.0.113.36' });
    assert.equal(salida.status, 200);
    await salida.text();
    const revocada = await entorno.request('/panel', { headers: { cookie } });
    assert.equal(revocada.status, 401);
    assert.deepEqual(await revocada.json(), { error: 'Inicia sesión para continuar.' });
    assert.equal((await entorno.request('/panel', { headers: { cookie } })).headers.get('cache-control'), 'no-store');

    const segundo = await login(cuenta.correo, CLAVE, { ip: '203.0.113.37' });
    assert.equal(segundo.status, 200);
    const cookieSegunda = cabeceraCookie(segundo.headers.get('set-cookie'));
    assert.equal((await entorno.request('/panel', { headers: { cookie: cookieSegunda } })).status, 200);
    const rotado = await login(cuenta.correo, CLAVE, {
      ip: '203.0.113.38', headers: { cookie: cookieSegunda }
    });
    assert.equal(rotado.status, 200);
    const cookieRotada = cabeceraCookie(rotado.headers.get('set-cookie'));
    const anterior = await entorno.request('/panel', { headers: { cookie: cookieSegunda } });
    assert.equal(anterior.status, 401);
    assert.deepEqual(await anterior.json(), { error: 'Inicia sesión para continuar.' });
    assert.equal((await entorno.request('/panel', { headers: { cookie: cookieRotada } })).status, 200);
  });
});

test('la sesión deja de ser válida al vencer su plazo', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, reloj, login, cerrar } = entorno;
    const cuenta = await registrar(entorno, 'vencimiento.ficticia@example.test');
    const ingreso = await login(cuenta.correo, CLAVE, { ip: '203.0.113.41' });
    assert.equal(ingreso.status, 200);
    const setCookie = ingreso.headers.get('set-cookie');
    const cookie = cabeceraCookie(setCookie);
    const cuerpo = await ingreso.json();
    const req = solicitudConCookie(cookie, pool, reloj);
    assert.deepEqual(await usuarioDeSesion(req), cuerpo.usuario);

    reloj.avanzar(DURACION_SESION_MS - 1);
    assert.deepEqual(await usuarioDeSesion(req), cuerpo.usuario);
    reloj.avanzar(1);
    assert.equal(await usuarioDeSesion(req), null);

    const vencida = await cerrar({ cookie, csrf: cuerpo.csrfToken, ip: '203.0.113.42' });
    assert.equal(vencida.status, 401);
    await vencida.text();
    const { rows: [fila] } = await pool.query(
      'SELECT revocada_en FROM sesiones WHERE cuenta_id = $1', [cuenta.id]);
    assert.equal(fila.revocada_en, null);

    const nuevo = await login(cuenta.correo, CLAVE, { ip: '203.0.113.43' });
    assert.equal(nuevo.status, 200);
    const nuevoCuerpo = await nuevo.json();
    assert.equal(nuevoCuerpo.expiraEn,
      new Date(new Date(RELOJ_INICIAL).getTime() + DURACION_SESION_MS + DURACION_SESION_MS).toISOString());
    assert.equal(await usuarioDeSesion(req), null);
  });
});

test('tras restablecer la contraseña con T-011 la cookie anterior pierde acceso', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, buzon, reloj, login, cerrar, enviar } = entorno;
    const correo = 'restablecer.sesion@example.test';
    const cuenta = await registrar(entorno, correo);
    const ingreso = await login(correo, CLAVE, { ip: '203.0.113.51' });
    assert.equal(ingreso.status, 200);
    const setCookie = ingreso.headers.get('set-cookie');
    const cookie = cabeceraCookie(setCookie);
    const token = valorCookie(setCookie);
    const cuerpo = await ingreso.json();
    const reqAnterior = solicitudConCookie(cookie, pool, reloj);
    assert.deepEqual(await usuarioDeSesion(reqAnterior), cuerpo.usuario);

    const solicitud = await enviar('/api/recuperacion/solicitar', { correo }, { ip: '203.0.113.52' });
    assert.equal(solicitud.status, 202);
    await solicitud.text();
    const tokenRecuperacion = tokenDeCorreo(buzon.shift(), '/recuperar');
    const confirmacion = await enviar('/api/recuperacion/confirmar', {
      token: tokenRecuperacion,
      contrasena: CLAVE_NUEVA
    }, { ip: '203.0.113.53' });
    assert.equal(confirmacion.status, 200);
    await confirmacion.text();

    const { rows: [actualizada] } = await pool.query(
      'SELECT version_sesiones FROM cuentas WHERE id = $1', [cuenta.id]);
    assert.equal(actualizada.version_sesiones, 1);
    const { rows: [filaAnterior] } = await pool.query(
      'SELECT version_sesiones, revocada_en FROM sesiones WHERE huella = $1', [huellaSesion(token)]);
    assert.equal(filaAnterior.version_sesiones, 0);
    assert.equal(filaAnterior.revocada_en, null);
    assert.equal(await usuarioDeSesion(reqAnterior), null);

    const reutilizada = await cerrar({ cookie, csrf: cuerpo.csrfToken, ip: '203.0.113.54' });
    assert.equal(reutilizada.status, 401);
    await reutilizada.text();

    const claveVieja = await login(correo, CLAVE, { ip: '203.0.113.55' });
    assert.equal(claveVieja.status, 401);
    assert.deepEqual(await claveVieja.json(), { error: ERROR_CREDENCIALES });
    const nuevo = await login(correo, CLAVE_NUEVA, { ip: '203.0.113.56' });
    assert.equal(nuevo.status, 200);
    const setCookieNueva = nuevo.headers.get('set-cookie');
    const cuerpoNuevo = await nuevo.json();
    const nuevaHuella = huellaSesion(valorCookie(setCookieNueva));
    const { rows: [filaNueva] } = await pool.query(
      'SELECT version_sesiones, revocada_en FROM sesiones WHERE huella = $1', [nuevaHuella]);
    assert.equal(filaNueva.version_sesiones, 1);
    assert.equal(filaNueva.revocada_en, null);
    assert.deepEqual(await usuarioDeSesion(solicitudConCookie(cabeceraCookie(setCookieNueva), pool, reloj)), cuerpoNuevo.usuario);
    assert.equal(await usuarioDeSesion(reqAnterior), null);
  });
});

test('protege las escrituras autenticadas ante origen externo y token CSRF ausente o incorrecto', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, settings, reloj, login, cerrar } = entorno;
    const cuenta = await registrar(entorno, 'csrf.ficticia@example.test');
    const ingreso = await login(cuenta.correo, CLAVE, { ip: '203.0.113.61' });
    assert.equal(ingreso.status, 200);
    const setCookie = ingreso.headers.get('set-cookie');
    const cookie = cabeceraCookie(setCookie);
    const token = valorCookie(setCookie);
    const cuerpo = await ingreso.json();
    const req = solicitudConCookie(cookie, pool, reloj);
    assert.deepEqual(await usuarioDeSesion(req), cuerpo.usuario);

    const sinToken = await cerrar({ cookie, ip: '203.0.113.62' });
    assert.equal(sinToken.status, 403);
    assert.match((await sinToken.json()).error, /CSRF/);
    assert.deepEqual(await usuarioDeSesion(req), cuerpo.usuario);

    const tokenIncorrecto = await cerrar({
      cookie, csrf: 'token-csrf-ficticio-incorrecto', ip: '203.0.113.63'
    });
    assert.equal(tokenIncorrecto.status, 403);
    assert.match((await tokenIncorrecto.json()).error, /CSRF/);
    assert.deepEqual(await usuarioDeSesion(req), cuerpo.usuario);

    const origenExterno = await cerrar({
      cookie, csrf: cuerpo.csrfToken, ip: '203.0.113.64',
      headers: { origin: 'https://otro.example.test' }
    });
    assert.equal(origenExterno.status, 403);
    assert.match((await origenExterno.json()).error, /cierre de sesión/);
    assert.deepEqual(await usuarioDeSesion(req), cuerpo.usuario);

    const cruzado = await cerrar({
      cookie, csrf: cuerpo.csrfToken, ip: '203.0.113.65',
      headers: { 'sec-fetch-site': 'cross-site' }
    });
    assert.equal(cruzado.status, 403);
    await cruzado.text();
    assert.deepEqual(await usuarioDeSesion(req), cuerpo.usuario);

    const sinOrigen = await entorno.request('/api/sesiones/actual', {
      method: 'DELETE',
      ip: '203.0.113.66',
      headers: { cookie, 'x-csrf-token': cuerpo.csrfToken }
    });
    assert.equal(sinOrigen.status, 403);
    await sinOrigen.text();
    assert.deepEqual(await usuarioDeSesion(req), cuerpo.usuario);

    const sinSesion = await entorno.request('/api/sesiones/actual', {
      method: 'DELETE',
      ip: '203.0.113.67',
      headers: { origin: settings.origin, 'x-csrf-token': cuerpo.csrfToken }
    });
    assert.equal(sinSesion.status, 401);
    await sinSesion.text();

    const valida = await cerrar({ cookie, csrf: cuerpo.csrfToken, ip: '203.0.113.68' });
    assert.equal(valida.status, 200);
    assert.deepEqual(await valida.json(), { mensaje: 'Sesión cerrada.' });
    assert.equal(await usuarioDeSesion(req), null);
  });
});
