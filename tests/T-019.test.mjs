import test from 'node:test';
import assert from 'node:assert/strict';
import { sinBase, conEntorno, crearCuenta, abrirSesion, insertarResponsable } from './ayuda/borradores.mjs';

test('el inventario pagina cuatro casas propias, protege la edición y excluye casas ajenas', {
  skip: sinBase ? 'Falta PostgreSQL de ensayo' : false
}, async () => conEntorno(async entorno => {
  const cuentaA = await crearCuenta(entorno, 'inventario-a@example.test');
  const cuentaB = await crearCuenta(entorno, 'inventario-b@example.test');
  await insertarResponsable(entorno, cuentaA.id);
  await insertarResponsable(entorno, cuentaB.id);
  const sesionA = await abrirSesion(entorno, 'inventario-a@example.test');
  const sesionB = await abrirSesion(entorno, 'inventario-b@example.test');
  const panel = (sesion, ruta = '/mis-propiedades') => entorno.request(ruta, {
    headers: { cookie: sesion.cookie }
  });
  assert.match(await (await panel(sesionA)).text(), /Todavía no tienes propiedades/);
  const casas = [];
  for (const [cuenta, prefijo, n] of [[cuentaA, 'Propiedad propia', 4], [cuentaB, 'Propiedad ajena', 1]]) {
    for (let i = 0; i < n; i++) {
      const { rows: [{ id }] } = await entorno.pool.query(
        'INSERT INTO casas (cuenta_id, titulo) VALUES ($1, $2) RETURNING id::text',
        [cuenta.id, `${prefijo} ${i + 1}`]
      );
      if (cuenta === cuentaA) casas.push(id);
    }
  }
  const primera = await panel(sesionA);
  assert.equal(primera.status, 200);
  assert.equal(primera.headers.get('cache-control'), 'no-store');
  const html1 = await primera.text();
  const html2 = await (await panel(sesionA, '/mis-propiedades?pagina=2')).text();
  const enlaces = html => [...html.matchAll(/href="\/mis-propiedades\/([^/]+)\/editar"/g)].map(m => m[1]);
  assert.equal(enlaces(html1).length, 3);
  assert.equal(enlaces(html2).length, 1);
  assert.deepEqual(new Set([...enlaces(html1), ...enlaces(html2)]), new Set(casas));
  assert.doesNotMatch(html1 + html2, /Propiedad ajena|Enlace público/);
  const ruta = `/mis-propiedades/${casas[0]}/editar`;
  assert.equal((await panel(sesionB, ruta)).status, 404);
  const editor = await panel(sesionA, ruta);
  assert.equal(editor.status, 200);
  assert.match(await editor.text(), /data-borrador="[^"]*Propiedad propia 1/);
  assert.equal((await panel(sesionA, '/mis-propiedades?pagina=0')).status, 400);
}));
