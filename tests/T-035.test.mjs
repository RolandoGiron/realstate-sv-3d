import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { openRecords, saveEntry, validateEntry } from '../app/registro.mjs';
import { importarPiloto } from '../tools/importar-piloto.mjs';
import { consentVersion } from '../app/config.mjs';
import { sinBase } from './ayuda/borradores.mjs';
import { conPortal } from './ayuda/portal.mjs';

export function solicitud(datos = {}) {
  return { solicitud: randomUUID(), tipo: 'visita', nombre: 'Visitante de ensayo',
    correo: 'visitante@example.test', movil: '+50370000000', aviso: consentVersion, autorizo: true,
    origen: {utm_source: 'prueba', utm_campaign: 'hito4'}, ...datos };
}

test('agenda UTC compite por responsable y conserva reintentos por casa', { skip: sinBase }, async t =>
  conPortal(async ({ casas: [a,b,c], request, json,pool }) => {
    const ruta = (casa, sufijo) => '/api/casas/' + casa.casaId + '/' + sufijo;
    const api = c => ruta(c, 'solicitudes');
    const horarios = async c => {
      const respuesta = await request(ruta(c, 'horarios'));
      assert.equal(respuesta.status,200);
      const agenda = await respuesta.json();
      assert.equal(agenda.zona,'America/El_Salvador');
      return agenda.horarios;
    };
    const [turno] = await horarios(a);
    assert.ok(turno.id.endsWith('T09:00'));
    assert.ok(turno.inicio.endsWith('T15:00:00.000Z'));
    assert.equal((Date.parse(turno.fin)-Date.parse(turno.inicio))/60000,45);
    const enviar = (casa,d) => json(api(casa),'POST',d, { ip: '203.0.113.' + ([a,b,c].indexOf(casa) + 20) });
    const primera = solicitud({horario:turno.id,versionId:a.versionId,duracion:45});
    const segunda = {...primera, versionId:b.versionId};
    assert.equal((await enviar(a,{...primera,autorizo:false})).status,422);
    assert.equal((await enviar(a,{...primera,versionId:undefined})).status,409);
    assert.equal((await enviar(a,{...primera,duracion:60})).status,409);
    assert.equal((await enviar(a,{...primera,versionId:randomUUID()})).status,409);
    const resultados = await Promise.all([enviar(a,primera),enviar(b,segunda)]);
    assert.deepEqual(resultados.map(r => r.status).sort(),[201,409]);
    const indice = resultados.findIndex(r=>r.status===201);
    const ganadora = [a,b][indice];
    const perdedora = [b,a][indice];
    const datosGanadora = [primera,segunda][indice];
    const datosPerdedora = [segunda,primera][indice];
    const recibo = await resultados[indice].json();
    assert.equal(recibo.estado,'reservada');
    assert.equal(recibo.duracion,45);
    assert.ok(!(await horarios(perdedora)).some(h=>h.id===turno.id));
    const repetida = await enviar(ganadora,datosGanadora);
    assert.equal(repetida.status,200);
    assert.deepEqual(await repetida.json(),{...recibo,repetida:true});
    assert.equal((await enviar(ganadora,{...datosGanadora,nombre:'Otro visitante'})).status,409);
    assert.equal((await enviar(ganadora,{...datosGanadora,versionId:randomUUID()})).status,409);
    assert.equal((await enviar(c,{...primera,versionId:c.versionId})).status,201);
    await pool.query("UPDATE citas SET estado='cancelada',cancelada_en=now() WHERE consulta_id=$1",[recibo.referencia]);
    assert.ok((await horarios(perdedora)).some(h=>h.id===turno.id));
    assert.equal((await enviar(perdedora,datosPerdedora)).status,201);
    const cancelada = { ...recibo, repetida: true, estado: 'cancelada' };
    assert.deepEqual(await (await enviar(ganadora,datosGanadora)).json(), cancelada);
    const pausa = await json(ruta(ganadora,'disponibilidad'),'POST',{accion:'pausar',motivo:'Pausa ficticia.'},
      { headers:{cookie:ganadora.sesion.cookie,'x-csrf-token':ganadora.sesion.csrf} });
    assert.equal(pausa.status,200);
    const trasPausa = await enviar(ganadora,datosGanadora);
    assert.equal(trasPausa.status,200);
    assert.deepEqual(await trasPausa.json(),cancelada);
    assert.equal((await enviar(ganadora,{...datosGanadora,solicitud:randomUUID()})).status,404);
    const {rows:[conteo]} = await pool.query(`SELECT count(*)::int n FROM consultas
      WHERE aviso=$1 AND fuente='prueba' AND campana='hito4'`,[consentVersion]);
    assert.equal(conteo.n,3);
    const {alias} = await (await request('/api/casas/' + perdedora.casaId)).json();
    const html = await (await request('/casas/' + alias)).text();
    assert.match(html,/id="lead"/);
    assert.doesNotMatch(html,/casa1@example.test/);
    await pool.query("UPDATE solicitudes_revision SET condiciones=condiciones || '{\"medioMuestra\":true}'::jsonb WHERE version_id=$1",[c.versionId]);
    assert.equal((await request(ruta(c,'horarios'))).status,404);
    assert.equal((await enviar(c,{...primera,versionId:c.versionId})).status,404);
    assert.equal((await enviar(c,{...primera,versionId:c.versionId,solicitud:randomUUID()})).status,404);
    t.diagnostic('Consentimiento 422, versión y duración distintas 409, mismo responsable 201/409, otro responsable 201. Cancelación libera 09:00 SV y el recibo sigue cancelado tras la pausa. Muestra 404, incluso al reintentar. Tres consultas con consentimiento y campaña.');
  }));

test('la reserva HTTP compara el intervalo entero y espera con un reloj vigente', { skip: sinBase, timeout: 20000 }, async () => {
  const alBloqueo = Promise.withResolvers();
  let reloj = new Date('2026-12-23T13:00:00Z');
  let detectar = false;
  await conPortal(async ({ casas: [a,b,c], request, json, pool }) => {
    const api = casa => '/api/casas/' + casa.casaId;
    const agenda = async casa => (await (await request(api(casa) + '/horarios')).json()).horarios;
    const pedir = (casa, horario) => json(api(casa) + '/solicitudes', 'POST',
      solicitud({ horario, versionId:casa.versionId, duracion:45 }));
    const [turno] = await agenda(a);
    assert.equal((await pedir(a, turno.id)).status, 201);
    const dia = turno.id.slice(0, 10);
    const cambiar = desde => pool.query(
      "UPDATE solicitudes_revision SET condiciones=jsonb_set(condiciones,'{horarios}',$2::jsonb) WHERE version_id=$1",
      [b.versionId, JSON.stringify([{ dia:1, desde, hasta:'11:00' }])]);
    await cambiar('09:30');
    assert.equal((await pedir(b, dia + 'T09:30')).status, 409);
    await cambiar('09:45');
    assert.equal((await pedir(b, dia + 'T09:45')).status, 201);

    reloj = new Date(Date.parse(turno.inicio) - 24 * 3600_000 - 1);
    const tomado = Promise.withResolvers();
    const continuar = Promise.withResolvers();
    const bloqueo = pool.transaction(async query => {
      await query('SELECT id FROM responsables WHERE id=$1 FOR NO KEY UPDATE', [c.responsableId]);
      tomado.resolve();
      await continuar.promise;
    });
    await tomado.promise;
    detectar = true;
    const visita = pedir(c, turno.id);
    await alBloqueo.promise;
    reloj = new Date(reloj.getTime() + 2);
    continuar.resolve();
    await bloqueo;
    assert.equal((await visita).status, 409);
  }, { reloj: () => reloj, antesDeConsultar: sql => {
    if (detectar && sql.includes('FROM responsables WHERE id = $1 FOR NO KEY UPDATE')) alBloqueo.resolve();
  } });
});

test('reserva y baja conservan el resultado según el orden de sus bloqueos', { skip: sinBase, timeout: 20000 }, async () => {
  let barrera = null;
  await conPortal(async ({ casas: [a,b], request, json }) => {
    const api = casa => '/api/casas/' + casa.casaId;
    const { horarios: [turno, siguiente] } = await (await request(api(a) + '/horarios')).json();
    const reservar = (casa, horario) => json(api(casa) + '/solicitudes', 'POST',
      solicitud({ horario, versionId:casa.versionId, duracion:45 }));
    const bajar = casa => json(api(casa) + '/disponibilidad', 'POST',
      { accion:'retirar', motivo:'Retirada por ensayo concurrente.' },
      { headers:{ cookie:casa.sesion.cookie, 'x-csrf-token':casa.sesion.csrf } });

    const ordenar = async (primera, segunda, paso, llegada) => {
      const bloqueada = Promise.withResolvers();
      const continuar = Promise.withResolvers();
      const segundaEnCurso = Promise.withResolvers();
      barrera = { paso, llegada, bloqueada, continuar, segundaEnCurso };
      const tarea1 = primera();
      await bloqueada.promise;
      const tarea2 = segunda();
      await segundaEnCurso.promise;
      continuar.resolve();
      return Promise.all([tarea1, tarea2]);
    };

    const [reserva, baja] = await ordenar(() => reservar(a,turno.id), () => bajar(a),
      'FROM responsables WHERE id = $1 FOR NO KEY UPDATE', 'FROM cuentas');
    assert.equal(reserva.status, 201);
    assert.equal(baja.status, 200);
    const [retirada, tarde] = await ordenar(() => bajar(b), () => reservar(b,siguiente.id),
      'UPDATE anuncios SET situacion', 'SELECT cu.id FROM cuentas');
    assert.equal(retirada.status, 200);
    assert.equal(tarde.status, 404);
  }, { antesDeConsultar: async sql => {
    if (!barrera) return;
    if (sql.includes(barrera.paso)) {
      barrera.bloqueada.resolve();
      await barrera.continuar.promise;
    } else if (sql.includes(barrera.llegada) && sql.includes('FOR ')) {
      barrera.segundaEnCurso.resolve();
    }
  } });
});

test('recupera el comprobante ya importado usando el formato del piloto', { skip: sinBase }, async () =>
  conPortal(async ({ casas: [a], pool, nombre, settings, json }) => {
    const legado = { ...settings, house: { ...settings.house, demostracion:false } };
    const datos = solicitud({ horario:'2026-12-26T09:00' });
    const sqlite = openRecords(legado);
    let recibo;
    try {
      recibo = saveEntry(sqlite, legado.house, validateEntry(datos), new Date('2026-12-23T13:00:00Z'));
    } finally {
      sqlite.close();
    }
    const { rows: [casa] } = await pool.query(
      "INSERT INTO casas(cuenta_id,titulo) VALUES ($1,'Visitas legadas') RETURNING id", [a.cuentaId]);
    await importarPiloto(pool, { esquema:nombre, casaId:casa.id, responsableId:a.responsableId,
      respaldo:join(settings.dir, 'casa.sqlite') });
    const ruta = '/api/casas/' + casa.id + '/solicitudes';
    const reintento = await json(ruta, 'POST', datos);
    assert.equal(reintento.status, 200);
    assert.deepEqual(await reintento.json(), { ...recibo, tipo:'visita', repetida:true });
    assert.equal((await json(ruta,'POST',{ ...datos, solicitud:randomUUID() })).status, 409);
  }));
