import test from 'node:test';
import assert from 'node:assert/strict';
import { sinBase, conEntorno, crearCuenta, abrirSesion, insertarResponsable, publicar, editarBorrador } from './ayuda/borradores.mjs';

test('solo la versión revisada se publica y quedan registradas corrección, aprobación y suspensión', {
  skip: sinBase ? 'Falta PostgreSQL de ensayo' : false
}, async t => conEntorno(async entorno => {
  const cuenta = await crearCuenta(entorno, 'dueno@example.test');
  const administrador = await crearCuenta(entorno, 'moderacion@example.test');
  const responsableId = await insertarResponsable(entorno, cuenta.id);
  await entorno.pool.query('UPDATE cuentas SET correo_verificado_en = now() WHERE id = $1', [cuenta.id]);
  await entorno.pool.query("UPDATE cuentas SET rol = 'administrador' WHERE id = $1", [administrador.id]);
  const sesion = await abrirSesion(entorno, 'dueno@example.test');
  const admin = await abrirSesion(entorno, 'moderacion@example.test');
  const cabeceras = s => ({ cookie: s.cookie, 'x-csrf-token': s.csrf });
  const post = (ruta, s, datos) => entorno.json(ruta, 'POST', datos, { headers: cabeceras(s) });
  const alta = await publicar(entorno, sesion, {
    titulo: 'Casa original', descripcion: 'Texto ficticio para moderar', departamento: 'La Libertad',
    municipio: 'La Libertad Centro', zona: 'Colonia ficticia', operacion: 'venta', importe: '150000.50'
  });
  assert.equal(alta.status, 201);
  const version = await alta.json();
  const recurso = '/api/casas/' + version.casaId;
  const enviar = v => post(recurso + '/enviar', sesion, {
    ...v, responsableId, contacto: 'dueno@example.test',
    horarios: [{ dia: 1, desde: '09:00', hasta: '10:00' }],
    autorizaciones: { anunciar: true, distribuirMedios: true, recibirContactos: true }
  });
  assert.equal((await enviar(version)).status, 201);
  assert.equal((await entorno.request(recurso)).status, 404);
  const rutaDecision = v => '/api/admin/revisiones/' + v.versionId + '/decision';
  const correccion = { revision: version.revision, decision: 'corregir', motivo: 'Aclarar la descripción.' };
  assert.equal((await post(rutaDecision(version), sesion, correccion)).status, 403);
  const cola = await entorno.request('/admin', { headers: cabeceras(admin) });
  assert.equal(cola.status, 200);
  assert.match(await cola.text(), /Casa original/);
  const detalle = await entorno.request('/admin/revisiones/' + version.versionId, { headers: cabeceras(admin) });
  assert.equal(detalle.status, 200);
  assert.match(await detalle.text(), /Colonia ficticia/);
  const corregida = await post(rutaDecision(version), admin, correccion);
  assert.equal(corregida.status, 200);
  const { borrador } = await corregida.json();
  assert.notEqual(borrador.versionId, version.versionId);
  const cambio = await editarBorrador(entorno, sesion, version.casaId, { ...borrador, titulo: 'Casa revisada' });
  assert.equal(cambio.status, 200);
  const v2 = await cambio.json();
  assert.equal((await enviar(v2)).status, 201);
  const aprobar = { revision: v2.revision, decision: 'aprobar', motivo: 'Información y permisos revisados.',
    comprobaciones: { responsable: true, derechos: true, privacidad: true, ubicacion: true, medios: true } };
  assert.equal((await post(rutaDecision(v2), admin, { ...aprobar, comprobaciones: {} })).status, 422);
  const decisiones = await Promise.all([
    post(rutaDecision(v2), admin, aprobar),
    post(rutaDecision(v2), admin, { ...correccion, revision: v2.revision })
  ]);
  assert.deepEqual(decisiones.map(r => r.status).sort(), [200, 409]);
  // La carrera no depende de qué petición llegue primero al bloqueo.
  let visible = v2;
  if (decisiones[0].status !== 200) {
    const { borrador: v3 } = await decisiones[1].json();
    assert.equal((await enviar(v3)).status, 201);
    assert.equal((await post(rutaDecision(v3), admin, { ...aprobar, revision: v3.revision })).status, 200);
    visible = v3;
  }
  const publica = await entorno.request(recurso);
  assert.equal(publica.status, 200);
  assert.equal((await publica.json()).versionId, visible.versionId);
  const texto = await (await entorno.request(recurso)).json();
  assert.equal(texto.titulo, 'Casa revisada');
  assert.equal(texto.zona, 'Colonia ficticia');
  const reporte = await entorno.json(recurso + '/reportes', 'POST', { motivo: 'Reporte ficticio de revisión.' });
  assert.equal(reporte.status, 201);
  const { reporteId } = await reporte.json();
  const atendido = await post('/api/admin/reportes/' + reporteId + '/atender', admin, {
    accion: 'suspender', motivo: 'Suspensión de cuenta ficticia.'
  });
  assert.equal(atendido.status, 200);
  assert.equal((await entorno.request('/mis-propiedades', { headers: cabeceras(sesion) })).status, 401);
  assert.equal((await entorno.request(recurso)).status, 404);
  const { rows: historial } = await entorno.pool.query('SELECT decision FROM decisiones_revision ORDER BY decidida_en, decision');
  assert.equal(historial.filter(f => f.decision === 'aprobar').length, 1);
  assert.ok(historial.some(f => f.decision === 'corregir'));
  const { rows: [{ total }] } = await entorno.pool.query('SELECT count(*)::int AS total FROM acciones_moderacion');
  assert.equal(total, 1);
  t.diagnostic('Historial ficticio: corrección motivada, aprobación de la versión sucesora y una suspensión registrada.');
}, { mediosMuestra: true }));
