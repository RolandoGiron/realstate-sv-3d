import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { sinBase, conEntorno, crearCuenta, abrirSesion, insertarResponsable, publicar } from './ayuda/borradores.mjs';

for (const mediosMuestra of [true, false]) {
  test(mediosMuestra ? 'la vista previa es privada y dos envíos crean una sola solicitud' : 'rechaza medios de muestra fuera de ensayo', {
    skip: sinBase ? 'Falta PostgreSQL de ensayo' : false
  }, async () => conEntorno(async entorno => {
    const correo = 'revision@example.test';
    const cuenta = await crearCuenta(entorno, correo);
    const responsableId = await insertarResponsable(entorno, cuenta.id);
    await crearCuenta(entorno, 'otra@example.test');
    await entorno.pool.query('UPDATE cuentas SET correo_verificado_en = now() WHERE id = $1', [cuenta.id]);
    const sesion = await abrirSesion(entorno, correo);
    const otra = await abrirSesion(entorno, 'otra@example.test');
    const alta = await publicar(entorno, sesion, {
      titulo: 'Casa de ensayo', descripcion: 'Casa de muestra con patio', operacion: 'venta',
      importe: '100000.50', departamento: 'La Libertad', municipio: 'La Libertad Centro',
      zona: 'Sector del parque', parqueos: '0'
    });
    assert.equal(alta.status, 201);
    const creada = await alta.json();
    const previa = '/mis-propiedades/' + creada.casaId + '/previsualizar';
    const ruta = '/api/casas/' + creada.casaId + '/enviar';
    assert.equal((await entorno.request(previa, { headers: { cookie: otra.cookie } })).status, 404);
    const html = await entorno.request(previa, { headers: { cookie: sesion.cookie } });
    assert.equal(html.status, 200);
    assert.equal(html.headers.get('cache-control'), 'no-store');
    assert.equal(html.headers.get('x-robots-tag'), 'noindex');
    const contenido = await html.text();
    assert.match(contenido, /Casa de ensayo/);
    assert.equal(contenido.includes('Medio ficticio de ensayo'), mediosMuestra);
    if (mediosMuestra && process.env.T020_CAPTURA) {
      writeFileSync(process.env.T020_CAPTURA, contenido.replace(/data-csrf="[^"]*"/g, 'data-csrf=""'));
    }
    const solicitud = {
      versionId: creada.versionId, revision: creada.revision, responsableId,
      contacto: correo, horarios: [{ dia: 1, desde: '09:00', hasta: '10:00' }],
      autorizaciones: { anunciar: true, distribuirMedios: true, recibirContactos: true }
    };
    const enviar = cambios => entorno.json(ruta, 'POST', { ...solicitud, ...cambios }, {
      headers: { cookie: sesion.cookie, 'x-csrf-token': sesion.csrf }
    });
    if (!mediosMuestra) {
      assert.equal((await enviar({})).status, 422);
      return;
    }
    assert.equal((await enviar({ revision: creada.revision + 1 })).status, 409);
    assert.equal((await enviar({ autorizaciones: {} })).status, 422);
    assert.equal((await enviar({ horarios: [
      ...solicitud.horarios, { dia: 1, desde: '09:15', hasta: '10:15' }
    ] })).status, 422);
    const resultados = await Promise.all([enviar({}), enviar({})]);
    assert.deepEqual(resultados.map(r => r.status).sort(), [200, 201], JSON.stringify(await Promise.all(resultados.map(r => r.clone().json()))));
    const [a, b] = await Promise.all(resultados.map(r => r.json()));
    assert.equal(a.solicitudId, b.solicitudId);
    const { rows: [fila] } = await entorno.pool.query(
      'SELECT count(*)::int AS total FROM solicitudes_revision WHERE version_id = $1', [creada.versionId]
    );
    assert.equal(fila.total, 1);
    const edicion = await entorno.json('/api/casas/' + creada.casaId, 'PATCH',
      { versionId: creada.versionId, revision: creada.revision, titulo: 'Cambio' },
      { headers: { cookie: sesion.cookie, 'x-csrf-token': sesion.csrf } }
    );
    assert.equal(edicion.status, 409);
  }, { mediosMuestra }));
}
