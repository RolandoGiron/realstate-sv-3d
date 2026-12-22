import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { readSettings } from '../app/config.mjs';
import { createPool } from '../app/db.mjs';
import { migrar } from '../tools/migrar.mjs';
import {
  CAMPOS_AREAS, CAMPOS_CANTIDADES, CAMPOS_CASA, CAMPOS_CASA_AMPLIADOS, CAMPOS_PUBLICOS_CASA,
  CAMPOS_TEXTO_LIBRE, CAMPOS_UBICACION, CAMPOS_UBICACION_PRIVADA, MENSAJES_CASA,
  MAX_CANTIDAD, textoLibreDeVersion, validarCasa, vistaPublicaCasa
} from '../app/propiedades.mjs';
import {
  DEPARTAMENTOS_SV, NOMBRES_DEPARTAMENTOS, TERRITORIO, TOTAL_DEPARTAMENTOS, TOTAL_MUNICIPIOS,
  buscarDepartamento, buscarMunicipio, combinacionValida
} from '../app/territorio.mjs';

// T-017 usa PostgreSQL de ensayo con TEST_DATABASE_URL y un esquema desechable por prueba.
// Todas las cuentas, casas, zonas y cifras son ficticias; nunca se imprimen cookies ni tokens.
const urlBase = process.env.TEST_DATABASE_URL?.trim();
const sinBase = !urlBase;
const pendiente = 'Falta TEST_DATABASE_URL con un PostgreSQL de ensayo. Pendiente: ejecutar bash tools/casa.sh ensayo pruebas tests/T-017.test.mjs.';
const CLAVE = 'Clave-Ficticia-2026';
const ORIGEN = 'https://casa.ejemplo.test';
const REMITENTE = 'Casa Abierta <no-responder@casa.ejemplo.test>';
const RELOJ = '2026-12-21T12:00:00.000Z';

const BASE = Object.freeze({
  titulo: 'Casa ficticia con ubicación',
  descripcion: 'Casa de prueba con patio y dos dormitorios.',
  operacion: 'venta',
  importe: '185000.50'
});

const UBICACION = Object.freeze({
  departamento: 'La Libertad',
  municipio: 'La Libertad Centro',
  zona: 'Colonia San Benito, cerca del parque'
});

const CARACTERISTICAS = Object.freeze({
  dormitorios: '3',
  banos: '2',
  parqueos: '1',
  areaTerrenoM2: '120.5',
  areaConstruccionM2: '85.75'
});

const COMPLETA = Object.freeze({ ...BASE, ...UBICACION, ...CARACTERISTICAS });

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
  const dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't017-'));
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
  const nombre = 't017_' + randomBytes(6).toString('hex');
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
           ve.operacion,
           ve.importe_centavos::text AS "importeCentavos",
           ve.unidad,
           ve.revision,
           ve.responsable_id::text AS "responsableId",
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

async function contarCasas(entorno, cuentaId) {
  const { rows: [{ n }] } = await entorno.pool.query(
    'SELECT count(*)::int AS n FROM casas WHERE cuenta_id = $1::uuid', [cuentaId]);
  return n;
}

async function contarVersiones(entorno) {
  const { rows: [{ n }] } = await entorno.pool.query('SELECT count(*)::int AS n FROM versiones_anuncio');
  return n;
}

async function aprobar(entorno, creada) {
  await entorno.pool.query(
    "UPDATE versiones_anuncio SET estado = 'aprobada', aprobada_en = now() WHERE id = $1::uuid",
    [creada.versionId]);
  await entorno.pool.query(
    'UPDATE anuncios SET version_aprobada_id = $1::uuid, disponible = true WHERE casa_id = $2::uuid',
    [creada.versionId, creada.casaId]);
}

test('la fuente territorial versionada identifica su fecha y valida la relación departamento–municipio', async t => {
  // La fuente declara versión, fecha de la norma, vigencia, fecha de consulta y huella.
  assert.equal(TERRITORIO.version, '2023-06-14');
  assert.equal(TERRITORIO.fecha, '2023-06-14');
  assert.equal(TERRITORIO.vigencia, '2024-05-01');
  assert.equal(TERRITORIO.consultado, '2026-12-21');
  assert.match(TERRITORIO.norma, /Decreto Legislativo 762/);
  assert.match(TERRITORIO.huella, /^[0-9a-f]{64}$/);
  assert.equal(TERRITORIO.fuentes.length, 2);
  for (const fuente of TERRITORIO.fuentes) assert.match(fuente.url, /^https:\/\/(es|en)\.wikipedia\.org\/w\/index\.php\?title=.*oldid=\d+$/);

  assert.equal(DEPARTAMENTOS_SV.length, TOTAL_DEPARTAMENTOS);
  assert.equal(TOTAL_DEPARTAMENTOS, 14);
  assert.equal(NOMBRES_DEPARTAMENTOS.length, 14);
  const municipios = DEPARTAMENTOS_SV.flatMap(departamento => departamento.municipios);
  assert.equal(municipios.length, TOTAL_MUNICIPIOS);
  assert.equal(TOTAL_MUNICIPIOS, 44);
  assert.equal(new Set(municipios).size, 44, 'Los nombres de municipio no se repiten.');
  assert.equal(new Set(NOMBRES_DEPARTAMENTOS).size, 14);
  for (const departamento of DEPARTAMENTOS_SV) {
    assert.ok(departamento.municipios.length >= 2, departamento.nombre);
    assert.ok(departamento.municipios.every(municipio => municipio.startsWith(departamento.nombre)),
      `Los municipios de ${departamento.nombre} conservan el prefijo del departamento.`);
  }

  assert.equal(buscarDepartamento('La Libertad').nombre, 'La Libertad');
  assert.equal(buscarDepartamento('  la   libertad ').nombre, 'La Libertad');
  assert.equal(buscarDepartamento('Suchitoto'), null);
  assert.equal(buscarDepartamento(42), null);
  assert.equal(buscarMunicipio('La Libertad', 'La Libertad Centro'), 'La Libertad Centro');
  assert.equal(buscarMunicipio('la union', 'LA UNIÓN NORTE'), 'La Unión Norte');
  assert.equal(buscarMunicipio('La Libertad', 'San Salvador Centro'), null);
  assert.equal(buscarMunicipio('La Libertad', 'Santa Tecla'), null, 'Santa Tecla es un distrito, no un municipio.');
  assert.equal(combinacionValida('Santa Ana', 'Santa Ana Oeste'), true);
  assert.equal(combinacionValida('Santa Ana', 'Sonsonate Oeste'), false);

  // Contrato de campos: la ficha base de T-016 se conserva y T-017 añade los suyos.
  assert.deepEqual([...CAMPOS_CASA], ['titulo', 'descripcion', 'operacion', 'importe']);
  assert.deepEqual([...CAMPOS_UBICACION], ['departamento', 'municipio', 'zona']);
  assert.deepEqual([...CAMPOS_CANTIDADES], ['dormitorios', 'banos', 'parqueos']);
  assert.deepEqual([...CAMPOS_AREAS], ['areaTerrenoM2', 'areaConstruccionM2']);
  assert.deepEqual([...CAMPOS_CASA_AMPLIADOS], [
    'titulo', 'descripcion', 'operacion', 'importe',
    'departamento', 'municipio', 'zona',
    'dormitorios', 'banos', 'parqueos',
    'areaTerrenoM2', 'areaConstruccionM2'
  ]);
  assert.deepEqual([...CAMPOS_TEXTO_LIBRE], ['titulo', 'descripcion', 'zona']);

  // La ficha sin ubicación ni características sigue siendo válida y no añade claves.
  const base = validarCasa(BASE);
  assert.deepEqual(base.campos, {});
  assert.deepEqual(Object.keys(base.valores).sort(),
    ['descripcion', 'importe', 'importeCentavos', 'operacion', 'titulo', 'unidad']);

  // Persistencia de los valores aceptados: nombres canónicos, cantidades enteras y áreas
  // canónicas con dos decimales.
  const completa = validarCasa(COMPLETA);
  assert.deepEqual(completa.campos, {});
  assert.equal(completa.valores.departamento, 'La Libertad');
  assert.equal(completa.valores.municipio, 'La Libertad Centro');
  assert.equal(completa.valores.zona, UBICACION.zona);
  assert.equal(completa.valores.dormitorios, 3);
  assert.equal(completa.valores.banos, 2);
  assert.equal(completa.valores.parqueos, 1);
  assert.equal(completa.valores.areaTerrenoM2, '120.50');
  assert.equal(completa.valores.areaConstruccionM2, '85.75');
  assert.notEqual(completa.valores.areaTerrenoM2, completa.valores.areaConstruccionM2);

  // El cero es un dato informado; el campo vacío o ausente queda pendiente y no aparece.
  const cero = validarCasa({ ...BASE, ...UBICACION, parqueos: '0', dormitorios: '', banos: '   ', areaTerrenoM2: '' });
  assert.deepEqual(cero.campos, {});
  assert.equal(cero.valores.parqueos, 0);
  assert.equal(Object.hasOwn(cero.valores, 'dormitorios'), false);
  assert.equal(Object.hasOwn(cero.valores, 'banos'), false);
  assert.equal(Object.hasOwn(cero.valores, 'areaTerrenoM2'), false);
  assert.equal(Object.hasOwn(cero.valores, 'areaConstruccionM2'), false);

  // Combinación geográfica inválida y bloque de ubicación incompleto.
  const invalida = validarCasa({ ...BASE, departamento: 'La Libertad', municipio: 'San Salvador Centro', zona: 'Zona ficticia' });
  assert.deepEqual(invalida.campos, { municipio: MENSAJES_CASA.municipio });
  assert.equal(invalida.valores.municipio, 'San Salvador Centro');
  const departamentoInexistente = validarCasa({ ...BASE, departamento: 'Suchitoto', municipio: 'La Libertad Centro', zona: 'Zona ficticia' });
  assert.deepEqual(departamentoInexistente.campos, { departamento: MENSAJES_CASA.departamento });
  const incompleta = validarCasa({ ...BASE, departamento: 'La Libertad' });
  assert.deepEqual(incompleta.campos, { municipio: MENSAJES_CASA.municipio, zona: MENSAJES_CASA.zona });

  // Cantidades: solo enteros entre 0 y el máximo; los negativos y el resto se rechazan.
  for (const campo of CAMPOS_CANTIDADES) {
    for (const entrada of ['-1', '-0', '2.5', '2,5', 'abc', '1e3', '+3', ' 3 4', '100', '99999999999999999999',
      3, 0, -2, true, false, {}, []]) {
      const resultado = validarCasa({ ...BASE, [campo]: entrada });
      assert.deepEqual(resultado.campos, { [campo]: MENSAJES_CASA[campo] }, `${campo}=${String(entrada)}`);
      assert.equal(resultado.valores[campo], typeof entrada === 'string' ? entrada : (typeof entrada === 'number' ? String(entrada) : ''));
    }
    for (const entrada of ['0', ' 0 ', '9', '99', '007']) {
      const resultado = validarCasa({ ...BASE, [campo]: entrada });
      assert.deepEqual(resultado.campos, {}, `${campo}=${entrada}`);
      assert.equal(resultado.valores[campo], Number(entrada.trim()));
    }
  }
  assert.equal(MAX_CANTIDAD, 99);

  // Superficies: positivas, con hasta dos decimales; el cero y los negativos se rechazan.
  for (const campo of CAMPOS_AREAS) {
    for (const entrada of ['0', '0.00', '00.0', '-5', '-0.5', '-120.50', '120.555', '0.001', 'abc', '1e3',
      '1,5', '.', '1000000000', 120.5, -3, true, {}, []]) {
      const resultado = validarCasa({ ...BASE, [campo]: entrada });
      assert.deepEqual(resultado.campos, { [campo]: MENSAJES_CASA[campo] }, `${campo}=${String(entrada)}`);
    }
    for (const [entrada, canonico] of [['1', '1.00'], ['120.5', '120.50'], ['.5', '0.50'], ['007.25', '7.25'],
      ['  85.75  ', '85.75'], ['999999999.99', '999999999.99']]) {
      const resultado = validarCasa({ ...BASE, [campo]: entrada });
      assert.deepEqual(resultado.campos, {}, `${campo}=${entrada}`);
      assert.equal(resultado.valores[campo], canonico);
    }
  }

  // La dirección exacta y las coordenadas no se aceptan: se rechazan con un campo propio.
  for (const campo of CAMPOS_UBICACION_PRIVADA) {
    const resultado = validarCasa({ ...BASE, ...UBICACION, [campo]: 'Colonia Las Palmas, calle 5, casa 12' });
    assert.deepEqual(resultado.campos, { ubicacionPrivada: MENSAJES_CASA.ubicacionPrivada }, campo);
  }
  for (const campo of ['DIRECCION', 'Dirección', 'Latitud', 'coordenadas', 'Coordenadas']) {
    const resultado = validarCasa({ ...BASE, [campo]: '13.7123, -89.1234' });
    assert.deepEqual(resultado.campos, { ubicacionPrivada: MENSAJES_CASA.ubicacionPrivada }, campo);
  }
  const zonaConCoordenadas = validarCasa({
    ...BASE, ...UBICACION, zona: 'Punto 13.7123, -89.1234'
  });
  assert.deepEqual(zonaConCoordenadas.campos, { zona: MENSAJES_CASA.zona });
  const zonaLarga = validarCasa({ ...BASE, ...UBICACION, zona: 'z'.repeat(121) });
  assert.deepEqual(zonaLarga.campos, { zona: MENSAJES_CASA.zona });
  const zonaConAngulos = validarCasa({ ...BASE, ...UBICACION, zona: 'Zona <script>' });
  assert.deepEqual(zonaConAngulos.campos, { zona: MENSAJES_CASA.zona });

  // La proyección pública se limita a la ubicación aproximada y a las características.
  const interna = {
    casaId: '00000000-0000-4000-8000-000000000001',
    versionId: '00000000-0000-4000-8000-000000000002',
    responsableId: '00000000-0000-4000-8000-000000000003',
    alias: 'casa-00000000000040008000000000000001',
    titulo: 'Casa ficticia',
    descripcion: 'Descripción ficticia',
    departamento: 'La Libertad',
    municipio: 'La Libertad Centro',
    zona: 'Colonia San Benito',
    dormitorios: 3,
    banos: 2,
    parqueos: 0,
    areaTerrenoM2: 120.5,
    areaConstruccionM2: 85.75,
    cuentaId: '00000000-0000-4000-8000-000000000004',
    direccion: 'Colonia Las Palmas, calle 5, casa 12',
    coordenadas: '13.7123,-89.1234'
  };
  const publica = vistaPublicaCasa(interna);
  assert.deepEqual(Object.keys(publica).sort(), [...CAMPOS_PUBLICOS_CASA].sort());
  assert.deepEqual([...CAMPOS_PUBLICOS_CASA], [
    'casaId', 'versionId', 'alias', 'titulo', 'descripcion',
    'departamento', 'municipio', 'zona',
    'dormitorios', 'banos', 'parqueos',
    'areaTerrenoM2', 'areaConstruccionM2'
  ]);
  assert.equal(publica.parqueos, 0, 'El cero informado se proyecta como cero.');
  assert.equal('responsableId' in publica, false);
  assert.equal('cuentaId' in publica, false);
  assert.equal('direccion' in publica, false);
  assert.equal('coordenadas' in publica, false);
  assert.doesNotMatch(JSON.stringify(publica), /Las Palmas|13\.7123/);
  assert.deepEqual(vistaPublicaCasa({ casaId: 'x' }), {
    casaId: 'x', versionId: null, alias: null, titulo: null, descripcion: null,
    departamento: null, municipio: null, zona: null,
    dormitorios: null, banos: null, parqueos: null,
    areaTerrenoM2: null, areaConstruccionM2: null
  });
  assert.throws(() => vistaPublicaCasa(null), error => error.status === 404);

  // Texto libre que la moderación de T-021 debe revisar.
  assert.deepEqual(textoLibreDeVersion({
    titulo: 'Título ficticio', descripcion: 'Descripción ficticia', zona: 'Colonia San Benito',
    dormitorios: 3, importeCentavos: 18500050
  }), {
    titulo: 'Título ficticio', descripcion: 'Descripción ficticia', zona: 'Colonia San Benito'
  });
  assert.equal(textoLibreDeVersion(null), null);

  t.diagnostic(`T-017 fuente territorial: versión ${TERRITORIO.version}, norma del ${TERRITORIO.fecha}, `
    + `en vigor desde ${TERRITORIO.vigencia}, consultada el ${TERRITORIO.consultado}, `
    + `${TOTAL_DEPARTAMENTOS} departamentos y ${TOTAL_MUNICIPIOS} municipios, huella ${TERRITORIO.huella}.`);
});

test('guarda la ubicación aproximada y las características, distingue cero de pendiente y conserva áreas distintas', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correo = 'anunciante.t017@example.test';
    const cuenta = await crearCuenta(entorno, correo);
    await insertarResponsable(entorno, cuenta.id, 'Responsable Ficticio');
    const sesion = await abrirSesion(entorno, correo);

    // El formulario solo ofrece la ubicación aproximada y las características.
    const formulario = await entorno.request('/publicar', { headers: { cookie: sesion.cookie } });
    assert.equal(formulario.status, 200);
    assert.equal(formulario.headers.get('cache-control'), 'no-store');
    const html = await formulario.text();
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(coincidencia => coincidencia[1]);
    assert.equal(ids.length, new Set(ids).size, 'Los identificadores del HTML no se repiten.');
    const controles = [...html.matchAll(/<(?:input|select|textarea)[^>]*\sname="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual([...new Set(controles)].sort(), [...CAMPOS_CASA_AMPLIADOS].sort(),
      'El formulario solo tiene los campos del anuncio, la ubicación aproximada y las características.');
    for (const campo of CAMPOS_UBICACION_PRIVADA) {
      assert.equal(controles.includes(campo), false, `El HTML no debe ofrecer ${campo}.`);
      assert.equal(html.includes(`id="publicar-${campo}"`), false, campo);
    }
    assert.equal(html.includes(sesion.token), false, 'La vista no debe incluir el identificador de sesión.');
    const opciones = [...html.matchAll(/<option value="([^"]*)"/g)].map(m => m[1]).filter(valor => valor !== '');
    assert.equal(opciones.length, TOTAL_DEPARTAMENTOS + TOTAL_MUNICIPIOS);
    for (const departamento of DEPARTAMENTOS_SV) {
      assert.ok(opciones.includes(departamento.nombre), departamento.nombre);
      for (const municipio of departamento.municipios) assert.ok(opciones.includes(municipio), municipio);
    }
    assert.match(html, /name="departamento"/);
    assert.match(html, /name="municipio"/);
    assert.match(html, /name="zona"/);
    assert.match(html, /name="dormitorios"/);
    assert.match(html, /name="banos"/);
    assert.match(html, /name="parqueos"/);
    assert.match(html, /name="areaTerrenoM2"/);
    assert.match(html, /name="areaConstruccionM2"/);
    assert.match(html, /Solo se publica la ubicación aproximada/);

    // Casa completa: se guarda todo y cada área por separado.
    const creada = await publicar(entorno, sesion, COMPLETA);
    assert.equal(creada.status, 201);
    const cuerpo = await creada.json();
    assert.deepEqual(Object.keys(cuerpo).sort(), ['casaId', 'revision', 'versionId']);
    assert.equal(cuerpo.revision, 1);
    const fila = await filaVersion(entorno, cuerpo.versionId);
    assert.equal(fila.cuentaId, cuenta.id);
    assert.equal(fila.estado, 'borrador');
    assert.equal(fila.departamento, 'La Libertad');
    assert.equal(fila.municipio, 'La Libertad Centro');
    assert.equal(fila.zona, UBICACION.zona);
    assert.equal(fila.dormitorios, 3);
    assert.equal(fila.banos, 2);
    assert.equal(fila.parqueos, 1);
    assert.equal(fila.areaTerrenoM2, '120.50');
    assert.equal(fila.areaConstruccionM2, '85.75');
    assert.notEqual(fila.areaTerrenoM2, fila.areaConstruccionM2);

    // Cero parqueos con el resto pendiente: el cero se guarda y lo pendiente queda en NULL.
    const sinParqueos = await publicar(entorno, sesion, {
      ...BASE, titulo: 'Casa ficticia sin parqueos', ...UBICACION,
      dormitorios: '', banos: '', parqueos: '0', areaTerrenoM2: '', areaConstruccionM2: ''
    });
    assert.equal(sinParqueos.status, 201);
    const filaCero = await filaVersion(entorno, (await sinParqueos.json()).versionId);
    assert.equal(filaCero.parqueos, 0, 'El cero informado se guarda como cero.');
    assert.equal(filaCero.dormitorios, null);
    assert.equal(filaCero.banos, null);
    assert.equal(filaCero.areaTerrenoM2, null);
    assert.equal(filaCero.areaConstruccionM2, null);
    assert.equal(filaCero.departamento, 'La Libertad');

    // Sin ubicación ni características: todo pendiente, como en T-016.
    const minima = await publicar(entorno, sesion, { ...BASE, titulo: 'Casa ficticia mínima' });
    assert.equal(minima.status, 201);
    const filaMinima = await filaVersion(entorno, (await minima.json()).versionId);
    assert.equal(filaMinima.departamento, null);
    assert.equal(filaMinima.municipio, null);
    assert.equal(filaMinima.zona, null);
    assert.equal(filaMinima.dormitorios, null);
    assert.equal(filaMinima.banos, null);
    assert.equal(filaMinima.parqueos, null);
    assert.equal(filaMinima.areaTerrenoM2, null);
    assert.equal(filaMinima.areaConstruccionM2, null);
    assert.equal(await contarCasas(entorno, cuenta.id), 3);

    // La casa sigue siendo un borrador privado hasta que se apruebe su versión.
    const borrador = await entorno.request('/api/casas/' + cuerpo.casaId);
    assert.equal(borrador.status, 404);
    await borrador.text();

    // Proyección pública de la versión aprobada: ubicación aproximada y características.
    await aprobar(entorno, cuerpo);
    const publica = await entorno.request('/api/casas/' + cuerpo.casaId);
    assert.equal(publica.status, 200);
    const proyectada = await publica.json();
    assert.deepEqual(Object.keys(proyectada).sort(), [...CAMPOS_PUBLICOS_CASA].sort());
    assert.equal(proyectada.departamento, 'La Libertad');
    assert.equal(proyectada.municipio, 'La Libertad Centro');
    assert.equal(proyectada.zona, null);
    assert.equal(proyectada.titulo, null);
    assert.equal(proyectada.descripcion, null);
    assert.equal(proyectada.dormitorios, 3);
    assert.equal(proyectada.banos, 2);
    assert.equal(proyectada.parqueos, 1);
    assert.equal(proyectada.areaTerrenoM2, 120.5);
    assert.equal(proyectada.areaConstruccionM2, 85.75);
    for (const prohibido of ['responsableId', 'cuentaId', 'direccion', 'coordenadas', 'latitud', 'longitud',
      'estado', 'disponible', 'versionPendienteId']) {
      assert.equal(prohibido in proyectada, false, `No debe exponerse ${prohibido}.`);
    }

    // Incluso una versión marcada como aprobada fuera del formulario conserva
    // su texto en privado mientras no exista la revisión de T-021.
    const exacta = 'Calle ficticia 5, casa 12';
    const coordenadas = '13.71234° N, 89.12345° O';
    await entorno.pool.query(
      'UPDATE versiones_anuncio SET titulo = $1, descripcion = $2, zona = $1 WHERE id = $3::uuid',
      [exacta, coordenadas, cuerpo.versionId]
    );
    for (const ruta of ['/api/casas/' + cuerpo.casaId, '/']) {
      const respuesta = await entorno.request(ruta);
      assert.equal(respuesta.status, 200);
      const contenido = await respuesta.text();
      assert.ok(!contenido.includes(exacta));
      assert.ok(!contenido.includes(coordenadas));
    }

    // La casa con cero parqueos proyecta el cero y no un valor ausente.
    await aprobar(entorno, { versionId: filaCero.versionId, casaId: filaCero.casaId });
    const publicaCero = await entorno.request('/api/casas/' + filaCero.casaId);
    assert.equal(publicaCero.status, 200);
    const proyectadaCero = await publicaCero.json();
    assert.equal(proyectadaCero.parqueos, 0);
    assert.equal(proyectadaCero.dormitorios, null);
    assert.equal(proyectadaCero.areaTerrenoM2, null);

    t.diagnostic('T-017 comparación formulario → guardado → proyección pública: '
      + `departamento «${UBICACION.departamento}» → «${fila.departamento}» → «${proyectada.departamento}»; `
      + `municipio «${UBICACION.municipio}» → «${fila.municipio}» → «${proyectada.municipio}»; `
      + `zona «${UBICACION.zona}» → «${fila.zona}» → «${proyectada.zona}»; `
      + `dormitorios «${CARACTERISTICAS.dormitorios}» → ${fila.dormitorios} → ${proyectada.dormitorios}; `
      + `baños «${CARACTERISTICAS.banos}» → ${fila.banos} → ${proyectada.banos}; `
      + `parqueos «${CARACTERISTICAS.parqueos}» → ${fila.parqueos} → ${proyectada.parqueos}; `
      + `terreno «${CARACTERISTICAS.areaTerrenoM2}» → ${fila.areaTerrenoM2} → ${proyectada.areaTerrenoM2}; `
      + `construcción «${CARACTERISTICAS.areaConstruccionM2}» → ${fila.areaConstruccionM2} → ${proyectada.areaConstruccionM2}. `
      + 'Cero parqueos: «0» → 0 → 0 con dormitorios, baños y áreas en NULL. '
      + 'La dirección exacta y las coordenadas no se guardan ni se publican.');
  });
});

test('rechaza combinación geográfica inválida, cifras malformadas y dirección o coordenadas privadas sin guardar nada', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correo = 'rechazos.t017@example.test';
    const cuenta = await crearCuenta(entorno, correo);
    await insertarResponsable(entorno, cuenta.id);
    const sesion = await abrirSesion(entorno, correo);

    // Combinación geográfica inválida: el municipio existe, pero de otro departamento.
    const combinaciones = [
      ['La Libertad', 'San Salvador Centro'],
      ['Santa Ana', 'Sonsonate Oeste'],
      ['La Paz', 'La Libertad Costa'],
      ['La Libertad', 'Santa Tecla']
    ];
    for (const [departamento, municipio] of combinaciones) {
      const respuesta = await publicar(entorno, sesion, { ...BASE, departamento, municipio, zona: 'Zona ficticia' });
      assert.equal(respuesta.status, 422, `${departamento} / ${municipio}`);
      const cuerpo = await respuesta.json();
      assert.equal(cuerpo.error, 'Revisa los datos de la casa.');
      assert.deepEqual(cuerpo.campos, { municipio: MENSAJES_CASA.municipio });
      assert.equal(cuerpo.valores.municipio, municipio);
      assert.equal(cuerpo.valores.titulo, BASE.titulo);
    }

    // Departamentos que no existen en la fuente territorial.
    const departamentosInvalidos = ['Suchitoto', 'San Salvador Centro', 'Santa Tecla', 42, {}];
    for (const departamento of departamentosInvalidos) {
      const respuesta = await publicar(entorno, sesion, {
        ...BASE, departamento, municipio: 'La Libertad Centro', zona: 'Zona ficticia'
      });
      assert.equal(respuesta.status, 422, String(departamento));
      assert.deepEqual((await respuesta.json()).campos, { departamento: MENSAJES_CASA.departamento });
    }

    // Ubicación incompleta: se piden los tres campos juntos.
    for (const datos of [
      { ...BASE, departamento: 'La Libertad', municipio: 'La Libertad Centro' },
      { ...BASE, departamento: 'La Libertad', zona: 'Zona ficticia' },
      { ...BASE, municipio: 'La Libertad Centro', zona: 'Zona ficticia' },
      { ...BASE, departamento: null, municipio: 'La Libertad Centro', zona: 'Zona ficticia' }
    ]) {
      const respuesta = await publicar(entorno, sesion, datos);
      assert.equal(respuesta.status, 422, JSON.stringify(datos));
      const campos = (await respuesta.json()).campos;
      assert.ok(campos.municipio || campos.zona || campos.departamento, 'La ubicación incompleta se rechaza.');
      assert.equal(Object.keys(campos).every(campo => CAMPOS_UBICACION.includes(campo)), true);
    }

    // Cifras malformadas: negativos, decimales, textos, tipos distintos de texto y rangos.
    const cifras = [
      ['dormitorios', ['-1', '2.5', 'abc', '1e3', '100', 3, -2, true, {}]],
      ['banos', ['-3', '1.5', 'dos', 0, []]],
      ['parqueos', ['-1', '0.5', 'ninguno', '1000', false]],
      ['areaTerrenoM2', ['0', '0.00', '-120.50', '120.555', 'abc', '1,5', 120.5, {}]],
      ['areaConstruccionM2', ['0', '-0.01', '85.755', '1e3', '1000000000', -3, true]]
    ];
    let totalCifras = 0;
    for (const [campo, entradas] of cifras) {
      for (const entrada of entradas) {
        totalCifras++;
        const respuesta = await publicar(entorno, sesion, { ...BASE, ...UBICACION, [campo]: entrada });
        assert.equal(respuesta.status, 422, `${campo}=${String(entrada)}`);
        const cuerpo = await respuesta.json();
        assert.deepEqual(cuerpo.campos, { [campo]: MENSAJES_CASA[campo] });
        assert.equal(cuerpo.valores[campo], typeof entrada === 'string' ? entrada : (typeof entrada === 'number' ? String(entrada) : ''));
      }
    }

    // Intento de enviar la dirección exacta o coordenadas privadas.
    const privados = [
      ['direccion', 'Colonia Las Palmas, calle 5, casa 12'],
      ['direccionExacta', 'Colonia Las Palmas, calle 5, casa 12'],
      ['coordenadas', { latitud: 13.7123, longitud: -89.1234 }],
      ['latitud', 13.7123],
      ['longitud', -89.1234],
      ['lat', 13.7123],
      ['lng', -89.1234],
      ['ubicacionExacta', 'Frente al parque'],
      ['puntoExacto', 'Portón negro'],
      ['gps', '13.7123,-89.1234'],
      ['Direccion', 'Colonia Las Palmas']
    ];
    for (const [campo, valor] of privados) {
      const respuesta = await publicar(entorno, sesion, { ...COMPLETA, [campo]: valor });
      assert.equal(respuesta.status, 422, campo);
      const cuerpo = await respuesta.json();
      assert.deepEqual(cuerpo.campos, { ubicacionPrivada: MENSAJES_CASA.ubicacionPrivada });
      assert.equal(cuerpo.valores.titulo, COMPLETA.titulo);
    }
    const zonaCoordenadas = await publicar(entorno, sesion, { ...COMPLETA, zona: 'Punto 13.7123, -89.1234' });
    assert.equal(zonaCoordenadas.status, 422);
    assert.deepEqual((await zonaCoordenadas.json()).campos, { zona: MENSAJES_CASA.zona });

    for (const campo of ['zona', 'titulo', 'descripcion']) {
      for (const exacta of ['Calle ficticia 5, casa 12', '13.71234° N, 89.12345° O']) {
        const respuesta = await publicar(entorno, sesion, { ...COMPLETA, [campo]: exacta });
        assert.equal(respuesta.status, 422, campo);
        assert.deepEqual((await respuesta.json()).campos, { [campo]: MENSAJES_CASA[campo] });
      }
    }

    assert.equal(await contarCasas(entorno, cuenta.id), 0, 'Un rechazo no debe crear ninguna casa.');
    assert.equal(await contarVersiones(entorno), 0);
    const { rows: [{ n: conUbicacion }] } = await entorno.pool.query(
      'SELECT count(*)::int AS n FROM versiones_anuncio WHERE departamento IS NOT NULL OR municipio IS NOT NULL OR zona IS NOT NULL');
    assert.equal(conUbicacion, 0);

    // La misma combinación escrita con otras mayúsculas, tildes y espacios se acepta y se
    // guarda con los nombres canónicos de la fuente.
    const canonica = await publicar(entorno, sesion, {
      ...BASE, departamento: '  la   libertad ', municipio: 'LA LIBERTAD centro', zona: '  Zona   ficticia  '
    });
    assert.equal(canonica.status, 201);
    const filaCanonica = await filaVersion(entorno, (await canonica.json()).versionId);
    assert.equal(filaCanonica.departamento, 'La Libertad');
    assert.equal(filaCanonica.municipio, 'La Libertad Centro');
    assert.equal(filaCanonica.zona, 'Zona ficticia');

    // La base de datos también rechaza lo que el formulario no admite.
    const valida = await publicar(entorno, sesion, COMPLETA);
    assert.equal(valida.status, 201);
    const creada = await valida.json();
    for (const [consulta, restriccion] of [
      ['dormitorios = -1', 'version_dormitorios_validos'],
      ['banos = -2', 'version_banos_validos'],
      ['parqueos = 100', 'version_parqueos_validos'],
      ['area_terreno_m2 = 0', 'version_area_terreno_positiva'],
      ['area_construccion_m2 = -5', 'version_area_construccion_positiva'],
      ["departamento = 'La Libertad', municipio = NULL, zona = NULL", 'version_ubicacion_coherente'],
      ["zona = ''", 'version_zona_valida'],
      ["zona = repeat('z', 121)", 'version_zona_valida']
    ]) {
      await assert.rejects(() => entorno.pool.query(
        `UPDATE versiones_anuncio SET ${consulta} WHERE id = $1::uuid`, [creada.versionId]
      ), error => {
        assert.equal(error.code, '23514', consulta);
        assert.equal(error.constraint, restriccion, consulta);
        return true;
      });
    }
    const intacta = await filaVersion(entorno, creada.versionId);
    assert.equal(intacta.dormitorios, 3);
    assert.equal(intacta.parqueos, 1);
    assert.equal(intacta.areaTerrenoM2, '120.50');
    assert.equal(intacta.areaConstruccionM2, '85.75');
    assert.equal(intacta.zona, UBICACION.zona);

    t.diagnostic(`T-017 rechazos: ${combinaciones.length} combinaciones geográficas inválidas, `
      + `${departamentosInvalidos.length} departamentos inválidos, 4 ubicaciones incompletas, `
      + `${totalCifras} cifras malformadas y ${privados.length + 1} envíos con dirección o coordenadas privadas `
      + 'respondieron 422 sin crear casas ni versiones. La base rechazó además 8 actualizaciones '
      + 'directas con 23514 y la fila válida quedó intacta.');
  });
});

test('el formulario filtra los municipios del departamento y conserva las entradas al rechazar', {
  skip: sinBase ? pendiente : false
}, async t => {
  await conEntorno(async entorno => {
    const correo = 'formulario.t017@example.test';
    const cuenta = await crearCuenta(entorno, correo);
    await insertarResponsable(entorno, cuenta.id);
    const sesion = await abrirSesion(entorno, correo);

    const formulario = await entorno.request('/publicar', { headers: { cookie: sesion.cookie } });
    assert.equal(formulario.status, 200);
    const html = await formulario.text();
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(coincidencia => coincidencia[1]);
    const elementos = new Map(ids.map(id => [id, { textContent: '' }]));

    // Controles simulados con los identificadores reales del HTML servido.
    const opcionesMunicipio = DEPARTAMENTOS_SV.flatMap(departamento => departamento.municipios.map(municipio => ({
      value: municipio,
      dataset: { departamento: departamento.nombre },
      disabled: false,
      hidden: false
    })));
    const valores = {
      titulo: COMPLETA.titulo,
      descripcion: COMPLETA.descripcion,
      operacion: COMPLETA.operacion,
      importe: COMPLETA.importe,
      departamento: 'La Libertad',
      municipio: 'La Libertad Centro',
      zona: COMPLETA.zona,
      dormitorios: COMPLETA.dormitorios,
      banos: COMPLETA.banos,
      parqueos: COMPLETA.parqueos,
      areaTerrenoM2: COMPLETA.areaTerrenoM2,
      areaConstruccionM2: COMPLETA.areaConstruccionM2
    };
    let enfocado;
    const datos = Object.fromEntries(CAMPOS_CASA_AMPLIADOS.map(nombre => [nombre, {
      value: valores[nombre],
      setAttribute() {}, removeAttribute() {}, focus() { enfocado = nombre; }
    }]));
    const opcionElegida = municipio => opcionesMunicipio.find(opcion => opcion.value === municipio);
    Object.assign(datos.municipio, {
      options: opcionesMunicipio,
      selectedOptions: [opcionElegida(valores.municipio)]
    });
    const eventos = {};
    const boton = { disabled: false };
    Object.assign(elementos.get('publicar-formulario'), {
      dataset: { api: '/api/casas', csrf: html.match(/data-csrf="([^"]+)"/)[1] },
      elements: { namedItem: nombre => datos[nombre] },
      querySelector: () => boton,
      reset() { for (const control of Object.values(datos)) control.value = ''; },
      addEventListener: (evento, fn) => { eventos[evento] = fn; }
    });

    const fuente = readFileSync(new URL('../public/publicar.js', import.meta.url), 'utf8');
    const contexto = {
      document: { getElementById: id => elementos.get(id) },
      FormData: class { entries() { return Object.entries(datos).map(([nombre, control]) => [nombre, control.value]); } },
      fetch: (ruta, opciones) => entorno.request(ruta, {
        ...opciones,
        headers: { ...Object.fromEntries(new Headers(opciones.headers)), origin: entorno.settings.origin, cookie: sesion.cookie }
      })
    };
    runInNewContext(fuente.replace(/import\s*\{[^}]+\}\s*from '\/moneda\.js';/, ''), {
      ...contexto,
      analizarImporte: (await import('../public/moneda.js')).analizarImporte,
      etiquetaOperacion: (await import('../public/moneda.js')).etiquetaOperacion,
      etiquetaUnidad: (await import('../public/moneda.js')).etiquetaUnidad,
      formatearImporte: (await import('../public/moneda.js')).formatearImporte
    });

    // Al arrancar, la vista previa muestra la ubicación aproximada y las características, y
    // el selector de municipio solo deja los del departamento elegido.
    assert.equal(elementos.get('previa-ubicacion').textContent, 'La Libertad · La Libertad Centro · ' + COMPLETA.zona);
    assert.equal(elementos.get('previa-caracteristicas').textContent,
      '3 dormitorios · 2 baños · 1 parqueos · terreno 120.5 m² · construcción 85.75 m²');
    const habilitados = opcionesMunicipio.filter(opcion => !opcion.disabled && !opcion.hidden);
    assert.equal(habilitados.length, 6);
    assert.ok(habilitados.every(opcion => opcion.dataset.departamento === 'La Libertad'));

    // Cambiar de departamento oculta el municipio ajeno y limpia la selección incompatible.
    datos.departamento.value = 'La Paz';
    datos.municipio.selectedOptions = [opcionElegida('La Libertad Centro')];
    eventos.input();
    assert.equal(datos.municipio.value, '');
    const deLaPaz = opcionesMunicipio.filter(opcion => !opcion.disabled && !opcion.hidden);
    assert.equal(deLaPaz.length, 3);
    assert.ok(deLaPaz.every(opcion => opcion.dataset.departamento === 'La Paz'));

    // Un rechazo conserva lo escrito, asocia cada mensaje a su campo y enfoca el primero.
    datos.departamento.value = 'La Libertad';
    datos.municipio.value = 'San Salvador Centro';
    datos.parqueos.value = '-1';
    await eventos.submit({ preventDefault() {} });
    assert.equal(enfocado, 'municipio');
    assert.equal(datos.parqueos.value, '-1');
    assert.equal(elementos.get('publicar-error-parqueos').textContent, MENSAJES_CASA.parqueos);
    assert.equal(elementos.get('publicar-error-municipio').textContent, MENSAJES_CASA.municipio);
    assert.equal(elementos.get('publicar-msg').textContent, 'Revisa los datos de la casa.');

    // Corregido el municipio y la cantidad, el mismo formulario guarda la casa.
    datos.municipio.value = 'La Libertad Centro';
    datos.parqueos.value = '0';
    datos.areaTerrenoM2.value = '120.5';
    eventos.input();
    await eventos.submit({ preventDefault() {} });
    assert.match(elementos.get('publicar-msg').textContent, /Guardamos tu casa como borrador privado \(revisión 1\)\./);
    assert.equal(datos.titulo.value, '');
    assert.equal(await contarCasas(entorno, cuenta.id), 1);
    const { rows: [guardada] } = await entorno.pool.query(`
      SELECT departamento, municipio, zona, dormitorios, banos, parqueos,
             area_terreno_m2::text AS "areaTerrenoM2", area_construccion_m2::text AS "areaConstruccionM2"
      FROM versiones_anuncio ORDER BY numero DESC LIMIT 1`);
    assert.deepEqual(guardada, {
      departamento: 'La Libertad',
      municipio: 'La Libertad Centro',
      zona: COMPLETA.zona,
      dormitorios: 3,
      banos: 2,
      parqueos: 0,
      areaTerrenoM2: '120.50',
      areaConstruccionM2: '85.75'
    });

    t.diagnostic('T-017 formulario: 12 controles con identificadores únicos, 14 departamentos y 44 municipios, '
      + 'sin campos de dirección ni coordenadas; el selector filtró 6 municipios de La Libertad y 3 de La Paz, '
      + 'el rechazo conservó las entradas y la corrección guardó la casa con cero parqueos.');
  });
});
