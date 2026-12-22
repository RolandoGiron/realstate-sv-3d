import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { consentVersion } from '../app/config.mjs';
import { sinBase, conEntorno, crearCuenta, abrirSesion, insertarResponsable, publicar, editarBorrador } from './ayuda/borradores.mjs';

test('editar crea un sucesor privado y las bajas conservan el historial y rechazan nuevos contactos', {
  skip: sinBase ? 'Falta PostgreSQL de ensayo' : false
}, async t => conEntorno(async entorno => {
  const correo = 'bajas@example.test';
  const cuenta = await crearCuenta(entorno, correo);
  const responsable = await insertarResponsable(entorno, cuenta.id);
  await crearCuenta(entorno, 'ajena@example.test');
  const sesion = await abrirSesion(entorno, correo);
  const ajena = await abrirSesion(entorno, 'ajena@example.test');
  const alta = await publicar(entorno, sesion, {
    titulo: 'Casa visible ficticia', descripcion: 'Descripción original', operacion: 'venta', importe: '100000.50'
  });
  assert.equal(alta.status, 201);
  const original = await alta.json();
  const ruta = '/api/casas/' + original.casaId;
  await entorno.pool.query("UPDATE versiones_anuncio SET estado = 'aprobada' WHERE id = $1", [original.versionId]);
  await entorno.pool.query('UPDATE anuncios SET disponible = true, version_aprobada_id = $2 WHERE casa_id = $1',
    [original.casaId, original.versionId]);
  const post = (sufijo, datos, s = sesion) => entorno.json(ruta + sufijo, 'POST', datos, {
    headers: { cookie: s.cookie, 'x-csrf-token': s.csrf }
  });
  const previa = await entorno.request(ruta);
  assert.equal((await previa.json()).titulo, 'Casa visible ficticia');
  assert.equal((await post('/borrador', {}, ajena)).status, 404);
  const sucesores = await Promise.all([post('/borrador', {}), post('/borrador', {})]);
  assert.deepEqual(sucesores.map(r => r.status).sort(), [200, 201]);
  const [a, b] = await Promise.all(sucesores.map(r => r.json()));
  assert.equal(a.versionId, b.versionId);
  assert.notEqual(a.versionId, original.versionId);
  const editada = await editarBorrador(entorno, sesion, original.casaId, {
    versionId: a.versionId, revision: a.revision, titulo: 'Texto nuevo en privado'
  });
  assert.equal(editada.status, 200);
  assert.equal((await (await entorno.request(ruta)).json()).titulo, 'Casa visible ficticia');

  const contacto = { solicitud: randomUUID(), tipo: 'contacto', nombre: 'Visitante ficticio',
    correo: 'visitante@example.test', movil: '+50370000000', aviso: consentVersion, autorizo: true };
  const enviada = await post('/solicitudes', contacto);
  assert.equal(enviada.status, 201);
  const { referencia } = await enviada.json();
  const repetida = await post('/solicitudes', contacto);
  assert.equal(repetida.status, 200);
  assert.equal((await repetida.json()).referencia, referencia);
  const { rows: [{ id: consultaVisita }] } = await entorno.pool.query(
    "INSERT INTO consultas (solicitud,casa_id,version_id,responsable_id,huella,tipo,nombre,correo,movil,consentimiento,aviso) VALUES ($1,$2,$3,$4,$5,'visita','Visita ficticia','visita@example.test','+50370000001','Ficticio',$6) RETURNING id",
    [randomUUID(), original.casaId, original.versionId, responsable, '0'.repeat(64), consentVersion]
  );
  await entorno.pool.query(
    "INSERT INTO citas (consulta_id,casa_id,responsable_id,inicio,fin) VALUES ($1,$2,$3,'2027-01-10T15:00:00Z','2027-01-10T15:30:00Z')",
    [consultaVisita, original.casaId, responsable]
  );

  const baja = accion => ({ accion, motivo: 'Motivo ficticio registrado.' });
  assert.equal((await post('/disponibilidad', baja('alquilar'))).status, 422);
  assert.equal((await post('/disponibilidad', baja('pausar'), ajena)).status, 404);
  assert.equal((await post('/disponibilidad', baja('pausar'))).status, 200);
  assert.equal((await entorno.request(ruta)).status, 404);
  assert.equal((await post('/solicitudes', { ...contacto, solicitud: randomUUID() })).status, 404);
  assert.equal((await post('/disponibilidad', baja('vender'))).status, 200);
  assert.equal((await (await post('/disponibilidad', baja('vender'))).json()).repetida, true);
  assert.equal((await post('/disponibilidad', baja('retirar'))).status, 409);
  const historial = await entorno.request(ruta + '/actividad', { headers: { cookie: sesion.cookie } });
  assert.equal(historial.status, 200);
  assert.equal(historial.headers.get('cache-control'), 'no-store');
  const { actividad } = await historial.json();
  assert.equal(actividad.length, 2);
  assert.equal(actividad.find(fila => fila.tipo === 'visita').estado, 'reservada');
  assert.equal((await entorno.request(ruta + '/actividad', { headers: { cookie: ajena.cookie } })).status, 404);
  const { rows: [conteo] } = await entorno.pool.query('SELECT count(*)::int AS total FROM cambios_disponibilidad');
  assert.equal(conteo.total, 2);
  t.diagnostic('Visibilidad 200 → 404. Antes y después: 2 consultas, 1 cita reservada. Dos bajas distintas y una repetición sin duplicados.');
}));
