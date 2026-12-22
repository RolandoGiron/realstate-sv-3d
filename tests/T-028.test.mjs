import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { marcarEsferica } from './ayuda/video-ficticio.mjs';
import { validarVideo } from '../app/video.mjs';
import { generarPerfilesVideo, validarDerivado, variantesGuiadas } from '../app/perfiles-video.mjs';

for (const panorama of [false, true]) {
  test(panorama ? 'panorama con AAC produce encuadre guiado y variante privada' : 'guía silenciosa permite decodificar inicio y punto intermedio', async t => {
    const dir = await mkdtemp(join(tmpdir(), 't028-video-'));
    try {
      const base = join(dir, 'base.mp4');
      const audio = panorama ? ['-f','lavfi','-i','sine=frequency=550:sample_rate=44100','-c:a','aac'] : [];
      execFileSync('ffmpeg', ['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=320x160:rate=30',
        ...audio,'-t','2','-c:v','libx264','-threads','1',base], { timeout: 20000 });
      const original = join(dir, 'original.mp4');
      const bytes = await readFile(base);
      await writeFile(original, panorama ? marcarEsferica(bytes) : bytes);
      const diagnostico = await validarVideo(original, { tipo: panorama ? 'video360' : 'video' });
      assert.equal(diagnostico.estado, 'validado');
      const salidas = await generarPerfilesVideo(original, dir, diagnostico);
      for (const posicion of ['0','1']) {
        const frame = execFileSync('ffmpeg', ['-nostdin','-v','error','-xerror','-ss',posicion,'-i',
          salidas.guiado.archivo,'-map','0:v:0','-frames:v','1','-c:v','mjpeg','-f','image2pipe','pipe:1'],
          { timeout: 12000 });
        assert.ok(frame.length > 0);
      }
      assert.deepEqual(Object.keys(variantesGuiadas(salidas)), ['guiado','portada']);
      assert.equal('esferico' in salidas, panorama);
      if (panorama) assert.equal(salidas.esferico.ancho, salidas.esferico.alto * 2);
      assert.ok(salidas.portada.ancho > 0);
      const truncado = join(dir, 'truncado.mp4');
      const guiado = await readFile(salidas.guiado.archivo);
      await writeFile(truncado, guiado.subarray(0, Math.floor(guiado.length / 3)));
      await assert.rejects(validarDerivado(truncado, 'video', diagnostico), /DERIVADO_INVALIDO/);
      t.diagnostic('Guía ' + salidas.guiado.ancho + '×' + salidas.guiado.alto + ', ' + salidas.guiado.duracion +
        ' s, ' + (await stat(salidas.guiado.archivo)).size + ' bytes; acceso gratuito: guía y portada.');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
}

test('el trabajador valida y guarda una sola guía y portada en R2 privado', {
  skip: !process.env.TEST_DATABASE_URL || process.env.R2_ENSAYO !== '1' ? 'Requiere PostgreSQL y R2 de ensayo' : false
}, async t => {
  const { crearAlmacenamiento } = await import('../app/almacenamiento.mjs');
  const { procesarTurno } = await import('../app/trabajador-video.mjs');
  const { conEntorno, crearCuenta, abrirSesion, insertarResponsable, publicar } = await import('./ayuda/borradores.mjs');
  const almacen = crearAlmacenamiento(process.env);
  const dir = await mkdtemp(join(tmpdir(), 't028-r2-'));
  try {
    const local = join(dir, 'sintetico.mp4');
    execFileSync('ffmpeg', ['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=320x160:rate=30',
      '-t','1','-c:v','libx264','-threads','1',local], { timeout: 20000 });
    const bytes = await readFile(local);
    await conEntorno(async entorno => {
      const cuenta = await crearCuenta(entorno, 'video@example.test');
      await insertarResponsable(entorno, cuenta.id);
      const sesion = await abrirSesion(entorno, 'video@example.test');
      const alta = await publicar(entorno, sesion, {
        titulo: 'Casa ficticia con video', descripcion: 'Ensayo de video', operacion: 'venta', importe: '10000.50'
      });
      assert.equal(alta.status, 201);
      const { casaId, versionId } = await alta.json();
      const cabeceras = { cookie: sesion.cookie, 'x-csrf-token': sesion.csrf };
      const inicio = await entorno.json('/api/medios','POST', {
        casaId, versionId, tipo: 'video', nombre: 'sintetico.mp4', bytes: bytes.length
      }, { headers: cabeceras });
      assert.equal(inicio.status, 201);
      const { partes, medioId } = await inicio.json();
      const { rows: [medio] } = await entorno.pool.query('SELECT * FROM medios WHERE id = $1', [medioId]);
      try {
        assert.equal((await fetch(partes[0].url, { method: 'PUT', body: bytes })).status, 200);
        assert.equal((await entorno.json('/api/medios/' + medioId + '/finalizar','POST',{}, { headers: cabeceras })).status, 200);
        const resultado = await procesarTurno({ pool: entorno.pool, almacen, trabajador: 'ensayo-a' });
        assert.equal(resultado, true);
        assert.equal(await procesarTurno({ pool: entorno.pool, almacen, trabajador: 'ensayo-b' }), false);
        const { rows: [trabajo] } = await entorno.pool.query('SELECT estado, resultado FROM trabajos_medios');
        assert.equal(trabajo.estado, 'listo');
        assert.deepEqual(Object.keys(trabajo.resultado.salidas).sort(), ['guiado','portada']);
        const guia = trabajo.resultado.salidas.guiado;
        const firmada = await almacen.crearLecturaTemporal({ tipo: 'derivados', clave: guia.clave });
        const parcial = await fetch(firmada.url, { headers: { Range: 'bytes=0-127' } });
        assert.equal(parcial.status, 206);
        assert.equal((await parcial.arrayBuffer()).byteLength, 128);
        t.diagnostic('Cola y R2: un trabajo, dos derivados, GET firmado de 128 bytes devolvió 206.');
      } finally {
        const { rows } = await entorno.pool.query('SELECT resultado FROM trabajos_medios WHERE medio_id = $1', [medioId]);
        for (const fila of rows) for (const { clave } of Object.values(fila.resultado?.salidas ?? {})) {
          await almacen.eliminar({ tipo: 'derivados', clave });
        }
        await almacen.abortarCargaPorPartes({ clave: medio.clave, uploadId: medio.carga_id }).catch(() => {});
        await almacen.eliminar({ clave: medio.clave });
      }
    }, { almacenamiento: almacen });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
