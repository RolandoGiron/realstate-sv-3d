import { execFile } from 'node:child_process';
import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { etiquetarEquirectangular } from './esferico-mp4.mjs';
import { validarVideo } from './video.mjs';

const comando = promisify(execFile);
const ffmpeg = (args, timeout = 150000) => comando('ffmpeg',
  ['-nostdin','-v','error','-xerror','-filter_threads','1','-protocol_whitelist','file',...args],
  { timeout, maxBuffer: 1024 * 1024 });

export async function comprobarIndiceMp4(archivo) {
  const f = await open(archivo);
  try {
    const limite = (await f.stat()).size;
    const encabezado = Buffer.alloc(8);
    for (let offset = 0; offset + 8 <= limite;) {
      if ((await f.read(encabezado, 0, 8, offset)).bytesRead !== 8) return false;
      const n = encabezado.readUInt32BE();
      const tipo = encabezado.toString('ascii',4,8);
      if (n < 8 || offset + n > limite) return false;
      if (tipo === 'moov') return true;
      if (tipo === 'mdat') return false;
      offset += n;
    }
    return false;
  } finally { await f.close(); }
}

export async function validarDerivado(archivo, tipo, fuente) {
  const datos = await validarVideo(archivo, { tipo });
  if (datos.estado !== 'validado' || datos.codec !== 'h264' || datos.audio !== (fuente.audio ? 'aac' : null) ||
    Math.abs(datos.duracion - fuente.duracion) > 0.75 || !(await comprobarIndiceMp4(archivo))) {
    throw new Error('DERIVADO_INVALIDO: ' + (datos.codigo ?? datos.estado));
  }
  const { stdout } = await comando('ffprobe', [
    '-v','error','-protocol_whitelist','file','-select_streams','v:0','-show_entries','stream=pix_fmt',
    '-of','default=noprint_wrappers=1:nokey=1',archivo
  ], { timeout: 8000, maxBuffer: 1024 });
  if (stdout.trim() !== 'yuv420p') throw new Error('PIXEL_DERIVADO');
  return datos;
}

export async function generarPerfilesVideo(archivo, dir, diagnostico) {
  if (diagnostico.estado !== 'validado') throw new Error('VIDEO_NO_VALIDADO');
  const esferico = diagnostico.tipo === 'video360';
  const filtroBase = "scale=w='min(1280,iw)':h=-2:flags=lanczos,setsar=1";
  const guiado = join(dir, 'guiado.mp4');
  const plano = esferico
    ? 'v360=input=equirect:output=flat:w=960:h=540:yaw=0,sidedata=mode=delete:type=SPHERICAL,setsar=1'
    : filtroBase;
  async function codificar(salida, filtro, indice = true) {
    const audio = diagnostico.audio ? ['-map','0:a:0','-c:a','aac','-b:a','128k'] : ['-an'];
    await ffmpeg(['-threads','1','-i',archivo,'-map','0:v:0',...audio,'-vf',filtro,
      '-map_metadata','-1','-map_chapters','-1','-c:v','libx264','-threads','1',
      '-preset','fast','-crf','23','-pix_fmt','yuv420p',...(indice ? ['-movflags','+faststart'] : []),salida]);
  }

  await codificar(guiado, plano);
  const guia = await validarDerivado(guiado, 'video', diagnostico);
  const portada = join(dir, 'portada.jpg');
  await ffmpeg(['-threads','1','-i',guiado,'-vf',"scale=w='min(960,iw)':h=-2",'-frames:v','1',
    '-c:v','mjpeg','-q:v','3',portada], 15000);
  const { stdout: portadaDatos } = await comando('ffprobe', [
    '-v','error','-show_entries','stream=width,height','-of','json',portada
  ], { timeout: 8000, maxBuffer: 8192 });
  const [{ width, height }] = JSON.parse(portadaDatos).streams;
  if (!width || !height || !(await stat(portada)).size) throw new Error('PORTADA_INVALIDA');
  const resultados = {
    guiado: { archivo: guiado, extension: 'mp4', ancho: guia.ancho, alto: guia.alto, duracion: guia.duracion },
    portada: { archivo: portada, extension: 'jpg', ancho: width, alto: height }
  };
  if (esferico) {
    const salida = join(dir, 'esferico.mp4');
    const intermedia = join(dir, 'esferico-metadata.mp4');
    await codificar(intermedia, filtroBase, false);
    await etiquetarEquirectangular(intermedia, salida);
    const datos = await validarDerivado(salida, 'video360', diagnostico);
    resultados.esferico = { archivo: salida, extension: 'mp4', ancho: datos.ancho, alto: datos.alto, duracion: datos.duracion };
  }
  return resultados;
}

// La entrega gratuita nunca ofrece el original, la costura ni la variante esférica.
export function variantesGuiadas(salidas) {
  return { guiado: salidas?.guiado ?? null, portada: salidas?.portada ?? null };
}
