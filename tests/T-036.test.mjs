import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { consentVersion } from '../app/config.mjs';
import { sinBase } from './ayuda/borradores.mjs';
import { conPortal } from './ayuda/portal.mjs';

test('bandeja privada, estados, liberación de visita y aviso único', { skip: sinBase }, async t =>
  conPortal(async ({ casas: [a,b,c], request,json,post,pool }) => {
    const api = casa => '/api/casas/' + casa.casaId;
    const bandeja = casa => api(casa)+'/solicitudes';
    const headers = casa => ({cookie:casa.sesion.cookie,'x-csrf-token':casa.sesion.csrf});
    const entrada = (casa, datos) => ({ solicitud:randomUUID(), tipo:'contacto', nombre:'Visitante de ensayo',
      correo:'visita@example.test',movil:'+50370000000',aviso:consentVersion,autorizo:true,versionId:casa.versionId,duracion:45,...datos });
    const enviar = async (casa, datos) => {
      const respuesta = await json(bandeja(casa), 'POST', entrada(casa, datos));
      assert.equal(respuesta.status,201);
      return respuesta.json();
    };
    const get = (casa, visitante = casa, sufijo = '') => request(bandeja(casa)+sufijo,{headers:headers(visitante)});
    const editar = (casa, referencia, estado, usuario=casa) => json(bandeja(casa)+'/'+referencia,'PATCH',{estado},{headers:headers(usuario)});
    const reserva = async () => (await (await request(api(a)+'/horarios')).json()).horarios[0];
    const turno = await reserva();
    const contacto = await enviar(a,{});
    const visita = await enviar(a,{tipo:'visita',horario:turno.id});
    const ajena = await enviar(c,{});
    assert.equal((await request(bandeja(a))).status,401);
    assert.equal((await get(a,c)).status,404);
    assert.equal((await editar(a,contacto.referencia,'contactada',c)).status,404);
    assert.equal((await editar(a,ajena.referencia,'contactada')).status,404);
    assert.equal((await editar(b,contacto.referencia,'contactada')).status,404);
    assert.equal((await editar(a,contacto.referencia,'asistida')).status,422);
    assert.equal((await editar(a,contacto.referencia,'contactada')).status,200);
    const filtrada = await get(a,a,'?estado=contactada');
    assert.equal(filtrada.headers.get('cache-control'),'no-store');
    assert.deepEqual((await filtrada.json()).solicitudes.map(f=>f.referencia),[contacto.referencia]);
    const panel = await request('/mis-propiedades?casa='+a.casaId+'&estado=contactada',{headers:headers(a)});
    assert.match(await panel.text(),/Visitante de ensayo/);
    assert.equal((await editar(a,visita.referencia,'asistida')).status,409);
    assert.equal((await editar(a,visita.referencia,'cancelada')).status,200);
    assert.equal((await editar(a,visita.referencia,'asistida')).status,409);
    assert.equal((await reserva()).id,turno.id);
    const pasada = await enviar(a,{tipo:'visita',horario:turno.id});
    await pool.query("UPDATE citas SET inicio='2026-12-20T15:00Z',fin='2026-12-20T15:45Z' WHERE consulta_id=$1",
      [pasada.referencia]);
    assert.equal((await editar(a,pasada.referencia,'asistida')).status,200);
    assert.deepEqual((await (await get(a,a,'?estado=asistida')).json()).solicitudes.map(f=>f.referencia), [pasada.referencia]);
    await enviar(a,{tipo:'visita',horario:turno.id});
    for(let i=0;i<2;i++) await post(api(a)+'/disponibilidad',a.sesion,{accion:'retirar',motivo:'Retirada de ensayo.'});
    const guardadas = await (await get(a)).json();
    assert.equal(guardadas.solicitudes.length,4);
    assert.equal(guardadas.avisos.length,1);
    assert.equal(guardadas.avisos[0].pendientes,1);
    assert.equal((await request(api(a)+'/horarios')).status,404);
    await pool.query("UPDATE cuentas SET permisos=array_remove(permisos,'gestionar-citas') WHERE id=$1",[a.cuentaId]);
    assert.deepEqual((await (await get(a)).json()).solicitudes.map(f=>f.tipo), ['contacto']);
    assert.equal((await editar(a,visita.referencia,'cancelada')).status,403);
    const actividad = await request(api(a)+'/actividad',{headers:headers(a)});
    assert.deepEqual((await actividad.json()).actividad.map(f=>f.tipo), ['contacto']);
    t.diagnostic('Acceso anónimo 401, en casa ajena o referencia cruzada 404, permiso insuficiente 403. Contactada filtró 1 fila, cancelación liberó el turno, dos retiros dejaron 1 aviso con 1 cita y 4 solicitudes de historial.');
  }));
