import { bandejaCasa, cambiarSolicitud, avisarRetiro } from './app/bandeja.mjs';
import { datosAmbientes, guardarAmbientes, leerAmbientes } from './app/ambientes.mjs';
import { aplicarCambioPremium, consultarSolicitudesPremium, resolverAcceso, solicitarPremium,
  listarSolicitudesPremium, pedirCorreccionPremium } from './app/premium.mjs';
import { horariosCasa, registrarSolicitudCasa } from './app/solicitudes.mjs';
import { autorizarRecursoRecorrido, consultarRecorrido } from './app/recorrido.mjs';
import { paginaCatalogo, paginaFicha } from './app/catalogo.mjs';
import { limitesMedios, metricasMedios } from './app/consumo-medios.mjs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { descargar, leerGaleria, leerMiniatura, leerMiniaturaRevision, ordenarGaleria, procesarFoto } from './app/fotos.mjs';
import { iniciarMedio, operarMedio, listarVideos, consultarVistaVideo } from './app/medios.mjs';
import { atenderReporte, colaModeracion, decidirRevision, leerRevision, registrarReporte } from './app/moderacion.mjs';
import { datosPrevia, enviarRevision } from './app/envios.mjs';
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { readSettings, root } from './app/config.mjs';
import { page, registroPage, ingresarPage, verificacionPage, recuperacionPage, panelPage, adminPage, revisionPage, misPropiedadesPage, publicarPage, previsualizarPage } from './app/pagina.mjs';
import { crearAdaptadorCorreo, crearTransporteSmtp, crearTransporteArchivo } from './app/correo.mjs';
import { createPool, databaseUrl } from './app/db.mjs';
import {
  normalizarCorreo, esCorreoValido, registrarCuenta,
  solicitarVerificacion, confirmarVerificacion,
  solicitarRecuperacion, confirmarRecuperacion,
  obtenerPerfil, guardarPerfil,
  RESPUESTA_REGISTRO, RESPUESTA_VERIFICACION, RESPUESTA_RECUPERACION
} from './app/cuentas.mjs';
import {
  iniciarSesion, usuarioDeSesion, revocarSesion, tokenSesionDeSolicitud,
  tokenCsrfDeSolicitud, csrfValido, cookieSesion, cookieSesionExpirada
} from './app/sesiones.mjs';
import { openRecords, PublicError, saveEntry, slotsFor, validateEntry } from './app/registro.mjs';
import {
  obtenerFicha, claveFotoPublica, claveSocialPublica, listarCatalogo, clavePortadaPublica, obtenerCasaPublica, vistaPublicaCasa, crearCasa,
  obtenerBorradorCasa, guardarBorradorCasa, listarMisPropiedades,
  crearBorradorSucesor, cambiarDisponibilidad
} from './app/propiedades.mjs';
import { autorizarAdministrador, autorizarCasa, exigirCuentaActiva } from './app/permisos.mjs';
import { crearAlmacenamiento, directivasCspAlmacenamiento, ErrorAlmacenamiento } from './app/almacenamiento.mjs';

function politicaCsp(r2, permitirDerivados = false) {
  const { connect, img, media } = directivasCspAlmacenamiento(r2);
  if (permitirDerivados && r2) {
    media.push(new URL(`/${r2.buckets.derivados}/`, r2.endpoint).href);
  }
  const fuentes = origenes => ["'self'", ...new Set(origenes)].join(' ');
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    `img-src ${fuentes(img)}`,
    ...(media.length ? [`media-src ${fuentes(media)}`] : []),
    `connect-src ${fuentes(connect)}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'"
  ].join('; ');
}

const staticNames = new Map(['casa.css','casa.js','visor.js','proyeccion.js','mirada.js','visor-video.js','navegacion-360.js','registro.js','cuenta.js','sesion.js','perfil.js','moneda.js','publicar.js','enviar.js','moderacion.js','galeria.js','carga-video.js','carga-reanudable.js','premium-panel.js','ambientes.js'].map(f => ['/' + f, join(root,'public',f)]));
const mime = {'.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.png':'image/png'};
const privateHeaders = {'Cache-Control':'no-store'};
function json(res,status,data) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8', ...privateHeaders});
  res.end(JSON.stringify(data));
}
async function transmitirDerivado(req, res, almacen, clave, tipo, esperaMs = 90000) {
  // El campo Range solo se aplica a GET (RFC 9110 §14.2). En HEAD se ignora por completo:
  // ni se valida ni se reenvía al almacenamiento, y la respuesta lleva las cabeceras del
  // objeto completo, sin cuerpo ni Content-Range.
  const soloCabeceras = req.method === 'HEAD';
  const rango = soloCabeceras ? null : req.headers.range;
  if (rango && !/^bytes=(?:\d+-\d*|-\d+)$/.test(rango)) throw new PublicError(416, 'Rango no válido.');
  const aborto = new AbortController();
  const cancelar = () => aborto.abort();
  let espera;
  const reiniciar = () => {
    clearTimeout(espera);
    espera = setTimeout(cancelar, esperaMs);
    espera.unref();
  };
  res.once('close', cancelar);
  try {
    reiniciar();
    const { url: temporal } = await almacen.crearLecturaTemporal({ tipo: 'derivados', clave, ttlSegundos: 45 });
    const respuesta = await fetch(temporal, {
      headers: rango ? { Range: rango } : {},
      signal: aborto.signal, redirect: 'error'
    });
    // Sin rango reenviado, el almacenamiento responde el objeto completo: en HEAD solo se
    // admite ese 200 y nunca se propaga un estado parcial.
    const admitidos = soloCabeceras ? [200] : [200,206,416];
    if (!admitidos.includes(respuesta.status) || (!soloCabeceras && !respuesta.body)) {
      await respuesta.body?.cancel();
      throw new PublicError(502, 'El video no está disponible.');
    }
    const headers = { ...privateHeaders, 'Content-Type': tipo, 'Accept-Ranges': 'bytes' };
    for (const nombre of ['content-length','content-range']) {
      if (soloCabeceras && nombre === 'content-range') continue;
      const valor = respuesta.headers.get(nombre);
      if (valor) headers[nombre] = valor;
    }
    res.writeHead(soloCabeceras ? 200 : respuesta.status, headers);
    if (soloCabeceras) {
      await respuesta.body?.cancel();
      return res.end();
    }
    reiniciar();
    const progreso = new Transform({
      transform(fragmento, _codificacion, terminar) {
        reiniciar();
        terminar(null, fragmento);
      }
    });
    await pipeline(Readable.fromWeb(respuesta.body), progreso, res, { signal: aborto.signal });
  } catch (error) {
    if (!res.destroyed) throw error instanceof PublicError ? error : new PublicError(502, 'El video no está disponible.');
  } finally {
    clearTimeout(espera);
    res.off('close', cancelar);
  }
}
async function body(req, limiteBytes = 8192) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new PublicError(415,'Envía los datos desde el formulario.');
  if (Number(req.headers['content-length']) > limiteBytes) throw new PublicError(413,'Solicitud demasiado grande.');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limiteBytes) throw new PublicError(413,'Solicitud demasiado grande.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new PublicError(400,'No se pudieron leer los datos.'); }
}
function rateLimit({max = 12, message = 'Hay varias solicitudes recientes. Intenta en 15 minutos.'} = {}) {
  const buckets = new Map();
  let nextSweep = 0;
  return key => {
    const now = Date.now();
    if (now >= nextSweep) {
      for (const [addr,bucket] of buckets) if (bucket.until <= now) buckets.delete(addr);
      nextSweep = now + 60000;
    }
    let bucket = buckets.get(key);
    if (!bucket || bucket.until <= now) {
      bucket = {count:0,until:now+15*60000}; buckets.set(key,bucket);
    }
    if (++bucket.count > max) throw new PublicError(429,message);
  };
}

export function createApp(settings = readSettings(), {
  clock = () => new Date(),
  cuentasPool = null,
  correo = null,
  transporteCorreo = null,
  almacenamiento = null,
  esperaMedioMs,
} = {}) {
  const db = openRecords(settings);
  const {house,media} = settings;
  const almacen = almacenamiento;
  const limitesCarga = limitesMedios();
  const csp = politicaCsp(settings.r2);
  const cspInteractivo = politicaCsp(settings.r2, true);
  const html = page({ ...settings, accesoCatalogo: Boolean(cuentasPool || process.env.DATABASE_URL) });
  const htmlRegistro = registroPage(settings);
  const htmlIngresar = ingresarPage(settings);
  const transportePorDefecto = settings.smtpUrl
    ? crearTransporteSmtp(settings.smtpUrl)
    : settings.house.demostracion
      ? crearTransporteArchivo(join(settings.dir, 'correo-simulado.ndjson'))
      : null;
  if (!correo && !transporteCorreo && !transportePorDefecto) {
    throw new Error('Falta SMTP_URL para configurar el envío de correo.');
  }
  const adaptadorCorreo = correo || crearAdaptadorCorreo({
    remitente: settings.correoRemitente,
    origen: settings.origin,
    transporte: transporteCorreo || transportePorDefecto
  });
  const limit = rateLimit();
  const limitarReportes = rateLimit({ max: 5, message: 'Espera antes de enviar otro reporte.' });
  const limitRegistroOrigen = rateLimit({max: 10, message: 'Hay varios intentos de registro. Intenta de nuevo en 15 minutos.'});
  const limitRegistroCuenta = rateLimit({max: 5, message: 'Hay varios intentos de registro. Intenta de nuevo en 15 minutos.'});
  const limitCorreoOrigen = rateLimit({max: 20, message: 'Hay varias solicitudes recientes. Intenta en 15 minutos.'});
  const limitVerificacionCuenta = rateLimit({max: 3, message: 'Ya pediste varios correos de verificación. Intenta de nuevo en 15 minutos.'});
  const limitRecuperacionCuenta = rateLimit({max: 3, message: 'Ya pediste varios correos de recuperación. Intenta de nuevo en 15 minutos.'});
  const limitSesionOrigen = rateLimit({max: 10, message: 'Hay varios intentos de ingreso. Intenta de nuevo en 15 minutos.'});
  const limitSesionCuenta = rateLimit({max: 5, message: 'Hay varios intentos de ingreso. Intenta de nuevo en 15 minutos.'});
  let pool = cuentasPool;
  let poolPropio = false;
  function obtenerPool() {
    if (pool) return pool;
    try {
      pool = createPool(databaseUrl());
      poolPropio = true;
      return pool;
    } catch {
      throw new PublicError(503, 'El registro no está disponible en este momento.');
    }
  }
  function origenPermitido(req, { requerido = false } = {}) {
    const origin = req.headers.origin;
    const localDev = house.demostracion && settings.origin.startsWith('http://') && origin
      && /^http:\/\/(?:localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin)
      && new URL(origin).host === req.headers.host;
    if (!origin) return !requerido && req.headers['sec-fetch-site'] !== 'cross-site';
    if (origin !== settings.origin && !localDev) return false;
    return req.headers['sec-fetch-site'] !== 'cross-site';
  }
  function mensajeOrigen(path) {
    if (path === '/api/registro') return 'Abre el registro desde esta página.';
    if (path.startsWith('/api/verificacion') || path.startsWith('/api/recuperacion')) return 'Abre el enlace desde esta página.';
    if (path === '/api/sesiones') return 'Abre el ingreso desde esta página.';
    if (path === '/api/sesiones/actual') return 'Confirma el cierre de sesión desde esta página.';
    return 'Abre el formulario desde la ficha de la casa.';
  }
  const server = createServer(async (req,res) => {
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy','xr-spatial-tracking=(self), camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', csp);
    try {
      Object.defineProperty(req, 'contextoSesiones', {
        value: { obtenerPool, ahora: () => clock() },
        configurable: true
      });
      const url = new URL(req.url,settings.origin);
      const path = url.pathname;
      if (path === '/api/admin' || path.startsWith('/api/admin/')) {
        const usuario = await usuarioDeSesion(req);
        await autorizarAdministrador(usuario, { obtenerPool });
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          if (!origenPermitido(req, { requerido: true })) {
            throw new PublicError(403, 'Confirma la operación desde el panel administrativo.');
          }
          const token = tokenSesionDeSolicitud(req);
          if (!token || !csrfValido(req, token)) {
            throw new PublicError(403, 'Falta o no coincide el token CSRF.');
          }
        }
        const fotoRevision = /^\/api\/admin\/revisiones\/([^/]+)\/fotos\/([^/]+)$/.exec(path);
        if (req.method === 'GET' && fotoRevision) {
          if (!almacen) throw new PublicError(503, 'Las fotos no están habilitadas.');
          const foto = await obtenerPool().transaction(async q => {
            await autorizarAdministrador(usuario, { consulta: q });
            return leerMiniaturaRevision(q, almacen, fotoRevision[1], fotoRevision[2]);
          });
          res.writeHead(200, { ...privateHeaders, 'Content-Type': 'image/jpeg', 'Content-Length': foto.length });
          return res.end(foto);
        }
        const premium = /^\/api\/admin\/casas\/([^/]+)\/premium$/.exec(path);
        if (req.method === 'POST' && premium) {
          const input = await body(req);
          const resultado = await obtenerPool().transaction(async consulta => {
            const actor = await autorizarAdministrador(usuario, { consulta, bloquear: true });
            return aplicarCambioPremium(consulta, { actor, casaId: premium[1], input, reloj: clock });
          });
          return json(res, 200, resultado);
        }
        const correccionPremium = /^\/api\/admin\/casas\/([^/]+)\/solicitudes-premium\/([^/]+)\/corregir$/.exec(path);
        if (req.method === 'POST' && correccionPremium) {
          const input = await body(req);
          const resultado = await obtenerPool().transaction(async consulta => {
            const actor = await autorizarAdministrador(usuario, { consulta, bloquear: true });
            return pedirCorreccionPremium(consulta, {
              casaId: correccionPremium[1], solicitudId: correccionPremium[2], actor, input, ahora: clock()
            });
          });
          return json(res, 200, resultado);
        }
        const decision = /^\/api\/admin\/revisiones\/([^/]+)\/decision$/.exec(path);
        const reporte = /^\/api\/admin\/reportes\/([^/]+)\/atender$/.exec(path);
        if (req.method === 'POST' && (decision || reporte)) {
          const input = await body(req);
          const resultado = await obtenerPool().transaction(async q => {
            const actor = await autorizarAdministrador(usuario, { consulta: q, bloquear: true });
            return decision ? decidirRevision(q, actor, decision[1], input, clock())
              : atenderReporte(q, actor, reporte[1], input, clock());
          });
          return json(res, 200, resultado);
        }
        throw new PublicError(404, 'Página no encontrada.');
      }
      if (path === '/admin' || path.startsWith('/admin/')) {
        const admin = await autorizarAdministrador(await usuarioDeSesion(req), { obtenerPool });
        const detalle = /^\/admin\/revisiones\/([^/]+)$/.exec(path);
        if ((path !== '/admin' && !detalle) || (req.method !== 'GET' && req.method !== 'HEAD')) {
          throw new PublicError(404, 'Página no encontrada.');
        }
        const csrfToken = tokenCsrfDeSolicitud(req);
        const documento = detalle
          ? revisionPage({ revision: await leerRevision(obtenerPool(), detalle[1]), csrfToken })
          : adminPage({ ...settings, usuario: admin, cola: await colaModeracion(obtenerPool()), metricas: await metricasMedios(obtenerPool()),
            solicitudesPremium: await listarSolicitudesPremium(obtenerPool()), csrfToken });
        res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
        return res.end(req.method === 'HEAD' ? undefined : documento);
      }
      const rutaGaleria = /^\/api\/casas\/([^/]+)\/galeria(?:\/([^/]+))?$/.exec(path);
      if (rutaGaleria && ['GET','PATCH','POST'].includes(req.method)) {
        const usuario = await usuarioDeSesion(req);
        if (!usuario) throw new PublicError(401, 'Inicia sesión para continuar.');
        const [, casaId, medioId] = rutaGaleria;
        if (req.method === 'GET') {
          if (medioId) {
            if (!almacen) throw new PublicError(503, 'Las fotos no están habilitadas.');
            const foto = await obtenerPool().transaction(q => leerMiniatura(q, almacen, usuario, casaId, medioId));
            res.writeHead(200, { ...privateHeaders, 'Content-Type':'image/jpeg', 'Content-Length':foto.length });
            return res.end(foto);
          }
          const fotos = await obtenerPool().transaction(async q => {
            const recurso = await autorizarCasa(usuario, casaId, 'leer', { consulta: q });
            return leerGaleria(q, recurso.versionId, recurso.casaId);
          });
          return json(res, 200, { fotos });
        }
        if (medioId) throw new PublicError(404, 'Página no encontrada.');
        if (!origenPermitido(req, { requerido: true }) || !csrfValido(req, tokenSesionDeSolicitud(req))) {
          throw new PublicError(403, 'Confirma la edición desde tu página.');
        }
        if (!almacen) throw new PublicError(503, 'Las fotos no están habilitadas.');
        const input = await body(req);
        const fotos = await obtenerPool().transaction(q => req.method === 'POST'
          ? procesarFoto(q, almacen, usuario, casaId, input)
          : ordenarGaleria(q, usuario, casaId, input));
        return json(res, 200, { fotos });
      }
      const vistaVideo = /^\/api\/medios\/([^/]+)\/vista\/([^/]+)$/.exec(path);
      if (req.method === 'GET' && vistaVideo) {
        const usuario = await usuarioDeSesion(req);
        if (!usuario) throw new PublicError(401, 'Inicia sesión para continuar.');
        if (!almacen) throw new PublicError(503, 'Los medios no están habilitados.');
        const salida = await obtenerPool().transaction(q => consultarVistaVideo(q, usuario, vistaVideo[1], vistaVideo[2]));
        return await transmitirDerivado(req, res, almacen, salida.clave,
          ['guiado', 'esferico'].includes(vistaVideo[2]) ? 'video/mp4' : 'image/jpeg', esperaMedioMs);
      }
      if (req.method === 'GET' && path === '/api/medios') {
        const usuario = await usuarioDeSesion(req);
        if (!usuario) throw new PublicError(401, 'Inicia sesión para continuar.');
        const videos = await obtenerPool().transaction(q => listarVideos(q, usuario, url.searchParams.get('casaId')));
        return json(res, 200, { videos });
      }
      const rutaMedio = /^\/api\/medios\/([^/]+)(?:\/(renovar|finalizar|tipo|reintentar))?$/.exec(path);
      const inicioMedio = req.method === 'POST' && path === '/api/medios';
      const accionMedio = rutaMedio && (
        (req.method === 'GET' && !rutaMedio[2] && 'consultar') ||
        (req.method === 'DELETE' && !rutaMedio[2] && 'cancelar') ||
        (req.method === 'POST' && rutaMedio[2])
      );
      if (inicioMedio || accionMedio) {
        const usuario = await usuarioDeSesion(req);
        if (!usuario) throw new PublicError(401, 'Inicia sesión para continuar.');
        if (req.method !== 'GET' && (!origenPermitido(req, { requerido: true }) ||
          !csrfValido(req, tokenSesionDeSolicitud(req)))) {
          throw new PublicError(403, 'Confirma la carga desde tu página.');
        }
        if (!almacen) throw new PublicError(503, 'Las cargas no están habilitadas.');
        const input = inicioMedio || accionMedio === 'renovar' || accionMedio === 'tipo' ? await body(req) : null;
        const ahora = clock();
        try {
          const resultado = await obtenerPool().transaction(q => inicioMedio
            ? iniciarMedio(q, almacen, usuario, input, ahora)
            : operarMedio(q, almacen, usuario, rutaMedio[1], accionMedio, input, ahora));
          return json(res, inicioMedio ? 201 : 200, resultado);
        } catch (error) {
          if (error instanceof ErrorAlmacenamiento) throw new PublicError(502, 'No se pudo confirmar la operación en el almacenamiento.');
          throw error;
        }
      }
      const solicitudesPremium = /^\/api\/casas\/([^/]+)\/solicitudes-premium$/.exec(path);
      if (solicitudesPremium && ['GET', 'HEAD', 'POST'].includes(req.method)) {
        const usuario = await usuarioDeSesion(req);
        const escritura = req.method === 'POST';
        if (!usuario) throw new PublicError(401, 'Inicia sesión para continuar.');
        if (escritura && (!origenPermitido(req, { requerido: true }) || !csrfValido(req, tokenSesionDeSolicitud(req)))) {
          throw new PublicError(403, 'Confirma la solicitud desde tu panel.');
        }
        const entrada = escritura ? await body(req) : null;
        const resultado = await obtenerPool().transaction(async consulta => {
          if (!escritura) await consulta('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
          const recurso = await autorizarCasa(usuario, solicitudesPremium[1], 'leer',
            { consulta, bloquear: escritura ? 'actualizar' : false });
          return escritura ? solicitarPremium(consulta, recurso, entrada, clock())
            : consultarSolicitudesPremium(consulta, recurso, clock());
        });
        return json(res, escritura && !resultado.repetida ? 201 : 200, resultado);
      }
      const rutaAmbientes = /^\/api\/casas\/([^/]+)\/versiones\/([^/]+)\/ambientes$/.exec(path);
      if (rutaAmbientes && ['GET', 'PUT'].includes(req.method)) {
        const usuario = await usuarioDeSesion(req);
        const guardar = req.method === 'PUT';
        if (!usuario) throw new PublicError(401, 'Inicia sesión para continuar.');
        if (guardar && (!origenPermitido(req, { requerido: true }) || !csrfValido(req, tokenSesionDeSolicitud(req)))) {
          throw new PublicError(403, 'Confirma la edición desde el borrador.');
        }
        const input = guardar ? await body(req, 128 * 1024) : null;
        const resultado = await obtenerPool().transaction(async consulta => {
          if (!guardar) await consulta('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
          const recurso = await autorizarCasa(usuario, rutaAmbientes[1], 'editar',
            { consulta, bloquear: guardar ? 'actualizar' : false });
          return guardar ? guardarAmbientes(consulta, recurso, rutaAmbientes[2], input, clock())
            : datosAmbientes(consulta, recurso, rutaAmbientes[2]);
        });
        return json(res, 200, resultado);
      }
      const recursoRecorrido = /^\/api\/casas\/([^/]+)\/recorrido\/recursos\/([^/]+)$/.exec(path);
      if (req.method === 'POST' && recursoRecorrido) {
        if (!origenPermitido(req, { requerido: true })) {
          throw new PublicError(403, 'Abre el recorrido desde la ficha.');
        }
        const input = await body(req);
        const acceso = await obtenerPool().transaction(consulta =>
          autorizarRecursoRecorrido(consulta, almacen, recursoRecorrido[1], recursoRecorrido[2], input, clock));
        return json(res, 200, acceso);
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (path === '/api/casas' || path === '/catalogo' || (path === '/' && !house.demostracion)) {
          let resultado, error;
          try {
            resultado = await listarCatalogo(obtenerPool(), url.searchParams);
          } catch (causa) {
            error = causa instanceof PublicError ? causa : new PublicError(503, 'No se pudo cargar el catálogo.');
          }
          if (path === '/api/casas') {
            if (error) throw error;
            return json(res, 200, resultado);
          }
          res.writeHead(error?.status ?? 200, { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(req.method === 'HEAD' ? undefined : paginaCatalogo(resultado, error?.message, path));
        }
        const ficha = /^\/casas\/([a-z0-9-]{3,80})$/.exec(path);
        if (ficha) {
          const casa = await obtenerFicha(obtenerPool(), ficha[1]);
          if (casa.video && almacen) {
            const acceso = await resolverAcceso(casa.casaId, clock(), obtenerPool());
            casa.interactivo = acceso.versionId === casa.versionId && acceso.acceso.interactivo;
          }
          if (casa.interactivo) res.setHeader('Content-Security-Policy', cspInteractivo);
          const documento = paginaFicha(casa, house.visitas, settings.origin);
          res.writeHead(200, { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(req.method === 'HEAD' ? undefined : documento);
        }
        const solicitudes = /^\/api\/casas\/([^/]+)\/solicitudes$/.exec(path);
        if (solicitudes) {
          const usuario = await usuarioDeSesion(req);
          const bandeja = await obtenerPool().transaction(async query => {
            await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
            return bandejaCasa(query, usuario, solicitudes[1], url.searchParams.get('estado'));
          });
          return json(res, 200, bandeja);
        }
        const horarios = /^\/api\/casas\/([^/]+)\/horarios$/.exec(path);
        if (horarios) {
          const agenda = await obtenerPool().transaction(async query => {
            await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
            return horariosCasa(query, horarios[1], house.visitas, clock());
          });
          return json(res, 200, agenda);
        }
        const recorrido = /^\/api\/casas\/([^/]+)\/recorrido(?:\/([^/]+)\/(guiado|portada))?$/.exec(path);
        if (recorrido) {
          const [, casaId, version, variante] = recorrido;
          const { manifiesto, video } = await consultarRecorrido(obtenerPool(), casaId, version, clock());
          if (!variante) return json(res, 200, manifiesto);
          const clave = video[variante]?.clave;
          if (!clave) throw new PublicError(404, 'Video no disponible.');
          if (!almacen) throw new PublicError(503, 'El video no está disponible.');
          return await transmitirDerivado(req, res, almacen, clave, variante === 'guiado' ? 'video/mp4' : 'image/jpeg', esperaMedioMs);
        }
        const social = /^\/casas\/([a-z0-9-]{3,80})\/compartir\.jpg$/.exec(path);
        if (social) {
          const clave = await claveSocialPublica(obtenerPool(), social[1]);
          if (!almacen) throw new PublicError(503, 'La imagen no está disponible.');
          const foto = await descargar(almacen, 'derivados', clave, 6 * 1024 * 1024);
          res.writeHead(200, { ...privateHeaders, 'Content-Type': 'image/jpeg', 'Content-Length': foto.length });
          return res.end(req.method === 'HEAD' ? undefined : foto);
        }
        const imagen = /^\/api\/casas\/([^/]+)\/fotos\/([^/]+)\/([^/]+)$/.exec(path);
        const portada = /^\/api\/casas\/([^/]+)\/portada\/([^/]+)$/.exec(path);
        if (portada || imagen) {
          const clave = imagen
            ? await claveFotoPublica(obtenerPool(), imagen[1], imagen[2], imagen[3])
            : await clavePortadaPublica(obtenerPool(), portada[1], portada[2]);
          if (!almacen) throw new PublicError(503, 'Las fotos no están habilitadas.');
          const foto = await descargar(almacen, 'derivados', clave, 6 * 1024 * 1024);
          res.writeHead(200, { ...privateHeaders, 'Content-Type': 'image/jpeg', 'Content-Length': foto.length });
          return res.end(req.method === 'HEAD' ? undefined : foto);
        }
        if (path === '/') { res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'}); return res.end(req.method === 'HEAD' ? undefined : html); }
        if (path === '/registro') { res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'}); return res.end(req.method === 'HEAD' ? undefined : htmlRegistro); }
        if (path === '/ingresar') { res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'}); return res.end(req.method === 'HEAD' ? undefined : htmlIngresar); }
        if (path === '/panel') {
          const usuario = await exigirCuentaActiva(await usuarioDeSesion(req), { obtenerPool });
          const documento = panelPage({...settings, usuario});
          res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
          return res.end(req.method === 'HEAD' ? undefined : documento);
        }
        // T-014: panel del anunciante. La cuenta y su perfil salen siempre de la sesión.
        if (path === '/mis-propiedades' || path === '/api/perfil') {
          const usuario = await usuarioDeSesion(req);
          const cuenta = await exigirCuentaActiva(usuario, { obtenerPool });
          const perfil = await obtenerPerfil(obtenerPool(), cuenta.cuentaId);
          if (path === '/api/perfil') return json(res, 200, { perfil, csrfToken: tokenCsrfDeSolicitud(req) });
          const paginas = url.searchParams.getAll('pagina');
          if (paginas.length > 1) throw new PublicError(400, 'Indica una sola página.');
          const inventario = await listarMisPropiedades(obtenerPool(), cuenta.cuentaId, paginas[0]);
          const panel = await obtenerPool().transaction(async query => {
            await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
            const autorizada = await exigirCuentaActiva(usuario, { consulta: query });
            if (!autorizada.permisos.includes('gestionar-propiedades')) return {};
            const { rows: casas } = await query(`
              SELECT ca.id::text AS id, COALESCE(ve.titulo, ca.titulo) AS titulo, a.version_aprobada_id IS NOT NULL AS aprobada
              FROM casas ca JOIN anuncios a ON a.casa_id=ca.id LEFT JOIN LATERAL (
                SELECT titulo FROM versiones_anuncio WHERE casa_id = ca.id ORDER BY numero DESC LIMIT 1
              ) ve ON true
              WHERE ca.cuenta_id = $1 ORDER BY ca.creado_en DESC, ca.id`, [autorizada.cuentaId]);
            const casaId = url.searchParams.get('casa') || casas[0]?.id;
            if (!casaId) return {};
            const estado = url.searchParams.get('estado');
            const premiumCasa = url.searchParams.get('premiumCasa') || casas.find(casa => casa.aprobada)?.id || casas[0]?.id;
            const recurso = await autorizarCasa(usuario, premiumCasa, 'leer', { consulta: query });
            const premium = { casas, ...await consultarSolicitudesPremium(query, recurso, clock()) };
            const bandeja = autorizada.permisos.some(permiso => ['recibir-consultas','gestionar-citas'].includes(permiso))
              ? { casas, casaId, estado, ...await bandejaCasa(query, usuario, casaId, estado) } : null;
            return { bandeja, premium };
          });
          const documento = misPropiedadesPage({...settings, usuario, perfil, inventario, ...panel, csrfToken: tokenCsrfDeSolicitud(req)});
          res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
          return res.end(req.method === 'HEAD' ? undefined : documento);
        }
        // T-016: formulario de publicación. Solo se sirve con una sesión válida y activa.
        const rutaPrevia = /^\/mis-propiedades\/([^/]+)\/previsualizar$/.exec(path);
        if (rutaPrevia) {
          const usuario = await usuarioDeSesion(req);
          const datos = await obtenerPool().transaction(async q => {
            const recurso = await autorizarCasa(usuario, rutaPrevia[1], 'leer', { consulta: q });
            return { ...await datosPrevia(q, recurso), fotos: await leerGaleria(q, recurso.versionId, recurso.casaId),
              videos: await listarVideos(q, usuario, recurso.casaId), ...await leerAmbientes(q, recurso.versionId) };
          });
          res.writeHead(200, { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' });
          return res.end(req.method === 'HEAD' ? undefined : previsualizarPage({
            ...datos, medio: settings.medioMuestra, csrfToken: tokenCsrfDeSolicitud(req)
          }));
        }
        const rutaEdicion = /^\/mis-propiedades\/([0-9a-f-]+)\/editar$/i.exec(path);
        if (path === '/publicar' || rutaEdicion) {
          const usuario = await usuarioDeSesion(req);
          if (!usuario && path === '/publicar' && req.headers.accept?.includes('text/html')) {
            res.writeHead(303, { ...privateHeaders, Location: '/ingresar?para=publicar' });
            return res.end();
          }
          await exigirCuentaActiva(usuario, { obtenerPool });
          const borrador = rutaEdicion ? await obtenerPool().transaction(async q => {
            const recurso = await autorizarCasa(usuario, rutaEdicion[1], 'editar', { consulta: q });
            return obtenerBorradorCasa(q, recurso);
          }) : null;
          const documento = publicarPage({...settings, usuario, borrador, limitesCarga, csrfToken: tokenCsrfDeSolicitud(req)});
          res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
          return res.end(req.method === 'HEAD' ? undefined : documento);
        }
        // T-018: lectura privada del borrador editable. Responde sin-store para que ninguna
        // caché compartida guarde los datos privados del anunciante.
        const rutaActividad = /^\/api\/casas\/([^/]+)\/actividad$/.exec(path);
        if (rutaActividad) {
          const usuario = await usuarioDeSesion(req);
          const actividad = await obtenerPool().transaction(async q => {
            const recurso = await autorizarCasa(usuario, rutaActividad[1], 'consultas', { consulta: q });
            const consultas = await q(
              'SELECT c.id::text AS referencia, c.tipo, c.nombre, c.correo, c.movil, c.creado_en, r.nombre AS responsable, t.inicio, t.fin, t.estado FROM consultas c JOIN responsables r ON r.id = c.responsable_id LEFT JOIN citas t ON t.consulta_id = c.id WHERE c.casa_id = $1 AND r.cuenta_id = $2 AND (c.tipo = \'contacto\' OR $3) ORDER BY c.creado_en DESC, c.id DESC LIMIT 100',
              [recurso.casaId, recurso.cuentaId, recurso.permisos.includes('gestionar-citas')]
            );
            return consultas.rows;
          });
          return json(res, 200, { actividad });
        }
        const rutaBorrador = /^\/api\/casas\/([^/]+)\/borrador$/.exec(path);
        if (rutaBorrador) {
          let casaId;
          try { casaId = decodeURIComponent(rutaBorrador[1]); }
          catch { throw new PublicError(404, 'Casa no encontrada.'); }
          const usuario = await usuarioDeSesion(req);
          if (!usuario) throw new PublicError(401, 'Inicia sesión para continuar.');
          const borrador = await obtenerPool().transaction(async q => {
            const recurso = await autorizarCasa(usuario, casaId, 'leer', { consulta: q });
            return obtenerBorradorCasa(q, recurso);
          });
          return json(res, 200, borrador);
        }
        if (path === '/verificar' || path === '/recuperar') {
          const token = url.searchParams.get('token') || '';
          const documento = path === '/verificar'
            ? verificacionPage({...settings, token})
            : recuperacionPage({...settings, token});
          res.setHeader('Referrer-Policy','no-referrer');
          res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
          return res.end(req.method === 'HEAD' ? undefined : documento);
        }
        if (path === '/salud') return json(res,200,{estado:'ok'});
        if (path === '/api/horarios') return json(res,200,{zona:'America/El_Salvador', duracion:house.visitas.duracionMin, horarios:slotsFor(db,house,clock())});
        if (path === '/api/recorrido') return json(res,200,{ambientes:house.ambientes});
        const casaPublica = /^\/api\/casas\/([^/]+)$/.exec(path);
        if (casaPublica) {
          let casaId;
          try { casaId = decodeURIComponent(casaPublica[1]); }
          catch { throw new PublicError(404,'Casa no encontrada.'); }
          const casa = await obtenerCasaPublica(obtenerPool(), casaId);
          return json(res,200,vistaPublicaCasa(casa));
        }
        const file = staticNames.get(path) || media.get(path);
        if (!file) throw new PublicError(404,'Página no encontrada.');
        const size = statSync(file).size;
        res.writeHead(200,{'Content-Type':mime[extname(file).toLowerCase()], 'Content-Length':size,'Cache-Control':media.has(path)?'public, max-age=300':'no-cache'});
        if (req.method === 'HEAD') return res.end();
        createReadStream(file).on('error',()=>res.destroy()).pipe(res);
        return;
      }
      if (req.method === 'DELETE' && path === '/api/sesiones/actual') {
        if (!origenPermitido(req, { requerido: true })) throw new PublicError(403, mensajeOrigen(path));
        const token = tokenSesionDeSolicitud(req);
        const usuario = await usuarioDeSesion(req);
        if (!usuario || !token) throw new PublicError(401, 'Inicia sesión para continuar.');
        if (!csrfValido(req, token)) throw new PublicError(403, 'Falta o no coincide el token CSRF.');
        const revocada = await revocarSesion(obtenerPool(), { token, ahora: clock() });
        if (!revocada) throw new PublicError(401, 'La sesión ya no está activa.');
        res.setHeader('Set-Cookie', cookieSesionExpirada());
        return json(res, 200, { mensaje: 'Sesión cerrada.' });
      }
      // T-014: escritura autenticada del perfil. Exige origen, sesión y token CSRF; la
      // cuenta se revalida y bloquea dentro de la transacción antes de escribir.
      if (req.method === 'PATCH' && path === '/api/perfil') {
        if (!origenPermitido(req, { requerido: true })) {
          throw new PublicError(403, 'Abre el formulario de perfil desde esta página.');
        }
        const token = tokenSesionDeSolicitud(req);
        const usuario = await usuarioDeSesion(req);
        if (!usuario || !token) throw new PublicError(401, 'Inicia sesión para continuar.');
        if (!csrfValido(req, token)) throw new PublicError(403, 'Falta o no coincide el token CSRF.');
        const input = await body(req);
        const ahora = clock();
        const perfil = await obtenerPool().transaction(async q => {
          const cuenta = await exigirCuentaActiva(usuario, { consulta: q, bloquear: 'actualizar' });
          return guardarPerfil(q, cuenta.cuentaId, input, { ahora });
        });
        return json(res, 200, { perfil, mensaje: 'Perfil guardado.' });
      }
      // T-018: escritura parcial del borrador. Exige origen, sesión y token CSRF; dentro de la
      // transacción se revalida y bloquea la casa con autorizarCasa y solo se actualiza la
      // versión editable cuya revisión coincide.
      const rutaCasaEdicion = /^\/api\/casas\/([^/]+)$/.exec(path);
      if (req.method === 'PATCH' && rutaCasaEdicion) {
        if (!origenPermitido(req, { requerido: true })) {
          throw new PublicError(403, 'Abre el borrador desde esta página.');
        }
        const token = tokenSesionDeSolicitud(req);
        const usuario = await usuarioDeSesion(req);
        if (!usuario || !token) throw new PublicError(401, 'Inicia sesión para continuar.');
        if (!csrfValido(req, token)) throw new PublicError(403, 'Falta o no coincide el token CSRF.');
        let casaId;
        try { casaId = decodeURIComponent(rutaCasaEdicion[1]); }
        catch { throw new PublicError(404, 'Casa no encontrada.'); }
        const input = await body(req, 128 * 1024);
        const ahora = clock();
        const resultado = await obtenerPool().transaction(async q => {
          const recurso = await autorizarCasa(usuario, casaId, 'editar', {
            consulta: q, bloquear: 'actualizar'
          });
          return guardarBorradorCasa(q, recurso, input, { ahora });
        });
        return json(res, 200, resultado);
      }
      // T-016: alta de una casa. Exige origen, sesión y token CSRF; la cuenta se revalida y
      // bloquea dentro de la transacción y el permiso se comprueba en PostgreSQL. El cuerpo
      // solo aporta título, descripción, operación e importe: la cuenta, la unidad y el
      // importe en centavos se resuelven en el servidor.
      if (req.method === 'POST' && path === '/api/casas') {
        if (!origenPermitido(req, { requerido: true })) {
          throw new PublicError(403, 'Abre el formulario de publicación desde esta página.');
        }
        const token = tokenSesionDeSolicitud(req);
        const usuario = await usuarioDeSesion(req);
        if (!usuario || !token) throw new PublicError(401, 'Inicia sesión para continuar.');
        if (!csrfValido(req, token)) throw new PublicError(403, 'Falta o no coincide el token CSRF.');
        // Admite hasta 10 000 caracteres incluso con escapes JSON de pares sustitutos.
        const input = await body(req, 128 * 1024);
        const ahora = clock();
        const creada = await obtenerPool().transaction(async q => {
          const cuenta = await exigirCuentaActiva(usuario, { consulta: q, bloquear: 'actualizar' });
          if (!Array.isArray(cuenta.permisos) || !cuenta.permisos.includes('gestionar-propiedades')) {
            throw new PublicError(403, 'No tienes permisos para realizar esta acción.');
          }
          return crearCasa(q, cuenta.cuentaId, input, { ahora });
        });
        return json(res, 201, creada);
      }
      const rutaGestion = /^\/api\/casas\/([^/]+)\/(borrador|disponibilidad)$/.exec(path);
      if (req.method === 'POST' && rutaGestion) {
        if (!origenPermitido(req, { requerido: true })) throw new PublicError(403, mensajeOrigen(path));
        const usuario = await usuarioDeSesion(req);
        if (!usuario) throw new PublicError(401, 'Inicia sesión para continuar.');
        if (!csrfValido(req, tokenSesionDeSolicitud(req))) throw new PublicError(403, 'Falta o no coincide el token CSRF.');
        const input = await body(req);
        const resultado = await obtenerPool().transaction(async q => {
          const recurso = await autorizarCasa(usuario, rutaGestion[1], 'editar', {
            consulta: q, bloquear: 'actualizar'
          });
          const ahora = clock();
          if (rutaGestion[2] === 'borrador') return crearBorradorSucesor(q, recurso, ahora);
          const resultado = await cambiarDisponibilidad(q, recurso, input, ahora);
          if (!resultado.repetida && resultado.situacion === 'retirada') await avisarRetiro(q, recurso.casaId, ahora);
          return resultado;
        });
        return json(res, rutaGestion[2] === 'borrador' && !resultado.repetida ? 201 : 200, resultado);
      }
      const cambioSolicitud = /^\/api\/casas\/([^/]+)\/solicitudes\/([^/]+)$/.exec(path);
      if (req.method === 'PATCH' && cambioSolicitud) {
        const usuario = await usuarioDeSesion(req);
        if (!usuario) throw new PublicError(401, 'Inicia sesión para continuar.');
        if (!origenPermitido(req, { requerido: true }) || !csrfValido(req, tokenSesionDeSolicitud(req))) {
          throw new PublicError(403, 'Confirma la edición desde tu página.');
        }
        const { estado } = await body(req);
        const cambio = await obtenerPool().transaction(query =>
          cambiarSolicitud(query, usuario, cambioSolicitud[1], cambioSolicitud[2], estado, clock()));
        return json(res, 200, cambio);
      }
      const rutaContacto = /^\/api\/casas\/([^/]+)\/solicitudes$/.exec(path);
      if (req.method === 'POST' && rutaContacto) {
        if (!origenPermitido(req, { requerido: true })) throw new PublicError(403, mensajeOrigen(path));
        const peer = settings.proxy && isIP(req.headers['x-real-ip'] || '') ? req.headers['x-real-ip'] : req.socket.remoteAddress;
        limit(peer);
        const entrada = await body(req);
        const resultado = await obtenerPool().transaction(q => registrarSolicitudCasa(q, rutaContacto[1], entrada, house.visitas, clock));
        return json(res, resultado.repetida ? 200 : 201, resultado);
      }
      const rutaReporte = /^\/api\/casas\/([^/]+)\/reportes$/.exec(path);
      if (req.method === 'POST' && rutaReporte) {
        if (!origenPermitido(req, { requerido: true })) throw new PublicError(403, mensajeOrigen(path));
        const peer = settings.proxy && isIP(req.headers['x-real-ip'] || '') ? req.headers['x-real-ip'] : req.socket.remoteAddress;
        limitarReportes(peer);
        return json(res, 201, await registrarReporte(obtenerPool(), rutaReporte[1], await body(req), clock()));
      }
      const rutaEnvio = /^\/api\/casas\/([^/]+)\/enviar$/.exec(path);
      if (req.method === 'POST' && rutaEnvio) {
        if (!origenPermitido(req, { requerido: true })) throw new PublicError(403, mensajeOrigen(path));
        const usuario = await usuarioDeSesion(req);
        if (!usuario) throw new PublicError(401, 'Inicia sesión para continuar.');
        if (!csrfValido(req, tokenSesionDeSolicitud(req))) throw new PublicError(403, 'Falta o no coincide el token CSRF.');
        const input = await body(req);
        const respuesta = await obtenerPool().transaction(async q => {
          const recurso = await autorizarCasa(usuario, rutaEnvio[1], 'publicar', { consulta: q, bloquear: 'actualizar' });
          return enviarRevision(q, recurso, input, { ahora: clock(), medioMuestra: settings.medioMuestra });
        });
        return json(res, respuesta.repetida ? 200 : 201, respuesta);
      }
      const postRoutes = ['/api/solicitudes','/api/registro','/api/sesiones','/api/verificacion/solicitar','/api/verificacion/confirmar','/api/recuperacion/solicitar','/api/recuperacion/confirmar'];
      if (req.method !== 'POST' || !postRoutes.includes(path)) throw new PublicError(404,'Página no encontrada.');
      if (!origenPermitido(req)) throw new PublicError(403, mensajeOrigen(path));
      const peer = settings.proxy && isIP(req.headers['x-real-ip'] || '') ? req.headers['x-real-ip'] : req.socket.remoteAddress;
      if (path === '/api/sesiones') {
        limitSesionOrigen(peer);
        const input = await body(req);
        const correo = normalizarCorreo(input?.correo);
        if (esCorreoValido(correo)) {
          limitSesionCuenta(createHash('sha256').update(correo).digest('hex'));
        }
        const ahora = clock();
        const sesion = await iniciarSesion(obtenerPool(), {
          correo,
          contrasena: input?.contrasena ?? input?.['contraseña'],
          ahora,
          tokenAnterior: tokenSesionDeSolicitud(req)
        });
        if (!sesion) throw new PublicError(401, 'Correo o contraseña incorrectos.');
        res.setHeader('Set-Cookie', cookieSesion(sesion.token, sesion.expiraEn, ahora));
        return json(res, 200, {
          mensaje: 'Sesión iniciada.',
          usuario: sesion.usuario,
          csrfToken: sesion.csrfToken,
          expiraEn: sesion.expiraEn.toISOString()
        });
      }
      if (path === '/api/registro') {
        limitRegistroOrigen(peer);
        const input = await body(req);
        const correo = normalizarCorreo(input?.correo);
        if (esCorreoValido(correo)) {
          limitRegistroCuenta(createHash('sha256').update(correo).digest('hex'));
        }
        await registrarCuenta(obtenerPool(), input);
        return json(res, 202, RESPUESTA_REGISTRO);
      }
      if (path === '/api/verificacion/solicitar' || path === '/api/recuperacion/solicitar') {
        limitCorreoOrigen(peer);
        const input = await body(req);
        const correo = normalizarCorreo(input?.correo);
        const verificacion = path === '/api/verificacion/solicitar';
        if (esCorreoValido(correo)) {
          const clave = createHash('sha256').update(correo).digest('hex');
          (verificacion ? limitVerificacionCuenta : limitRecuperacionCuenta)(clave);
        }
        const alFallarEntrega = () => console.error(
          'No se pudo entregar un correo de ' + (verificacion ? 'verificación.' : 'recuperación.'));
        if (verificacion) {
          await solicitarVerificacion(obtenerPool(), { correo, adaptadorCorreo, ahora: clock(), alFallarEntrega });
        } else {
          await solicitarRecuperacion(obtenerPool(), { correo, adaptadorCorreo, ahora: clock(), alFallarEntrega });
        }
        return json(res, 202, verificacion ? RESPUESTA_VERIFICACION : RESPUESTA_RECUPERACION);
      }
      if (path === '/api/verificacion/confirmar') {
        limitCorreoOrigen(peer);
        const input = await body(req);
        await confirmarVerificacion(obtenerPool(), { token: input?.token, ahora: clock() });
        return json(res, 200, { mensaje: 'Correo verificado.' });
      }
      if (path === '/api/recuperacion/confirmar') {
        limitCorreoOrigen(peer);
        const input = await body(req);
        await confirmarRecuperacion(obtenerPool(), {
          token: input?.token,
          contrasena: input?.contrasena ?? input?.['contraseña'],
          ahora: clock()
        });
        return json(res, 200, { mensaje: 'Contraseña actualizada. Inicia sesión de nuevo.' });
      }
      limit(peer);
      const entry = validateEntry(await body(req));
      const result = saveEntry(db,house,entry,clock());
      return json(res,result.repetida ? 200 : 201,result);
    } catch (err) {
      if (res.headersSent) return res.end();
      if (!(err instanceof PublicError)) console.error('Error de servicio:',err.code || err.name);
      if (err.status === 429) res.setHeader('Retry-After','900');
      const publico = err instanceof PublicError;
      const cuerpo = {error: publico ? err.message : 'No se pudo completar la solicitud. Intenta de nuevo.'};
      // Un rechazo de perfil conserva los valores válidos y asocia cada mensaje a su campo.
      if (publico && err.campos) cuerpo.campos = err.campos;
      if (publico && err.valores) cuerpo.valores = err.valores;
      // Un conflicto de borrador entrega la copia actual y pide conservar las entradas locales.
      if (publico && err.conflicto) {
        cuerpo.conflicto = err.conflicto;
        cuerpo.borrador = err.borrador ?? null;
        if (err.borrador) {
          cuerpo.recuperarCopiaActual = true;
          cuerpo.conservarEntradasLocales = true;
        }
      }
      json(res,publico ? err.status : 500,cuerpo);
    }
  });
  server.headersTimeout = 15000;
  server.requestTimeout = 20000;
  server.on('close',()=>{
    db.close();
    if (poolPropio && pool) pool.close().catch(error => console.error('Error al cerrar PostgreSQL:', error.code || error.name));
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const settings = readSettings();
  const almacenamiento = settings.r2 ? crearAlmacenamiento(process.env, { siteOrigin: settings.origin }) : null;
  const server = createApp(settings, { almacenamiento });
  server.listen(settings.port,settings.host,()=> console.log('Casa Abierta · ' + settings.origin + (settings.house.demostracion?' · muestra':' · publicación real')));
  for (const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>server.close());
}
