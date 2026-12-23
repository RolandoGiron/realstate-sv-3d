import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { sinBase } from './ayuda/borradores.mjs';
import { conPortal } from './ayuda/portal.mjs';
import { cabecerasSesion, insertarVideoPortal } from './ayuda/premium.mjs';

test('solicitar Premium por casa conserva el reintento, la decisión y el aislamiento', {
  skip: sinBase
}, async t => conPortal(async ({ casas: [a,b,c], moderador, request, json, post, pool, server }) => {
  const ruta = casa => '/api/casas/' + casa.casaId + '/solicitudes-premium';
  const admin = casa => '/api/admin/casas/' + casa.casaId;
  const leer = (casa, sesion = casa.sesion) => request(ruta(casa), { headers: cabecerasSesion(sesion) });
  const pedir = (casa, sesion = casa.sesion, versionId = casa.versionId) =>
    json(ruta(casa), 'POST', { versionId }, { headers: cabecerasSesion(sesion) });
  assert.equal((await request(ruta(a))).status, 401);
  assert.equal((await leer(a, c.sesion)).status, 404);
  assert.equal((await pedir(a, c.sesion)).status, 404);
  assert.equal((await pedir(b)).status, 422);
  assert.equal((await pedir(a, a.sesion, b.versionId)).status, 409);

  const respuestas = await Promise.all([pedir(a), pedir(a)]);
  assert.deepEqual(respuestas.map(r => r.status).sort(), [200, 201]);
  const [una, otra] = await Promise.all(respuestas.map(r => r.json()));
  assert.equal(una.referencia, otra.referencia);
  const recarga = await leer(a);
  assert.equal(recarga.headers.get('cache-control'), 'no-store');
  const solicitud = (await recarga.json()).solicitudes[0];
  assert.equal(solicitud.referencia, una.referencia);
  assert.equal(solicitud.estado, 'pendiente');
  const panelRuta = '/mis-propiedades?premiumCasa=' + a.casaId;
  const panel = await request(panelRuta, { headers: cabecerasSesion(a.sesion) });
  const html = await panel.text();
  assert.match(html, /Recorrido aprobado/);
  assert.match(html, /En revisión/);
  assert.ok(!html.includes(c.casaId));
  const adminHtml = await (await request('/admin', { headers: cabecerasSesion(moderador) })).text();
  assert.match(adminHtml, /Activar Premium/);

  if (process.env.T041_CAPTURA && process.env.T034_CHROME && process.env.T034_PLAYWRIGHT) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const { chromium } = await import(process.env.T034_PLAYWRIGHT);
    const navegador = await chromium.launch({ executablePath: process.env.T034_CHROME });
    try {
      const pagina = await navegador.newPage({ viewport: { width: 390, height: 800 } });
      const [nombre, valor] = a.sesion.cookie.split('=');
      await pagina.context().addCookies([{ name: nombre, value: valor, url: base }]);
      await pagina.goto(base + panelRuta);
      await pagina.waitForLoadState('networkidle');
      await pagina.locator('#premium').screenshot({ path: process.env.T041_CAPTURA });
    } finally {
      await navegador.close();
    }
  }

  const correccion = await post(admin(a) + '/solicitudes-premium/' + una.referencia + '/corregir', moderador,
    { motivo: 'Revisa la orientación del panorama.' });
  assert.equal(correccion.estado, 'corregir');
  const trasCorreccion = await request(panelRuta, { headers: cabecerasSesion(a.sesion) });
  assert.match(await trasCorreccion.text(), /Revisa la orientación del panorama/);
  const segunda = await pedir(a);
  assert.equal(segunda.status, 201);
  const { referencia } = await segunda.json();
  const activacion = {
    accion: 'activar', motivo: 'Recorrido aprobado.', referencia: 't041-aprobacion',
    versionId: a.versionId, inicio: '2026-12-23T13:00:00Z', venceEn: '2026-12-24T13:00:00Z'
  };
  const referenciaAjena = await json(admin(a) + '/premium', 'POST',
    { ...activacion, solicitudId: una.referencia }, { headers: cabecerasSesion(moderador) });
  assert.equal(referenciaAjena.status, 409);
  const autorizada = await post(admin(a) + '/premium', moderador, { ...activacion, solicitudId: referencia });
  assert.equal(autorizada.repetida, false);
  const aprobadas = (await (await leer(a)).json()).solicitudes;
  assert.ok(aprobadas.some(fila => fila.referencia === referencia && fila.estado === 'aprobada'));
  assert.equal((await pedir(a)).status, 409);
  await post('/api/casas/' + b.casaId + '/disponibilidad', b.sesion,
    { accion: 'retirar', motivo: 'Retirada de ensayo antes de solicitar.' });
  assert.equal((await pedir(b)).status, 404);
  const { rows } = await pool.query('SELECT estado,count(*)::int AS total FROM solicitudes_premium GROUP BY estado ORDER BY estado');
  assert.deepEqual(rows, [{ estado: 'aprobada', total: 1 }, { estado: 'corregir', total: 1 }]);
  t.diagnostic('Doble envío: 201 y 200 con una referencia. Motivo visible al corregir. T-040 aprueba la nueva petición. Visita anónima 401, cuenta ajena 404, incompatibilidad 422 y baja 404.');
}, {
  prepararVideo: insertarVideoPortal,
  leerMedio: clave => {
    assert.ok(clave.endsWith('/portada.jpg'));
    return { url: 'data:image/jpeg;base64,' + readFileSync('media/muestra/portada.jpg').toString('base64') };
  }
}));
