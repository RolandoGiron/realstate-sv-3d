import test from 'node:test';
import assert from 'node:assert/strict';
import { limpiarMedios, metricasMedios, reservarMedio } from '../app/consumo-medios.mjs';
import { sinBase, conEntorno, crearCuenta, abrirSesion, insertarResponsable, publicar } from './ayuda/borradores.mjs';

test('concurrencia, cancelación repetida y limpieza preservan referencias y recuperan cuota', {
  skip: sinBase ? 'Falta PostgreSQL de ensayo' : false
}, async t => {
  const eliminados = [];
  let consecutivo = 0;
  const almacen = {
    iniciarCargaPorPartes: async () => ({ clave:'ficticia-' + ++consecutivo, uploadId:'ensayo' }),
    firmarParte: async () => ({ url:'https://r2.example.test/parte', expiraEn:'2026-12-21T12:05:00Z' }),
    abortarCargaPorPartes: async () => {},
    eliminar: async ({ clave }) => eliminados.push(clave)
  };
  await conEntorno(async entorno => {
    const ambos = [];
    for (const prefijo of ['consumo-a','consumo-b']) {
      const correo = prefijo + '@example.test';
      const cuenta = await crearCuenta(entorno, correo);
      await insertarResponsable(entorno, cuenta.id);
      const sesion = await abrirSesion(entorno, correo);
      const alta = await publicar(entorno, sesion, {
        titulo: 'Propiedad de ejemplo', descripcion: 'Ensayo de límites', operacion:'venta', importe:'120000.50'
      });
      assert.equal(alta.status, 201);
      ambos.push({ cuenta: cuenta.id, sesion, ...await alta.json() });
    }
    const db = entorno.pool;
    const ahora = new Date('2026-12-23T12:00:00Z');
    const antigua = new Date('2026-12-20T12:00:00Z');
    const limites = { cuentaBytes: 100, totalBytes: 100, simultaneas: 3 };
    const reservas = await Promise.allSettled(ambos.map((c, i) => db.transaction(async q => {
      await reservarMedio(q, c.cuenta, 70, limites);
      await q("INSERT INTO medios (casa_id,cuenta_id,version_id,tipo,nombre,bytes,clave,carga_id,reserva_bytes,creado_en,actualizado_en) VALUES ($1,$2,$3,'foto','reserva.jpg',70,$4,'ensayo',70,$5,$5)",
        [c.casaId,c.cuenta,c.versionId,'caducada-'+i,antigua]);
    })));
    assert.equal(reservas.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(reservas.find(r => r.status === 'rejected').reason.status, 422);

    const c = ambos[0];
    const headers = { cookie: c.sesion.cookie, 'x-csrf-token': c.sesion.csrf };
    const alta = await entorno.json('/api/medios','POST', {
      casaId:c.casaId, versionId:c.versionId, tipo:'foto', nombre:'foto.jpg', bytes:100
    }, { headers });
    assert.equal(alta.status, 201);
    const { medioId } = await alta.json();
    const baja = () => entorno.request('/api/medios/' + medioId,
      { method:'DELETE', headers:{ ...headers, origin:entorno.settings.origin } });
    assert.equal((await baja()).status, 200);
    assert.equal((await baja()).status, 200);
    assert.equal(eliminados.filter(c => c === 'ficticia-1').length, 1);
    const { rows: [reconciliada] } = await db.query('SELECT reserva_bytes, limpiado_en FROM medios WHERE id=$1',[medioId]);
    assert.equal(Number(reconciliada.reserva_bytes), 0);
    assert.ok(reconciliada.limpiado_en);

    const seed = async (clave, estado, tipo, bytes) => {
      const { rows: [{ id }] } = await db.query(
        'INSERT INTO medios (casa_id,cuenta_id,version_id,tipo,nombre,bytes,clave,carga_id,estado,bytes_guardados,creado_en,actualizado_en) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$6,$9,$9) RETURNING id',
        [c.casaId,c.cuenta,c.versionId,tipo,clave,bytes,clave,estado,antigua]
      );
      return id;
    };
    await seed('retirada-sin-referencias','cancelado','foto',80);
    const compartida = await seed('foto-compartida','cancelado','foto',120);
    const { rows: [{ id: aprobada }] } = await db.query(
      "INSERT INTO versiones_anuncio (casa_id,cuenta_id,numero,titulo,estado) VALUES ($1,$2,2,'Versión anterior','aprobada') RETURNING id",
      [c.casaId,c.cuenta]
    );
    await db.query('INSERT INTO fotos_procesadas VALUES ($1,$2,$3,$4::jsonb)', [
      compartida,c.versionId,'0'.repeat(64),JSON.stringify({ portada:{ clave:'portada-compartida' } })
    ]);
    await db.query('INSERT INTO galeria_fotos VALUES ($1,$2,0,true),($3,$2,0,true)', [c.versionId,compartida,aprobada]);
    const trabajando = await seed('video-con-trabajador','cancelado','video',200);
    await db.query(
      "INSERT INTO trabajos_medios (medio_id,version_id,operacion,estado,propietario,turno,vence_en) VALUES ($1,$2,'procesar-video','ejecutando','worker',gen_random_uuid(),$3)",
      [trabajando,c.versionId,ahora]
    );
    const antes = await metricasMedios(db);
    const previa = await limpiarMedios(db, almacen, { ahora });
    assert.deepEqual(previa, { candidatos:2, eliminados:0, bytesRecuperados:0, fallos:0 });
    const aplicada = await limpiarMedios(db, almacen, { ahora, aplicar:true });
    assert.deepEqual(aplicada, { candidatos:2, eliminados:2, bytesRecuperados:80, fallos:0 });
    assert.equal((await limpiarMedios(db, almacen, { ahora, aplicar:true })).eliminados, 0);
    assert.ok(!eliminados.includes('foto-compartida') && !eliminados.includes('portada-compartida'));
    assert.ok(!eliminados.includes('video-con-trabajador'));
    assert.equal((await db.query('SELECT count(*)::int AS total FROM galeria_fotos WHERE medio_id=$1', [compartida])).rows[0].total, 2);
    const despues = await metricasMedios(db);
    assert.equal(Number(antes.originales) - Number(despues.originales), 80);
    assert.equal(Number(antes.reservados) - Number(despues.reservados), 70);
    t.diagnostic('Reserva simultánea: una aceptada y una rechazada. Inventario 400→320 bytes originales y 70→0 reservados; 2 referencias y trabajo activo intactos; segunda limpieza 0.');
  }, { almacenamiento: almacen });
});
