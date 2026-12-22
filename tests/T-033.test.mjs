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
    await post('/api/admin/revisiones/' + nueva.versionId + '/decision', moderador, {
      revision: nueva.revision,
      decision: 'aprobar',
      motivo: 'Revisión de ensayo.',
      comprobaciones: { responsable: true, derechos: true, privacidad: true, ubicacion: true, medios: true },
    });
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
