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
import { crearAdaptadorCorreo } from '../app/correo.mjs';
import { createPool } from '../app/db.mjs';
import { migrar } from '../tools/migrar.mjs';
import {
  DURACION_TOKEN_MS,
  RESPUESTA_RECUPERACION,
  RESPUESTA_VERIFICACION,
  huellaToken,
  verificarContrasena
} from '../app/cuentas.mjs';

// T-011 usa PostgreSQL de ensayo con TEST_DATABASE_URL y un esquema desechable por prueba.
// El buzón y el reloj son simulados: ninguna prueba envía correo ni muestra tokens o enlaces.
const urlBase = process.env.TEST_DATABASE_URL?.trim();
const sinBase = !urlBase;
const pendiente = 'Falta TEST_DATABASE_URL con un PostgreSQL de ensayo. Pendiente: ejecutar bash tools/casa.sh ensayo pruebas tests/T-011.test.mjs.';
const CLAVE = 'Clave-Ficticia-2026';
const CLAVE_NUEVA = 'Nueva-Clave-Ficticia-2026';
const ORIGEN = 'https://casa.ejemplo.test';
const REMITENTE = 'Casa Abierta <no-responder@casa.ejemplo.test>';
const RELOJ_INICIAL = '2026-12-17T12:00:00.000Z';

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
  const nombre = 't011_' + randomBytes(6).toString('hex');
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
    dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't011-'));
    const settings = readSettings({ DATA_DIR: dir, SITE_ORIGIN: ORIGEN, MAIL_FROM: REMITENTE });
    let ahora = new Date(RELOJ_INICIAL);
    const reloj = {
      ahora: () => new Date(ahora.getTime()),
      avanzar: ms => { ahora = new Date(ahora.getTime() + ms); }
    };
    const buzon = [];
    let fallarEntrega = false;
    const transporteCorreo = async mensaje => {
      if (fallarEntrega) throw new Error('Fallo ficticio de entrega.');
      buzon.push(mensaje);
    };
    server = createApp(settings, {
      clock: reloj.ahora,
      cuentasPool: pool,
      transporteCorreo
    });
    const request = peticion(server);
    const enviar = (ruta, payload, { ip = '203.0.113.10', headers = {} } = {}) => request(ruta, {
      method: 'POST',
      ip,
      headers: { 'content-type': 'application/json', origin: settings.origin, ...headers },
      body: JSON.stringify(payload)
    });
    const contexto = {
      nombre, admin, pool, settings, request, enviar, buzon, reloj,
      setFalloEntrega: valor => { fallarEntrega = Boolean(valor); }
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

async function registrar(entorno, correo = 'persona.ficticia@example.test', contrasena = CLAVE) {
  const respuesta = await entorno.enviar('/api/registro', { correo, contrasena });
  assert.equal(respuesta.status, 202);
  const { rows: [cuenta] } = await entorno.pool.query('SELECT * FROM cuentas WHERE correo = $1', [correo.toLowerCase()]);
  assert.ok(cuenta);
  return cuenta;
}

function enlaceDe(mensaje) {
  assert.ok(mensaje, 'El buzón debe contener el mensaje.');
  const coincidencia = /https?:\/\/[^\s]+/.exec(mensaje.texto);
  assert.ok(coincidencia, 'El mensaje debe contener un enlace.');
  return new URL(coincidencia[0]);
}

function tokenDe(mensaje, ruta) {
  const enlace = enlaceDe(mensaje);
  assert.equal(enlace.origin, ORIGEN);
  assert.equal(enlace.pathname, ruta);
  const token = enlace.searchParams.get('token');
  assert.match(token, /^[A-Za-z0-9_-]{32,128}$/);
  return token;
}

async function solicitar(entorno, ruta, correo, opciones = {}) {
  return entorno.enviar(ruta, { correo }, opciones);
}

test('el adaptador configura remitente y construye enlaces desde SITE_ORIGIN', async () => {
  const enviados = [];
  const adaptador = crearAdaptadorCorreo({
    remitente: REMITENTE,
    origen: ORIGEN,
    transporte: async mensaje => { enviados.push(mensaje); }
  });
  const token = 'token-ficticio-de-prueba-0123456789abcdef';
  assert.equal(adaptador.enlaceVerificacion(token), `${ORIGEN}/verificar?token=${token}`);
  assert.equal(adaptador.enlaceRecuperacion(token), `${ORIGEN}/recuperar?token=${token}`);
  await adaptador.enviarVerificacion({ para: 'persona.ficticia@example.test', token });
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].de, REMITENTE);
  assert.match(enviados[0].texto, new RegExp(`${ORIGEN.replaceAll('.', '\\.')}/verificar\\?token=`));
  assert.throws(() => crearAdaptadorCorreo({ remitente: '', origen: ORIGEN, transporte: async () => {} }), /MAIL_FROM/);
  assert.throws(() => crearAdaptadorCorreo({ remitente: REMITENTE, origen: 'ftp://casa.ejemplo.test', transporte: async () => {} }), /SITE_ORIGIN/);
});

test('abrir los enlaces muestra el formulario sin consumir el token', async () => {
  const dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't011-ssr-'));
  const settings = readSettings({ DATA_DIR: dir, SITE_ORIGIN: ORIGEN, MAIL_FROM: REMITENTE });
  const server = createApp(settings);
  try {
    const request = peticion(server);
    const token = 'token-ficticio-de-prueba-0123456789abcdef';
    const verificacion = await request(`/verificar?token=${token}`);
    assert.equal(verificacion.status, 200);
    assert.match(verificacion.headers.get('content-type'), /^text\/html; charset=utf-8/);
    assert.equal(verificacion.headers.get('cache-control'), 'no-store');
    const htmlVerificacion = await verificacion.text();
    assert.match(htmlVerificacion, new RegExp(`name="token" value="${token}"`));
    assert.match(htmlVerificacion, /action="\/api\/verificacion\/confirmar"/);
    assert.match(htmlVerificacion, /<script type="module" src="\/cuenta\.js"><\/script>/);

    const recuperacion = await request(`/recuperar?token=${token}`);
    assert.equal(recuperacion.status, 200);
    assert.equal(recuperacion.headers.get('cache-control'), 'no-store');
    const htmlRecuperacion = await recuperacion.text();
    assert.match(htmlRecuperacion, new RegExp(`name="token" value="${token}"`));
    assert.match(htmlRecuperacion, /action="\/api\/recuperacion\/confirmar"/);
    assert.match(htmlRecuperacion, /type="password" name="contrasena" autocomplete="new-password" required minlength="8" maxlength="128"/);

    const solicitud = await request('/recuperar');
    assert.equal(solicitud.status, 200);
    assert.match(await solicitud.text(), /action="\/api\/recuperacion\/solicitar"/);

    const head = await request('/verificar', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  } finally {
    server.emit('close');
    rmSync(dir, { recursive: true, force: true });
  }
});

test('verificación exitosa: enlace de un solo uso, huella y caducidad guardadas', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, buzon, settings, enviar } = entorno;
    const correo = 'persona.ficticia@example.test';
    await registrar(entorno, correo);

    const solicitud = await solicitar(entorno, '/api/verificacion/solicitar', 'Persona.Ficticia@Example.TEST', {
      headers: { host: 'atacante.example.test' }
    });
    assert.equal(solicitud.status, 202);
    assert.deepEqual(await solicitud.json(), { mensaje: RESPUESTA_VERIFICACION.mensaje });
    assert.equal(buzon.length, 1);
    assert.equal(buzon[0].de, settings.correoRemitente);
    assert.equal(buzon[0].para, correo);
    assert.match(buzon[0].asunto, /Verifica tu correo/);

    const token = tokenDe(buzon[0], '/verificar');
    const { rows: [registro] } = await pool.query(
      'SELECT proposito, huella, creado_en, expira_en, consumido_en FROM tokens_cuenta'
    );
    assert.equal(registro.proposito, 'verificacion');
    assert.equal(registro.huella, huellaToken(token));
    assert.notEqual(registro.huella, token);
    assert.equal(registro.consumido_en, null);
    assert.equal(registro.expira_en.getTime() - registro.creado_en.getTime(), DURACION_TOKEN_MS.verificacion);

    const enlace = enlaceDe(buzon[0]);
    const pagina = await entorno.request(enlace.pathname + enlace.search);
    assert.equal(pagina.status, 200);
    const html = await pagina.text();
    assert.match(html, new RegExp(`name="token" value="${token}"`));
    const { rows: [sinConsumir] } = await pool.query(
      'SELECT consumido_en FROM tokens_cuenta WHERE huella = $1', [huellaToken(token)]);
    assert.equal(sinConsumir.consumido_en, null, 'Abrir el enlace no debe consumir el token.');

    const confirmacion = await enviar('/api/verificacion/confirmar', { token });
    assert.equal(confirmacion.status, 200);
    assert.match((await confirmacion.json()).mensaje, /verificado/i);
    const { rows: [cuenta] } = await pool.query(
      'SELECT correo_verificado_en FROM cuentas WHERE correo = $1', [correo]);
    assert.equal(cuenta.correo_verificado_en.toISOString(), RELOJ_INICIAL);
    const { rows: [consumido] } = await pool.query(
      'SELECT consumido_en FROM tokens_cuenta WHERE huella = $1', [huellaToken(token)]);
    assert.equal(consumido.consumido_en.toISOString(), RELOJ_INICIAL);

    const repetida = await enviar('/api/verificacion/confirmar', { token });
    assert.equal(repetida.status, 400);
    assert.match((await repetida.json()).error, /no es válido o ya venció/);

    const otraSolicitud = await solicitar(entorno, '/api/verificacion/solicitar', correo);
    assert.equal(otraSolicitud.status, 202);
    assert.deepEqual(await otraSolicitud.json(), { mensaje: RESPUESTA_VERIFICACION.mensaje });
    assert.equal(buzon.length, 1, 'Una cuenta ya verificada no recibe otro enlace.');
  });
});

test('recuperación exitosa reemplaza Argon2id e incrementa una sola vez la versión de sesiones', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, buzon, enviar } = entorno;
    const correo = 'recuperacion.ficticia@example.test';
    const cuenta = await registrar(entorno, correo);
    await pool.query('UPDATE cuentas SET version_sesiones = 7 WHERE id = $1', [cuenta.id]);

    const solicitud = await solicitar(entorno, '/api/recuperacion/solicitar', correo);
    assert.equal(solicitud.status, 202);
    assert.deepEqual(await solicitud.json(), { mensaje: RESPUESTA_RECUPERACION.mensaje });
    assert.equal(buzon.length, 1);
    assert.match(buzon[0].asunto, /Restablece tu contraseña/);
    const token = tokenDe(buzon[0], '/recuperar');
    const enlace = enlaceDe(buzon[0]);

    const pagina = await entorno.request(enlace.pathname + enlace.search);
    assert.equal(pagina.status, 200);
    assert.match(await pagina.text(), /name="contrasena"/);
    const { rows: [sinConsumir] } = await pool.query(
      'SELECT consumido_en, expira_en FROM tokens_cuenta WHERE huella = $1', [huellaToken(token)]);
    assert.equal(sinConsumir.consumido_en, null);
    assert.equal(sinConsumir.expira_en.getTime() - new Date(RELOJ_INICIAL).getTime(), DURACION_TOKEN_MS.recuperacion);

    const confirmacion = await enviar('/api/recuperacion/confirmar', { token, contrasena: CLAVE_NUEVA });
    assert.equal(confirmacion.status, 200);
    assert.match((await confirmacion.json()).mensaje, /Contraseña actualizada/);
    const { rows: [actualizada] } = await pool.query(
      'SELECT contrasena_hash, version_sesiones FROM cuentas WHERE id = $1', [cuenta.id]);
    assert.notEqual(actualizada.contrasena_hash, cuenta.contrasena_hash);
    assert.equal(await verificarContrasena(CLAVE_NUEVA, actualizada.contrasena_hash), true);
    assert.equal(await verificarContrasena(CLAVE, actualizada.contrasena_hash), false);
    assert.equal(actualizada.version_sesiones, 8);

    const repetida = await enviar('/api/recuperacion/confirmar', { token, contrasena: 'Otra-Clave-Ficticia-2026' });
    assert.equal(repetida.status, 400);
    const { rows: [trasRepetir] } = await pool.query(
      'SELECT contrasena_hash, version_sesiones FROM cuentas WHERE id = $1', [cuenta.id]);
    assert.equal(trasRepetir.contrasena_hash, actualizada.contrasena_hash);
    assert.equal(trasRepetir.version_sesiones, 8, 'Un segundo intento no debe volver a incrementar la versión.');
  });
});

test('propósito incorrecto rechaza sin consumir el token correcto', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, buzon, enviar } = entorno;
    const correo = 'proposito.ficticia@example.test';
    const cuenta = await registrar(entorno, correo);

    assert.equal((await solicitar(entorno, '/api/verificacion/solicitar', correo)).status, 202);
    const tokenVerificacion = tokenDe(buzon[0], '/verificar');

    const cruzada = await enviar('/api/recuperacion/confirmar', {
      token: tokenVerificacion, contrasena: CLAVE_NUEVA
    });
    assert.equal(cruzada.status, 400);
    const { rows: [tokenIntacto] } = await pool.query(
      'SELECT consumido_en FROM tokens_cuenta WHERE huella = $1', [huellaToken(tokenVerificacion)]);
    assert.equal(tokenIntacto.consumido_en, null);
    const { rows: [cuentaIntacta] } = await pool.query(
      'SELECT contrasena_hash, correo_verificado_en, version_sesiones FROM cuentas WHERE id = $1', [cuenta.id]);
    assert.equal(cuentaIntacta.contrasena_hash, cuenta.contrasena_hash);
    assert.equal(cuentaIntacta.correo_verificado_en, null);
    assert.equal(cuentaIntacta.version_sesiones, 0);

    assert.equal((await enviar('/api/verificacion/confirmar', { token: tokenVerificacion })).status, 200);

    assert.equal((await solicitar(entorno, '/api/recuperacion/solicitar', correo)).status, 202);
    const tokenRecuperacion = tokenDe(buzon[1], '/recuperar');
    const cruzadaInversa = await enviar('/api/verificacion/confirmar', { token: tokenRecuperacion });
    assert.equal(cruzadaInversa.status, 400);
    const { rows: [tokenRecuperacionIntacto] } = await pool.query(
      'SELECT consumido_en FROM tokens_cuenta WHERE huella = $1', [huellaToken(tokenRecuperacion)]);
    assert.equal(tokenRecuperacionIntacto.consumido_en, null);
    assert.equal((await enviar('/api/recuperacion/confirmar', {
      token: tokenRecuperacion, contrasena: CLAVE_NUEVA
    })).status, 200);
  });
});

test('los enlaces vencidos se rechazan para verificación y recuperación', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, buzon, enviar, reloj } = entorno;
    const correo = 'vencimiento.ficticia@example.test';
    const cuenta = await registrar(entorno, correo);

    assert.equal((await solicitar(entorno, '/api/verificacion/solicitar', correo)).status, 202);
    const tokenVerificacion = tokenDe(buzon[0], '/verificar');
    reloj.avanzar(DURACION_TOKEN_MS.verificacion + 1);
    const verificacionVencida = await enviar('/api/verificacion/confirmar', { token: tokenVerificacion });
    assert.equal(verificacionVencida.status, 400);
    const { rows: [trasVencer] } = await pool.query(
      'SELECT correo_verificado_en FROM cuentas WHERE id = $1', [cuenta.id]);
    assert.equal(trasVencer.correo_verificado_en, null);

    assert.equal((await solicitar(entorno, '/api/recuperacion/solicitar', correo)).status, 202);
    const tokenRecuperacion = tokenDe(buzon[1], '/recuperar');
    reloj.avanzar(DURACION_TOKEN_MS.recuperacion + 1);
    const recuperacionVencida = await enviar('/api/recuperacion/confirmar', {
      token: tokenRecuperacion, contrasena: CLAVE_NUEVA
    });
    assert.equal(recuperacionVencida.status, 400);
    const { rows: [cuentaTrasVencer] } = await pool.query(
      'SELECT contrasena_hash, version_sesiones FROM cuentas WHERE id = $1', [cuenta.id]);
    assert.equal(cuentaTrasVencer.contrasena_hash, cuenta.contrasena_hash);
    assert.equal(cuentaTrasVencer.version_sesiones, 0);
  });
});

test('doble confirmación concurrente deja un solo ganador y un único incremento de versión', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, buzon, enviar } = entorno;
    const correo = 'concurrente.ficticia@example.test';
    const cuenta = await registrar(entorno, correo);
    assert.equal((await solicitar(entorno, '/api/recuperacion/solicitar', correo)).status, 202);
    const tokenRecuperacion = tokenDe(buzon[0], '/recuperar');

    const respuestas = await Promise.all([
      enviar('/api/recuperacion/confirmar', { token: tokenRecuperacion, contrasena: CLAVE_NUEVA }),
      enviar('/api/recuperacion/confirmar', { token: tokenRecuperacion, contrasena: CLAVE_NUEVA })
    ]);
    assert.deepEqual(respuestas.map(respuesta => respuesta.status).sort(), [200, 400]);
    const { rows: [cuentaFinal] } = await pool.query(
      'SELECT contrasena_hash, version_sesiones FROM cuentas WHERE id = $1', [cuenta.id]);
    assert.equal(cuentaFinal.version_sesiones, 1, 'La versión de sesiones debe incrementarse exactamente una vez.');
    assert.equal(await verificarContrasena(CLAVE_NUEVA, cuentaFinal.contrasena_hash), true);

    const correoVerificacion = 'concurrente.verificacion@example.test';
    await registrar(entorno, correoVerificacion);
    assert.equal((await solicitar(entorno, '/api/verificacion/solicitar', correoVerificacion)).status, 202);
    const tokenVerificacion = tokenDe(buzon[1], '/verificar');
    const verificaciones = await Promise.all([
      enviar('/api/verificacion/confirmar', { token: tokenVerificacion }),
      enviar('/api/verificacion/confirmar', { token: tokenVerificacion })
    ]);
    assert.deepEqual(verificaciones.map(respuesta => respuesta.status).sort(), [200, 400]);
  });
});

test('un fallo de entrega no deja token utilizable y mantiene la respuesta genérica', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, buzon, enviar, setFalloEntrega } = entorno;
    const correo = 'entrega.ficticia@example.test';
    const cuenta = await registrar(entorno, correo);

    setFalloEntrega(true);
    const verificacion = await solicitar(entorno, '/api/verificacion/solicitar', correo);
    assert.equal(verificacion.status, 202);
    assert.deepEqual(await verificacion.json(), { mensaje: RESPUESTA_VERIFICACION.mensaje });
    const recuperacion = await solicitar(entorno, '/api/recuperacion/solicitar', correo);
    assert.equal(recuperacion.status, 202);
    assert.deepEqual(await recuperacion.json(), { mensaje: RESPUESTA_RECUPERACION.mensaje });
    assert.equal(buzon.length, 0);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM tokens_cuenta')).rows[0].n, 0);
    const { rows: [intacta] } = await pool.query(
      'SELECT contrasena_hash, correo_verificado_en, version_sesiones FROM cuentas WHERE id = $1', [cuenta.id]);
    assert.equal(intacta.contrasena_hash, cuenta.contrasena_hash);
    assert.equal(intacta.correo_verificado_en, null);
    assert.equal(intacta.version_sesiones, 0);

    setFalloEntrega(false);
    const desconocido = await solicitar(entorno, '/api/verificacion/solicitar', 'no.existe@example.test');
    assert.equal(desconocido.status, 202);
    assert.deepEqual(await desconocido.json(), { mensaje: RESPUESTA_VERIFICACION.mensaje });
    assert.equal(buzon.length, 0);

    const reintento = await solicitar(entorno, '/api/verificacion/solicitar', correo);
    assert.equal(reintento.status, 202);
    assert.deepEqual(await reintento.json(), { mensaje: RESPUESTA_VERIFICACION.mensaje });
    assert.equal(buzon.length, 1, 'Tras recuperar la entrega debe emitirse un token nuevo.');
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM tokens_cuenta')).rows[0].n, 1);
  });
});

test('solicitudes conocidas y desconocidas comparten respuesta genérica y límite de reenvíos', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { buzon } = entorno;
    const correo = 'limite.ficticia@example.test';
    await registrar(entorno, correo);

    const primeraConocida = await solicitar(entorno, '/api/verificacion/solicitar', correo);
    assert.equal(primeraConocida.status, 202);
    const cuerpo = await primeraConocida.json();
    assert.deepEqual(cuerpo, { mensaje: RESPUESTA_VERIFICACION.mensaje });
    const desconocida = await solicitar(entorno, '/api/verificacion/solicitar', 'desconocida@example.test');
    assert.equal(desconocida.status, 202);
    assert.deepEqual(await desconocida.json(), cuerpo);

    for (let intento = 2; intento <= 3; intento++) {
      const respuesta = await solicitar(entorno, '/api/verificacion/solicitar', correo, {
        headers: { 'x-real-ip': `198.51.100.${intento}` }
      });
      assert.equal(respuesta.status, 202, `Reenvío ${intento}`);
      assert.deepEqual(await respuesta.json(), cuerpo);
    }
    assert.equal(buzon.length, 3);

    const excedido = await solicitar(entorno, '/api/verificacion/solicitar', correo, {
      headers: { 'x-real-ip': '198.51.100.9' }
    });
    assert.equal(excedido.status, 429);
    assert.equal(excedido.headers.get('retry-after'), '900');
    assert.equal(buzon.length, 3);
    assert.equal((await entorno.pool.query('SELECT count(*)::int AS n FROM tokens_cuenta')).rows[0].n, 3);

    const recuperacion = await solicitar(entorno, '/api/recuperacion/solicitar', correo);
    assert.equal(recuperacion.status, 202);
    assert.deepEqual(await recuperacion.json(), { mensaje: RESPUESTA_RECUPERACION.mensaje });
  });
});

test('rechaza correo inválido, token ausente y origen externo', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const { pool, buzon } = entorno;
    await registrar(entorno, 'validacion.ficticia@example.test');
    const invalido = await solicitar(entorno, '/api/verificacion/solicitar', 'sin-arroba');
    assert.equal(invalido.status, 422);
    const ausente = await entorno.enviar('/api/verificacion/confirmar', {});
    assert.equal(ausente.status, 400);
    const externo = await solicitar(entorno, '/api/recuperacion/solicitar', 'validacion.ficticia@example.test', {
      headers: { origin: 'https://otro.example.test' }
    });
    assert.equal(externo.status, 403);
    assert.equal(buzon.length, 0);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM tokens_cuenta')).rows[0].n, 0);
  });
});
