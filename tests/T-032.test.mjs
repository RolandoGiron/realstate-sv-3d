import test from 'node:test';
import assert from 'node:assert/strict';
import { sinBase } from './ayuda/borradores.mjs';
import { conPortal } from './ayuda/portal.mjs';

test('filtros combinados, precios exactos y búsqueda compartida', { skip: sinBase }, async t =>
  conPortal(async ({ casas, request }) => {
    const consulta = '?operacion=alquiler&departamento=La+Libertad&municipio=La+Libertad+Sur&precioMin=750&precioMax=750.00&habitaciones=3&banos=2&recorrido=fotos';
    const esperado = casas[1].casaId;
    for (const url of [consulta, new URL(consulta, 'https://example.test').search]) {
      const api = await (await request('/api/casas' + url)).json();
      assert.deepEqual(api.casas.map(c => c.casaId), [esperado]);
      const html = await (await request('/' + url)).text();
      assert.deepEqual([...html.matchAll(/href="\/casas\/([^"]+)"/g)].map(m => m[1]), [api.casas[0].alias]);
      assert.match(html, /value="alquiler" selected/);
      assert.match(html, /750.00 USD al mes/);
      assert.doesNotMatch(html, /name="pagina"/);
      t.diagnostic(`Esperado ${esperado}, obtenido ${api.casas[0].casaId}`);
    }
    for (const filtro of ['precioMax=749.99', 'precioMin=125000.51', 'habitaciones=4', 'banos=3', 'recorrido=video']) {
      assert.deepEqual((await (await request('/api/casas?' + filtro)).json()).casas, []);
      assert.match(await (await request('/?' + filtro)).text(), /no hay casas/);
    }
    for (const filtro of ['precioMin=2&precioMax=1', 'precioMin=-1', 'precioMax=1.111', 'precioMin=1e2',
      'municipio=La+Libertad+Sur&departamento=La+Paz', 'departamento=inexistente', 'banos=2.5',
      'habitaciones=100', 'pagina=1&pagina=1', 'operacion=otra', 'recorrido=360', 'banos=1&banos=2']) {
      for (const ruta of ['/', '/api/casas']) assert.equal((await request(ruta + '?' + filtro)).status, 400, filtro);
    }
  }));

test('paginación estable con fechas idénticas y filtros persistentes', { skip: sinBase }, async () =>
  conPortal(async ({ pool, casas, request }) => {
    const { cuentaId, responsableId } = casas[0];
    for (let i = 0; i < 11; i++) {
      const { rows: [casa] } = await pool.query("INSERT INTO casas(cuenta_id,titulo) VALUES ($1,'Casa extra') RETURNING id", [cuentaId]);
      const { rows: [v] } = await pool.query(`UPDATE versiones_anuncio SET estado='aprobada', aprobada_en=$2,
        responsable_id=$3, operacion='venta', unidad='total', importe_centavos=10000, departamento='La Libertad',
        municipio='La Libertad Sur', zona='Santa Tecla' WHERE casa_id=$1 RETURNING id`, [casa.id, '2026-12-21T12:00Z', responsableId]);
      await pool.query('UPDATE anuncios SET version_aprobada_id=$2, disponible=true WHERE casa_id=$1', [casa.id,v.id]);
      const { rows: [medio] } = await pool.query(`INSERT INTO medios(casa_id,cuenta_id,version_id,tipo,nombre,bytes,clave,carga_id,estado,creado_en,actualizado_en)
        VALUES ($1,$2,$3,'foto','ensayo.jpg',1000,$4,'ensayo','cargado',now(),now()) RETURNING id`, [casa.id,cuentaId,v.id,casa.id]);
      await pool.query('INSERT INTO fotos_procesadas VALUES ($1,$2,$3,$4)', [medio.id,v.id,'f'.repeat(64),{ miniatura: { clave: 'ensayo/' + medio.id } }]);
      await pool.query('INSERT INTO galeria_fotos VALUES ($1,$2,0,true)', [v.id,medio.id]);
    }
    const primera = '?operacion=venta&precioMin=0';
    const html = await (await request('/' + primera)).text();
    const segunda = html.match(/href="([^"]+)">Siguiente/)[1].replaceAll('&amp;', '&');
    assert.equal(segunda, primera + '&pagina=2');
    const resultados = [];
    for (const url of [primera, segunda]) {
      const { casas: lista } = await (await request('/api/casas' + url)).json();
      const pagina = await (await request('/' + url)).text();
      assert.deepEqual([...pagina.matchAll(/href="\/casas\/([^"]+)"/g)].map(m => m[1]), lista.map(c => c.alias));
      resultados.push(...lista.map(c => c.casaId));
    }
    assert.equal(new Set(resultados).size, 13);
    assert.deepEqual(resultados, [...resultados].sort().reverse());
  }));
