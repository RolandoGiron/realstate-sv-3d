import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../server.mjs';
import { readSettings } from '../../app/config.mjs';
import { createPool } from '../../app/db.mjs';
import { migrar } from '../../tools/migrar.mjs';
const urlBase = process.env.TEST_DATABASE_URL?.trim();
const sinBase = !urlBase;
const pendiente = 'Falta TEST_DATABASE_URL con un PostgreSQL de ensayo. Pendiente: ejecutar bash tools/casa.sh ensayo pruebas tests/T-018.test.mjs.';
const CLAVE = 'Clave-Ficticia-2026';
const ORIGEN = 'https://casa.ejemplo.test';
const REMITENTE = 'Casa Abierta <no-responder@casa.ejemplo.test>';
const RELOJ = '2026-12-21T12:00:00.000Z';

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

function crearServidor({ pool = null, mediosMuestra = false, almacenamiento = null } = {}) {
  const dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't018-'));
  const settings = readSettings({ DATA_DIR: dir, SITE_ORIGIN: ORIGEN, MAIL_FROM: REMITENTE, CASA_MEDIOS_MUESTRA: mediosMuestra ? "1" : "0" });
  const correo = {
    async enviarVerificacion() {},
    async enviarRecuperacion() {}
  };
  const server = createApp(settings, {
    clock: () => new Date(RELOJ),
    cuentasPool: pool,
    almacenamiento,
    correo
  });
  return { dir, settings, server, request: peticion(server) };
}

async function conEntorno(trabajo, { mediosMuestra = false, almacenamiento = null } = {}) {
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
    contexto = crearServidor({ pool, mediosMuestra, almacenamiento });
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

export { peticion, ORIGEN, sinBase, conEntorno, crearCuenta, abrirSesion, cerrarSesion, insertarResponsable, publicar, leerBorrador, editarBorrador, crearServidor };
