import test from 'node:test';
import assert from 'node:assert/strict';
import { resolverAcceso } from '../app/premium.mjs';
import { sinBase } from './ayuda/borradores.mjs';
import { conPortal } from './ayuda/portal.mjs';
import { cabecerasSesion, insertarVideoPortal } from './ayuda/premium.mjs';

const inicio = '2026-12-23T13:00:00.000Z';
const vence = '2026-12-23T14:00:00.000Z';
const ampliado = '2026-12-23T15:00:00.000Z';

test('administración concede, renueva una vez, revoca y conserva el recorrido guiado', {
  skip: sinBase
}, async t => {
  let ahora = new Date(inicio);
  await conPortal(async ({ casas: [a,b], moderador, json, pool, request, post }) => {
    const plano = await insertarVideoPortal(pool, b, 'video');
    await pool.query(`UPDATE solicitudes_revision
      SET condiciones=jsonb_set(condiciones, '{videos}', $2)
      WHERE version_id=$1`, [b.versionId, JSON.stringify([{ id: plano, estado: 'listo' }])]);
    const ruta = casa => '/api/admin/casas/' + casa.casaId + '/premium';
    const enviar = (casa, datos, sesion = moderador, extras = {}) => json(ruta(casa), 'POST', datos, {
      headers: { ...(sesion && cabecerasSesion(sesion)), ...extras }
    });
    const alta = { accion: 'activar', referencia: 'ensayo-activar', motivo: 'Concesión ficticia.',
      versionId: a.versionId, inicio, venceEn: vence };
    assert.equal((await enviar(a, alta, null)).status, 401);
    assert.equal((await enviar(a, alta, a.sesion)).status, 403);
    assert.equal((await enviar(a, alta, moderador, { origin: 'https://ajeno.example.test' })).status, 403);
    assert.equal((await enviar(a, alta, moderador, { 'x-csrf-token': '' })).status, 403);
    assert.equal((await enviar(b, { ...alta, versionId: b.versionId })).status, 422);
    assert.equal((await enviar(a, { ...alta, versionId: b.versionId })).status, 409);

    const respuesta = await enviar(a, alta);
    assert.equal(respuesta.status, 200);
    const recibo = await respuesta.json();
    assert.equal(recibo.actorId, moderador.usuario.id ?? moderador.usuario.cuentaId);
    assert.equal(recibo.inicio, inicio);
    assert.equal(recibo.venceEn, vence);
    assert.equal(recibo.motivo, alta.motivo);
    assert.deepEqual(await (await enviar(a, alta)).json(), { ...recibo, repetida: true });
    assert.equal((await enviar(a, { ...alta, motivo: 'Otra operación.' })).status, 409);
    assert.equal((await enviar(b, { ...alta, versionId: b.versionId })).status, 409);

    const pendiente = await post('/api/casas/' + a.casaId + '/borrador', a.sesion, {});
    const renovar = { accion: 'renovar', referencia: 'ensayo-renovar', motivo: 'Ampliación ficticia.',
      versionId: a.versionId, venceEn: ampliado };
    assert.equal((await enviar(a, { ...renovar, versionId: pendiente.versionId })).status, 409);
    assert.equal((await enviar(a, { ...renovar, venceEn: vence })).status, 409);
    const resultados = await Promise.all([enviar(a, renovar), enviar(a, renovar)]);
    assert.deepEqual(resultados.map(resultado => resultado.status), [200, 200]);
    const renovaciones = await Promise.all(resultados.map(resultado => resultado.json()));
    assert.deepEqual(renovaciones.map(fila => fila.repetida).sort(), [false, true]);
    assert.equal(renovaciones[0].venceEn, ampliado);
    assert.equal((await resolverAcceso(a.casaId, new Date(vence), pool)).acceso.interactivo, true);
    const vencida = await resolverAcceso(a.casaId, new Date(ampliado), pool);
    assert.deepEqual(vencida.acceso, { gratuito: true, interactivo: false });
    assert.equal(vencida.versionId, a.versionId);

    ahora = new Date('2026-12-23T13:30:00.000Z');
    const revocar = { accion: 'revocar', referencia: 'ensayo-revocar', motivo: 'Revocación ficticia.' };
    const revocacion = await enviar(a, revocar);
    assert.equal(revocacion.status, 200);
    assert.equal((await revocacion.json()).revocadoEn, ahora.toISOString());
    assert.equal((await enviar(a, { ...renovar, referencia: 'tras-revocar' })).status, 409);
    assert.deepEqual((await resolverAcceso(a.casaId, ahora, pool)).acceso, { gratuito: true, interactivo: false });
    const guiado = await (await request('/api/casas/' + a.casaId + '/recorrido')).json();
    assert.ok(guiado.guiado.url);
    assert.equal(guiado.interactivo, null);

    const { rows } = await pool.query('SELECT accion, count(*)::int AS total FROM historial_premium GROUP BY accion ORDER BY accion');
    assert.deepEqual(rows, ['activar','renovar','revocar'].map(accion => ({ accion, total: 1 })));
    t.diagnostic('Alta 13:00–14:00 UTC y una renovación efectiva hasta 15:00 UTC. Al vencer o revocar solo queda el guiado. Anónimo 401, anunciante/CSRF/origen 403, plano 422 y conflicto de versión/referencia 409.');
  }, { reloj: () => ahora, prepararVideo: insertarVideoPortal });
});
