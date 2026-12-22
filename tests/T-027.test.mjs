import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { cerrarVideo, encolarVideo, reclamarVideo, renovarVideo } from '../app/trabajos-medios.mjs';
import { sinBase, conEntorno, crearCuenta, abrirSesion, insertarResponsable, publicar } from './ayuda/borradores.mjs';

test('dos trabajadores reclaman una vez y un intento vencido no reemplaza el resultado', {
  skip: sinBase ? 'Falta PostgreSQL de ensayo' : false
}, async t => conEntorno(async entorno => {
  const cuenta = await crearCuenta(entorno, 'cola@example.test');
  await insertarResponsable(entorno, cuenta.id);
  const sesion = await abrirSesion(entorno, 'cola@example.test');
  const alta = await publicar(entorno, sesion, {
    titulo: 'Casa con video', descripcion: 'Ensayo de cola', operacion: 'venta', importe: '100000.50'
  });
  const { casaId, versionId } = await alta.json();
  const inicio = new Date('2026-12-21T12:00:00Z');
  const db = entorno.pool;
  const { rows: [medio] } = await db.query(
    "INSERT INTO medios (casa_id, cuenta_id, version_id, tipo, nombre, bytes, clave, carga_id, estado, creado_en, actualizado_en) VALUES ($1,$2,$3,'video','ensayo.mp4',100,'sintetico','carga-ficticia','cargado',$4,$4) RETURNING *",
    [casaId, cuenta.id, versionId, inicio]
  );
  const q = (sql, valores) => db.query(sql, valores);
  await Promise.all([encolarVideo(q, medio, inicio), encolarVideo(q, medio, inicio)]);
  const dos = await Promise.all([reclamarVideo(db, 'a', inicio, 3), reclamarVideo(db, 'b', inicio, 3)]);
  assert.equal(dos.filter(Boolean).length, 1);
  const primero = dos.find(Boolean);
  const antesSalud = performance.now();
  assert.equal((await entorno.request('/salud')).status, 200);
  const msSalud = performance.now() - antesSalud;
  const renovado = new Date(inicio.getTime() + 2000);
  assert.equal(await renovarVideo(db, primero, renovado, 3), true);
  assert.equal(await reclamarVideo(db, 'reinicio', new Date(inicio.getTime() + 4000)), null);
  const vencido = new Date(inicio.getTime() + 5500);
  const segundo = await reclamarVideo(db, 'reinicio', vencido, 20);
  assert.equal(segundo.id, primero.id);
  assert.notEqual(segundo.turno, primero.turno);
  assert.equal(segundo.intentos, 2);
  const diagnostico = { estado: 'validado', proyeccion: 'plana' };
  assert.equal(await cerrarVideo(db, primero, medio, { estado: 'listo', diagnostico, salidas: { vieja: true } }, vencido), false);
  assert.equal(await cerrarVideo(db, segundo, medio, { estado: 'listo', diagnostico, salidas: { vigente: true } }, vencido), true);
  const { rows: [trabajo] } = await db.query('SELECT estado, intentos, resultado FROM trabajos_medios');
  assert.deepEqual(trabajo, { estado: 'listo', intentos: 2,
    resultado: { estado: 'listo', diagnostico, salidas: { vigente: true } } });
  t.diagnostic('Dos consumidores, un trabajo, dos turnos, resultado tardío descartado. /salud HTTP 200 en ' + msSalud.toFixed(1) + ' ms.');
}));
