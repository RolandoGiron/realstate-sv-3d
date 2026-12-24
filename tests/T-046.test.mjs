import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as esperar } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { crearAlmacenamiento } from '../app/almacenamiento.mjs';
import { sinBase } from './ayuda/borradores.mjs';
import { conPortal } from './ayuda/portal.mjs';
import { insertarVideoPortal } from './ayuda/premium.mjs';
import { conVisor360, sinChromium } from './ayuda/visor360.mjs';

function rutas(casa) {
  const recorrido = '/api/casas/' + casa.casaId + '/recorrido';
  return { recorrido, firmar: id => recorrido + '/recursos/' + id, admin: '/api/admin/casas/' + casa.casaId + '/premium' };
}

function activacion(casa, inicio, vence) {
  return { accion: 'activar', versionId: casa.versionId, referencia: randomUUID(),
    inicio: inicio.toISOString(), venceEn: vence.toISOString(), motivo: 'Acceso temporal ficticio.' };
}

test('cada emisión revalida medio, casa, versión y vigencia y mantiene el guiado', { skip: sinBase }, async t => {
  let ahora = new Date('2026-12-23T13:00:00Z');
  const fin = new Date('2026-12-23T13:01:00Z');
  const emisiones = [];
  const resumenR2 = { endpoint:'https://almacen.example.test', buckets:{ derivados:'ensayo-derivados' } };
  await conPortal(async ({ casas: [a,b], moderador, pool, post, request, json }) => {
    const rutasA = rutas(a);
    const rutasB = rutas(b);
    const ajeno = await insertarVideoPortal(pool, b);
    const { rows: [video] } = await pool.query('SELECT id::text AS id FROM medios WHERE version_id=$1 AND tipo=\'video360\'', [a.versionId]);
    const sala = randomUUID();
    await pool.query('UPDATE versiones_anuncio SET ambientes=$2::jsonb WHERE id=$1',
      [a.versionId, JSON.stringify([{ id:sala, recursoId:video.id, nombre:'Sala', tiempoMs:0, rumbo:0, inclinacion:0,
        enlaces:[{ destinoId:randomUUID(), rumbo:0, inclinacion:0 }] }])]);
    const ver = async ruta => (await request(ruta)).json();
    const firmar = (id, versionId = a.versionId) => json(rutasA.firmar(id), 'POST', { versionId });
    assert.equal((await ver(rutasA.recorrido)).interactivo, null);
    assert.equal((await firmar(video.id)).status, 403);
    await post(rutasA.admin, moderador, activacion(a, ahora, fin));
    const catalogo = await ver('/api/casas');
    const ficha = casa => request('/casas/' + catalogo.casas.find(c => c.casaId === casa.casaId).alias);
    const fichaA = await ficha(a);
    const fichaB = await ficha(b);
    assert.equal(fichaA.status, 200);
    assert.equal(fichaB.status, 200);
    assert.ok(fichaA.headers.get('content-security-policy').split('; ').includes(
      "media-src 'self' https://almacen.example.test/ensayo-derivados/"));
    assert.ok(!fichaB.headers.get('content-security-policy').includes('media-src'));
    const manifesto = await request(rutasA.recorrido);
    assert.equal(manifesto.headers.get('cache-control'), 'no-store');
    const datos = await manifesto.json();
    assert.deepEqual(datos.interactivo.escenas,[{ recursoId:video.id, tipo:'video360' }]);
    assert.deepEqual(datos.interactivo.ambientes[0].enlaces, []);
    assert.ok(datos.guiado.url);
    assert.equal((await ver(rutasB.recorrido)).interactivo, null);
    assert.equal((await firmar(ajeno)).status, 404);
    assert.equal((await firmar(video.id, b.versionId)).status, 409);
    const externa = await json(rutasA.firmar(video.id), 'POST', { versionId:a.versionId }, {
      headers: { origin:'https://origin-ajeno.example.test' }
    });
    assert.equal(externa.status, 403);
    const respuesta = await firmar(video.id);
    assert.equal(respuesta.status, 200);
    assert.equal(respuesta.headers.get('cache-control'), 'no-store');
    const primera = await respuesta.json();
    assert.equal(primera.venceEnUTC, '2026-12-23T13:00:45.000Z');

    ahora = new Date('2026-12-23T13:00:40Z');
    const renovada = await (await firmar(video.id)).json();
    assert.ok(primera.url !== renovada.url);
    assert.equal(renovada.venceEnUTC, '2026-12-23T13:00:59.000Z');
    assert.deepEqual(emisiones.map(e => e.ttl), [45,19]);
    assert.ok(emisiones.every(e => e.clave.endsWith('/esferico.mp4')));
    await post(rutasA.admin, moderador, { accion:'revocar', referencia:randomUUID(), motivo:'Revocación ficticia.' });
    assert.equal((await firmar(video.id)).status, 403);
    assert.ok((await ver(rutasA.recorrido)).guiado.url);
    assert.equal((await ver(rutasA.recorrido)).interactivo, null);
    await post(rutasA.admin, moderador, activacion(a, ahora, fin));
    ahora = fin;
    assert.equal((await firmar(video.id)).status, 403);
    await pool.query("UPDATE cuentas SET estado='suspendida',suspendida_en=now() WHERE id=$1", [a.cuentaId]);
    assert.equal((await request(rutasA.recorrido)).status, 404);
    assert.equal((await firmar(video.id)).status, 404);
    t.diagnostic('Solo esférico firmado. Vigencia hasta 13:01 UTC: emisión a +45 s y renovación limitada a 19 s. Revocar o vencer devuelve 403, cuenta suspendida 404, y el modo guiado sigue disponible para la ficha visible.');
  }, { reloj: () => ahora, resumenR2, prepararVideo: insertarVideoPortal, leerMedio: (clave, ttl) => {
    emisiones.push({ clave, ttl });
    return { url:'https://almacen.example.test/ensayo/' + emisiones.length, expiraEn:new Date(ahora.getTime() + ttl * 1000).toISOString() };
  } });
});

test('R2 entrega el rango del derivado y rechaza la misma lectura tras caducar', {
  skip: sinBase || process.env.R2_ENSAYO !== '1', timeout: 35000
}, async t => {
  const almacen = crearAlmacenamiento(process.env);
  const tipo = 'derivados';
  const archivo = Buffer.alloc(2048, 42);
  const carga = await almacen.iniciarCargaPorPartes({ tipo, extension: 'mp4' });
  try {
    const permiso = await almacen.firmarParte({ ...carga, numeroParte: 1, bytes: archivo.length });
    const put = await fetch(permiso.url, { method: 'PUT', body: archivo, signal: AbortSignal.timeout(8000) });
    assert.equal(put.status, 200);
    await almacen.completarCargaPorPartes({ ...carga, partes: [{ numeroParte: 1, etag: put.headers.get('etag') }] });
    await conPortal(async ({ casas:[a], request, json, post, moderador }) => {
      const ruta = rutas(a);
      const ahora = new Date();
      await post(ruta.admin, moderador, activacion(a, ahora, new Date(ahora.getTime() + 7500)));
      const { interactivo } = await (await request(ruta.recorrido)).json();
      const respuesta = await json(ruta.firmar(interactivo.escenas[0].recursoId), 'POST', { versionId:a.versionId });
      assert.equal(respuesta.status, 200);
      const enlace = await respuesta.json();
      const lectura = () => fetch(enlace.url, { headers: { Range: 'bytes=0-127' }, signal: AbortSignal.timeout(8000) });
      const vigente = await lectura();
      assert.equal(vigente.status, 206);
      assert.deepEqual(Buffer.from(await vigente.arrayBuffer()), archivo.subarray(0,128));
      await esperar(Math.max(0, Date.parse(enlace.venceEnUTC) - Date.now() + 1200));
      const vencida = await lectura();
      assert.equal(vencida.status, 403);
      await vencida.text();
      t.diagnostic('Depósito R2 de ensayo: GET parcial 206 de 128 bytes y 403 con el mismo permiso caducado.');
    }, {
      prepararVideo: async (pool, casa) => {
        const id = await insertarVideoPortal(pool, casa);
        await pool.query(`UPDATE trabajos_medios
          SET resultado=jsonb_set(resultado,'{salidas,esferico,clave}',to_jsonb($2::text)) WHERE medio_id=$1`, [id, carga.clave]);
      },
      leerMedio: (clave, ttl) => almacen.crearLecturaTemporal({ tipo, clave, ttlSegundos:ttl }),
      reloj: () => new Date()
    });
  } finally {
    await almacen.abortarCargaPorPartes(carga).catch(() => {});
    await almacen.eliminar({ tipo, clave:carga.clave });
  }
});

test('el visor renueva el permiso y vuelve al modo guiado cuando ya no se autoriza', {
  skip: sinChromium, timeout: 20000
}, async () => {
  let intentos = 0;
  await conVisor360(async pagina => {
    const abrir = pagina.getByRole('button', { name:'Recorrer en 360°' });
    await abrir.click();
    await pagina.getByRole('button', { name:'Reproducir', exact:true }).click();
    await pagina.waitForFunction(() => document.querySelector('[data-panel-360] video').currentTime > 0.25);
    await pagina.getByText(/El permiso para el recorrido 360° cambió/).waitFor();
    assert.equal(intentos, 3);
    assert.equal(await abrir.isVisible(), true);
    assert.equal(await pagina.locator('[data-panel-360] video').getAttribute('src'), null);
    assert.deepEqual(await pagina.evaluate(() => pruebaGl.recursos), { Texture:0, Buffer:0, Program:0 });
  }, {}, undefined, () => {
    intentos++;
    return intentos <= 2 ? { venceEnUTC:new Date(Date.now() + 2000).toISOString() } : { estado:403 };
  });
});
