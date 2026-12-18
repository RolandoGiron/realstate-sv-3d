import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { connect as conectarNet, isIP } from 'node:net';
import { dirname } from 'node:path';
import { connect as conectarTls } from 'node:tls';

// Adaptador de correo para verificación y recuperación. El remitente y el origen de los
// enlaces se configuran en el servidor (MAIL_FROM y SITE_ORIGIN). El transporte SMTP se
// configura con SMTP_URL; en la ficha real es obligatorio. Las pruebas pueden inyectar un
// buzón simulado y la demo sin SMTP_URL conserva un buzón local en DATA_DIR.
const patronCorreo = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const longitudMaximaAsunto = 500;

export class ErrorEntregaCorreo extends Error {
  constructor(message = 'No se pudo entregar el correo.', options) {
    super(message, options);
    this.name = 'ErrorEntregaCorreo';
    this.codigo = 'entrega_correo';
  }
}

export function validarRemitente(remitente) {
  if (typeof remitente !== 'string' || remitente.length > 320 || /[\r\n]/.test(remitente)) {
    throw new TypeError('MAIL_FROM debe contener un remitente válido.');
  }
  const valor = remitente.trim();
  const coincidencia = /^(?:[^<>]*<([^<>]+)>|([^<>]+))$/.exec(valor);
  const direccion = (coincidencia?.[1] ?? coincidencia?.[2])?.trim();
  if (!direccion || !patronCorreo.test(direccion)) {
    throw new TypeError('MAIL_FROM debe contener un correo remitente válido.');
  }
  return valor;
}

function direccionDe(valor) {
  if (typeof valor !== 'string' || valor.length > 320 || /[\r\n]/.test(valor)) {
    throw new TypeError('La dirección de correo no es válida.');
  }
  const coincidencia = /^(?:[^<>]*<([^<>]+)>|([^<>]+))$/.exec(valor.trim());
  const direccion = (coincidencia?.[1] ?? coincidencia?.[2])?.trim();
  if (!direccion || direccion.length > 254 || !patronCorreo.test(direccion)) {
    throw new TypeError('La dirección de correo no es válida.');
  }
  return direccion;
}

export function validarUrlSmtp(valor) {
  if (typeof valor !== 'string' || !valor.trim()) {
    throw new TypeError('SMTP_URL debe contener una dirección smtp:// o smtps:// válida.');
  }
  let url;
  try {
    url = new URL(valor.trim());
  } catch {
    throw new TypeError('SMTP_URL debe contener una dirección smtp:// o smtps:// válida.');
  }
  const rutaVacia = url.pathname === '' || url.pathname === '/';
  const puerto = url.port ? Number(url.port) : null;
  if (!['smtp:', 'smtps:'].includes(url.protocol) || !url.hostname || !rutaVacia
    || url.search || url.hash || (puerto !== null && (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535))) {
    throw new TypeError('SMTP_URL debe contener una dirección smtp:// o smtps:// válida.');
  }
  return url;
}

function lectorLineas(socket) {
  let buffer = '';
  const lineas = [];
  const pendientes = [];
  let fallo = null;
  const despertar = () => {
    while (pendientes.length && (lineas.length || fallo)) {
      const { resolve, reject } = pendientes.shift();
      if (lineas.length) resolve(lineas.shift());
      else reject(fallo);
    }
  };
  const alRecibir = chunk => {
    buffer += chunk.toString('utf8');
    let indice;
    while ((indice = buffer.indexOf('\n')) !== -1) {
      let linea = buffer.slice(0, indice);
      if (linea.endsWith('\r')) linea = linea.slice(0, -1);
      buffer = buffer.slice(indice + 1);
      lineas.push(linea);
    }
    despertar();
  };
  const alFallar = error => { fallo ??= error; despertar(); };
  const alCerrar = () => { fallo ??= new Error('La conexión SMTP se cerró.'); despertar(); };
  socket.on('data', alRecibir);
  socket.on('error', alFallar);
  socket.on('close', alCerrar);
  return {
    siguiente: () => new Promise((resolve, reject) => {
      pendientes.push({ resolve, reject });
      despertar();
    }),
    quitar: () => {
      socket.off('data', alRecibir);
      socket.off('error', alFallar);
      socket.off('close', alCerrar);
    }
  };
}

async function leerRespuesta(lector) {
  const lineas = [];
  let codigo = 0;
  for (;;) {
    const linea = await lector.siguiente();
    const coincidencia = /^(\d{3})([ -])(.*)$/.exec(linea);
    if (!coincidencia) throw new Error('El servidor SMTP devolvió una respuesta inválida.');
    codigo = Number(coincidencia[1]);
    lineas.push(linea);
    if (coincidencia[2] === ' ') break;
  }
  return { codigo, lineas, texto: lineas.join('\n') };
}

function conectarSocket({ tls, socket, host, port, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const opciones = { host, port, ...(isIP(host) ? {} : { servername: host }) };
    const conexion = socket
      ? conectarTls({ ...opciones, socket })
      : tls ? conectarTls(opciones) : conectarNet(opciones);
    let terminado = false;
    const fallar = error => {
      if (terminado) return;
      terminado = true;
      clearTimeout(temporizador);
      conexion.destroy();
      reject(error);
    };
    const listo = () => {
      if (terminado) return;
      terminado = true;
      clearTimeout(temporizador);
      conexion.off('error', fallar);
      resolve(conexion);
    };
    const temporizador = setTimeout(() => fallar(new Error('Tiempo de espera de la conexión SMTP.')), timeoutMs);
    conexion.once('error', fallar);
    conexion.once(tls ? 'secureConnect' : 'connect', listo);
  });
}

async function esperarRespuesta(lector, codigos, contexto) {
  const respuesta = await leerRespuesta(lector);
  if (!codigos.includes(respuesta.codigo)) {
    throw new Error(`El servidor SMTP rechazó ${contexto} (${respuesta.codigo}).`);
  }
  return respuesta;
}

function escribir(socket, linea) {
  if (/[\r\n]/.test(linea)) throw new Error('La orden SMTP contiene caracteres no permitidos.');
  socket.write(linea + '\r\n');
}

function mensajeSmtp({ de, para, asunto, texto }) {
  if (typeof asunto !== 'string' || !asunto.trim() || asunto.length > longitudMaximaAsunto || /[\r\n]/.test(asunto)) {
    throw new TypeError('El asunto del correo no es válido.');
  }
  if (typeof texto !== 'string') throw new TypeError('El texto del correo no es válido.');
  const direccionOrigen = direccionDe(de);
  const direccionDestino = direccionDe(para);
  const dominio = direccionOrigen.split('@')[1] || 'localhost';
  const cuerpo = Buffer.from(texto, 'utf8').toString('base64');
  const lineasCuerpo = cuerpo.match(/.{1,76}/g) ?? [];
  const cabeceras = [
    `From: ${de}`,
    `To: ${para}`,
    `Subject: =?UTF-8?B?${Buffer.from(asunto, 'utf8').toString('base64')}?=`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomUUID()}@${dominio}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...lineasCuerpo
  ].join('\r\n');
  const datos = cabeceras.split('\r\n').map(linea => linea.startsWith('.') ? '.' + linea : linea).join('\r\n');
  return { direccionOrigen, direccionDestino, datos };
}

export function crearTransporteSmtp(valor, { timeoutMs = 10_000 } = {}) {
  const url = validarUrlSmtp(valor);
  const puerto = Number(url.port || (url.protocol === 'smtps:' ? 465 : 25));
  const usuario = url.username ? decodeURIComponent(url.username) : '';
  const clave = url.password ? decodeURIComponent(url.password) : '';
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new TypeError('El tiempo de espera SMTP no es válido.');
  return async function transporte({ de, para, asunto, texto }) {
    const mensaje = mensajeSmtp({ de, para, asunto, texto });
    let tlsActivo = url.protocol === 'smtps:';
    let socket = await conectarSocket({ tls: tlsActivo, host: url.hostname, port: puerto, timeoutMs });
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error('Tiempo de espera SMTP.')));
    let lector = lectorLineas(socket);
    try {
      await esperarRespuesta(lector, [220], 'el saludo');
      escribir(socket, 'EHLO localhost');
      let capacidades = (await esperarRespuesta(lector, [250], 'EHLO')).texto.toUpperCase();
      if (!tlsActivo) {
        if (!capacidades.includes('STARTTLS')) {
          throw new Error('El servidor SMTP no ofrece STARTTLS y la entrega requiere TLS.');
        }
        escribir(socket, 'STARTTLS');
        await esperarRespuesta(lector, [220], 'STARTTLS');
        lector.quitar();
        socket = await conectarSocket({ tls: true, socket, host: url.hostname, port: puerto, timeoutMs });
        socket.setTimeout(timeoutMs, () => socket.destroy(new Error('Tiempo de espera SMTP.')));
        tlsActivo = true;
        lector = lectorLineas(socket);
        escribir(socket, 'EHLO localhost');
        capacidades = (await esperarRespuesta(lector, [250], 'EHLO tras TLS')).texto.toUpperCase();
      }
      if (usuario) {
        if (!tlsActivo) throw new Error('SMTP_URL con credenciales requiere TLS.');
        const credencial = Buffer.from(`\u0000${usuario}\u0000${clave}`, 'utf8').toString('base64');
        escribir(socket, `AUTH PLAIN ${credencial}`);
        await esperarRespuesta(lector, [235], 'la autenticación');
      }
      escribir(socket, `MAIL FROM:<${mensaje.direccionOrigen}>`);
      await esperarRespuesta(lector, [250], 'MAIL FROM');
      escribir(socket, `RCPT TO:<${mensaje.direccionDestino}>`);
      await esperarRespuesta(lector, [250, 251], 'RCPT TO');
      escribir(socket, 'DATA');
      await esperarRespuesta(lector, [354], 'DATA');
      socket.write(mensaje.datos + '\r\n.\r\n');
      await esperarRespuesta(lector, [250], 'el contenido');
      escribir(socket, 'QUIT');
      await esperarRespuesta(lector, [221], 'QUIT').catch(() => {});
      socket.end();
    } finally {
      lector.quitar();
      if (!socket.destroyed) socket.destroy();
    }
  };
}

export function crearTransporteArchivo(rutaArchivo) {
  if (typeof rutaArchivo !== 'string' || !rutaArchivo) {
    throw new TypeError('Falta la ruta del buzón local de demostración.');
  }
  return async function transporte({ de, para, asunto, texto }) {
    await mkdir(dirname(rutaArchivo), { recursive: true });
    await appendFile(rutaArchivo, JSON.stringify({
      fecha: new Date().toISOString(), de, para, asunto, texto
    }) + '\n', { encoding: 'utf8', mode: 0o600 });
  };
}

export function crearAdaptadorCorreo({ remitente, origen, transporte }) {
  const de = validarRemitente(remitente);
  let base;
  try {
    base = new URL(origen);
  } catch {
    throw new TypeError('SITE_ORIGIN no es una dirección válida para los enlaces de correo.');
  }
  if (!['http:', 'https:'].includes(base.protocol) || base.pathname !== '/' || base.search
    || base.hash || base.username || base.password) {
    throw new TypeError('SITE_ORIGIN debe contener solo protocolo, dominio y puerto opcional.');
  }
  if (typeof transporte !== 'function') {
    throw new TypeError('Falta el transporte del adaptador de correo.');
  }

  function construirEnlace(ruta, token) {
    const url = new URL(ruta, base);
    url.searchParams.set('token', token);
    return url.href;
  }

  async function entregar({ para, asunto, texto }) {
    try {
      await transporte({ de, para, asunto, texto });
    } catch (error) {
      throw new ErrorEntregaCorreo('No se pudo entregar el correo.', { cause: error });
    }
  }

  return Object.freeze({
    remitente: de,
    origen: base.origin,
    enlaceVerificacion: token => construirEnlace('/verificar', token),
    enlaceRecuperacion: token => construirEnlace('/recuperar', token),
    async enviarVerificacion({ para, token }) {
      const enlace = construirEnlace('/verificar', token);
      await entregar({
        para,
        asunto: 'Verifica tu correo · Casa Abierta',
        texto: `Confirma tu correo en Casa Abierta abriendo este enlace:\n\n${enlace}\n\nEl enlace caduca en 24 horas y funciona una sola vez.`
      });
    },
    async enviarRecuperacion({ para, token }) {
      const enlace = construirEnlace('/recuperar', token);
      await entregar({
        para,
        asunto: 'Restablece tu contraseña · Casa Abierta',
        texto: `Restablece la contraseña de tu cuenta en Casa Abierta abriendo este enlace:\n\n${enlace}\n\nEl enlace caduca en 1 hora y funciona una sola vez. Si no lo pediste, ignora este mensaje.`
      });
    }
  });
}
