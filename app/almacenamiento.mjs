import { createHash, createHmac, randomUUID } from 'node:crypto';

// Almacenamiento privado compatible con S3 para los archivos nuevos de Casa Abierta.
// La muestra local sigue sirviéndose desde app/config.mjs y server.mjs. Este módulo no
// abre conexiones al importarse y no imprime credenciales ni URL firmadas.

export const TIPOS_ALMACENAMIENTO = Object.freeze(['originales', 'derivados']);
export const MAX_CADUCIDAD_LECTURA_SEGUNDOS = 900;
export const MAX_CADUCIDAD_CARGA_SEGUNDOS = 3600;
export const MAX_PARTES_MULTIPART = 10_000;

const VARIABLES_R2 = Object.freeze([
  'R2_ENTORNO',
  'R2_ENDPOINT',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_ORIGINALES',
  'R2_BUCKET_DERIVADOS'
]);

export class ErrorAlmacenamiento extends Error {
  constructor(message, { estado = 0, codigo = 'ALMACENAMIENTO' } = {}) {
    super(message);
    this.name = 'ErrorAlmacenamiento';
    this.estado = Number.isInteger(estado) ? estado : 0;
    this.codigo = String(codigo || 'ALMACENAMIENTO');
  }
}

function textoRequerido(env, nombre, maximo = 512) {
  const valor = typeof env?.[nombre] === 'string' ? env[nombre].trim() : '';
  if (!valor) throw new Error(`Falta ${nombre} para configurar el almacenamiento privado.`);
  if (valor.length > maximo || /[\r\n\0]/.test(valor)) {
    throw new Error(`${nombre} no tiene un valor válido.`);
  }
  return valor;
}

function origenHttps(valor, nombre, { permitirVacio = false } = {}) {
  if (permitirVacio && (valor === undefined || valor === null || String(valor).trim() === '')) return null;
  if (typeof valor !== 'string' || !valor.trim()) throw new Error(`Falta ${nombre}.`);
  let url;
  try { url = new URL(valor.trim()); }
  catch { throw new Error(`${nombre} debe ser una dirección HTTPS válida.`); }
  if (url.protocol !== 'https:') throw new Error(`${nombre} debe usar HTTPS.`);
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(`${nombre} no debe incluir credenciales, consulta ni fragmento.`);
  }
  if (url.hostname.includes('*')) throw new Error(`${nombre} no debe incluir comodines.`);
  if (url.pathname !== '/') throw new Error(`${nombre} debe contener solo el origen, sin ruta.`);
  return url.origin;
}

function validarEntorno(entorno) {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,18}[a-z0-9])?$/.test(entorno) || entorno.length < 2) {
    throw new Error('R2_ENTORNO debe tener entre 2 y 20 caracteres en minúsculas, dígitos o guiones.');
  }
}

function validarBucket(nombre, variable) {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(nombre)) {
    throw new Error(`${variable} debe ser un nombre de depósito S3 válido, en minúsculas y sin puntos.`);
  }
}

function incluyeEntorno(bucket, entorno) {
  const escapado = entorno.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|-)${escapado}(-|$)`).test(bucket);
}

function enteroEnRango(env, nombre, defecto, minimo, maximo) {
  const crudo = env?.[nombre];
  if (crudo === undefined || crudo === null || String(crudo).trim() === '') return defecto;
  const texto = String(crudo).trim();
  if (!/^\d+$/.test(texto)) throw new Error(`${nombre} debe ser un entero entre ${minimo} y ${maximo}.`);
  const numero = Number(texto);
  if (!Number.isInteger(numero) || numero < minimo || numero > maximo) {
    throw new Error(`${nombre} debe ser un entero entre ${minimo} y ${maximo}.`);
  }
  return numero;
}

export function hayConfiguracionR2(env = process.env) {
  return VARIABLES_R2.some(nombre => typeof env?.[nombre] === 'string' && env[nombre].trim() !== '');
}

// Lee y valida la configuración completa. Devuelve las credenciales solo para el cliente
// interno; el resumen que se expone en el resto de la aplicación no las incluye.
export function leerConfiguracionAlmacenamiento(env = process.env, { siteOrigin } = {}) {
  const entorno = textoRequerido(env, 'R2_ENTORNO', 20);
  validarEntorno(entorno);
  const endpoint = origenHttps(textoRequerido(env, 'R2_ENDPOINT'), 'R2_ENDPOINT');
  const accessKeyId = textoRequerido(env, 'R2_ACCESS_KEY_ID', 128);
  const secretAccessKey = textoRequerido(env, 'R2_SECRET_ACCESS_KEY', 256);
  const originales = textoRequerido(env, 'R2_BUCKET_ORIGINALES', 63);
  const derivados = textoRequerido(env, 'R2_BUCKET_DERIVADOS', 63);
  validarBucket(originales, 'R2_BUCKET_ORIGINALES');
  validarBucket(derivados, 'R2_BUCKET_DERIVADOS');
  if (!incluyeEntorno(originales, entorno)) {
    throw new Error('R2_BUCKET_ORIGINALES debe incluir R2_ENTORNO como segmento separado por guiones.');
  }
  if (!incluyeEntorno(derivados, entorno)) {
    throw new Error('R2_BUCKET_DERIVADOS debe incluir R2_ENTORNO como segmento separado por guiones.');
  }
  if (originales === derivados) {
    throw new Error('R2_BUCKET_ORIGINALES y R2_BUCKET_DERIVADOS deben ser depósitos distintos.');
  }
  const region = (typeof env.R2_REGION === 'string' && env.R2_REGION.trim()) || 'auto';
  if (!/^[a-z0-9-]{2,32}$/.test(region)) throw new Error('R2_REGION no es válida.');
  const origenEntrada = siteOrigin ?? env.SITE_ORIGIN;
  const origenCors = origenHttps(origenEntrada, 'SITE_ORIGIN');
  const urlPublicaDerivados = origenHttps(env.R2_URL_PUBLICA_DERIVADOS, 'R2_URL_PUBLICA_DERIVADOS', { permitirVacio: true });
  const caducidadLecturaSegundos = enteroEnRango(
    env, 'R2_CADUCIDAD_LECTURA_SEGUNDOS', 300, 1, MAX_CADUCIDAD_LECTURA_SEGUNDOS);
  const caducidadCargaSegundos = enteroEnRango(
    env, 'R2_CADUCIDAD_CARGA_SEGUNDOS', 900, 1, MAX_CADUCIDAD_CARGA_SEGUNDOS);
  return Object.freeze({
    entorno,
    endpoint,
    region,
    accessKeyId,
    secretAccessKey,
    buckets: Object.freeze({ originales, derivados }),
    origenCors,
    urlPublicaDerivados,
    caducidadLecturaSegundos,
    caducidadCargaSegundos
  });
}

export function resumenAlmacenamiento(config) {
  if (!config) return null;
  return Object.freeze({
    entorno: config.entorno,
    endpoint: config.endpoint,
    region: config.region,
    buckets: config.buckets,
    origenCors: config.origenCors,
    urlPublicaDerivados: config.urlPublicaDerivados,
    caducidadLecturaSegundos: config.caducidadLecturaSegundos,
    caducidadCargaSegundos: config.caducidadCargaSegundos
  });
}

// Política que debe aplicarse al depósito de R2 (formato de reglas CORS de Cloudflare).
// Solo autoriza el origen exacto de la aplicación, permite subir por partes y expone ETag.
export function politicaCorsR2(config) {
  const origen = config?.origenCors;
  if (typeof origen !== 'string' || !origen || origen.includes('*')) {
    throw new Error('La política CORS necesita un origen exacto sin comodines.');
  }
  origenHttps(origen, 'origen CORS');
  return [{
    AllowedOrigins: [origen],
    AllowedMethods: ['GET', 'HEAD', 'PUT'],
    AllowedHeaders: ['Content-Type', 'Range'],
    ExposeHeaders: ['ETag', 'Content-Length'],
    MaxAgeSeconds: 600
  }];
}

export function directivasCspAlmacenamiento(resumen) {
  if (!resumen) return { connect: [], img: [], media: [] };
  const endpoint = origenHttps(resumen.endpoint, 'R2_ENDPOINT');
  const publico = resumen.urlPublicaDerivados
    ? origenHttps(resumen.urlPublicaDerivados, 'R2_URL_PUBLICA_DERIVADOS')
    : null;
  return {
    connect: [endpoint],
    img: publico ? [publico] : [],
    media: publico ? [publico] : []
  };
}

function validarTipo(tipo) {
  if (!TIPOS_ALMACENAMIENTO.includes(tipo)) {
    throw new TypeError('El tipo de almacenamiento debe ser originales o derivados.');
  }
  return tipo;
}

function normalizarExtension(extension) {
  if (extension === undefined || extension === null || extension === '') return '';
  if (typeof extension !== 'string') throw new TypeError('La extensión de la clave no es válida.');
  const limpia = extension.startsWith('.') ? extension.slice(1) : extension;
  if (!/^[a-z0-9]{1,8}$/i.test(limpia)) throw new TypeError('La extensión de la clave no es válida.');
  return '.' + limpia.toLowerCase();
}

function validarUploadId(uploadId) {
  if (typeof uploadId !== 'string' || !/^[A-Za-z0-9._~+/=-]{1,1024}$/.test(uploadId)) {
    throw new TypeError('El identificador de carga por partes no es válido.');
  }
  return uploadId;
}

function validarParteNumero(numero) {
  if (!Number.isInteger(numero) || numero < 1 || numero > MAX_PARTES_MULTIPART) {
    throw new TypeError('El número de parte debe estar entre 1 y ' + MAX_PARTES_MULTIPART + '.');
  }
  return numero;
}

function validarCaducidad(segundos, defecto, maximo, nombre) {
  if (segundos === undefined || segundos === null) return defecto;
  if (!Number.isInteger(segundos) || segundos < 1 || segundos > maximo) {
    throw new TypeError(`${nombre} debe ser un entero entre 1 y ${maximo} segundos.`);
  }
  return segundos;
}

function validarPartes(partes) {
  if (!Array.isArray(partes) || partes.length === 0 || partes.length > MAX_PARTES_MULTIPART) {
    throw new TypeError('La carga completada necesita una lista de partes.');
  }
  const vistas = new Set();
  const normalizadas = partes.map(parte => {
    if (!parte || typeof parte !== 'object') throw new TypeError('Cada parte necesita número y ETag.');
    const numeroParte = validarParteNumero(parte.numeroParte ?? parte.numero);
    if (vistas.has(numeroParte)) throw new TypeError('Hay un número de parte repetido.');
    vistas.add(numeroParte);
    const etag = typeof parte.etag === 'string' ? parte.etag.trim() : '';
    if (!/^"[^"\r\n]{1,128}"$/.test(etag)) throw new TypeError('El ETag de cada parte no es válido.');
    return { numeroParte, etag };
  });
  normalizadas.sort((a, b) => a.numeroParte - b.numeroParte);
  return normalizadas;
}

const codificarRfc3986 = valor => encodeURIComponent(String(valor))
  .replace(/[!'()*]/g, caracter => '%' + caracter.charCodeAt(0).toString(16).toUpperCase());

function consultaCanonica(pares) {
  return pares
    .map(([clave, valor]) => [codificarRfc3986(clave), codificarRfc3986(valor)])
    .sort(([claveA, valorA], [claveB, valorB]) => {
      if (claveA !== claveB) return claveA < claveB ? -1 : 1;
      if (valorA === valorB) return 0;
      return valorA < valorB ? -1 : 1;
    })
    .map(([clave, valor]) => `${clave}=${valor}`)
    .join('&');
}

function sha256Hex(datos) {
  return createHash('sha256').update(datos ?? '').digest('hex');
}

function hmac(clave, texto) {
  return createHmac('sha256', clave).update(texto, 'utf8').digest();
}

function fechaFirma(ahora) {
  const fecha = ahora instanceof Date ? new Date(ahora.getTime()) : new Date(ahora);
  if (Number.isNaN(fecha.getTime())) throw new TypeError('La fecha del reloj no es válida.');
  const amzDate = fecha.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return { fecha, amzDate, fechaCorta: amzDate.slice(0, 8) };
}

function crearFirmaS3(config, {
  metodo, bucket, clave, pares = [], headers = {}, payloadHash, fecha, amzDate, fechaCorta,
  incluirAmz = true
}) {
  const servicio = 's3';
  const alcance = `${fechaCorta}/${config.region}/${servicio}/aws4_request`;
  const url = new URL(config.endpoint);
  url.pathname = '/' + codificarRfc3986(bucket) + '/' + clave.split('/').map(codificarRfc3986).join('/');
  const consulta = consultaCanonica(pares);
  url.search = consulta ? '?' + consulta : '';
  const baseHeaders = {
    host: url.host,
    ...(incluirAmz ? { 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate } : {}),
    ...headers
  };
  const nombres = Object.keys(baseHeaders).map(nombre => nombre.toLowerCase()).sort();
  const valores = new Map(Object.entries(baseHeaders).map(([nombre, valor]) => [
    nombre.toLowerCase(),
    String(valor).trim().replace(/\s+/g, ' ')
  ]));
  const cabecerasCanonicas = nombres.map(nombre => `${nombre}:${valores.get(nombre)}\n`).join('');
  const firmadas = nombres.join(';');
  const solicitud = [
    metodo,
    url.pathname,
    consulta,
    cabecerasCanonicas,
    firmadas,
    payloadHash
  ].join('\n');
  const paraFirmar = ['AWS4-HMAC-SHA256', amzDate, alcance, sha256Hex(solicitud)].join('\n');
  const claveFecha = hmac('AWS4' + config.secretAccessKey, fechaCorta);
  const claveRegion = hmac(claveFecha, config.region);
  const claveServicio = hmac(claveRegion, servicio);
  const claveFirma = hmac(claveServicio, 'aws4_request');
  const firma = createHmac('sha256', claveFirma).update(paraFirmar, 'utf8').digest('hex');
  return { url, consulta, firmadas, firma, alcance };
}

function solicitudFirmada(config, { metodo, bucket, clave, pares = [], headers = {}, body = null, ahora }) {
  const { fecha, amzDate, fechaCorta } = fechaFirma(ahora);
  const payloadHash = sha256Hex(body);
  const firma = crearFirmaS3(config, {
    metodo, bucket, clave, pares, headers, payloadHash, fecha, amzDate, fechaCorta
  });
  const cabecerasSalida = {
    ...headers,
    host: firma.url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${firma.alcance}, SignedHeaders=${firma.firmadas}, Signature=${firma.firma}`
  };
  return { url: firma.url.href, headers: cabecerasSalida };
}

function urlFirmada(config, { metodo, bucket, clave, pares = [], ttlSegundos, ahora }) {
  const { fecha, amzDate, fechaCorta } = fechaFirma(ahora);
  const alcance = `${fechaCorta}/${config.region}/s3/aws4_request`;
  const base = [
    ...pares,
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${config.accessKeyId}/${alcance}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(ttlSegundos)],
    ['X-Amz-SignedHeaders', 'host']
  ];
  const firma = crearFirmaS3(config, {
    metodo, bucket, clave, pares: base, headers: {}, payloadHash: 'UNSIGNED-PAYLOAD',
    fecha, amzDate, fechaCorta, incluirAmz: false
  });
  const url = new URL(config.endpoint);
  url.pathname = '/' + codificarRfc3986(bucket) + '/' + clave.split('/').map(codificarRfc3986).join('/');
  url.search = '?' + consultaCanonica([...base, ['X-Amz-Signature', firma.firma]]);
  const expiraEn = new Date(fecha.getTime() + ttlSegundos * 1000).toISOString();
  return { url: url.href, metodo, expiraEn };
}

function extraerXml(xml, etiqueta) {
  const patron = new RegExp(`<(?:[A-Za-z0-9]+:)?${etiqueta}>([^<]+)</(?:[A-Za-z0-9]+:)?${etiqueta}>`);
  const valor = patron.exec(xml)?.[1];
  return valor === undefined ? null : desescaparXml(valor.trim());
}

function desescaparXml(texto) {
  return texto
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function escaparXml(texto) {
  return String(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function leerCodigoError(respuesta) {
  if (!respuesta || typeof respuesta.text !== 'function') return null;
  try {
    const cuerpo = await respuesta.text();
    const coincidencia = /<Code>([A-Za-z0-9._-]{1,64})<\/Code>/.exec(cuerpo);
    return coincidencia?.[1] ?? null;
  } catch {
    return null;
  }
}

// Cliente S3 mínimo con firma AWS4-HMAC-SHA256. Se inyecta fetchImpl para las pruebas
// locales; en ejecución usa el fetch nativo de Node 24 y nunca registra URL firmadas.
export function crearClienteS3(config, { fetchImpl = globalThis.fetch, ahora = () => new Date() } = {}) {
  if (!config || typeof config.secretAccessKey !== 'string' || !config.buckets) {
    throw new TypeError('El cliente S3 necesita una configuración de almacenamiento completa.');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('El cliente S3 necesita una función fetch.');
  if (typeof ahora !== 'function') throw new TypeError('El cliente S3 necesita un reloj.');

  async function pedir({ metodo, bucket, clave, pares, headers, body, esperados, etiqueta }) {
    const firmada = solicitudFirmada(config, {
      metodo, bucket, clave, pares, headers, body, ahora: ahora()
    });
    let respuesta;
    try {
      respuesta = await fetchImpl(firmada.url, {
        method: metodo,
        headers: firmada.headers,
        body: body ?? undefined
      });
    } catch {
      throw new ErrorAlmacenamiento('No se pudo conectar con el almacenamiento.', { codigo: 'RED' });
    }
    if (!esperados.includes(respuesta.status)) {
      const codigo = await leerCodigoError(respuesta);
      if (respuesta.status === 404) {
        throw new ErrorAlmacenamiento(`El ${etiqueta} no existe en el almacenamiento.`, {
          estado: 404, codigo: codigo || 'NoSuchKey'
        });
      }
      throw new ErrorAlmacenamiento(`El almacenamiento rechazó ${etiqueta} (HTTP ${respuesta.status}).`, {
        estado: respuesta.status, codigo: codigo || 'HTTP_' + respuesta.status
      });
    }
    return respuesta;
  }

  return {
    async iniciarCarga({ bucket, clave }) {
      const respuesta = await pedir({
        metodo: 'POST', bucket, clave, pares: [['uploads', '']],
        esperados: [200], etiqueta: 'el inicio de la carga por partes'
      });
      const cuerpo = await respuesta.text();
      const uploadId = extraerXml(cuerpo, 'UploadId');
      if (!uploadId || !/^[A-Za-z0-9._~+/=-]{1,1024}$/.test(uploadId)) {
        throw new ErrorAlmacenamiento('El almacenamiento no devolvió un identificador de carga válido.', {
          estado: 502, codigo: 'RESPUESTA_INVALIDA'
        });
      }
      return uploadId;
    },

    async firmarParte({ bucket, clave, uploadId, numeroParte, ttlSegundos, bytes }) {
      const { fecha, amzDate, fechaCorta } = fechaFirma(ahora());
      const alcance = `${fechaCorta}/${config.region}/s3/aws4_request`;
      const headers = bytes === undefined ? {} : { "content-length": String(bytes) };
      const base = [
        ['partNumber', String(numeroParte)],
        ['uploadId', uploadId],
        ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
        ['X-Amz-Credential', `${config.accessKeyId}/${alcance}`],
        ['X-Amz-Date', amzDate],
        ['X-Amz-Expires', String(ttlSegundos)],
        ['X-Amz-SignedHeaders', bytes === undefined ? 'host' : 'content-length;host']
      ];
      const firma = crearFirmaS3(config, {
        metodo: 'PUT', bucket, clave, pares: base, headers, payloadHash: 'UNSIGNED-PAYLOAD',
        fecha, amzDate, fechaCorta, incluirAmz: false
      });
      const url = new URL(config.endpoint);
      url.pathname = '/' + codificarRfc3986(bucket) + '/' + clave.split('/').map(codificarRfc3986).join('/');
      url.search = '?' + consultaCanonica([...base, ['X-Amz-Signature', firma.firma]]);
      return {
        url: url.href,
        metodo: 'PUT',
        expiraEn: new Date(fecha.getTime() + ttlSegundos * 1000).toISOString()
      };
    },

    async listarPartes({ bucket, clave, uploadId }) {
      const respuesta = await pedir({
        metodo: 'GET', bucket, clave, pares: [['uploadId', uploadId]],
        esperados: [200], etiqueta: 'las partes de la carga'
      });
      const xml = await respuesta.text();
      if (extraerXml(xml, 'IsTruncated') === 'true') {
        throw new ErrorAlmacenamiento('El proveedor devolvió demasiadas partes.', { estado: 502 });
      }
      return Array.from(xml.matchAll(/<Part>([\s\S]*?)<\/Part>/g), ([, parte]) => ({
        numeroParte: Number(extraerXml(parte, 'PartNumber')),
        etag: extraerXml(parte, 'ETag'),
        bytes: Number(extraerXml(parte, 'Size'))
      }));
    },

    async completarCarga({ bucket, clave, uploadId, partes }) {
      const xml = '<CompleteMultipartUpload>' + partes.map(parte =>
        `<Part><PartNumber>${parte.numeroParte}</PartNumber><ETag>${escaparXml(parte.etag)}</ETag></Part>`
      ).join('') + '</CompleteMultipartUpload>';
      const respuesta = await pedir({
        metodo: 'POST', bucket, clave, pares: [['uploadId', uploadId]],
        headers: { 'content-type': 'application/xml' }, body: xml,
        esperados: [200], etiqueta: 'la finalización de la carga por partes'
      });
      const cuerpo = await respuesta.text();
      if (/<(?:[A-Za-z0-9]+:)?Error>/.test(cuerpo)) {
        const codigo = extraerXml(cuerpo, 'Code') || 'ERROR_S3';
        throw new ErrorAlmacenamiento('El almacenamiento no pudo completar la carga por partes.', {
          estado: 502, codigo: codigo.slice(0, 64)
        });
      }
      const etag = extraerXml(cuerpo, 'ETag');
      return { etag: etag || null };
    },

    async abortarCarga({ bucket, clave, uploadId }) {
      await pedir({
        metodo: 'DELETE', bucket, clave, pares: [['uploadId', uploadId]],
        esperados: [200, 204, 404], etiqueta: 'la cancelación de la carga por partes'
      });
      return { abortada: true };
    },

    async consultarTamano({ bucket, clave }) {
      const respuesta = await pedir({
        metodo: 'HEAD', bucket, clave, esperados: [200], etiqueta: 'objeto'
      });
      const largo = respuesta.headers?.get?.('content-length');
      if (typeof largo !== 'string' || !/^\d+$/.test(largo)) {
        throw new ErrorAlmacenamiento('El almacenamiento no informó un tamaño válido.', {
          estado: 502, codigo: 'RESPUESTA_INVALIDA'
        });
      }
      const bytes = Number(largo);
      if (!Number.isSafeInteger(bytes) || bytes < 0) {
        throw new ErrorAlmacenamiento('El almacenamiento no informó un tamaño válido.', {
          estado: 502, codigo: 'RESPUESTA_INVALIDA'
        });
      }
      return { bytes, etag: respuesta.headers?.get?.('etag') || null };
    },

    async firmarLectura({ bucket, clave, ttlSegundos }) {
      return urlFirmada(config, {
        metodo: 'GET', bucket, clave, ttlSegundos, ahora: ahora()
      });
    },

    async eliminar({ bucket, clave }) {
      await pedir({
        metodo: 'DELETE', bucket, clave, esperados: [200, 204, 404], etiqueta: 'objeto'
      });
      return { eliminado: true };
    }
  };
}

const METODOS_CLIENTE = Object.freeze([
  'iniciarCarga',
  'firmarParte',
  'completarCarga',
  'abortarCarga',
  'consultarTamano',
  'firmarLectura',
  'eliminar'
]);

function validarCliente(cliente) {
  if (!cliente || typeof cliente !== 'object'
    || !METODOS_CLIENTE.every(nombre => typeof cliente[nombre] === 'function')) {
    throw new TypeError('El cliente compatible con S3 está incompleto.');
  }
  return cliente;
}

export function crearAlmacenamiento(env = process.env, {
  siteOrigin,
  cliente = null,
  fetchImpl = globalThis.fetch,
  ahora = () => new Date()
} = {}) {
  const config = leerConfiguracionAlmacenamiento(env, { siteOrigin });
  const resumen = resumenAlmacenamiento(config);
  const clienteS3 = cliente
    ? validarCliente(cliente)
    : crearClienteS3(config, { fetchImpl, ahora });

  function resolverTipo(tipo) {
    validarTipo(tipo);
    return config.buckets[tipo];
  }

  function generarClave({ tipo = 'originales', extension = '' } = {}) {
    validarTipo(tipo);
    return `${config.entorno}/${tipo}/${randomUUID()}${normalizarExtension(extension)}`;
  }

  function validarClaveDeTipo(clave, tipo) {
    if (typeof clave !== 'string' || clave.length > 512) {
      throw new TypeError('La clave del almacenamiento no es válida.');
    }
    const partes = clave.split('/');
    const patron = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.[a-z0-9]{1,8})?$/;
    if (partes.length !== 3 || partes[0] !== config.entorno || partes[1] !== tipo || !patron.test(partes[2])) {
      throw new Error('La clave debe haber sido generada por el servidor para este entorno y tipo.');
    }
    return clave;
  }

  function resolverClave({ tipo = 'originales', clave, extension }) {
    const bucket = resolverTipo(tipo);
    const final = clave === undefined || clave === null || clave === ''
      ? generarClave({ tipo, extension })
      : validarClaveDeTipo(clave, tipo);
    if (clave !== undefined && clave !== null && clave !== '' && extension !== undefined) {
      throw new TypeError('No se puede indicar extensión al reutilizar una clave generada.');
    }
    return { bucket, clave: final };
  }

  function resolverArgumentos({ tipo = 'originales', clave } = {}) {
    const bucket = resolverTipo(tipo);
    validarClaveDeTipo(clave, tipo);
    return { tipo, bucket, clave };
  }

  return {
    config: resumen,

    generarClave,

    async iniciarCargaPorPartes({ tipo = 'originales', clave, extension } = {}) {
      const resuelta = resolverClave({ tipo, clave, extension });
      const uploadId = await clienteS3.iniciarCarga(resuelta);
      validarUploadId(uploadId);
      return { tipo, clave: resuelta.clave, uploadId };
    },

    async firmarParte({ tipo = 'originales', clave, uploadId, numeroParte, ttlSegundos, bytes } = {}) {
      const resuelta = resolverArgumentos({ tipo, clave });
      validarUploadId(uploadId);
      validarParteNumero(numeroParte);
      if (bytes !== undefined && (!Number.isSafeInteger(bytes) || bytes < 1)) throw new TypeError("Tamaño de parte inválido.");
      const caducidad = validarCaducidad(
        ttlSegundos, config.caducidadCargaSegundos, MAX_CADUCIDAD_CARGA_SEGUNDOS, 'La caducidad de la parte');
      const firmada = await clienteS3.firmarParte({
        ...resuelta, uploadId, numeroParte, ttlSegundos: caducidad, bytes
      });
      return {
        url: firmada.url,
        metodo: 'PUT',
        expiraEn: firmada.expiraEn,
        clave: resuelta.clave,
        numeroParte
      };
    },

    async listarPartes({ tipo = 'originales', clave, uploadId } = {}) {
      const resuelta = resolverArgumentos({ tipo, clave });
      validarUploadId(uploadId);
      return clienteS3.listarPartes({ ...resuelta, uploadId });
    },

    async completarCargaPorPartes({ tipo = 'originales', clave, uploadId, partes } = {}) {
      const resuelta = resolverArgumentos({ tipo, clave });
      validarUploadId(uploadId);
      const normalizadas = validarPartes(partes);
      const resultado = await clienteS3.completarCarga({
        ...resuelta, uploadId, partes: normalizadas
      });
      return { tipo, clave: resuelta.clave, etag: resultado?.etag ?? null };
    },

    async abortarCargaPorPartes({ tipo = 'originales', clave, uploadId } = {}) {
      const resuelta = resolverArgumentos({ tipo, clave });
      validarUploadId(uploadId);
      await clienteS3.abortarCarga({ ...resuelta, uploadId });
      return { tipo, clave: resuelta.clave, abortada: true };
    },

    async consultarTamano({ tipo = 'originales', clave } = {}) {
      const resuelta = resolverArgumentos({ tipo, clave });
      const resultado = await clienteS3.consultarTamano(resuelta);
      return { bytes: resultado.bytes, etag: resultado.etag ?? null };
    },

    async crearLecturaTemporal({ tipo = 'originales', clave, ttlSegundos } = {}) {
      const resuelta = resolverArgumentos({ tipo, clave });
      const caducidad = validarCaducidad(
        ttlSegundos, config.caducidadLecturaSegundos, MAX_CADUCIDAD_LECTURA_SEGUNDOS, 'La caducidad de la lectura');
      const firmada = await clienteS3.firmarLectura({ ...resuelta, ttlSegundos: caducidad });
      return {
        url: firmada.url,
        metodo: 'GET',
        tipo,
        clave: resuelta.clave,
        expiraEn: firmada.expiraEn
      };
    },

    async eliminar({ tipo = 'originales', clave } = {}) {
      const resuelta = resolverArgumentos({ tipo, clave });
      await clienteS3.eliminar(resuelta);
      return { tipo, clave: resuelta.clave, eliminado: true };
    }
  };
}
