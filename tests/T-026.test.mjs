import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIMITES_VIDEO, previa360, validarVideo } from '../app/video.mjs';

function caja(tipo, ...partes) {
  const contenido = Buffer.concat(partes);
  const cabecera = Buffer.alloc(8);
  cabecera.writeUInt32BE(contenido.length + 8);
  cabecera.write(tipo, 4, 'ascii');
  return Buffer.concat([cabecera, contenido]);
}

// Inyecta en el códec del MP4 ficticio el encabezado esférico de la especificación
// Spatial Media V2. FFmpeg escribe moov detrás de mdat, por lo que no mueve los chunks.
function marcarEsferica(mp4) {
  const esferica = caja('sv3d',
    caja('svhd', Buffer.alloc(4), Buffer.from('Casa Abierta ensayo\0')),
    caja('proj', caja('prhd', Buffer.alloc(16)), caja('equi', Buffer.alloc(20))));
  const prefijos = { moov: 0, trak: 0, mdia: 0, minf: 0, stbl: 0, stsd: 8, avc1: 78 };
  function explorar(datos) {
    const cajas = [];
    for (let offset = 0; offset < datos.length;) {
      const longitud = datos.readUInt32BE(offset);
      assert.ok(longitud >= 8 && offset + longitud <= datos.length);
      const tipo = datos.toString('ascii', offset + 4, offset + 8);
      const contenido = datos.subarray(offset + 8, offset + longitud);
      if (Object.hasOwn(prefijos, tipo)) {
        const n = prefijos[tipo];
        cajas.push(caja(tipo, contenido.subarray(0, n), explorar(contenido.subarray(n)),
          ...(tipo === 'avc1' ? [esferica] : [])));
      } else {
        cajas.push(datos.subarray(offset, offset + longitud));
      }
      offset += longitud;
    }
    return Buffer.concat(cajas);
  }
  return explorar(mp4);
}

test('distingue video plano 2:1, panorama etiquetado y proyección ambigua con herramientas reales', async t => {
  const dir = await mkdtemp(join(tmpdir(), 't026-video-'));
  try {
    const plano = join(dir, 'plano.mp4');
    execFileSync('ffmpeg', ['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=320x160:rate=30',
      '-t','2','-c:v','libx264','-threads','1',plano], { timeout: 20000 });
    const esferico = join(dir, 'esferico.mp4');
    const bytes = await readFile(plano);
    await writeFile(esferico, marcarEsferica(bytes));
    const truncado = join(dir, 'truncado.mp4');
    await writeFile(truncado, bytes.subarray(0, 450));
    const lectura = await validarVideo(plano);
    assert.equal(lectura.estado, 'validado');
    assert.equal(lectura.proyeccion, 'plana');
    const ambigua = await validarVideo(plano, { tipo: 'video360' });
    assert.equal(ambigua.estado, 'requiere_revision');
    const panorama = await validarVideo(esferico, { tipo: 'video360' });
    assert.equal(panorama.estado, 'validado', JSON.stringify(panorama));
    assert.equal(panorama.proyeccion, 'equirectangular');
    assert.equal((await validarVideo(esferico)).codigo, 'CAMBIA_A_VIDEO360');
    const vistas = await previa360(esferico);
    assert.ok(vistas.orientacion.length > 0 && vistas.costura.length > 0);
    assert.notDeepEqual(vistas.orientacion, vistas.costura);
    assert.equal((await validarVideo(plano, { limites: { ...LIMITES_VIDEO, duracion: 1 } })).codigo, 'DURACION');
    assert.equal((await validarVideo(truncado)).estado, 'rechazado');
    assert.equal((await validarVideo(plano, { ffprobe: join(dir, 'no-existe') })).codigo, 'HERRAMIENTA');
    t.diagnostic(execFileSync('ffprobe', ['-version'], { encoding: 'utf8' }).split('\n')[0]);
    t.diagnostic('Plano 320×160: plano; declaración de 360 sin metadatos: requiere revisión; panorama etiquetado: equirectangular. Duración excesiva, archivo truncado y herramienta ausente: rechazados.');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
