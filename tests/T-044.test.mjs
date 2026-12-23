import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { sinBase } from './ayuda/borradores.mjs';
import { conPortal } from './ayuda/portal.mjs';
import { cabecerasSesion, insertarVideoPortal } from './ayuda/premium.mjs';

test('el editor guarda ambientes del borrador y conserva aislada la publicación', {
  skip: sinBase
}, async t => conPortal(async ({ casas: [a,b,c], pool, request, json, post }) => {
  const api = '/api/casas/' + a.casaId;
  const nuevo = await post(api + '/borrador', a.sesion, {});
  const video = await insertarVideoPortal(pool, { ...a, versionId: nuevo.versionId });
  const ajeno = await insertarVideoPortal(pool, b);
  const ruta = api + '/versiones/' + nuevo.versionId + '/ambientes';
  const sala = randomUUID();
  const dormitorio = randomUUID();
  const ambientes = [
    { id: sala, recursoId: video, nombre: 'Sala', tiempoMs: 0, rumbo: 30, inclinacion: -5,
      enlaces: [{ destinoId: dormitorio, rumbo: 49, inclinacion: 4 }] },
    { id: dormitorio, recursoId: video, nombre: 'Dormitorio', tiempoMs: 5999, rumbo: -45, inclinacion: 10,
      enlaces: [{ destinoId: sala, rumbo: -32, inclinacion: 3 }] }
  ];
  const guardar = (datos, sesion = a.sesion, destino = ruta) =>
    json(destino, 'PUT', datos, { headers: cabecerasSesion(sesion) });
  const datos = { revision: nuevo.revision, ambientes };
  const cambiarPrimero = cambio => ({ ...datos, ambientes: [{ ...ambientes[0], ...cambio }, ambientes[1]] });
  assert.equal((await request(ruta)).status, 401);
  assert.equal((await guardar(datos, c.sesion)).status, 404);
  assert.equal((await guardar(datos, a.sesion, api + '/versiones/' + a.versionId + '/ambientes')).status, 409);
  assert.equal((await guardar(cambiarPrimero({ tiempoMs: -1 }))).status, 422);
  assert.equal((await guardar(cambiarPrimero({ tiempoMs: 6000 }))).status, 422);
  assert.equal((await guardar(cambiarPrimero({ recursoId: ajeno }))).status, 422);
  assert.equal((await guardar(cambiarPrimero({ enlaces: [{ destinoId: randomUUID() }] }))).status, 422);
  const ediciones = await Promise.all([guardar(datos), guardar(datos)]);
  assert.deepEqual(ediciones.map(respuesta => respuesta.status).sort(), [200, 409]);
  const resultado = await ediciones.find(respuesta => respuesta.status === 200).json();
  assert.deepEqual(resultado, { revision: nuevo.revision + 1, ambientes });
  const privado = await (await request(ruta, { headers: cabecerasSesion(a.sesion) })).json();
  assert.deepEqual(privado.ambientes, ambientes);
  assert.equal(privado.escenas[0].duracionMs, 6000);
  const previa = await request('/mis-propiedades/' + a.casaId + '/previsualizar', { headers: cabecerasSesion(a.sesion) });
  const html = await previa.text();
  assert.match(html, /Sala · 0 s · rumbo 30° · inclinación -5°/);
  assert.match(html, /Dormitorio · 5\.999 s · rumbo -45°/);
  const publica = await (await request(api + '/recorrido')).json();
  assert.equal(publica.versionId, a.versionId);
  assert.equal(publica.interactivo, null);
  assert.equal((await request(privado.escenas[0].url, { headers: cabecerasSesion(c.sesion) })).status, 404);
  const segmento = await request(privado.escenas[0].url, { headers: cabecerasSesion(a.sesion) });
  assert.equal(segmento.status, 200);
  assert.equal(segmento.headers.get('content-type'), 'video/mp4');
  t.diagnostic('Sala 0 ms y Dormitorio 5999 ms con poses y puntos recíprocos. La vista privada reabierta muestra ambos y la versión publicada conserva su manifiesto. Tiempo negativo, límite final, recurso y destino ajenos 422; 200 y 409 para dos ediciones concurrentes.');
}, {
  prepararVideo: insertarVideoPortal,
  leerMedio: () => ({ url:'data:video/mp4;base64,AAAA' })
}));
