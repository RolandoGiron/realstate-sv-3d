import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { sinBase } from './ayuda/borradores.mjs';
import { conPortal } from './ayuda/portal.mjs';

const portadaSintetica = readFileSync('media/muestra/portada.jpg');

function servirPortada(req, res) {
  if (req.url !== '/ensayo/video.jpg') return false;
  res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(portadaSintetica);
  return true;
}

async function prepararVideo(pool, casa) {
  const { rows: [medio] } = await pool.query(`
    INSERT INTO medios(casa_id,cuenta_id,version_id,tipo,nombre,bytes,clave,carga_id,estado,creado_en,actualizado_en)
    VALUES ($1,$2,$3,'video','video.mp4',2000,'original-privado','ensayo','cargado',now(),now()) RETURNING id`,
    [casa.casaId, casa.cuentaId, casa.versionId]);
  const salidas = { guiado: { duracion: 5, clave: 'ensayo/video.mp4' }, portada: { clave: 'ensayo/video.jpg' },
    esferico: { clave: 'ensayo/esferico.mp4' } };
  await pool.query(`
    INSERT INTO trabajos_medios(medio_id,version_id,operacion,estado,resultado)
    VALUES ($1,$2,'procesar-video','listo',$3)`, [medio.id, casa.versionId, { salidas }]);
}

test('recorrido público con rangos entrega únicamente la guía aprobada', { skip: sinBase }, async t => {
  const datos = Buffer.from('video de ensayo');
  const rangosOrigen = [];
  const metodosOrigen = new Set();
  const servidor = createServer((req, res) => {
    metodosOrigen.add(req.method);
    if (req.headers.range) rangosOrigen.push(req.headers.range);
    if (req.method !== 'GET') return res.writeHead(403).end();
    if (servirPortada(req, res)) return;
    assert.equal(req.url, '/ensayo/video.mp4');
    if (req.headers.range === 'bytes=2-4') {
      res.writeHead(206, { 'Content-Length': 3, 'Content-Range': 'bytes 2-4/' + datos.length });
      return res.end(datos.subarray(2, 5));
    }
    res.end(datos);
  });
  servidor.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  try {
    await conPortal(async ({ casas: [a, b], request, post }) => {
      const ruta = casa => '/api/casas/' + casa.casaId + '/recorrido';
      const conVideo = await request(ruta(a));
      assert.equal(conVideo.status, 200);
      const { guiado, interactivo, versionId } = await conVideo.json();
      assert.equal(versionId, a.versionId);
      assert.equal(interactivo, null);
      assert.equal(guiado.duracionSeg, 5);
      const portada = await request(guiado.portada);
      assert.equal(portada.status, 200);
      assert.equal(portada.headers.get('content-type'), 'image/jpeg');
      assert.deepEqual(Buffer.from(await portada.arrayBuffer()), portadaSintetica);
      for (const url of [guiado.url, guiado.portada]) {
        const cabecera = await request(url, { method: 'HEAD' });
        assert.equal(cabecera.status,200);
        assert.equal(await cabecera.text(),'');
      }
      // HEAD ignora Range (RFC 9110 §14.2): objeto completo, sin cuerpo ni Content-Range,
      // ni 416 ante un rango malformado, y sin reenviar el rango al almacenamiento.
      for (const url of [guiado.url, guiado.portada]) {
        for (const rango of ['bytes=2-4', 'bytes=abc', 'items=0-5']) {
          const cabecera = await request(url, { method: 'HEAD', headers: { range: rango } });
          assert.equal(cabecera.status, 200, 'HEAD con ' + rango);
          assert.equal(cabecera.headers.get('content-range'), null);
          assert.equal(cabecera.headers.get('accept-ranges'), 'bytes');
          assert.equal(await cabecera.text(), '');
        }
      }
      const completa = await request(guiado.url, { method: 'HEAD', headers: { range: 'bytes=2-4' } });
      assert.equal(completa.headers.get('content-length'), String(datos.length));
      assert.equal(completa.headers.get('content-type'), 'video/mp4');
      assert.equal((await (await request(ruta(b))).json()).guiado, null);
      const rango = await request(guiado.url, { headers: { range: 'bytes=2-4' } });
      assert.equal(rango.status, 206);
      assert.equal(rango.headers.get('content-range'), 'bytes 2-4/' + datos.length);
      assert.equal(rango.headers.get('content-type'), 'video/mp4');
      assert.equal(await rango.text(), 'deo');
      assert.equal((await request(guiado.url, { headers: { range: 'bytes=abc' } })).status, 416);
      assert.deepEqual(rangosOrigen, ['bytes=2-4']);
      assert.deepEqual([...metodosOrigen], ['GET']);
      for (const variante of ['esferico','original']) {
        assert.equal((await request(guiado.url.replace(/guiado$/,variante))).status, 404);
      }
      assert.equal((await request(guiado.url.replace(a.casaId,b.casaId))).status, 404);
      await post('/api/casas/' + a.casaId + '/disponibilidad', a.sesion, { accion: 'retirar', motivo: 'Retirada ficticia.' });
      for (const url of [ruta(a),guiado.url,guiado.portada]) assert.equal((await request(url)).status, 404);
      assert.deepEqual(rangosOrigen, ['bytes=2-4']);
      t.diagnostic('Manifiesto 200 con guía y portada, fotos 200 con guiado nulo, rango GET 206 y 416 malformado, HEAD 200 sin Content-Range con rangos válidos y malformados, retirado/original/esférico 404.');
    }, { prepararVideo, leerMedio: clave => ({ url: 'http://127.0.0.1:' + servidor.address().port + '/' + clave }) });
  } finally {
    servidor.close();
  }
});

test('Chromium reproduce, pausa y adelanta la guía desde la ficha', {
  skip: sinBase || !process.env.T034_PLAYWRIGHT || !process.env.T034_CHROME
}, async () => {
  const { comprobarVideo } = await import('./ayuda/navegador-video.mjs');
  const { stdout: video } = await promisify(execFile)('ffmpeg', [
    '-threads','1','-f','lavfi','-i','color=c=green:s=160x90:r=12','-t','5',
    '-pix_fmt','yuv420p','-c:v','libx264','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'
  ], { encoding: 'buffer' });
  const servidor = createServer((req, res) => {
    if (servirPortada(req, res)) return;
    if (req.url !== '/ensayo/video.mp4') return res.writeHead(404).end();
    const inicio = Number(/^bytes=(\d+)/.exec(req.headers.range ?? '')?.[1] ?? 0);
    res.writeHead(req.headers.range ? 206 : 200, {
      'Content-Type': 'video/mp4', 'Content-Length': video.length - inicio,
      ...(req.headers.range ? { 'Content-Range': `bytes ${inicio}-${video.length - 1}/${video.length}` } : {})
    }).end(video.subarray(inicio));
  });
  servidor.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  try {
    await conPortal(async ({ server, casas, request, configuracionPortal, pool }) => {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      configuracionPortal.origin = 'http://127.0.0.1:' + server.address().port;
      const {alias} = await (await request('/api/casas/' + casas[0].casaId)).json();
      const aceptado = await comprobarVideo(configuracionPortal.origin + '/casas/' + alias);
      const { rows: [consulta] } = await pool.query('SELECT consentimiento, aviso FROM consultas WHERE casa_id=$1', [casas[0].casaId]);
      assert.deepEqual(consulta, aceptado);
    }, { prepararVideo, leerMedio: clave => ({ url: 'http://127.0.0.1:' + servidor.address().port + '/' + clave }) });
  } finally {
    servidor.close();
  }
});

test('la transmisión prolongada conserva el progreso y el cierre cancela el origen', { skip: sinBase }, async () => {
  let cancelarOrigen;
  const origenCerrado = new Promise(resolve => { cancelarOrigen = resolve; });
  const upstream = createServer((req, res) => {
    let enviados = 0;
    const reloj = setInterval(() => {
      res.write(String(enviados++));
      if (enviados === 6 && !req.headers.range) res.end();
    }, 75);
    res.on('close', () => {
      clearInterval(reloj);
      if (req.headers.range) cancelarOrigen();
    });
    res.writeHead(200, { 'Content-Type':'video/mp4' }).flushHeaders();
  });
  upstream.listen(0,'127.0.0.1');
  await once(upstream,'listening');
  try {
    await conPortal(async ({server,casas}) => {
      server.listen(0,'127.0.0.1');
      await once(server,'listening');
      const base = 'http://127.0.0.1:' + server.address().port + '/api/casas/' + casas[0].casaId + '/recorrido';
      const {guiado} = await (await fetch(base)).json();
      const url = new URL(guiado.url,base);
      assert.equal(await (await fetch(url)).text(),'012345');
      const desconectar = new AbortController();
      const respuesta = await fetch(url,{headers:{Range:'bytes=0-'},signal:desconectar.signal});
      await respuesta.body.getReader().read();
      desconectar.abort();
      await Promise.race([origenCerrado, new Promise((_,rechazar) => {
        setTimeout(() => rechazar(new Error('El origen siguió leyendo')), 1500).unref();
      })]);
    }, {prepararVideo, esperaMedioMs: 320, leerMedio: clave => ({url: 'http://127.0.0.1:' + upstream.address().port + '/' + clave})});
  } finally {
    upstream.close();
  }
});
