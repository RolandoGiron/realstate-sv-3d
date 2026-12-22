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
  CAMPOS_PERFIL, CAMPOS_PERFIL_PRIVADOS, CAMPOS_PERFIL_PUBLICOS, MENSAJES_PERFIL,
  PERMISOS_INICIALES_ANUNCIANTE, TIPOS_PERFIL, perfilPublico, validarPerfil
} from '../app/cuentas.mjs';

// T-014 usa PostgreSQL de ensayo con TEST_DATABASE_URL y un esquema desechable por prueba.
// Todas las cuentas, perfiles, correos y valores son ficticios; nunca se imprimen cookies,
// tokens ni enlaces. La validación pura y el rechazo sin sesión no requieren base de datos.
const urlBase = process.env.TEST_DATABASE_URL?.trim();
const sinBase = !urlBase;
const pendiente = 'Falta TEST_DATABASE_URL con un PostgreSQL de ensayo. Pendiente: ejecutar bash tools/casa.sh ensayo pruebas tests/T-014.test.mjs.';
const CLAVE = 'Clave-Ficticia-2026';
const ORIGEN = 'https://casa.ejemplo.test';
const REMITENTE = 'Casa Abierta <no-responder@casa.ejemplo.test>';
const RELOJ = '2026-12-21T12:00:00.000Z';

const PERFILES_FICTICIOS = Object.freeze({
  propietario: {
    tipo: 'propietario',
    nombreVisible: '  Ana   Ficticia  ',
    descripcionPublica: 'Vendo mi casa en San Salvador.',
    contactoCorreo: 'Ana.Contacto@Example.TEST',
    contactoMovil: '7000 0001'
  },
  corredor: {
    tipo: 'corredor',
    nombreVisible: 'Beto Corredor Ficticio',
    descripcionPublica: 'Acompaño ventas y alquileres.',
    contactoCorreo: 'beto.contacto@example.test',
    contactoMovil: '+503 7000 0002'
  },
  inmobiliaria: {
    tipo: 'inmobiliaria',
    nombreVisible: 'Inmobiliaria Ficticia SV',
    descripcionPublica: 'Casas verificadas en todo el país.',
    contactoCorreo: 'contacto@inmobiliaria-ficticia.test',
    contactoMovil: '+50370000003'
  }
});

const PERFIL_ESPERADO = Object.freeze({
  propietario: {
    tipo: 'propietario',
    nombreVisible: 'Ana Ficticia',
    descripcionPublica: 'Vendo mi casa en San Salvador.',
    contactoCorreo: 'ana.contacto@example.test',
    contactoMovil: '+50370000001'
  },
  corredor: {
    tipo: 'corredor',
    nombreVisible: 'Beto Corredor Ficticio',
    descripcionPublica: 'Acompaño ventas y alquileres.',
    contactoCorreo: 'beto.contacto@example.test',
    contactoMovil: '+50370000002'
  },
  inmobiliaria: {
    tipo: 'inmobiliaria',
    nombreVisible: 'Inmobiliaria Ficticia SV',
    descripcionPublica: 'Casas verificadas en todo el país.',
    contactoCorreo: 'contacto@inmobiliaria-ficticia.test',
    contactoMovil: '+50370000003'
  }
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

function crearServidor({ pool = null, buzon = [] } = {}) {
  const dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't014-'));
  const settings = readSettings({ DATA_DIR: dir, SITE_ORIGIN: ORIGEN, MAIL_FROM: REMITENTE });
  const correo = {
    async enviarVerificacion({ para, token }) { buzon.push({ tipo: 'verificacion', para, token }); },
    async enviarRecuperacion({ para, token }) { buzon.push({ tipo: 'recuperacion', para, token }); }
  };
  const server = createApp(settings, {
    clock: () => new Date(RELOJ),
    cuentasPool: pool,
    correo
  });
  return { dir, settings, server, buzon, request: peticion(server) };
}

async function conEntorno(trabajo) {
  const nombre = 't014_' + randomBytes(6).toString('hex');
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
      nombre, admin, pool, settings, request, buzon: contexto.buzon, json,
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
    `SELECT id::text AS id, correo, rol, permisos, estado, perfil_tipo, nombre_visible
     FROM cuentas WHERE correo = $1`, [correo.toLowerCase()]);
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

async function cerrarSesion(entorno, sesion, { ip = '203.0.113.30' } = {}) {
  const respuesta = await entorno.request('/api/sesiones/actual', {
    method: 'DELETE',
    ip,
    headers: { origin: entorno.settings.origin, cookie: sesion.cookie, 'x-csrf-token': sesion.csrf }
  });
  assert.equal(respuesta.status, 200);
  await respuesta.text();
}

function leerPerfil(entorno, sesion, { ip = '203.0.113.40', ruta = '/api/perfil' } = {}) {
  return entorno.request(ruta, { ip, headers: { cookie: sesion.cookie } });
}

function guardarPerfil(entorno, sesion, datos, { ip = '203.0.113.50', headers = {}, ruta = '/api/perfil' } = {}) {
  return entorno.json(ruta, 'PATCH', datos, {
    ip,
    headers: { cookie: sesion.cookie, 'x-csrf-token': sesion.csrf, ...headers }
  });
}

async function filaPerfil(entorno, cuentaId) {
  const { rows: [fila] } = await entorno.pool.query(
    `SELECT correo, rol, permisos, estado, perfil_tipo, nombre_visible, descripcion_publica,
            contacto_correo, contacto_movil, perfil_actualizado_en
     FROM cuentas WHERE id = $1::uuid`, [cuentaId]);
  return fila;
}

function plano(perfil) {
  return { ...perfil.publico, ...perfil.privado };
}

function escapar(texto) {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test('sin sesión el panel y el perfil responden 401 y la validación ignora campos ajenos', async () => {
  const { server, request, dir } = crearServidor();
  try {
    for (const ruta of ['/mis-propiedades', '/api/perfil']) {
      const respuesta = await request(ruta);
      assert.equal(respuesta.status, 401, ruta);
      assert.deepEqual(await respuesta.json(), { error: 'Inicia sesión para continuar.' });
      assert.equal(respuesta.headers.get('cache-control'), 'no-store');
    }
    const escritura = await request('/api/perfil', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', origin: ORIGEN },
      body: JSON.stringify(PERFILES_FICTICIOS.propietario)
    });
    assert.equal(escritura.status, 401);
    assert.deepEqual(await escritura.json(), { error: 'Inicia sesión para continuar.' });
    assert.equal((await request('/perfil.js')).status, 200);

    // La validación pura normaliza, ignora lo que no es del perfil y conserva lo vigente.
    assert.deepEqual([...TIPOS_PERFIL], ['propietario', 'corredor', 'inmobiliaria']);
    assert.deepEqual([...CAMPOS_PERFIL_PUBLICOS], ['tipo', 'nombreVisible', 'descripcionPublica']);
    assert.deepEqual([...CAMPOS_PERFIL_PRIVADOS], ['contactoCorreo', 'contactoMovil']);
    const normal = validarPerfil(PERFILES_FICTICIOS.propietario);
    assert.deepEqual(normal.campos, {});
    assert.deepEqual(normal.valores, PERFIL_ESPERADO.propietario);

    const inyectado = validarPerfil({
      rol: 'administrador', permisos: ['administrar'], cuentaId: '00000000-0000-4000-8000-000000000001',
      estado: 'suspendida', correo: 'otro@example.test', tipo: 'corredor', nombreVisible: 'Beto Ficticio'
    });
    assert.deepEqual(inyectado.campos, {});
    assert.deepEqual(Object.keys(inyectado.valores).sort(), [...CAMPOS_PERFIL].sort());
    assert.equal(inyectado.valores.tipo, 'corredor');
    assert.equal('rol' in inyectado.valores, false);
    assert.equal('cuentaId' in inyectado.valores, false);
    assert.equal('correo' in inyectado.valores, false);

    const parcial = validarPerfil({ contactoMovil: '+503 7000 0009' }, PERFIL_ESPERADO.corredor);
    assert.deepEqual(parcial.campos, {});
    assert.deepEqual(parcial.valores, { ...PERFIL_ESPERADO.corredor, contactoMovil: '+50370000009' });

    const vacio = validarPerfil({ nombreVisible: 'Ana', descripcionPublica: '', contactoCorreo: '', contactoMovil: '' },
      { tipo: 'propietario' });
    assert.deepEqual(vacio.campos, {});
    assert.deepEqual(vacio.valores, {
      tipo: 'propietario', nombreVisible: 'Ana', descripcionPublica: null,
      contactoCorreo: null, contactoMovil: null
    });

    for (const entrada of [null, 'texto', 42, ['propietario']]) {
      assert.throws(() => validarPerfil(entrada), error => error.status === 422);
    }
    for (const [campo, valor] of [
      ['tipo', 'administrador'], ['tipo', ''], ['tipo', 7], ['tipo', null],
      ['nombreVisible', 'A'], ['nombreVisible', 'x'.repeat(81)], ['nombreVisible', 'Ana <script>'],
      ['descripcionPublica', 'y'.repeat(501)], ['contactoCorreo', 'sin-correo'],
      ['contactoCorreo', 'a..b@example.test'], ['contactoMovil', '123'], ['contactoMovil', '50370000000']
    ]) {
      const base = { tipo: 'propietario', nombreVisible: 'Ana Ficticia' };
      const resultado = validarPerfil({ ...base, [campo]: valor });
      assert.ok(resultado.campos[campo], `${campo}=${String(valor)} debe rechazarse`);
      assert.equal(resultado.campos[campo], MENSAJES_PERFIL[campo]);
    }
    // Un tipo sin nombre visible, o al revés, no forma un perfil publicable.
    assert.deepEqual(validarPerfil({ tipo: 'corredor' }).campos, { nombreVisible: MENSAJES_PERFIL.nombreVisible });
    assert.deepEqual(validarPerfil({ nombreVisible: 'Ana Ficticia' }).campos, { tipo: MENSAJES_PERFIL.tipo });

    const perfil = {
      publico: { tipo: 'corredor', nombreVisible: 'Beto', descripcionPublica: 'Acompaño ventas.' },
      privado: { contactoCorreo: 'beto@example.test', contactoMovil: '+50370000002' }
    };
    assert.deepEqual(perfilPublico(perfil), {
      tipo: 'corredor', nombreVisible: 'Beto', descripcionPublica: 'Acompaño ventas.'
    });
    assert.equal(JSON.stringify(perfilPublico(perfil)).includes('beto@example.test'), false);
    assert.equal(JSON.stringify(perfilPublico(perfil)).includes('+50370000002'), false);
  } finally {
    server.emit('close');
    rmSync(dir, { recursive: true, force: true });
  }
});

test('propietario, corredor e inmobiliaria guardan su perfil y lo reabren tras volver a ingresar', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const reaperturas = [];
    for (const [indice, tipo] of ['propietario', 'corredor', 'inmobiliaria'].entries()) {
      const correo = `${tipo}.ficticio@example.test`;
      const cuenta = await crearCuenta(entorno, correo, `198.51.100.${11 + indice}`);
      const sesion = await abrirSesion(entorno, correo, { ip: `203.0.113.${21 + indice}` });
      assert.equal(sesion.usuario.rol, 'anunciante');
      assert.equal(sesion.usuario.correoVerificado, false);

      const guardado = await guardarPerfil(entorno, sesion, PERFILES_FICTICIOS[tipo], { ip: `203.0.113.${31 + indice}` });
      assert.equal(guardado.status, 200);
      const cuerpo = await guardado.json();
      assert.equal(cuerpo.mensaje, 'Perfil guardado.');
      assert.equal(cuerpo.perfil.cuentaId, cuenta.id);
      assert.equal(cuerpo.perfil.completo, true);
      assert.equal(cuerpo.perfil.verificacionPendiente, true);
      assert.deepEqual(plano(cuerpo.perfil), PERFIL_ESPERADO[tipo]);
      assert.equal('rol' in cuerpo.perfil, false);

      await cerrarSesion(entorno, sesion, { ip: `203.0.113.${41 + indice}` });
      const reabierta = await abrirSesion(entorno, correo, { ip: `203.0.113.${51 + indice}` });
      const lectura = await leerPerfil(entorno, reabierta, { ip: `203.0.113.${61 + indice}` });
      assert.equal(lectura.status, 200);
      const leido = await lectura.json();
      assert.deepEqual(plano(leido.perfil), PERFIL_ESPERADO[tipo]);
      assert.equal(leido.perfil.cuentaId, cuenta.id);
      assert.equal(leido.csrfToken, reabierta.csrf);
      assert.equal(new Date(leido.perfil.actualizadoEn).toISOString(), RELOJ);

      const panel = await leerPerfil(entorno, reabierta, { ip: `203.0.113.${71 + indice}`, ruta: '/mis-propiedades' });
      assert.equal(panel.status, 200);
      assert.match(panel.headers.get('content-type'), /^text\/html; charset=utf-8/);
      assert.equal(panel.headers.get('cache-control'), 'no-store');
      const html = await panel.text();
      assert.match(html, new RegExp(`value="${escapar(PERFIL_ESPERADO[tipo].nombreVisible)}"`));
      assert.match(html, new RegExp(`<option value="${tipo}" selected>`));
      assert.match(html, new RegExp(`value="${escapar(PERFIL_ESPERADO[tipo].contactoCorreo)}"`));
      assert.match(html, new RegExp(`value="${escapar(PERFIL_ESPERADO[tipo].contactoMovil)}"`));
      assert.equal(html.includes(reabierta.token), false);
      assert.equal(html.includes(reabierta.csrf), false);

      const fila = await filaPerfil(entorno, cuenta.id);
      assert.equal(fila.perfil_tipo, tipo);
      assert.equal(fila.nombre_visible, PERFIL_ESPERADO[tipo].nombreVisible);
      assert.equal(fila.contacto_correo, PERFIL_ESPERADO[tipo].contactoCorreo);
      assert.equal(fila.contacto_movil, PERFIL_ESPERADO[tipo].contactoMovil);
      reaperturas.push(`${tipo}=${leido.perfil.publico.nombreVisible}/${leido.perfil.publico.tipo}/`
        + `${leido.perfil.privado.contactoCorreo}/${leido.perfil.privado.contactoMovil}`);
    }
    t.diagnostic('Reapertura T-014 tras cerrar sesión y volver a ingresar: ' + reaperturas.join('; '));
  });
});

test('rechaza el tipo inválido y conserva los valores válidos junto al mensaje de cada campo', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correo = 'errores.ficticios@example.test';
    const cuenta = await crearCuenta(entorno, correo, '198.51.100.21');
    const sesion = await abrirSesion(entorno, correo, { ip: '203.0.113.81' });

    const inicial = await leerPerfil(entorno, sesion);
    const vacio = (await inicial.json()).perfil;
    assert.equal(vacio.completo, false);
    assert.deepEqual(plano(vacio), {
      tipo: null, nombreVisible: null, descripcionPublica: null, contactoCorreo: null, contactoMovil: null
    });

    // Tipo inválido con el resto de campos válidos: se conservan los válidos y se señala el tipo.
    for (const tipo of ['administrador', 'agencia', '', 'PROPIETARIOS', 7, 'propietario;drop']) {
      const respuesta = await guardarPerfil(entorno, sesion, {
        ...PERFILES_FICTICIOS.corredor, tipo
      });
      assert.equal(respuesta.status, 422, `tipo=${String(tipo)}`);
      const cuerpo = await respuesta.json();
      assert.equal(cuerpo.error, 'Revisa los datos del perfil.');
      assert.deepEqual(cuerpo.campos, { tipo: MENSAJES_PERFIL.tipo });
      assert.deepEqual(cuerpo.valores, { ...PERFIL_ESPERADO.corredor, tipo: null });
      const fila = await filaPerfil(entorno, cuenta.id);
      assert.equal(fila.perfil_tipo, null);
      assert.equal(fila.nombre_visible, null);
      assert.equal(fila.contacto_correo, null);
    }

    // Varios campos con error a la vez: cada mensaje queda asociado a su campo.
    const multiple = await guardarPerfil(entorno, sesion, {
      tipo: 'administrador',
      nombreVisible: 'Ana Ficticia',
      descripcionPublica: 'Descripción válida.',
      contactoCorreo: 'sin-correo',
      contactoMovil: '123'
    });
    assert.equal(multiple.status, 422);
    const cuerpoMultiple = await multiple.json();
    assert.deepEqual(Object.keys(cuerpoMultiple.campos).sort(), ['contactoCorreo', 'contactoMovil', 'tipo']);
    assert.equal(cuerpoMultiple.campos.contactoCorreo, MENSAJES_PERFIL.contactoCorreo);
    assert.equal(cuerpoMultiple.campos.contactoMovil, MENSAJES_PERFIL.contactoMovil);
    assert.deepEqual(cuerpoMultiple.valores, {
      tipo: null,
      nombreVisible: 'Ana Ficticia',
      descripcionPublica: 'Descripción válida.',
      contactoCorreo: null,
      contactoMovil: null
    });

    // Un tipo sin nombre visible no se guarda: el mensaje cae en el campo que falta.
    const incoherente = await guardarPerfil(entorno, sesion, { tipo: 'corredor' });
    assert.equal(incoherente.status, 422);
    assert.deepEqual((await incoherente.json()).campos, { nombreVisible: MENSAJES_PERFIL.nombreVisible });

    const cuerpoInvalido = await entorno.request('/api/perfil', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', origin: entorno.settings.origin, cookie: sesion.cookie, 'x-csrf-token': sesion.csrf },
      body: 'no-es-json'
    });
    assert.equal(cuerpoInvalido.status, 400);

    const guardado = await guardarPerfil(entorno, sesion, PERFILES_FICTICIOS.corredor);
    assert.equal(guardado.status, 200);
    const perfil = (await guardado.json()).perfil;
    // Un error posterior conserva en la respuesta los valores vigentes del perfil guardado.
    const posterior = await guardarPerfil(entorno, sesion, { ...PERFILES_FICTICIOS.corredor, tipo: 'administrador' });
    assert.equal(posterior.status, 422);
    const cuerpoPosterior = await posterior.json();
    assert.deepEqual(cuerpoPosterior.campos, { tipo: MENSAJES_PERFIL.tipo });
    assert.deepEqual(cuerpoPosterior.valores, { ...PERFIL_ESPERADO.corredor, tipo: 'corredor' });
    const fila = await filaPerfil(entorno, cuenta.id);
    assert.equal(fila.perfil_tipo, 'corredor');
    assert.equal(fila.nombre_visible, PERFIL_ESPERADO.corredor.nombreVisible);
    assert.deepEqual(plano(perfil), PERFIL_ESPERADO.corredor);

    t.diagnostic('Errores T-014: tipo inválido 422 con campos.tipo y valores válidos conservados; '
      + 'tres campos con error 422; tipo sin nombre visible 422; cuerpo no JSON 400; perfil vigente intacto.');
  });
});

test('la cuenta se resuelve desde la sesión y el rol administrativo enviado no cambia nada', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const propia = await crearCuenta(entorno, 'propia.ficticia@example.test', '198.51.100.31');
    const ajena = await crearCuenta(entorno, 'ajena.ficticia@example.test', '198.51.100.32');
    const sesion = await abrirSesion(entorno, 'propia.ficticia@example.test', { ip: '203.0.113.91' });
    const sesionAjena = await abrirSesion(entorno, 'ajena.ficticia@example.test', { ip: '203.0.113.92' });
    await guardarPerfil(entorno, sesionAjena, PERFILES_FICTICIOS.inmobiliaria, { ip: '203.0.113.93' });
    const filaAjena = await filaPerfil(entorno, ajena.id);
    assert.equal(filaAjena.perfil_tipo, 'inmobiliaria');

    // Cambio de cuenta ajena: el cuerpo y la consulta no eligen la cuenta.
    const cruzada = await guardarPerfil(entorno, sesion, {
      ...PERFILES_FICTICIOS.propietario,
      cuentaId: ajena.id,
      id: ajena.id,
      propietario: ajena.id,
      correo: 'ajena.ficticia@example.test'
    });
    assert.equal(cruzada.status, 200);
    const cuerpoCruzado = await cruzada.json();
    assert.equal(cuerpoCruzado.perfil.cuentaId, propia.id);
    assert.deepEqual(plano(cuerpoCruzado.perfil), PERFIL_ESPERADO.propietario);
    assert.equal(cuerpoCruzado.perfil.correo, 'propia.ficticia@example.test');
    const filaPropia = await filaPerfil(entorno, propia.id);
    assert.equal(filaPropia.perfil_tipo, 'propietario');
    const filaAjenaDespues = await filaPerfil(entorno, ajena.id);
    assert.deepEqual(filaAjenaDespues, filaAjena);

    const lecturaCruzada = await leerPerfil(entorno, sesion, { ruta: `/api/perfil?cuentaId=${ajena.id}` });
    assert.equal(lecturaCruzada.status, 200);
    const cuerpoLectura = await lecturaCruzada.json();
    assert.equal(cuerpoLectura.perfil.cuentaId, propia.id);
    assert.deepEqual(plano(cuerpoLectura.perfil), PERFIL_ESPERADO.propietario);

    const panelAjeno = await leerPerfil(entorno, sesion, { ruta: `/mis-propiedades?cuentaId=${ajena.id}` });
    assert.equal(panelAjeno.status, 200);
    const htmlAjeno = await panelAjeno.text();
    assert.match(htmlAjeno, /propia\.ficticia@example\.test/);
    assert.equal(htmlAjeno.includes('ajena.ficticia@example.test'), false);

    // Envío de rol administrativo: se ignora y la cuenta conserva su rol y permisos.
    const escalada = await guardarPerfil(entorno, sesion, {
      ...PERFILES_FICTICIOS.propietario,
      rol: 'administrador',
      permisos: ['administrar', 'publicar'],
      estado: 'suspendida',
      correoVerificado: true
    });
    assert.equal(escalada.status, 200);
    const cuerpoEscalada = await escalada.json();
    assert.equal('rol' in cuerpoEscalada.perfil, false);
    assert.equal('permisos' in cuerpoEscalada.perfil, false);
    assert.equal(cuerpoEscalada.perfil.correoVerificado, false);
    const filaEscalada = await filaPerfil(entorno, propia.id);
    assert.equal(filaEscalada.rol, 'anunciante');
    assert.deepEqual(filaEscalada.permisos, [...PERMISOS_INICIALES_ANUNCIANTE]);
    assert.equal(filaEscalada.estado, 'activa');
    assert.equal(filaEscalada.correo, 'propia.ficticia@example.test');

    const admin = await entorno.request('/admin', { headers: { cookie: sesion.cookie } });
    assert.equal(admin.status, 403);
    assert.deepEqual(await admin.json(), { error: 'No tienes acceso a la administración.' });
    const operacion = await entorno.request('/api/admin/cuentas', {
      method: 'POST',
      headers: { origin: entorno.settings.origin, cookie: sesion.cookie, 'x-csrf-token': sesion.csrf }
    });
    assert.equal(operacion.status, 403);

    t.diagnostic('Aislamiento T-014: PATCH con cuentaId ajeno escribió en la cuenta de la sesión; '
      + 'GET con cuentaId ajeno devolvió el perfil propio; rol administrador enviado conservó rol anunciante, '
      + 'permisos iniciales y estado activa; /admin 403 y /api/admin 403.');
  });
});

test('la escritura del perfil exige origen, sesión y token CSRF, y una cuenta suspendida no opera', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correo = 'seguridad.ficticia@example.test';
    const cuenta = await crearCuenta(entorno, correo, '198.51.100.41');
    const sesion = await abrirSesion(entorno, correo, { ip: '203.0.113.101' });

    const sinCsrf = await entorno.json('/api/perfil', 'PATCH', PERFILES_FICTICIOS.corredor, {
      ip: '203.0.113.102', headers: { cookie: sesion.cookie }
    });
    assert.equal(sinCsrf.status, 403);
    assert.deepEqual(await sinCsrf.json(), { error: 'Falta o no coincide el token CSRF.' });

    const csrfAjeno = await entorno.json('/api/perfil', 'PATCH', PERFILES_FICTICIOS.corredor, {
      ip: '203.0.113.103', headers: { cookie: sesion.cookie, 'x-csrf-token': 'token-ficticio-invalido' }
    });
    assert.equal(csrfAjeno.status, 403);

    const origenAjeno = await guardarPerfil(entorno, sesion, PERFILES_FICTICIOS.corredor, {
      ip: '203.0.113.104', headers: { origin: 'https://otro.example.test' }
    });
    assert.equal(origenAjeno.status, 403);
    assert.deepEqual(await origenAjeno.json(), { error: 'Abre el formulario de perfil desde esta página.' });

    const sinSesion = await entorno.json('/api/perfil', 'PATCH', PERFILES_FICTICIOS.corredor, { ip: '203.0.113.105' });
    assert.equal(sinSesion.status, 401);

    const sinJson = await entorno.request('/api/perfil', {
      method: 'PATCH',
      ip: '203.0.113.106',
      headers: { 'content-type': 'text/plain', origin: entorno.settings.origin, cookie: sesion.cookie, 'x-csrf-token': sesion.csrf },
      body: 'texto'
    });
    assert.equal(sinJson.status, 415);

    const fila = await filaPerfil(entorno, cuenta.id);
    assert.equal(fila.perfil_tipo, null);

    await entorno.pool.query(
      `UPDATE cuentas SET estado = 'suspendida', suspendida_en = $2 WHERE id = $1::uuid`,
      [cuenta.id, RELOJ]
    );
    for (const ruta of ['/mis-propiedades', '/api/perfil']) {
      const respuesta = await leerPerfil(entorno, sesion, { ip: '203.0.113.107', ruta });
      assert.equal(respuesta.status, 403, ruta);
      assert.deepEqual(await respuesta.json(), { error: 'La cuenta no está activa.' });
    }
    const escritura = await guardarPerfil(entorno, sesion, PERFILES_FICTICIOS.corredor, { ip: '203.0.113.108' });
    assert.equal(escritura.status, 403);
    assert.deepEqual(await escritura.json(), { error: 'La cuenta no está activa.' });
    const filaSuspendida = await filaPerfil(entorno, cuenta.id);
    assert.equal(filaSuspendida.perfil_tipo, null);

    t.diagnostic('Escritura T-014: sin CSRF 403, CSRF ajeno 403, origen ajeno 403, sin sesión 401, '
      + 'sin JSON 415; cuenta suspendida 403 en lectura y escritura sin cambios.');
  });
});

test('separa los datos públicos del contacto privado y muestra la verificación pendiente con reenvío', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correo = 'verificacion.ficticia@example.test';
    const cuenta = await crearCuenta(entorno, correo, '198.51.100.51');
    const sesion = await abrirSesion(entorno, correo, { ip: '203.0.113.111' });
    const guardado = await guardarPerfil(entorno, sesion, PERFILES_FICTICIOS.inmobiliaria, { ip: '203.0.113.112' });
    const perfil = (await guardado.json()).perfil;

    // La respuesta separa los grupos y la proyección pública no incluye el contacto.
    assert.deepEqual(Object.keys(perfil.publico).sort(), [...CAMPOS_PERFIL_PUBLICOS].sort());
    assert.deepEqual(Object.keys(perfil.privado).sort(), [...CAMPOS_PERFIL_PRIVADOS].sort());
    assert.deepEqual(perfilPublico(perfil), {
      tipo: 'inmobiliaria',
      nombreVisible: 'Inmobiliaria Ficticia SV',
      descripcionPublica: 'Casas verificadas en todo el país.'
    });
    const publico = JSON.stringify(perfilPublico(perfil));
    assert.equal(publico.includes('contacto@inmobiliaria-ficticia.test'), false);
    assert.equal(publico.includes('+50370000003'), false);

    // Verificación pendiente: la vista la muestra y permite pedir otro correo con T-011.
    const panel = await leerPerfil(entorno, sesion, { ip: '203.0.113.113', ruta: '/mis-propiedades' });
    const html = await panel.text();
    assert.match(html, /Tu correo electrónico aún no está verificado/);
    assert.match(html, /id="verificacion-reenvio"/);
    assert.match(html, /action="\/api\/verificacion\/solicitar"/);
    assert.match(html, /<input type="hidden" name="correo" value="verificacion\.ficticia@example\.test">/);
    assert.match(html, /Enviar otro correo de verificación/);
    assert.equal(entorno.buzon.length, 0);

    const reenvio = await entorno.json('/api/verificacion/solicitar', 'POST', { correo }, { ip: '203.0.113.114' });
    assert.equal(reenvio.status, 202);
    assert.deepEqual(await reenvio.json(), {
      mensaje: 'Si el correo corresponde a una cuenta, recibirás un mensaje para verificarla.'
    });
    // El correo se entrega de forma asíncrona: se espera al buzón simulado sin imprimir el token.
    for (let intento = 0; intento < 50 && entorno.buzon.length === 0; intento++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(entorno.buzon.length, 1);
    assert.equal(entorno.buzon[0].tipo, 'verificacion');
    assert.equal(entorno.buzon[0].para, correo);
    const { rows: [{ n: tokens }] } = await entorno.pool.query(
      `SELECT count(*)::int AS n FROM tokens_cuenta WHERE cuenta_id = $1::uuid AND proposito = 'verificacion'`,
      [cuenta.id]);
    assert.equal(tokens, 1);

    await entorno.pool.query('UPDATE cuentas SET correo_verificado_en = $2 WHERE id = $1::uuid', [cuenta.id, RELOJ]);
    const verificado = await leerPerfil(entorno, sesion, { ip: '203.0.113.115' });
    const cuerpoVerificado = await verificado.json();
    assert.equal(cuerpoVerificado.perfil.correoVerificado, true);
    assert.equal(cuerpoVerificado.perfil.verificacionPendiente, false);
    const panelVerificado = await leerPerfil(entorno, sesion, { ip: '203.0.113.116', ruta: '/mis-propiedades' });
    const htmlVerificado = await panelVerificado.text();
    assert.match(htmlVerificado, /Tu correo electrónico está verificado/);
    assert.equal(htmlVerificado.includes('id="verificacion-reenvio"'), false);

    t.diagnostic('Verificación T-014: panel con verificación pendiente y formulario de reenvío; '
      + 'POST /api/verificacion/solicitar 202 genérico con un correo de verificación en el buzón simulado; '
      + 'tras verificar, el panel omite el reenvío.');
  });
});

test('el panel reserva el listado de casas para T-019', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correo = 'panel.ficticio@example.test';
    const cuenta = await crearCuenta(entorno, correo, '198.51.100.61');
    const sesion = await abrirSesion(entorno, correo, { ip: '203.0.113.121' });
    const { rows: [casa] } = await entorno.pool.query(
      'INSERT INTO casas (cuenta_id, titulo) VALUES ($1::uuid, $2) RETURNING id::text AS id',
      [cuenta.id, 'Casa Ficticia Reservada']);
    const panel = await leerPerfil(entorno, sesion, { ip: '203.0.113.122', ruta: '/mis-propiedades' });
    assert.equal(panel.status, 200);
    const html = await panel.text();
    assert.equal(html.includes('Casa Ficticia Reservada'), false);
    assert.equal(html.includes(casa.id), false);
    assert.match(html, /El listado de tus propiedades se incorpora en el siguiente paso/);
    assert.match(html, /id="mis-casas"/);
    const { rows: [{ n: casas }] } = await entorno.pool.query(
      'SELECT count(*)::int AS n FROM casas WHERE cuenta_id = $1::uuid', [cuenta.id]);
    assert.equal(casas, 1);

    t.diagnostic('Reserva T-019: la casa ficticia de la cuenta no aparece en /mis-propiedades; '
      + 'el panel solo anuncia el espacio del listado.');
  });
});

test('permite llegar al perfil desde el panel y conserva dos cambios parciales simultáneos', {
  skip: sinBase ? pendiente : false
}, async () => {
  await conEntorno(async entorno => {
    const correo = 'perfil.concurrente@example.test';
    await crearCuenta(entorno, correo, '198.51.100.55');
    const sesion = await abrirSesion(entorno, correo);
    const panel = await leerPerfil(entorno, sesion, { ruta: '/panel' });
    assert.equal(panel.status, 200);
    const enlace = (await panel.text()).match(/href="(\/mis-propiedades)"/);
    assert.ok(enlace);
    assert.equal((await leerPerfil(entorno, sesion, { ruta: enlace[1] })).status, 200);

    const inicial = await guardarPerfil(entorno, sesion, PERFILES_FICTICIOS.propietario);
    assert.equal(inicial.status, 200);
    await inicial.text();
    const respuestas = await Promise.all([
      guardarPerfil(entorno, sesion, { nombreVisible: 'Nombre actualizado' }),
      guardarPerfil(entorno, sesion, { descripcionPublica: 'Descripción actualizada' })
    ]);
    assert.deepEqual(respuestas.map(r => r.status), [200, 200]);
    const { perfil } = await (await leerPerfil(entorno, sesion)).json();
    assert.equal(perfil.publico.nombreVisible, 'Nombre actualizado');
    assert.equal(perfil.publico.descripcionPublica, 'Descripción actualizada');
  });
});
