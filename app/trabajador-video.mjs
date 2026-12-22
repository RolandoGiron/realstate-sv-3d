import { generarPerfilesVideo } from './perfiles-video.mjs';
import { createWriteStream } from 'node:fs';
import { mkdtemp, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { LIMITES_VIDEO, previa360, validarVideo } from './video.mjs';
import { cerrarVideo, reclamarVideo, reintentarVideo, renovarVideo } from './trabajos-medios.mjs';

const TAMAÑO_PARTE = 8 * 1024 * 1024;

async function descargarOriginal(almacen, medio, archivo) {
  const { url } = await almacen.crearLecturaTemporal({ clave: medio.clave, ttlSegundos: 180 });
  const respuesta = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(90000) });
  if (!respuesta.ok || !respuesta.body) throw new Error('LECTURA_ORIGINAL');
  let total = 0;
  const limite = Math.min(Number(medio.bytes), LIMITES_VIDEO.bytes);
  await pipeline(Readable.fromWeb(respuesta.body), new Transform({
    transform(chunk, _encoding, fin) {
      total += chunk.length;
      fin(total > limite ? new Error('TAMANO_REAL') : null, chunk);
    }
  }), createWriteStream(archivo, { mode: 0o600, flags: 'wx' }));
  if (total !== Number(medio.bytes)) throw new Error('TAMANO_REAL');
}

export async function subirSalida(almacen, origen, extension) {
  const tipo = 'derivados';
  const bytes = Buffer.isBuffer(origen) ? origen.length : (await stat(origen)).size;
  if (!bytes || bytes > LIMITES_VIDEO.bytes) throw new Error('TAMANO_DERIVADO');
  const archivo = Buffer.isBuffer(origen) ? null : await open(origen);
  let carga;
  try {
    carga = await almacen.iniciarCargaPorPartes({ tipo, extension });
    const partes = [];
    for (let offset = 0; offset < bytes; offset += TAMAÑO_PARTE) {
      const longitud = Math.min(TAMAÑO_PARTE, bytes - offset);
      const parte = archivo ? Buffer.allocUnsafe(longitud) : origen.subarray(offset, offset + longitud);
      if (archivo && (await archivo.read(parte, 0, longitud, offset)).bytesRead !== longitud) {
        throw new Error('DERIVADO_INCOMPLETO');
      }
      const numeroParte = partes.length + 1;
      const { url } = await almacen.firmarParte({ ...carga, numeroParte, bytes: parte.length, ttlSegundos: 180 });
      const respuesta = await fetch(url, { method: 'PUT', body: parte, redirect: 'error', signal: AbortSignal.timeout(45000) });
      const etag = respuesta.headers.get('etag');
      if (!respuesta.ok || !etag) throw new Error('ESCRITURA_DERIVADO');
      partes.push({ numeroParte, etag });
    }
    await almacen.completarCargaPorPartes({ ...carga, partes });
    if ((await almacen.consultarTamano(carga)).bytes !== bytes) throw new Error('TAMANO_DERIVADO');
    return { clave: carga.clave, bytes };
  } catch (error) {
    if (carga) {
      await almacen.abortarCargaPorPartes(carga).catch(() => {});
      await almacen.eliminar(carga).catch(() => {});
    }
    throw error;
  } finally { await archivo?.close(); }
}

export async function procesarTurno({ pool, almacen, trabajador, reloj = () => new Date() }) {
  const trabajo = await reclamarVideo(pool, trabajador, reloj());
  if (!trabajo) return false;
  const salidas = {};
  let persistido = false;
  let dir;
  const heartbeat = setInterval(() => renovarVideo(pool, trabajo, reloj()).catch(() => {}), 12000);
  heartbeat.unref();
  try {
    const { rows: [medio] } = await pool.query('SELECT * FROM medios WHERE id = $1 AND version_id = $2',
      [trabajo.medio_id, trabajo.version_id]);
    if (!medio || medio.estado !== 'cargado') throw new Error('MEDIO_NO_DISPONIBLE');
    dir = await mkdtemp(join(tmpdir(), 'casa-video-'));
    const archivo = join(dir, 'original');
    await descargarOriginal(almacen, medio, archivo);
    const diagnostico = await validarVideo(archivo, { tipo: medio.tipo });
    if (diagnostico.codigo === 'HERRAMIENTA') throw new Error('HERRAMIENTA');
    if (medio.tipo === 'video360' && diagnostico.estado !== 'rechazado') {
      for (const [nombre, buffer] of Object.entries(await previa360(archivo))) {
        salidas[nombre] = await subirSalida(almacen, buffer, 'jpg');
      }
    }
    if (diagnostico.estado === 'validado') {
      for (const [nombre, salida] of Object.entries(await generarPerfilesVideo(archivo, dir, diagnostico))) {
        const { archivo: local, extension, ...dimensiones } = salida;
        salidas[nombre] = { ...await subirSalida(almacen, local, extension), ...dimensiones };
      }
    }
    const estado = diagnostico.estado === 'rechazado' ? 'fallido'
      : diagnostico.estado === 'requiere_revision' ? 'requiere_revision' : 'listo';
    persistido = await cerrarVideo(pool, trabajo, medio, { estado, diagnostico, salidas, codigo: diagnostico.codigo }, reloj());
  } catch {
    await reintentarVideo(pool, trabajo, reloj());
  } finally {
    clearInterval(heartbeat);
    if (!persistido) {
      await Promise.allSettled(Object.values(salidas).map(({ clave }) => almacen.eliminar({ tipo: 'derivados', clave })));
    }
    if (dir) await rm(dir, { recursive: true, force: true });
  }
  return true;
}
