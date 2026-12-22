import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { optimizarFoto } from '../app/fotos.mjs';
import { crearAlmacenamiento } from '../app/almacenamiento.mjs';
import { sinBase, conEntorno, crearCuenta, abrirSesion, insertarResponsable, publicar } from './ayuda/borradores.mjs';

const foto = background => sharp({ create: { width: 60, height: 30, channels: 3, background } })
  .withMetadata({ orientation: 6 })
  .withExifMerge({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '13/1 30/1 0/1',
    GPSLongitudeRef: 'W', GPSLongitude: '89/1 12/1 0/1' } })
  .jpeg().toBuffer();

test('corrige la orientación y elimina el bloque EXIF completo de cada variante', async t => {
  const original = await foto('#ff0000');
  const entrada = await sharp(original).metadata();
  assert.equal(entrada.orientation, 6);
  assert.ok(entrada.exif?.length);
  assert.ok(entrada.exif.includes(Buffer.from([0x25, 0x88])) || entrada.exif.includes(Buffer.from([0x88, 0x25])));
  const salidas = await optimizarFoto(original);
  assert.deepEqual(Object.keys(salidas), ['miniatura','portada','social']);
  for (const { data } of Object.values(salidas)) {
    const meta = await sharp(data).metadata();
    assert.equal(meta.width, 30);
    assert.equal(meta.height, 60);
    assert.equal(meta.exif, undefined);
    assert.equal(meta.orientation, undefined);
  }
  await assert.rejects(optimizarFoto(Buffer.from('archivo no válido')), { status: 422 });
  t.diagnostic('Original sintético 60×30 con orientación 6 y GPS; tres JPEG 30×60 sin EXIF.');
});

test('galería privada en PostgreSQL y R2: orden, portada, duplicados y retirada', {
  skip: sinBase || process.env.R2_ENSAYO !== '1' ? 'Requiere PostgreSQL y R2 de ensayo' : false
}, async t => {
  const almacen = crearAlmacenamiento(process.env);
  await conEntorno(async entorno => {
    const cuenta = await crearCuenta(entorno, 'fotos@example.test');
    await insertarResponsable(entorno, cuenta.id);
    await crearCuenta(entorno, 'ajena@example.test');
    const sesion = await abrirSesion(entorno, 'fotos@example.test');
    const ajena = await abrirSesion(entorno, 'ajena@example.test');
    const alta = await publicar(entorno, sesion, {
      titulo: 'Casa con galería', descripcion: 'Fotos de ensayo', operacion: 'venta', importe: '105000.75'
    });
    assert.equal(alta.status, 201);
    const { casaId, versionId } = await alta.json();
    const ruta = '/api/casas/' + casaId + '/galeria';
    const json = (path, method, data, s = sesion) => entorno.json(path, method, data, {
      headers: { cookie: s.cookie, 'x-csrf-token': s.csrf }
    });
    const get = (path, s = sesion) => entorno.request(path, { headers: { cookie: s.cookie } });

    async function subir(bytes) {
      const res = await json('/api/medios', 'POST', { casaId, versionId, tipo: 'foto', nombre: 'ficticia.jpg', bytes: bytes.length });
      assert.equal(res.status, 201);
      const { medioId, partes } = await res.json();
      assert.equal((await fetch(partes[0].url, { method: 'PUT', body: bytes })).status, 200);
      assert.equal((await json('/api/medios/' + medioId + '/finalizar', 'POST', {})).status, 200);
      return medioId;
    }
    const procesar = (medioId, s = sesion) => json(ruta, 'POST', { versionId, medioId }, s);
    try {
      const roja = await foto('#ff0000');
      const primera = await subir(roja);
      assert.equal((await procesar(primera, ajena)).status, 404);
      assert.equal((await procesar(primera)).status, 200);
      const segunda = await subir(await foto('#0000ff'));
      assert.equal((await procesar(segunda)).status, 200);
      assert.equal((await procesar(await subir(roja))).status, 422);
      assert.equal((await procesar(await subir(Buffer.from('dañada')))).status, 422);
      assert.equal((await json(ruta, 'PATCH', { versionId, fotos: [primera, primera] })).status, 422);
      const ordenada = await json(ruta, 'PATCH', { versionId, fotos: [segunda, primera], portada: segunda });
      assert.equal(ordenada.status, 200);
      const { fotos } = await (await get(ruta)).json();
      assert.deepEqual(fotos.map(f => [f.id, f.portada]), [[segunda, true], [primera, false]]);
      assert.equal((await get(fotos[0].url, ajena)).status, 404);
      const imagen = await get(fotos[0].url);
      assert.equal(imagen.status, 200);
      assert.equal(imagen.headers.get('cache-control'), 'no-store');
      const meta = await sharp(Buffer.from(await imagen.arrayBuffer())).metadata();
      assert.equal(meta.width, 30);
      assert.equal(meta.height, 60);
      assert.equal(meta.exif, undefined);
      const previa = await get('/mis-propiedades/' + casaId + '/previsualizar');
      assert.equal(previa.status, 200);
      const html = await previa.text();
      assert.ok(html.indexOf(fotos[0].url) < html.indexOf(fotos[1].url));
      assert.match(html, /Portada/);
      if (process.env.T025_CAPTURA) {
        let captura = html.replace(/data-csrf="[^"]*"/g, 'data-csrf=""')
          .replace('<link rel="stylesheet" href="/casa.css">',
            '<style>' + readFileSync('public/casa.css', 'utf8') + '</style>');
        for (const foto of fotos) {
          const imagen = await get(foto.url);
          const bytes = Buffer.from(await imagen.arrayBuffer());
          captura = captura.replace(foto.url, 'data:image/jpeg;base64,' + bytes.toString('base64'));
        }
        writeFileSync(process.env.T025_CAPTURA, captura);
      }
      const retirada = await json(ruta, 'PATCH', { versionId, fotos: [primera] });
      assert.equal(retirada.status, 200);
      assert.equal((await retirada.json()).fotos[0].portada, true);
      t.diagnostic('Dos fotos tras recargar, orden persistente, portada reasignada y JPEG privado sin EXIF.');
    } finally {
      const { rows: medios } = await entorno.pool.query('SELECT clave,carga_id FROM medios');
      const { rows: variantes } = await entorno.pool.query('SELECT variantes FROM fotos_procesadas');
      for (const medio of medios) {
        await almacen.abortarCargaPorPartes({ clave: medio.clave, uploadId: medio.carga_id }).catch(() => {});
        await almacen.eliminar({ clave: medio.clave });
      }
      for (const fila of variantes) for (const { clave } of Object.values(fila.variantes)) {
        await almacen.eliminar({ tipo: 'derivados', clave });
      }
    }
  }, { almacenamiento: almacen });
});
