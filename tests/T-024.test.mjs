import test from 'node:test';
import assert from 'node:assert/strict';
import { crearAlmacenamiento, ErrorAlmacenamiento } from '../app/almacenamiento.mjs';
import { sinBase, conEntorno, crearCuenta, abrirSesion, insertarResponsable, publicar } from './ayuda/borradores.mjs';

function proveedorSimulado() {
  const partes = new Map();
  let completadas = 0;
  let bytesFinales;
  return {
    iniciarCargaPorPartes: async () => ({ clave: 'ensayo/originales/ficticia', uploadId: 'id-ficticio' }),
    firmarParte: async ({ numeroParte }) => ({ url: 'https://r2.example.test/' + numeroParte, expiraEn: new Date().toISOString() }),
    listarPartes: async () => [...partes.values()],
    completarCargaPorPartes: async () => {
      completadas++;
      bytesFinales = [...partes.values()].reduce((n, p) => n + p.bytes, 0);
    },
    consultarTamano: async () => {
      if (!completadas) throw new ErrorAlmacenamiento('No encontrado', { estado: 404 });
      return { bytes: bytesFinales };
    },
    abortarCargaPorPartes: async () => partes.clear(),
    eliminar: async () => { bytesFinales = undefined; },
    put: async parte => {
      partes.set(parte.numeroParte, { numeroParte: parte.numeroParte, bytes: parte.bytes, etag: '"ficticio"' });
      return { status: 200 };
    },
    get completadas() { return completadas; }
  };
}

for (const real of [false, true]) {
  test(real ? 'R2 real: renueva un permiso vencido y reutiliza la parte recibida' :
    'reanudación, tamaño, aislamiento e idempotencia en el API de medios', {
    skip: sinBase ? 'Falta PostgreSQL de ensayo' :
      real && process.env.R2_ENSAYO !== '1' ? 'Requiere R2 autorizado' : false
  }, async t => {
    let desfase = real ? -360000 : 0;
    const almacen = real ? crearAlmacenamiento(process.env, {
      ahora: () => new Date(Date.now() + desfase)
    }) : proveedorSimulado();
    const put = real
      ? parte => fetch(parte.url, { method: 'PUT', body: Buffer.alloc(parte.bytes) })
      : almacen.put;
    await conEntorno(async entorno => {
      const a = await crearCuenta(entorno, 'medios-a@example.test');
      await crearCuenta(entorno, 'medios-b@example.test');
      await insertarResponsable(entorno, a.id);
      const sesion = await abrirSesion(entorno, 'medios-a@example.test');
      const ajena = await abrirSesion(entorno, 'medios-b@example.test');
      const alta = await publicar(entorno, sesion, {
        titulo: 'Casa ficticia', descripcion: 'Carga de ensayo', operacion: 'venta', importe: '10000.50'
      });
      assert.equal(alta.status, 201);
      const { casaId, versionId } = await alta.json();
      const post = (ruta, datos, s = sesion) => entorno.json(ruta, 'POST', datos, {
        headers: { cookie: s.cookie, 'x-csrf-token': s.csrf }
      });
      const ver = (ruta, s = sesion) => entorno.request(ruta, { headers: { cookie: s.cookie } });
      const archivo = { casaId, versionId, tipo: 'video', nombre: 'ensayo.mp4', bytes: 8 * 1024 * 1024 + 3 };
      assert.equal((await post('/api/medios', archivo, ajena)).status, 404);
      const inicio = await post('/api/medios', archivo);
      assert.equal(inicio.status, 201);
      const carga = await inicio.json();
      const ruta = '/api/medios/' + carga.medioId;
      const { rows: [fila] } = await entorno.pool.query('SELECT clave, carga_id FROM medios WHERE id = $1', [carga.medioId]);
      try {
        assert.equal(carga.partes.length, 2);
        assert.equal((await ver(ruta, ajena)).status, 404);
        assert.equal((await post(ruta + '/renovar', { partes: [2] }, ajena)).status, 404);
        if (real) {
          const expirada = await put(carga.partes[0]);
          assert.equal(expirada.status, 403);
          await expirada.text();
          desfase = 0;
        }
        const fresca = await (await post(ruta + '/renovar', { partes: [1] })).json();
        assert.equal(fresca.partes.length, 1);
        if (real) {
          const exceso = await fetch(fresca.partes[0].url, { method: 'PUT', body: Buffer.alloc(1) });
          assert.ok([400, 403].includes(exceso.status));
          await exceso.text();
        }
        assert.equal((await put(fresca.partes[0])).status, 200);
        assert.equal((await post(ruta + '/finalizar', {})).status, 409);
        const reanudada = await (await post(ruta + '/renovar', { partes: [1, 2] })).json();
        assert.deepEqual(reanudada.partesRecibidas.map(p => p.numeroParte), [1]);
        assert.deepEqual(reanudada.partes.map(p => p.numeroParte), [2]);
        assert.equal((await put(reanudada.partes[0])).status, 200);
        const repetidas = await Promise.all([post(ruta + '/finalizar', {}), post(ruta + '/finalizar', {})]);
        assert.deepEqual(repetidas.map(r => r.status), [200, 200]);
        assert.equal((await (await ver(ruta)).json()).estado, 'cargado');
        if (!real) assert.equal(almacen.completadas, 1);
        t.diagnostic('Parte 1 reutilizada, parte 2 renovada, dos finalizaciones y un único medio cargado.');
      } finally {
        await almacen.abortarCargaPorPartes({ clave: fila.clave, uploadId: fila.carga_id }).catch(() => {});
        await almacen.eliminar({ clave: fila.clave });
      }
    }, { almacenamiento: almacen });
  });
}
