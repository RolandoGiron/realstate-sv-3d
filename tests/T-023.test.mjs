import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';
import {
  ErrorAlmacenamiento,
  MAX_CADUCIDAD_LECTURA_SEGUNDOS,
  crearAlmacenamiento,
  crearClienteS3,
  directivasCspAlmacenamiento,
  hayConfiguracionR2,
  leerConfiguracionAlmacenamiento,
  politicaCorsR2,
  resumenAlmacenamiento
} from '../app/almacenamiento.mjs';
import { readSettings } from '../app/config.mjs';
import { createApp } from '../server.mjs';

// T-023 valida el contrato local de almacenamiento privado compatible con S3.
// No usa credenciales reales ni transferencias externas. La comprobación en Cloudflare R2
// autorizado se activa con R2_ENSAYO=1 y las variables R2_* de ensayo; sin ese entorno se
// omite con el comando pendiente.
const root = fileURLToPath(new URL('../', import.meta.url));
const BASE = Object.freeze({
  SITE_ORIGIN: 'https://ensayo.casa.ejemplo.test',
  R2_ENTORNO: 'ensayo',
  R2_ENDPOINT: 'https://r2.ensayo.ejemplo.test',
  R2_ACCESS_KEY_ID: 'AccesoFicticioT023',
  R2_SECRET_ACCESS_KEY: 'SecretoFicticioT023NoUsarEnProduccion',
  R2_BUCKET_ORIGINALES: 'casa-abierta-ensayo-originales',
  R2_BUCKET_DERIVADOS: 'casa-abierta-ensayo-derivados',
  R2_URL_PUBLICA_DERIVADOS: 'https://media.ensayo.casa.ejemplo.test'
});

const entorno = extra => ({ ...BASE, ...extra });
const RELOJ_INICIAL = '2026-12-18T12:00:00.000Z';

const codificar = valor => encodeURIComponent(String(valor))
  .replace(/[!'()*]/g, caracter => '%' + caracter.charCodeAt(0).toString(16).toUpperCase());

function consultaCanonica(pares) {
  return pares
    .map(([clave, valor]) => [codificar(clave), codificar(valor)])
    .sort(([claveA, valorA], [claveB, valorB]) => {
      if (claveA !== claveB) return claveA < claveB ? -1 : 1;
      if (valorA === valorB) return 0;
      return valorA < valorB ? -1 : 1;
    })
    .map(([clave, valor]) => `${clave}=${valor}`)
    .join('&');
}

function paresDeConsulta(url) {
  if (!url.search) return [];
  return url.search.slice(1).split('&').filter(Boolean).map(par => {
    const indice = par.indexOf('=');
    const clave = indice < 0 ? par : par.slice(0, indice);
    const valor = indice < 0 ? '' : par.slice(indice + 1);
    return [decodeURIComponent(clave), decodeURIComponent(valor)];
  });
}

function firmaEsperada({ metodo, url, consulta, headersFirmados, headers, payloadHash, amzDate, region, secreto, servicio = 's3' }) {
  const fechaCorta = amzDate.slice(0, 8);
  const alcance = `${fechaCorta}/${region}/${servicio}/aws4_request`;
  const nombres = headersFirmados.split(';');
  const cabeceras = nombres.map(nombre => `${nombre}:${String(headers[nombre] ?? '').trim()}\n`).join('');
  const solicitud = [metodo, url.pathname, consulta, cabeceras, headersFirmados, payloadHash].join('\n');
  const paraFirmar = ['AWS4-HMAC-SHA256', amzDate, alcance,
    createHash('sha256').update(solicitud).digest('hex')].join('\n');
  const hmac = (clave, texto) => createHmac('sha256', clave).update(texto).digest();
  const claveFecha = hmac('AWS4' + secreto, fechaCorta);
  const claveRegion = hmac(claveFecha, region);
  const claveServicio = hmac(claveRegion, servicio);
  const claveFirma = hmac(claveServicio, 'aws4_request');
  return createHmac('sha256', claveFirma).update(paraFirmar).digest('hex');
}

function respuestaError(estado, codigo, { head = false } = {}) {
  if (head) return new Response(null, { status: estado });
  return new Response(`<Error><Code>${codigo}</Code></Error>`, {
    status: estado, headers: { 'content-type': 'application/xml' }
  });
}

function crearS3Falso({
  reloj,
  endpoint = BASE.R2_ENDPOINT,
  accessKeyId = BASE.R2_ACCESS_KEY_ID,
  secretAccessKey = BASE.R2_SECRET_ACCESS_KEY,
  region = 'auto'
}) {
  const objetos = new Map();
  const cargas = new Map();
  const peticiones = [];
  let siguienteCarga = 0;

  function verificarSolicitud(url, metodo, headers) {
    const mapa = new Map(Object.entries(headers || {}).map(([clave, valor]) => [clave.toLowerCase(), String(valor)]));
    const autorizacion = mapa.get('authorization');
    const firmaQuery = url.searchParams.get('X-Amz-Signature');
    if (!autorizacion && !firmaQuery) return { ok: false, codigo: 'AccessDenied' };
    if (url.origin !== new URL(endpoint).origin) return { ok: false, codigo: 'AccessDenied' };
    if (firmaQuery) {
      const fecha = url.searchParams.get('X-Amz-Date');
      const expira = Number(url.searchParams.get('X-Amz-Expires'));
      const credencial = url.searchParams.get('X-Amz-Credential') || '';
      const firmadas = url.searchParams.get('X-Amz-SignedHeaders') || '';
      if (!fecha || !Number.isInteger(expira) || !firmadas) return { ok: false, codigo: 'AccessDenied' };
      const [fechaIso] = fecha.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/)?.slice(1) ?? [];
      if (!fechaIso) return { ok: false, codigo: 'AccessDenied' };
      const momento = Date.UTC(Number(fecha.slice(0, 4)), Number(fecha.slice(4, 6)) - 1, Number(fecha.slice(6, 8)),
        Number(fecha.slice(9, 11)), Number(fecha.slice(11, 13)), Number(fecha.slice(13, 15)));
      if (reloj.ahora().getTime() > momento + expira * 1000) return { ok: false, codigo: 'RequestExpired' };
      if (!credencial.startsWith(accessKeyId + '/')) return { ok: false, codigo: 'AccessDenied' };
      const pares = paresDeConsulta(url).filter(([clave]) => clave !== 'X-Amz-Signature');
      const consulta = consultaCanonica(pares);
      const alcanceEsperado = `${fecha.slice(0, 8)}/${region}/s3/aws4_request`;
      if (credencial !== `${accessKeyId}/${alcanceEsperado}`) return { ok: false, codigo: 'AccessDenied' };
      const esperada = firmaEsperada({
        metodo, url: new URL(endpoint + url.pathname), consulta,
        headersFirmados: firmadas, headers: { host: url.host },
        payloadHash: 'UNSIGNED-PAYLOAD', amzDate: fecha, region,
        secreto: secretAccessKey
      });
      if (esperada !== firmaQuery) return { ok: false, codigo: 'SignatureDoesNotMatch' };
      return { ok: true };
    }
    const coincidencia = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/([^/]+)\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(autorizacion);
    if (!coincidencia) return { ok: false, codigo: 'AccessDenied' };
    const [, acceso, fechaCorta, regionFirma, firmadas, firma] = coincidencia;
    const fecha = mapa.get('x-amz-date');
    const payloadHash = mapa.get('x-amz-content-sha256');
    if (acceso !== accessKeyId || regionFirma !== region || !fecha || !payloadHash) {
      return { ok: false, codigo: 'AccessDenied' };
    }
    const pares = paresDeConsulta(url);
    const consulta = consultaCanonica(pares);
    const headersFirmados = Object.fromEntries(firmadas.split(';').map(nombre => [nombre, mapa.get(nombre) ?? '']));
    const esperada = firmaEsperada({
      metodo, url: new URL(endpoint + url.pathname), consulta,
      headersFirmados: firmadas, headers: headersFirmados,
      payloadHash, amzDate: fecha, region, secreto: secretAccessKey
    });
    if (esperada !== firma) return { ok: false, codigo: 'SignatureDoesNotMatch' };
    return { ok: true };
  }

  async function fetchFalso(input, opciones = {}) {
    const url = new URL(String(input));
    const metodo = (opciones.method || 'GET').toUpperCase();
    const headers = opciones.headers || {};
    const cuerpo = opciones.body === undefined || opciones.body === null
      ? Buffer.alloc(0)
      : Buffer.isBuffer(opciones.body) ? opciones.body : Buffer.from(String(opciones.body));
    const verificado = verificarSolicitud(url, metodo, headers);
    const ruta = decodeURIComponent(url.pathname);
    const [, bucket, ...partesClave] = ruta.split('/');
    const clave = partesClave.join('/');
    const tieneFirma = url.searchParams.has('X-Amz-Signature')
      || Boolean(headers && typeof headers === 'object'
        && Object.keys(headers).some(nombre => nombre.toLowerCase() === 'authorization'));
    const registro = {
      metodo, bucket, clave, ruta, estado: 0,
      tipo: tieneFirma ? 'firmada' : 'anonima',
      consulta: url.search
    };
    peticiones.push(registro);
    if (!verificado.ok) {
      registro.estado = 403;
      return respuestaError(403, verificado.codigo, { head: metodo === 'HEAD' });
    }
    if (![BASE.R2_BUCKET_ORIGINALES, BASE.R2_BUCKET_DERIVADOS].includes(bucket)) {
      registro.estado = 403;
      return respuestaError(403, 'AccessDenied', { head: metodo === 'HEAD' });
    }
    const uploadId = url.searchParams.get('uploadId');
    if (metodo === 'POST' && url.searchParams.has('uploads')) {
      const nuevo = 'carga-' + (++siguienteCarga);
      cargas.set(nuevo, { bucket, clave, partes: new Map() });
      registro.estado = 200;
      return new Response(`<InitiateMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${clave}</Key><UploadId>${nuevo}</UploadId></InitiateMultipartUploadResult>`, {
        status: 200, headers: { 'content-type': 'application/xml' }
      });
    }
    if (metodo === 'PUT' && uploadId) {
      const carga = cargas.get(uploadId);
      if (!carga || carga.bucket !== bucket || carga.clave !== clave) {
        registro.estado = 404;
        return respuestaError(404, 'NoSuchUpload');
      }
      const numero = Number(url.searchParams.get('partNumber'));
      const etag = '"' + createHash('md5').update(cuerpo).digest('hex') + '"';
      carga.partes.set(numero, { cuerpo: Buffer.from(cuerpo), etag });
      registro.estado = 200;
      return new Response(null, { status: 200, headers: { etag } });
    }
    if (metodo === 'POST' && uploadId) {
      const carga = cargas.get(uploadId);
      if (!carga || carga.bucket !== bucket || carga.clave !== clave) {
        registro.estado = 404;
        return respuestaError(404, 'NoSuchUpload');
      }
      const texto = cuerpo.toString('utf8');
      const partesXml = [...texto.matchAll(/<Part><PartNumber>(\d+)<\/PartNumber><ETag>([^<]+)<\/ETag><\/Part>/g)];
      const ordenadas = partesXml.map(coincidencia => ({
        numero: Number(coincidencia[1]),
        etag: coincidencia[2].replace(/&quot;/g, '"')
      })).sort((a, b) => a.numero - b.numero);
      if (!ordenadas.length) {
        registro.estado = 400;
        return respuestaError(400, 'MalformedXML');
      }
      const piezas = [];
      for (const parte of ordenadas) {
        const guardada = carga.partes.get(parte.numero);
        if (!guardada || guardada.etag !== parte.etag) {
          registro.estado = 400;
          return respuestaError(400, 'InvalidPart');
        }
        piezas.push(guardada.cuerpo);
      }
      const completo = Buffer.concat(piezas);
      const etag = '"' + createHash('md5').update(completo).digest('hex') + '-final"';
      objetos.set(`${bucket}/${clave}`, { cuerpo: completo, etag });
      cargas.delete(uploadId);
      registro.estado = 200;
      return new Response(`<CompleteMultipartUploadResult><ETag>${etag}</ETag></CompleteMultipartUploadResult>`, {
        status: 200, headers: { 'content-type': 'application/xml' }
      });
    }
    if (metodo === 'DELETE' && uploadId) {
      if (!cargas.has(uploadId)) {
        registro.estado = 404;
        return respuestaError(404, 'NoSuchUpload');
      }
      cargas.delete(uploadId);
      registro.estado = 204;
      return new Response(null, { status: 204 });
    }
    if (metodo === 'HEAD') {
      const objeto = objetos.get(`${bucket}/${clave}`);
      if (!objeto) {
        registro.estado = 404;
        return respuestaError(404, 'NoSuchKey', { head: true });
      }
      registro.estado = 200;
      return new Response(null, {
        status: 200,
        headers: { 'content-length': String(objeto.cuerpo.length), etag: objeto.etag }
      });
    }
    if (metodo === 'DELETE') {
      const borrado = objetos.delete(`${bucket}/${clave}`);
      registro.estado = borrado ? 204 : 404;
      return borrado ? new Response(null, { status: 204 }) : respuestaError(404, 'NoSuchKey');
    }
    if (metodo === 'GET') {
      const objeto = objetos.get(`${bucket}/${clave}`);
      if (!objeto) {
        registro.estado = 404;
        return respuestaError(404, 'NoSuchKey');
      }
      registro.estado = 200;
      return new Response(objeto.cuerpo, {
        status: 200,
        headers: { 'content-type': 'application/octet-stream', etag: objeto.etag }
      });
    }
    registro.estado = 405;
    return respuestaError(405, 'MethodNotAllowed');
  }

  return { fetch: fetchFalso, objetos, cargas, peticiones };
}

function peticionHttp(server) {
  return async function request(url, { method = 'GET', headers = {} } = {}) {
    const req = Readable.from([]);
    Object.assign(req, { url, method, headers, socket: { remoteAddress: '203.0.113.23' } });
    const chunks = [];
    const meta = new Headers();
    let status = 200;
    const res = new Writable({
      write(chunk, encoding, done) { chunks.push(Buffer.from(chunk)); done(); }
    });
    res.setHeader = (nombre, valor) => meta.set(nombre, valor);
    res.writeHead = (codigo, extra = {}) => {
      status = codigo;
      for (const [nombre, valor] of Object.entries(extra)) meta.set(nombre, valor);
      res.headersSent = true;
    };
    const fin = once(res, 'finish');
    server.emit('request', req, res);
    await fin;
    return new Response(Buffer.concat(chunks), { status, headers: meta });
  };
}

function clienteFalso() {
  const llamadas = [];
  const registrar = nombre => async argumentos => {
    llamadas.push({ nombre, argumentos });
    if (nombre === 'iniciarCarga') return 'carga-ficticia-1';
    if (nombre === 'firmarParte' || nombre === 'firmarLectura') {
      return {
        url: 'https://r2.ensayo.ejemplo.test/firmada',
        expiraEn: new Date('2026-12-18T12:15:00.000Z').toISOString()
      };
    }
    if (nombre === 'completarCarga') return { etag: '"final"' };
    if (nombre === 'consultarTamano') return { bytes: 12, etag: '"objeto"' };
    if (nombre === 'eliminar' || nombre === 'abortarCarga') return {};
    return {};
  };
  return {
    llamadas,
    cliente: {
      iniciarCarga: registrar('iniciarCarga'),
      firmarParte: registrar('firmarParte'),
      completarCarga: registrar('completarCarga'),
      abortarCarga: registrar('abortarCarga'),
      consultarTamano: registrar('consultarTamano'),
      firmarLectura: registrar('firmarLectura'),
      eliminar: registrar('eliminar')
    }
  };
}

test('configuración R2 separa entorno, originales y derivados, y restringe CORS y CSP', () => {
  const config = leerConfiguracionAlmacenamiento(entorno(), { siteOrigin: BASE.SITE_ORIGIN });
  assert.equal(config.entorno, 'ensayo');
  assert.deepEqual(config.buckets, {
    originales: BASE.R2_BUCKET_ORIGINALES,
    derivados: BASE.R2_BUCKET_DERIVADOS
  });
  assert.equal(config.caducidadLecturaSegundos, 300);
  assert.equal(config.caducidadCargaSegundos, 900);
  const preEnsayo = leerConfiguracionAlmacenamiento(entorno({
    R2_ENTORNO: 'pre-ensayo',
    R2_BUCKET_ORIGINALES: 'casa-abierta-pre-ensayo-originales',
    R2_BUCKET_DERIVADOS: 'casa-abierta-pre-ensayo-derivados'
  }));
  assert.equal(preEnsayo.entorno, 'pre-ensayo');
  const resumen = resumenAlmacenamiento(config);
  assert.equal('accessKeyId' in resumen, false);
  assert.equal('secretAccessKey' in resumen, false);
  assert.equal(hayConfiguracionR2({}), false);
  assert.equal(hayConfiguracionR2(BASE), true);
  assert.equal(hayConfiguracionR2({ R2_ENTORNO: 'ensayo' }), true);

  const cors = politicaCorsR2(config);
  assert.equal(cors.length, 1);
  assert.deepEqual(cors[0].AllowedOrigins, [BASE.SITE_ORIGIN]);
  assert.deepEqual(cors[0].AllowedMethods, ['GET', 'HEAD', 'PUT']);
  assert.ok(cors[0].ExposeHeaders.includes('ETag'));
  assert.equal(JSON.stringify(cors).includes('*'), false);
  assert.deepEqual(directivasCspAlmacenamiento(resumen), {
    connect: [BASE.R2_ENDPOINT],
    img: [BASE.R2_URL_PUBLICA_DERIVADOS],
    media: [BASE.R2_URL_PUBLICA_DERIVADOS]
  });

  const sinPublico = resumenAlmacenamiento(leerConfiguracionAlmacenamiento(
    entorno({ R2_URL_PUBLICA_DERIVADOS: '' }),
    { siteOrigin: BASE.SITE_ORIGIN }
  ));
  assert.equal(sinPublico.urlPublicaDerivados, null);
  assert.deepEqual(directivasCspAlmacenamiento(sinPublico), {
    connect: [BASE.R2_ENDPOINT], img: [], media: []
  });
  assert.deepEqual(directivasCspAlmacenamiento(null), { connect: [], img: [], media: [] });

  const ejemplo = readFileSync(join(root, '.env.example'), 'utf8');
  for (const nombre of [
    'R2_ENTORNO', 'R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_ORIGINALES', 'R2_BUCKET_DERIVADOS', 'R2_URL_PUBLICA_DERIVADOS'
  ]) assert.match(ejemplo, new RegExp('^' + nombre + '=', 'm'), 'Falta ' + nombre + ' en .env.example');
  assert.doesNotMatch(ejemplo, /R2_SECRET_ACCESS_KEY=.*(?:AKIA[0-9A-Z]{16}|[a-f0-9]{40})/);
});

test('configuración incompleta o insegura falla antes de conectar y sin revelar secretos', () => {
  for (const nombre of [
    'R2_ENTORNO', 'R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_ORIGINALES', 'R2_BUCKET_DERIVADOS', 'SITE_ORIGIN'
  ]) {
    const variables = entorno();
    delete variables[nombre];
    assert.throws(
      () => leerConfiguracionAlmacenamiento(variables),
      error => {
        assert.match(error.message, new RegExp(nombre));
        assert.equal(error.message.includes(BASE.R2_SECRET_ACCESS_KEY), false);
        return true;
      },
      'Debe fallar sin ' + nombre
    );
  }
  for (const endpoint of [
    'http://r2.ensayo.ejemplo.test',
    'https://usuario:clave@r2.ensayo.ejemplo.test',
    'https://r2.ensayo.ejemplo.test/ruta',
    'https://r2.ensayo.ejemplo.test?consulta=1',
    'no-es-url'
  ]) {
    assert.throws(() => leerConfiguracionAlmacenamiento(entorno({ R2_ENDPOINT: endpoint })),
      /R2_ENDPOINT/, endpoint);
  }
  assert.throws(() => leerConfiguracionAlmacenamiento(entorno({
    R2_BUCKET_DERIVADOS: BASE.R2_BUCKET_ORIGINALES
  })), /depósitos distintos/);
  assert.throws(() => leerConfiguracionAlmacenamiento(entorno({
    R2_BUCKET_ORIGINALES: 'casa-abierta-otro-originales'
  })), /debe incluir R2_ENTORNO/);
  assert.throws(() => leerConfiguracionAlmacenamiento(entorno({
    R2_BUCKET_DERIVADOS: 'casa-abierta-otro-derivados'
  })), /debe incluir R2_ENTORNO/);
  assert.throws(() => leerConfiguracionAlmacenamiento(entorno({
    R2_BUCKET_ORIGINALES: 'Casa-Ensayo-Originales'
  })), /nombre de depósito/);
  assert.throws(() => leerConfiguracionAlmacenamiento(entorno({
    R2_ENTORNO: 'produccion'
  })), /debe incluir R2_ENTORNO/);
  assert.throws(() => leerConfiguracionAlmacenamiento(entorno({
    SITE_ORIGIN: 'https://otro.example.test'
  }), { siteOrigin: '*' }), /SITE_ORIGIN/);
  for (const origen of [
    'http://ensayo.casa.ejemplo.test',
    'https://ensayo.casa.ejemplo.test/ruta',
    'https://*.casa.ejemplo.test',
    '*'
  ]) {
    assert.throws(() => leerConfiguracionAlmacenamiento(entorno({ SITE_ORIGIN: origen })),
      /SITE_ORIGIN/, origen);
  }
  for (const publica of [
    'http://media.ensayo.casa.ejemplo.test',
    'https://media.ensayo.casa.ejemplo.test/ruta',
    'https://usuario:clave@media.ensayo.casa.ejemplo.test'
  ]) {
    assert.throws(() => leerConfiguracionAlmacenamiento(entorno({
      R2_URL_PUBLICA_DERIVADOS: publica
    })), /R2_URL_PUBLICA_DERIVADOS/, publica);
  }
  for (const [variable, valor] of [
    ['R2_CADUCIDAD_LECTURA_SEGUNDOS', '0'],
    ['R2_CADUCIDAD_LECTURA_SEGUNDOS', String(MAX_CADUCIDAD_LECTURA_SEGUNDOS + 1)],
    ['R2_CADUCIDAD_LECTURA_SEGUNDOS', '1.5'],
    ['R2_CADUCIDAD_LECTURA_SEGUNDOS', 'abc'],
    ['R2_CADUCIDAD_CARGA_SEGUNDOS', '0'],
    ['R2_CADUCIDAD_CARGA_SEGUNDOS', '3601']
  ]) {
    assert.throws(() => leerConfiguracionAlmacenamiento(entorno({ [variable]: valor })),
      new RegExp(variable), `${variable}=${valor}`);
  }

  const dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't023-config-'));
  try {
    assert.throws(() => readSettings({
      ...entorno({ R2_BUCKET_DERIVADOS: '' }), DATA_DIR: dir
    }), /R2_BUCKET_DERIVADOS/);
    assert.equal(readSettings({ DATA_DIR: dir }).r2, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.throws(() => crearAlmacenamiento(entorno(), { cliente: {} }), /incompleto/);
  assert.throws(() => crearClienteS3({}), /configuración de almacenamiento completa/);
  assert.throws(() => crearClienteS3(
    leerConfiguracionAlmacenamiento(entorno()),
    { fetchImpl: 'no-es-funcion' }
  ), /función fetch/);
});

test('las claves solo las genera el servidor y cada tipo usa su propio depósito', async () => {
  const falso = clienteFalso();
  const almacen = crearAlmacenamiento(entorno(), { cliente: falso.cliente });
  const original = almacen.generarClave({ tipo: 'originales', extension: '.JPG' });
  const derivado = almacen.generarClave({ tipo: 'derivados', extension: 'mp4' });
  assert.match(original, /^ensayo\/originales\/[0-9a-f-]{36}\.jpg$/);
  assert.match(derivado, /^ensayo\/derivados\/[0-9a-f-]{36}\.mp4$/);
  assert.notEqual(almacen.generarClave({ tipo: 'originales' }), almacen.generarClave({ tipo: 'originales' }));
  for (const extension of ['../x', 'jpeg.exe', 'a/b', '.', 'demasiadolarga']) {
    assert.throws(() => almacen.generarClave({ tipo: 'originales', extension }), /extensión/);
  }
  assert.throws(() => almacen.generarClave({ tipo: 'publicos' }), /originales o derivados/);

  const iniciada = await almacen.iniciarCargaPorPartes({
    tipo: 'originales', clave: original
  });
  assert.equal(iniciada.uploadId, 'carga-ficticia-1');
  assert.equal(falso.llamadas.at(-1).argumentos.bucket, BASE.R2_BUCKET_ORIGINALES);
  assert.equal(falso.llamadas.at(-1).argumentos.clave, original);

  const iniciadaDerivado = await almacen.iniciarCargaPorPartes({
    tipo: 'derivados', extension: 'mp4'
  });
  assert.equal(falso.llamadas.at(-1).argumentos.bucket, BASE.R2_BUCKET_DERIVADOS);
  assert.match(iniciadaDerivado.clave, /^ensayo\/derivados\/[0-9a-f-]{36}\.mp4$/);

  const antes = falso.llamadas.length;
  for (const intento of [
    () => almacen.iniciarCargaPorPartes({ tipo: 'originales', clave: derivado }),
    () => almacen.iniciarCargaPorPartes({ tipo: 'derivados', clave: original }),
    () => almacen.iniciarCargaPorPartes({ tipo: 'originales', clave: 'ensayo/originales/otro' }),
    () => almacen.iniciarCargaPorPartes({ tipo: 'originales', clave: 'otro/originales/' + randomUUID() }),
    () => almacen.iniciarCargaPorPartes({ tipo: 'originales', clave: 'ensayo/originales/' + randomUUID() + '/../x' }),
    () => almacen.consultarTamano({ tipo: 'originales', clave: '../' + original }),
    () => almacen.crearLecturaTemporal({ tipo: 'derivados', clave: original }),
    () => almacen.eliminar({ tipo: 'derivados', clave: original })
  ]) {
    await assert.rejects(intento, /clave/);
  }
  assert.equal(falso.llamadas.length, antes, 'Las claves ajenas se rechazan antes de llamar al cliente.');

  await assert.rejects(() => almacen.firmarParte({
    tipo: 'originales', clave: original, uploadId: 'carga-ficticia-1', numeroParte: 0
  }), /número de parte/);
  await assert.rejects(() => almacen.firmarParte({
    tipo: 'originales', clave: original, uploadId: 'carga con espacio', numeroParte: 1
  }), /identificador de carga/);
  await assert.rejects(() => almacen.firmarParte({
    tipo: 'originales', clave: original, uploadId: 'carga-ficticia-1', numeroParte: 1, ttlSegundos: 3601
  }), /caducidad/);
  await assert.rejects(() => almacen.completarCargaPorPartes({
    tipo: 'originales', clave: original, uploadId: 'carga-ficticia-1',
    partes: [{ numeroParte: 1, etag: '"a"' }, { numeroParte: 1, etag: '"b"' }]
  }), /repetido/);
  await assert.rejects(() => almacen.completarCargaPorPartes({
    tipo: 'originales', clave: original, uploadId: 'carga-ficticia-1',
    partes: [{ numeroParte: 1, etag: 'sin-comillas' }]
  }), /ETag/);
  await assert.rejects(() => almacen.crearLecturaTemporal({
    tipo: 'originales', clave: original, ttlSegundos: 0
  }), /caducidad/);
  await assert.rejects(() => almacen.crearLecturaTemporal({
    tipo: 'originales', clave: original, ttlSegundos: MAX_CADUCIDAD_LECTURA_SEGUNDOS + 1
  }), /caducidad/);

  const parte = await almacen.firmarParte({
    tipo: 'originales', clave: original, uploadId: 'carga-ficticia-1', numeroParte: 1
  });
  assert.equal(parte.metodo, 'PUT');
  assert.equal(falso.llamadas.at(-1).argumentos.bucket, BASE.R2_BUCKET_ORIGINALES);
  assert.equal(falso.llamadas.at(-1).argumentos.ttlSegundos, 900);
  const lectura = await almacen.crearLecturaTemporal({ tipo: 'originales', clave: original });
  assert.equal(lectura.metodo, 'GET');
  assert.equal(falso.llamadas.at(-1).argumentos.ttlSegundos, 300);
  await almacen.abortarCargaPorPartes({ tipo: 'originales', clave: original, uploadId: 'carga-ficticia-1' });
  assert.equal(falso.llamadas.at(-1).argumentos.bucket, BASE.R2_BUCKET_ORIGINALES);
  await almacen.eliminar({ tipo: 'derivados', clave: derivado });
  assert.equal(falso.llamadas.at(-1).argumentos.bucket, BASE.R2_BUCKET_DERIVADOS);
});

test('cliente S3 compatible: carga por partes, tamaño, lectura temporal con caducidad y borrado aislados por depósito', async () => {
  let fecha = new Date(RELOJ_INICIAL);
  const reloj = {
    ahora: () => new Date(fecha.getTime()),
    avanzar: ms => { fecha = new Date(fecha.getTime() + ms); }
  };
  const s3 = crearS3Falso({ reloj });
  const almacen = crearAlmacenamiento(entorno(), { fetchImpl: s3.fetch, ahora: reloj.ahora });
  const clave = almacen.generarClave({ tipo: 'originales', extension: 'jpg' });

  const carga = await almacen.iniciarCargaPorPartes({ tipo: 'originales', clave });
  const inicio = s3.peticiones.at(-1);
  assert.deepEqual(
    { metodo: inicio.metodo, bucket: inicio.bucket, estado: inicio.estado, tipo: inicio.tipo },
    { metodo: 'POST', bucket: BASE.R2_BUCKET_ORIGINALES, estado: 200, tipo: 'firmada' }
  );
  assert.match(inicio.consulta, /uploads=/);

  const parte1 = await almacen.firmarParte({
    tipo: 'originales', clave, uploadId: carga.uploadId, numeroParte: 1, ttlSegundos: 120
  });
  assert.equal(parte1.metodo, 'PUT');
  assert.equal(parte1.expiraEn, new Date(Date.parse(RELOJ_INICIAL) + 120_000).toISOString());
  assert.match(parte1.url, /partNumber=1/);
  assert.match(parte1.url, /uploadId=carga-1/);
  assert.match(parte1.url, /X-Amz-Signature=[0-9a-f]{64}/);
  const subida1 = await s3.fetch(parte1.url, { method: 'PUT', body: Buffer.from('hola ') });
  assert.equal(subida1.status, 200);
  assert.equal(s3.peticiones.at(-1).estado, 200);
  assert.equal(s3.peticiones.at(-1).bucket, BASE.R2_BUCKET_ORIGINALES);

  const parte2 = await almacen.firmarParte({
    tipo: 'originales', clave, uploadId: carga.uploadId, numeroParte: 2
  });
  const subida2 = await s3.fetch(parte2.url, { method: 'PUT', body: Buffer.from('mundo') });
  assert.equal(subida2.status, 200);

  const completada = await almacen.completarCargaPorPartes({
    tipo: 'originales', clave, uploadId: carga.uploadId,
    partes: [
      { numeroParte: 2, etag: subida2.headers.get('etag') },
      { numeroParte: 1, etag: subida1.headers.get('etag') }
    ]
  });
  assert.match(completada.etag, /^"[0-9a-f]{32}-final"$/);
  assert.equal(s3.peticiones.at(-1).metodo, 'POST');
  assert.equal(s3.peticiones.at(-1).estado, 200);

  const tamano = await almacen.consultarTamano({ tipo: 'originales', clave });
  assert.deepEqual(tamano, { bytes: 10, etag: completada.etag });
  assert.equal(s3.peticiones.at(-1).metodo, 'HEAD');
  assert.equal(s3.peticiones.at(-1).estado, 200);
  assert.ok(s3.objetos.has(`${BASE.R2_BUCKET_ORIGINALES}/${clave}`));
  assert.equal(s3.objetos.has(`${BASE.R2_BUCKET_DERIVADOS}/${clave}`), false);

  const lectura = await almacen.crearLecturaTemporal({
    tipo: 'originales', clave, ttlSegundos: 60
  });
  assert.equal(lectura.metodo, 'GET');
  assert.equal(lectura.expiraEn, new Date(Date.parse(RELOJ_INICIAL) + 60_000).toISOString());
  const directa = new URL(lectura.url);
  directa.search = '';
  const anonima = await s3.fetch(directa.href);
  assert.equal(anonima.status, 403, 'La lectura anónima del original debe fallar.');
  assert.equal(s3.peticiones.at(-1).tipo, 'anonima');
  assert.equal((await s3.fetch(lectura.url)).status, 200);
  assert.equal(await (await s3.fetch(lectura.url)).text(), 'hola mundo');

  reloj.avanzar(60_001);
  const vencida = await s3.fetch(lectura.url);
  assert.equal(vencida.status, 403, 'El enlace temporal vencido debe rechazarse.');
  const nueva = await almacen.crearLecturaTemporal({
    tipo: 'originales', clave, ttlSegundos: 60
  });
  assert.notEqual(nueva.expiraEn, lectura.expiraEn);
  assert.equal((await s3.fetch(nueva.url)).status, 200);

  const claveDerivada = almacen.generarClave({ tipo: 'derivados', extension: 'webp' });
  const cargaDerivada = await almacen.iniciarCargaPorPartes({ tipo: 'derivados', clave: claveDerivada });
  assert.equal(s3.peticiones.at(-1).bucket, BASE.R2_BUCKET_DERIVADOS);
  assert.equal(s3.peticiones.at(-1).metodo, 'POST');
  const parteDerivada = await almacen.firmarParte({
    tipo: 'derivados', clave: claveDerivada, uploadId: cargaDerivada.uploadId, numeroParte: 1
  });
  const subidaDerivada = await s3.fetch(parteDerivada.url, { method: 'PUT', body: Buffer.from('derivado') });
  assert.equal(subidaDerivada.status, 200);
  assert.equal(s3.peticiones.at(-1).bucket, BASE.R2_BUCKET_DERIVADOS);
  await almacen.completarCargaPorPartes({
    tipo: 'derivados', clave: claveDerivada, uploadId: cargaDerivada.uploadId,
    partes: [{ numeroParte: 1, etag: subidaDerivada.headers.get('etag') }]
  });
  assert.equal(s3.peticiones.at(-1).bucket, BASE.R2_BUCKET_DERIVADOS);
  const tamanoDerivado = await almacen.consultarTamano({ tipo: 'derivados', clave: claveDerivada });
  assert.equal(tamanoDerivado.bytes, 8);
  assert.equal(s3.peticiones.at(-1).bucket, BASE.R2_BUCKET_DERIVADOS);
  assert.ok(s3.objetos.has(`${BASE.R2_BUCKET_DERIVADOS}/${claveDerivada}`));
  assert.equal(s3.objetos.has(`${BASE.R2_BUCKET_ORIGINALES}/${claveDerivada}`), false);
  await assert.rejects(() => almacen.consultarTamano({ tipo: 'derivados', clave }),
    /clave/);

  const porCancelar = await almacen.iniciarCargaPorPartes({ tipo: 'originales', clave });
  const cancelada = await almacen.abortarCargaPorPartes({
    tipo: 'originales', clave, uploadId: porCancelar.uploadId
  });
  assert.equal(cancelada.abortada, true);
  assert.equal(s3.peticiones.at(-1).metodo, 'DELETE');
  assert.equal(s3.peticiones.at(-1).estado, 204);
  assert.equal(s3.cargas.has(porCancelar.uploadId), false);

  const eliminado = await almacen.eliminar({ tipo: 'originales', clave });
  assert.equal(eliminado.eliminado, true);
  assert.equal(s3.peticiones.at(-1).metodo, 'DELETE');
  assert.equal(s3.peticiones.at(-1).estado, 204);
  assert.equal(s3.objetos.has(`${BASE.R2_BUCKET_ORIGINALES}/${clave}`), false);
  await assert.rejects(() => almacen.consultarTamano({ tipo: 'originales', clave }), error => {
    assert.ok(error instanceof ErrorAlmacenamiento);
    assert.equal(error.estado, 404);
    assert.equal(error.codigo, 'NoSuchKey');
    assert.equal(error.message.includes('SecretoFicticioT023'), false);
    return true;
  });
  assert.equal((await almacen.eliminar({ tipo: 'originales', clave })).eliminado, true);

  const resumenPeticiones = s3.peticiones.map(p => `${p.metodo} ${p.estado} ${p.tipo}`);
  for (const esperada of [
    'POST 200 firmada', 'PUT 200 firmada', 'HEAD 200 firmada',
    'GET 403 anonima', 'GET 200 firmada', 'GET 403 firmada',
    'DELETE 204 firmada', 'HEAD 404 firmada'
  ]) assert.ok(resumenPeticiones.includes(esperada), 'Falta la petición ' + esperada);
});

test('la CSP del servidor solo agrega los orígenes R2 configurados y conserva la muestra local', async () => {
  const dir = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't023-csp-'));
  const dirSinR2 = mkdtempSync(join(process.env.TEST_TMP || tmpdir(), 't023-csp-demo-'));
  let server;
  let serverSinR2;
  try {
    const settings = readSettings({ ...entorno(), DATA_DIR: dir });
    assert.equal(settings.r2.endpoint, BASE.R2_ENDPOINT);
    server = createApp(settings);
    const request = peticionHttp(server);
    const portada = await request('/');
    assert.equal(portada.status, 200);
    const csp = portada.headers.get('content-security-policy');
    assert.ok(csp);
    assert.match(csp, /connect-src 'self' https:\/\/r2\.ensayo\.ejemplo\.test(?:;|$)/);
    assert.match(csp, /img-src 'self' https:\/\/media\.ensayo\.casa\.ejemplo\.test(?:;|$)/);
    assert.match(csp, /media-src 'self' https:\/\/media\.ensayo\.casa\.ejemplo\.test(?:;|$)/);
    assert.match(csp, /script-src 'self'/);
    assert.equal(csp.includes('*'), false);
    assert.equal(csp.includes('https://otro.example.test'), false);
    assert.equal(csp.includes('unsafe-inline'), false);
    assert.equal((await request('/media/muestra/portada.jpg')).status, 200);

    const demo = readSettings({ DATA_DIR: dirSinR2 });
    assert.equal(demo.r2, null);
    serverSinR2 = createApp(demo);
    const requestDemo = peticionHttp(serverSinR2);
    const cspDemo = (await requestDemo('/')).headers.get('content-security-policy');
    assert.equal(cspDemo.includes(BASE.R2_ENDPOINT), false);
    assert.equal(cspDemo.includes(BASE.R2_URL_PUBLICA_DERIVADOS), false);
    assert.equal(cspDemo.includes('media-src'), false);
    assert.match(cspDemo, /connect-src 'self'(?:;|$)/);
    assert.match(cspDemo, /img-src 'self'(?:;|$)/);
  } finally {
    if (server) server.emit('close');
    if (serverSinR2) serverSinR2.emit('close');
    rmSync(dir, { recursive: true, force: true });
    rmSync(dirSinR2, { recursive: true, force: true });
  }
});

const pendienteR2 = 'Pendiente: ejecutar con R2_ENSAYO=1 y credenciales autorizadas en R2_* sobre un entorno de ensayo.';
test('R2 autorizado: un visitante no puede leer un original sin firma', {
  skip: process.env.R2_ENSAYO === '1' ? false : pendienteR2
}, async () => {
  const almacen = crearAlmacenamiento(process.env);
  const clave = almacen.generarClave({ tipo: 'originales', extension: 'txt' });
  let carga = null;
  try {
    carga = await almacen.iniciarCargaPorPartes({ tipo: 'originales', clave });
    const bytes = Buffer.from('prueba sintetica T-023');
    const parte = await almacen.firmarParte({
      tipo: 'originales', clave, uploadId: carga.uploadId, numeroParte: 1, ttlSegundos: 60
    });
    const subida = await fetch(parte.url, { method: 'PUT', body: bytes });
    assert.equal(subida.status, 200, 'La parte debe subirse al depósito autorizado.');
    const etag = subida.headers.get('etag');
    assert.ok(etag, 'El depósito debe devolver ETag.');
    await almacen.completarCargaPorPartes({
      tipo: 'originales', clave, uploadId: carga.uploadId,
      partes: [{ numeroParte: 1, etag }]
    });
    carga = null;
    const tamano = await almacen.consultarTamano({ tipo: 'originales', clave });
    assert.equal(tamano.bytes, bytes.length);
    const anonima = new URL(almacen.config.endpoint);
    anonima.pathname = '/' + almacen.config.buckets.originales + '/'
      + clave.split('/').map(encodeURIComponent).join('/');
    const lectura = await fetch(anonima.href);
    const rechazo = await lectura.text();
    const sinAutorizacion = lectura.status === 403
      || (lectura.status === 400 && /<Code>InvalidArgument<\/Code>/.test(rechazo)
        && /<Message>Authorization<\/Message>/.test(rechazo));
    assert.ok(sinAutorizacion, `R2 debe rechazar por autorización la lectura anónima (HTTP ${lectura.status}).`);
    const firmada = await almacen.crearLecturaTemporal({ tipo: 'originales', clave });
    const lecturaFirmada = await fetch(firmada.url);
    assert.equal(lecturaFirmada.status, 200);
    assert.deepEqual(Buffer.from(await lecturaFirmada.arrayBuffer()), bytes);
  } finally {
    if (carga) {
      await almacen.firmarParte({
        tipo: 'originales', clave, uploadId: carga.uploadId, numeroParte: 1, ttlSegundos: 60
      }).then(() => almacen.abortarCargaPorPartes({
        tipo: 'originales', clave, uploadId: carga.uploadId
      })).catch(() => {});
    }
    await almacen.eliminar({ tipo: 'originales', clave }).catch(() => {});
  }
});
