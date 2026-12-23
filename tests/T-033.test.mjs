import { join } from 'node:path';
import { importarPiloto } from '../tools/importar-piloto.mjs';
import { obtenerFicha } from '../app/propiedades.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { conPortal } from './ayuda/portal.mjs';
import { editarBorrador, sinBase } from './ayuda/borradores.mjs';

test('dos enlaces públicos revalidan su HTML y galería sin ejecutar JavaScript', { skip: sinBase }, async (t) =>
  conPortal(async (entorno) => {
    const {
      request,
      post,
      casas: [a, b],
      moderador,
    } = entorno;
    const { casas } = await (await request('/api/casas')).json();
    const ruta = (casa) => '/casas/' + casas.find((c) => c.casaId === casa.casaId).alias;
    const leer = async (casa) => {
      const respuesta = await request(ruta(casa));
      assert.equal(respuesta.status, 200);
      assert.equal(respuesta.headers.get('cache-control'), 'no-store');
      const html = await respuesta.text();
      assert.doesNotMatch(html, /example.test|responsableId|cuentaId|privado\/|ensayo\//);
      assert.ok(html.includes('data-casa="' + casa.casaId + '"'));
      assert.match(html, /Santa Tecla/);
      assert.match(html, /Habitaciones<\/dt><dd>3/);
      assert.match(html, /Actualizada el/);
      const portada = html.match(/class="portada" src="([^"]+)"/)[1];
      const foto = await request(portada);
      assert.equal(foto.status, 200);
      assert.equal(foto.headers.get('cache-control'), 'no-store');
      const version = html.match(/data-version="([^"]+)"/)[1];
      t.diagnostic(`200 ${ruta(casa)} ${version} ${html.match(/<h1>(.*?)<\/h1>/)[1]} ${portada}`);
      return { html, portada, version, imagen: Buffer.from(await foto.arrayBuffer()) };
    };
    const original = await leer(a);
    const otra = await leer(b);
    assert.notEqual(ruta(a), ruta(b));
    assert.equal(original.version, a.versionId);
    assert.equal(otra.version, b.versionId);
    assert.match(original.html, /125,000.50 USD/);
    assert.match(otra.html, /750.00 USD al mes/);
    assert.notEqual(original.portada, otra.portada);
    assert.ok(!original.imagen.equals(otra.imagen));
    assert.equal((await request(original.portada.replace(a.casaId, b.casaId))).status, 404);
    assert.equal((await request('/casas/inexistente')).status, 404);
    const api = '/api/casas/' + a.casaId;
    const borrador = await post(api + '/borrador', a.sesion, {});
    const cambio = await editarBorrador(entorno, a.sesion, a.casaId, {
      versionId: borrador.versionId, revision: borrador.revision,
      titulo: 'Jardín & terraza',
      descripcion: 'Nuevo "patio"',
    });
    assert.equal(cambio.status, 200);
    const nueva = await cambio.json();
    assert.equal((await leer(a)).html, original.html);
    await post(api + '/enviar', a.sesion, {
      ...nueva,
      responsableId: a.responsableId,
      contacto: 'casa1@example.test',
      horarios: [{ dia: 1, desde: '09:00', hasta: '10:00' }],
      autorizaciones: { anunciar: true, distribuirMedios: true, recibirContactos: true },
    });
    assert.equal((await leer(a)).html, original.html);
    const aprobar = () => post('/api/admin/revisiones/' + nueva.versionId + '/decision', moderador, {
      revision: nueva.revision,
      decision: 'aprobar',
      motivo: 'Revisión de ensayo.',
      comprobaciones: { responsable: true, derechos: true, privacidad: true, ubicacion: true, medios: true },
    });
    // Publica desde una segunda conexión justo después de leer los textos aprobados.
    let publicada = false;
    const intercalar = consulta => async (sql, valores) => {
      const respuesta = await consulta(sql, valores);
      if (sql.includes('AS "responsableId"') && !publicada) {
        await aprobar();
        publicada = true;
      }
      return respuesta;
    };
    const db = {
      query: intercalar(entorno.pool.query),
      transaction: trabajo => entorno.pool.transaction(q => trabajo(intercalar(q)))
    };
    const simultanea = await obtenerFicha(db, ruta(a).split('/').at(-1));
    assert.equal(publicada, true);
    assert.equal(simultanea.versionId, a.versionId);
    assert.equal(simultanea.portada, original.portada);
    const actual = await leer(a);
    assert.equal(actual.version, nueva.versionId);
    assert.match(actual.html, /Jardín &amp; terraza/);
    assert.match(actual.html, /Nuevo &quot;patio&quot;/);
    assert.notEqual(actual.portada, original.portada);
    assert.equal((await request(original.portada)).status, 404);
    await post(api + '/disponibilidad', a.sesion, { accion: 'retirar', motivo: 'Retirada de ensayo' });
    assert.equal((await request(ruta(a))).status, 404);
    assert.equal((await request(actual.portada)).status, 404);
    assert.deepEqual(await leer(b), otra);
  }),
);

test('galería con dos fotos, una con solo miniatura', { skip: sinBase }, async () =>
  conPortal(async ({ pool, casas: [a], request }) => {
    const { rows: [foto] } = await pool.query('SELECT medio_id, variantes FROM fotos_procesadas WHERE version_id=$1', [a.versionId]);
    await pool.query("UPDATE fotos_procesadas SET variantes=variantes-'portada' WHERE medio_id=$1", [foto.medio_id]);
    const { rows: [segunda] } = await pool.query(`
      INSERT INTO medios(casa_id,cuenta_id,version_id,tipo,nombre,bytes,clave,carga_id,estado,creado_en,actualizado_en)
      SELECT casa_id,cuenta_id,version_id,tipo,nombre,bytes,clave||'-2',carga_id,estado,creado_en,actualizado_en
      FROM medios WHERE id=$1 RETURNING id`, [foto.medio_id]);
    await pool.query('INSERT INTO fotos_procesadas VALUES ($1,$2,$3,$4)', [segunda.id,a.versionId,'e'.repeat(64),foto.variantes]);
    await pool.query('INSERT INTO galeria_fotos VALUES ($1,$2,1,false)', [a.versionId,segunda.id]);
    const { alias } = await (await request('/api/casas/' + a.casaId)).json();
    const html = await (await request('/casas/' + alias)).text();
    const fotos = [...html.matchAll(/<img[^>]*src="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(fotos.map(url => url.split('/').at(-1)), [foto.medio_id,segunda.id]);
    for (const url of fotos) assert.equal((await request(url)).status, 200);
  }));

test('el enlace de una casa importada muestra los datos disponibles y sigue sujeto a retirada', { skip: sinBase }, async () =>
  conPortal(async ({ pool, request, casas: [a], nombre, settings, post }) => {
    const { rows: [legado] } = await pool.query(
      "INSERT INTO casas(cuenta_id,titulo) VALUES ($1,'Casa importada') RETURNING id", [a.cuentaId]);
    await importarPiloto(pool, { esquema: nombre, casaId: legado.id, responsableId: a.responsableId,
      respaldo: join(settings.dir, 'casa.sqlite') });
    const api = '/api/casas/' + legado.id;
    const { alias } = await (await request(api)).json();
    const ruta = '/casas/' + alias;
    for (let i = 0; i < 2; i++) {
      const respuesta = await request(ruta);
      assert.equal(respuesta.status, 200);
      const html = await respuesta.text();
      assert.match(html, /<h1>Casa importada<\/h1>/);
      assert.match(html, /id="lead"/);
      assert.doesNotMatch(html, /Agendar visita/);
      assert.doesNotMatch(html, /<img|class="precio"/);
    }
    assert.ok(!(await (await request('/api/casas')).json()).casas.some(c => c.casaId === legado.id));
    await post(api + '/disponibilidad', a.sesion, { accion: 'retirar', motivo: 'Retirada de ensayo' });
    assert.equal((await request(ruta)).status, 404);
  }));
