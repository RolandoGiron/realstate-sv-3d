import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

const ejecutar = promisify(execFile);
export const LIMITES_VIDEO = Object.freeze({ bytes: 200 * 1024 * 1024, duracion: 300, ancho: 4096, alto: 2160 });
const codecs = new Set(['h264', 'hevc', 'vp8', 'vp9', 'av1']);
const audios = new Set(['aac','opus','vorbis','mp3','pcm_s16le']);

function rechazo(codigo) {
  return { estado: 'rechazado', codigo };
}

export async function validarVideo(archivo, {
  tipo = 'video', limites = LIMITES_VIDEO, ffprobe = 'ffprobe', ffmpeg = 'ffmpeg', timeout = 16000
} = {}) {
  if (!isAbsolute(archivo) || !['video','video360'].includes(tipo)) return rechazo('SELECCION_INVALIDA');
  let info;
  try { info = await stat(archivo); } catch { return rechazo('ARCHIVO_INACCESIBLE'); }
  if (!info.isFile() || !info.size || info.size > limites.bytes) return rechazo('TAMANO');
  let datos;
  try {
    const { stdout } = await ejecutar(ffprobe, [
      '-v','error','-protocol_whitelist','file','-show_format','-show_streams','-of','json',archivo
    ], { timeout, maxBuffer: 512 * 1024 });
    datos = JSON.parse(stdout);
  } catch (error) {
    return rechazo(error.code === 'ENOENT' || error.killed ? 'HERRAMIENTA' : 'CONTENEDOR_INVALIDO');
  }
  if (!datos.format?.format_name?.split(',').some(f => ['mov','mp4','matroska','webm'].includes(f))) {
    return rechazo('CONTENEDOR_INVALIDO');
  }
  const pistas = datos.streams ?? [];
  const videos = pistas.filter(p => p.codec_type === 'video' && !p.disposition?.attached_pic);
  const audio = pistas.filter(p => p.codec_type === 'audio');
  if (videos.length !== 1 || !codecs.has(videos[0]?.codec_name) || audio.length > 1 ||
      audio.some(p => !audios.has(p.codec_name))) return rechazo('PISTAS_O_CODEC');
  const video = videos[0];
  const duracion = Number(datos.format.duration);
  if (!Number.isFinite(duracion) || duracion <= 0 || duracion > limites.duracion) return rechazo('DURACION');
  if (!Number.isInteger(video.width) || !Number.isInteger(video.height) || video.width < 32 ||
      video.height < 32 || video.width > limites.ancho || video.height > limites.alto) return rechazo('RESOLUCION');
  const esferica = video.side_data_list?.find(d => /spherical/i.test(d.side_data_type ?? ''));
  const equirectangular = /^equirectangular$/i.test(esferica?.projection ?? '');
  if (tipo === 'video360' && (video.width !== 2 * video.height || (esferica && !equirectangular))) {
    return rechazo('PROYECCION_O_PROPORCION');
  }
  if (tipo === 'video' && esferica) return rechazo('CAMBIA_A_VIDEO360');

  // ffprobe puede leer un índice aunque falten datos de imagen. Se comprueban el inicio,
  // el punto medio y el tramo final con decodificación real antes de habilitar la vista.
  try {
    for (const segundo of [0, duracion / 2, Math.max(0, duracion - 0.15)]) {
      await ejecutar(ffmpeg, [
        '-nostdin','-v','error','-xerror','-threads','1','-protocol_whitelist','file',
        '-ss',segundo.toFixed(3),'-i',archivo,'-map','0:v:0','-frames:v','1',
        '-f','image2pipe','-c:v','mjpeg','pipe:1'
      ], { timeout, encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }).then(r => {
        if (!r.stdout.length && segundo < duracion / 2 + 0.001) throw new Error('Sin fotograma');
      });
    }
  } catch (error) {
    return rechazo(error.code === 'ENOENT' || error.killed ? 'HERRAMIENTA' : 'VIDEO_DANADO');
  }

  const diagnostico = { tipo, bytes: info.size, ancho: video.width, alto: video.height, duracion,
    codec: video.codec_name, audio: audio[0]?.codec_name ?? null,
    proyeccion: tipo === 'video360' ? (equirectangular ? 'equirectangular' : 'sin confirmar') : 'plana' };
  if (tipo === 'video360' && !equirectangular) return { ...diagnostico, estado: 'requiere_revision', codigo: 'METADATOS_AMBIGUOS' };
  return { ...diagnostico, estado: 'validado' };
}

export async function previa360(archivo, { ffmpeg = 'ffmpeg', timeout = 15000 } = {}) {
  if (!isAbsolute(archivo)) throw new TypeError('Usa un archivo temporal local.');
  const imagenes = {};
  for (const [nombre, yaw] of [['orientacion', '0'], ['costura', '180']]) {
    const { stdout } = await ejecutar(ffmpeg, [
      '-nostdin','-v','error','-xerror','-threads','1','-protocol_whitelist','file','-i',archivo,
      '-map','0:v:0','-vf','v360=input=equirect:output=flat:yaw='+yaw+':w=480:h=270',
      '-frames:v','1','-f','image2pipe','-c:v','mjpeg','pipe:1'
    ], { encoding: 'buffer', timeout, maxBuffer: 2 * 1024 * 1024 });
    if (!stdout.length) throw new Error('No se pudo generar la vista del panorama.');
    imagenes[nombre] = stdout;
  }
  return imagenes;
}

// El trabajador genera el diagnóstico antes de abrir una transacción. Al persistirlo
// exige que el medio aún tenga el mismo tipo y siga íntegro en su versión.
export async function guardarDiagnosticoVideo(q, medio, diagnostico, ahora = new Date()) {
  const { rowCount } = await q(
    "UPDATE medios SET diagnostico_video = $4::jsonb, actualizado_en = $5 WHERE id = $1 AND version_id = $2 AND tipo = $3 AND estado = 'cargado'",
    [medio.id, medio.version_id, medio.tipo, JSON.stringify(diagnostico), ahora]
  );
  return rowCount === 1;
}
