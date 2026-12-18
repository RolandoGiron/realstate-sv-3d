import test from 'node:test';
import assert from 'node:assert/strict';
import { argon2Sync, randomBytes } from 'node:crypto';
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
  PERMISOS_INICIALES_ANUNCIANTE,
  RESPUESTA_REGISTRO,
  verificarContrasena
} from '../app/cuentas.mjs';

// T-010 usa PostgreSQL de ensayo con TEST_DATABASE_URL y un esquema desechable por prueba.
// Sin esa configuración, las pruebas de base quedan omitidas con el comando pendiente; la
// vista SSR se comprueba siempre porque no necesita conexión.
const urlBase = process.env.TEST_DATABASE_URL?.trim();
const sinBase = !urlBase;
const pendiente = 'Falta TEST_DATABASE_URL con un PostgreSQL de ensayo. Pendiente: ejecutar bash tools/casa.sh ensayo pruebas tests/T-010.test.mjs.';
const CLAVE = 'Clave-Ficticia-2026';

function peticion(server, settings) {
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

function crearEntorno(server, settings) {
  const request = peticion(server, settings);
  const enviar = (payload, { ip = '203.0.113.10', headers = {} } = {}) => request('/api/registro', {
    method: 'POST',
    ip,
    headers: { 'content-type': 'application/json', origin: settings.origin, ...headers },
    body: JSON.stringify(payload)
  });
  return { request, enviar };
}

async function conEntorno(trabajo, { max = 10 } = {}) {
  const nombre = 't010_' + randomBytes(6).toString('hex');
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
    dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't010-'));
    const settings = readSettings({ DATA_DIR: dir });
    server = createApp(settings, { clock: () => new Date('2026-12-17T12:00:00Z'), cuentasPool: pool });
    const { request, enviar } = crearEntorno(server, settings);
    return await trabajo({ nombre, admin, pool, settings, request, enviar });
  } finally {
    if (server) server.emit('close');
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (pool) await pool.close().catch(() => {});
    if (creado) await admin.query(`DROP SCHEMA "${nombre}" CASCADE`).catch(() => {});
    await admin.close().catch(() => {});
  }
}

function comprobarHashIndependiente(contrasena, almacenado) {
  const partes = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9_-]+)\$([A-Za-z0-9_-]+)$/.exec(almacenado);
  assert.ok(partes, 'El hash debe tener formato PHC Argon2id.');
  const [, memory, passes, parallelism, sal, esperado] = partes;
  const resultado = argon2Sync('argon2id', {
    message: Buffer.from(contrasena, 'utf8'),
    nonce: Buffer.from(sal, 'base64url'),
    parallelism: Number(parallelism),
    tagLength: Buffer.from(esperado, 'base64url').length,
    memory: Number(memory),
    passes: Number(passes)
  });
  assert.equal(resultado.toString('base64url'), esperado);
}

test('GET /registro ofrece la vista SSR gratuita sin campos de pago', async () => {
  const dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't010-ssr-'));
  const settings = readSettings({ DATA_DIR: dir });
  const server = createApp(settings);
  try {
    const { request } = crearEntorno(server, settings);
    const pagina = await request('/registro');
    assert.equal(pagina.status, 200);
    assert.match(pagina.headers.get('content-type'), /^text\/html; charset=utf-8/);
    assert.equal(pagina.headers.get('cache-control'), 'no-cache');
    const html = await pagina.text();
    assert.match(html, /<form id="registro" method="post" action="\/api\/registro">/);
    assert.match(html, /<input type="email" name="correo" autocomplete="email" required maxlength="254"/);
    assert.match(html, /<input type="password" name="contrasena" autocomplete="new-password" required minlength="8" maxlength="128"/);
    assert.match(html, /<script type="module" src="\/registro\.js"><\/script>/);
    assert.match(html, /<link rel="stylesheet" href="\/casa\.css">/);
    assert.match(html, /Registro gratuito/);
    assert.match(html, /no pedimos datos de pago/);
    assert.match(html, /Crear cuenta gratis/);
    assert.equal((html.match(/type="password"/g) || []).length, 1);
    for (const campo of ['tarjeta', 'cvv', 'cvc', 'iban', 'pago', 'transferencia']) {
      assert.doesNotMatch(html, new RegExp(`name=["']${campo}`, 'i'));
    }

    const script = await request('/registro.js');
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /^text\/javascript; charset=utf-8/);
    const fuente = await script.text();
    assert.match(fuente, /fetch\('\/api\/registro'/);
    assert.match(fuente, /JSON\.stringify\(\{ correo, contrasena \}\)/);

    const head = await request('/registro', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  } finally {
    server.emit('close');
    rmSync(dir, { recursive: true, force: true });
  }
});

test('altas simultáneas de un correo crean una sola cuenta y un hash Argon2id comprobable', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async ({ pool, enviar }) => {
    const variantes = [
      'Persona.Ficticia@Example.TEST',
      ' persona.ficticia@example.test ',
      'PERSONA.FICTICIA@EXAMPLE.TEST',
      'Persona.Ficticia@Example.test',
      'persona.ficticia@EXAMPLE.TEST'
    ];
    const respuestas = await Promise.all(variantes.map(correo => enviar({ correo, contrasena: CLAVE })));
    for (const respuesta of respuestas) {
      assert.equal(respuesta.status, 202);
      assert.deepEqual(await respuesta.json(), { mensaje: RESPUESTA_REGISTRO.mensaje });
    }

    const { rows } = await pool.query('SELECT * FROM cuentas ORDER BY id');
    assert.equal(rows.length, 1, 'Las altas simultáneas y las variantes de mayúsculas generan una sola cuenta.');
    const [cuenta] = rows;
    assert.equal(cuenta.correo, 'persona.ficticia@example.test');
    assert.equal(cuenta.rol, 'anunciante');
    assert.deepEqual(cuenta.permisos, [...PERMISOS_INICIALES_ANUNCIANTE]);
    assert.match(cuenta.contrasena_hash,
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    assert.ok(!JSON.stringify(cuenta).includes(CLAVE), 'La fila no debe conservar la contraseña en claro.');
    assert.equal(await verificarContrasena(CLAVE, cuenta.contrasena_hash), true);
    assert.equal(await verificarContrasena('Otra-Clave-Ficticia-2026', cuenta.contrasena_hash), false);
    comprobarHashIndependiente(CLAVE, cuenta.contrasena_hash);
  });
});

test('correo nuevo y ya registrado reciben la misma respuesta genérica 202 sin sobrescribir la contraseña', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async ({ pool, enviar }) => {
    const primero = await enviar({ correo: 'Ana.Ficticia@Example.TEST', contrasena: 'Primera-Clave-2026' });
    assert.equal(primero.status, 202);
    const cuerpoPrimero = await primero.json();
    assert.deepEqual(cuerpoPrimero, { mensaje: RESPUESTA_REGISTRO.mensaje });
    assert.deepEqual(Object.keys(cuerpoPrimero), ['mensaje']);

    const repetido = await enviar({ correo: 'ANA.FICTICIA@EXAMPLE.TEST', contrasena: 'Segunda-Clave-2026' });
    assert.equal(repetido.status, 202);
    assert.deepEqual(await repetido.json(), cuerpoPrimero);

    const otra = await enviar({ correo: 'otra.persona@example.test', contrasena: 'Primera-Clave-2026' });
    assert.equal(otra.status, 202);
    assert.deepEqual(await otra.json(), cuerpoPrimero);

    const { rows } = await pool.query('SELECT correo, contrasena_hash FROM cuentas ORDER BY correo');
    assert.equal(rows.length, 2);
    const ana = rows.find(fila => fila.correo === 'ana.ficticia@example.test');
    const otraCuenta = rows.find(fila => fila.correo === 'otra.persona@example.test');
    assert.ok(ana && otraCuenta);
    assert.equal(await verificarContrasena('Primera-Clave-2026', ana.contrasena_hash), true);
    assert.equal(await verificarContrasena('Segunda-Clave-2026', ana.contrasena_hash), false,
      'Un alta repetida no debe reemplazar la contraseña original.');
    assert.notEqual(ana.contrasena_hash, otraCuenta.contrasena_hash,
      'La sal aleatoria produce hashes distintos para la misma contraseña.');
    const salDe = hash => hash.split('$')[4];
    assert.notEqual(salDe(ana.contrasena_hash), salDe(otraCuenta.contrasena_hash));
  });
});

test('rechaza correos y contraseñas inválidos con 422 y orígenes externos con 403', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async ({ pool, enviar }) => {
    const invalidos = [
      {},
      { correo: 123, contrasena: CLAVE },
      { correo: 'sin-arroba', contrasena: CLAVE },
      { correo: 'a@b', contrasena: CLAVE },
      { correo: 'a..b@example.test', contrasena: CLAVE },
      { correo: '.a@example.test', contrasena: CLAVE },
      { correo: 'a.@example.test', contrasena: CLAVE },
      { correo: 'dos palabras@example.test', contrasena: CLAVE },
      { correo: '<persona>@example.test', contrasena: CLAVE },
      { correo: `${'a'.repeat(250)}@example.test`, contrasena: CLAVE },
      { correo: 'sin.clave@example.test' },
      { correo: 'clave.corta@example.test', contrasena: 'corta' },
      { correo: 'clave.larga@example.test', contrasena: 'x'.repeat(129) },
      { correo: 'clave.nula@example.test', contrasena: 12345678 },
      ['correo', CLAVE],
      null
    ];
    for (const [indice, payload] of invalidos.entries()) {
      const respuesta = await enviar(payload, { ip: `198.51.100.${indice + 1}` });
      assert.equal(respuesta.status, 422, `Caso inválido ${indice}`);
      assert.match((await respuesta.json()).error, /correo|contraseña|Revisa/);
    }
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM cuentas')).rows[0].n, 0);

    const externo = await enviar({ correo: 'origen@example.test', contrasena: CLAVE }, {
      ip: '198.51.100.200',
      headers: { origin: 'https://otro.example.test' }
    });
    assert.equal(externo.status, 403);
    const cruzado = await enviar({ correo: 'origen@example.test', contrasena: CLAVE }, {
      ip: '198.51.100.201',
      headers: { 'sec-fetch-site': 'cross-site' }
    });
    assert.equal(cruzado.status, 403);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM cuentas')).rows[0].n, 0);
  });
});

test('ignora un rol administrativo inyectado y asigna en servidor los permisos del anunciante', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async ({ pool, enviar }) => {
    const respuesta = await enviar({
      correo: 'intento.admin@example.test',
      contrasena: CLAVE,
      rol: 'administrador',
      permisos: ['administrar', 'todo'],
      administrador: true,
      perfil: 'administrador'
    });
    assert.equal(respuesta.status, 202);
    assert.deepEqual(await respuesta.json(), { mensaje: RESPUESTA_REGISTRO.mensaje });

    const { rows: [cuenta] } = await pool.query(
      'SELECT correo, contrasena_hash, rol, permisos FROM cuentas WHERE correo = $1',
      ['intento.admin@example.test']);
    assert.ok(cuenta);
    assert.equal(cuenta.rol, 'anunciante');
    assert.deepEqual(cuenta.permisos, [...PERMISOS_INICIALES_ANUNCIANTE]);
    assert.equal(cuenta.permisos.includes('administrar'), false);
    assert.equal(await verificarContrasena(CLAVE, cuenta.contrasena_hash), true);
  });
});

test('limita intentos por cuenta y por origen con 429 sin crear cuentas extra', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async ({ pool, enviar }) => {
    // Límite por cuenta: cinco intentos válidos desde orígenes distintos; el sexto se detiene.
    for (let intento = 0; intento < 5; intento++) {
      const respuesta = await enviar(
        { correo: 'limite.cuenta@example.test', contrasena: CLAVE },
        { ip: `198.51.100.${10 + intento}` }
      );
      assert.equal(respuesta.status, 202, `Intento ${intento + 1}`);
      assert.deepEqual(await respuesta.json(), { mensaje: RESPUESTA_REGISTRO.mensaje });
    }
    const porCuenta = await enviar(
      { correo: 'LIMITE.CUENTA@EXAMPLE.TEST', contrasena: CLAVE },
      { ip: '198.51.100.20' }
    );
    assert.equal(porCuenta.status, 429);
    assert.equal(porCuenta.headers.get('retry-after'), '900');
    assert.equal((await pool.query(
      "SELECT count(*)::int AS n FROM cuentas WHERE correo = 'limite.cuenta@example.test'"
    )).rows[0].n, 1);

    // Límite por origen: diez intentos inválidos desde una IP; el undécimo se detiene aunque cambie la cuenta.
    const origen = '203.0.113.77';
    for (let intento = 0; intento < 10; intento++) {
      const respuesta = await enviar(
        { correo: `invalido-${intento}`, contrasena: CLAVE },
        { ip: origen }
      );
      assert.equal(respuesta.status, 422);
    }
    const porOrigen = await enviar(
      { correo: 'origen.limite@example.test', contrasena: CLAVE },
      { ip: origen }
    );
    assert.equal(porOrigen.status, 429);
    assert.equal(porOrigen.headers.get('retry-after'), '900');

    const desdeOtroOrigen = await enviar(
      { correo: 'origen.limite@example.test', contrasena: CLAVE },
      { ip: '203.0.113.78' }
    );
    assert.equal(desdeOtroOrigen.status, 202);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM cuentas')).rows[0].n, 2);
  });
});
