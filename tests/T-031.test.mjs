import { join } from 'node:path';
import { importarPiloto } from '../tools/importar-piloto.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { conPortal } from './ayuda/portal.mjs';
import { sinBase } from './ayuda/borradores.mjs';

test('catálogo HTML y API comparten selección, orden y portadas vigentes', { skip: sinBase }, async t =>
  conPortal(async ({ pool, request, casas, post, nombre, settings }) => {
    async function comparar(cantidad) {
      const html = await (await request('/')).text();
      const respuesta = await request('/api/casas');
      assert.equal(respuesta.status, 200);
      const resultado = await respuesta.json();
      assert.equal(resultado.casas.length, cantidad);
      const alias = [...html.matchAll(/href="\/casas\/([^"]+)"/g)].map(m => m[1]);
      assert.deepEqual(alias, resultado.casas.map(c => c.alias));
      assert.doesNotMatch(html + JSON.stringify(resultado), /@example|cuentaId|responsableId|privado\/|ensayo\//);
      t.diagnostic(`HTML y API: ${cantidad}`);
      return { html, lista: resultado.casas };
    }
    const [a, b, c] = casas;
    const { rows: [legado] } = await pool.query(
      "INSERT INTO casas(cuenta_id,titulo) VALUES ($1,'Casa importada') RETURNING id", [a.cuentaId]);
    await importarPiloto(pool, { esquema: nombre, casaId: legado.id, responsableId: a.responsableId,
      respaldo: join(settings.dir, 'casa.sqlite') });
    assert.equal((await request('/api/casas/' + legado.id)).status, 200);
    const { html, lista } = await comparar(3);
    assert.match(html, /750.00 USD al mes/);
    assert.match(html, /125,000.50 USD/);
    assert.match(html, /Santa Tecla/);
    for (const c of lista) {
      const portada = await request(c.portada);
      assert.equal(portada.status, 200);
      assert.equal(portada.headers.get('cache-control'), 'no-store');
    }
    await pool.query('UPDATE galeria_fotos SET portada=false WHERE version_id=$1', [a.versionId]);
    const sinMarca = (await comparar(3)).lista.find(f => f.casaId === a.casaId);
    assert.ok(sinMarca.portada);
    assert.equal((await request(sinMarca.portada)).status, 200);
    const borrador = await post('/api/casas/' + a.casaId + '/borrador', a.sesion, {});
    await pool.query("UPDATE versiones_anuncio SET titulo='Texto secreto' WHERE id=$1", [borrador.versionId]);
    assert.doesNotMatch((await comparar(3)).html, /Texto secreto/);
    await post('/api/casas/' + a.casaId + '/disponibilidad', a.sesion, { accion: 'vender', motivo: 'Venta de prueba' });
    await comparar(2);
    assert.equal((await request(lista.find(f => f.casaId === a.casaId).portada)).status, 404);
    await pool.query("UPDATE cuentas SET estado='suspendida', suspendida_en=now() WHERE id=$1", [c.cuentaId]);
    assert.equal((await comparar(1)).lista[0].casaId, b.casaId);
    await pool.query("UPDATE solicitudes_revision SET condiciones=condiciones || $2::jsonb WHERE version_id=$1",
      [b.versionId, { medioMuestra: '/media/muestra/portada.jpg' }]);
    assert.match((await comparar(0)).html, /no hay casas/);
    for (const ruta of ['/', '/api/casas']) assert.equal((await request(ruta + '?pagina=0')).status, 400);
    await pool.query('ALTER TABLE anuncios RENAME TO anuncios_fuera');
    const caida = await request('/');
    assert.equal(caida.status, 503);
    assert.match(await caida.text(), /Reintentar/);
  }));

test('el visitante que quiere publicar llega al ingreso y conserva protegida la ruta privada',
  { skip: sinBase }, async () => conPortal(async ({ request, casas }) => {
    assert.equal((await request('/publicar')).status, 401);
    const respuesta = await request('/publicar', { headers: { accept: 'text/html' } });
    assert.equal(respuesta.status, 303);
    const ingreso = await request(respuesta.headers.get('location'));
    assert.match(await ingreso.text(), /Crear cuenta gratis/);
    const autorizada = await request('/publicar', { headers: { accept: 'text/html', cookie: casas[0].sesion.cookie } });
    assert.equal(autorizada.status, 200);
  }));
