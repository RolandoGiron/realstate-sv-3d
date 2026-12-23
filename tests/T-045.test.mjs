import test from 'node:test';
import assert from 'node:assert/strict';
import { proyectarPunto } from '../public/navegacion-360.js';
import { miradaInicial } from '../public/mirada.js';
import { conVisor360, sinChromium } from './ayuda/visor360.mjs';

test('proyecta el punto de frente y oculta destinos detrás o fuera del campo', () => {
  const mirada = miradaInicial(35, 12);
  const frente = proyectarPunto({ rumbo: 35, inclinacion: 12 }, mirada, 16 / 9);
  assert.ok(Math.abs(frente.x - 0.5) < 0.001 && Math.abs(frente.y - 0.5) < 0.001);
  assert.equal(proyectarPunto({ rumbo: -145, inclinacion: 0 }, mirada, 16 / 9), null);
  assert.equal(proyectarPunto({ rumbo: 35, inclinacion: 80 }, mirada, 16 / 9), null);
});

test('puntos y teclado navegan en ambas direcciones, conservan la pausa y descartan saltos viejos', {
  skip: sinChromium, timeout: 30000
}, async t => {
  const punto = (destinoId, rumbo = 0) => ({ destinoId, rumbo, inclinacion: 0 });
  const cuarto = (id, nombre, recursoId, tiempoMs, rumbo, enlaces = []) =>
    ({ id, nombre, recursoId, tiempoMs, rumbo, inclinacion: 0, enlaces });
  const manifiesto = {
    escenas: [
      { recursoId: 'normal', tipo: 'video360', url: '/esferico.mp4' },
      { recursoId: 'lento', tipo: 'video360', url: '/lento.mp4' },
      { recursoId: 'segundo-lento', tipo: 'video360', url: '/segundo-lento.mp4' },
      { recursoId: 'error', tipo: 'video360', url: '/error-red.mp4' }
    ],
    ambientes: [
      cuarto('sala', 'Sala', 'normal', 0, 0, [punto('dormitorio'), punto('cocina', 160), punto('fallo', 170), punto('baja', -180),
        punto('terraza', 170)]),
      cuarto('dormitorio', 'Dormitorio', 'lento', 2500, 43, [punto('sala', 43)]),
      cuarto('cocina', 'Cocina', 'normal', 1000, -28, [punto('sala', -28)]),
      cuarto('terraza', 'Terraza', 'segundo-lento', 3700, -20),
      cuarto('fallo', 'Patio', 'error', 700, 20)
    ]
  };
  await conVisor360(async pagina => {
    await pagina.getByRole('button', { name: 'Recorrer en 360°' }).click();
    const titulo = pagina.locator('[data-ambiente-activo]');
    const video = pagina.locator('[data-panel-360] video');
    const esperar = texto => pagina.waitForFunction(nombre =>
      document.querySelector('[data-ambiente-activo]').textContent === nombre, texto);
    await esperar('Sala');
    await pagina.getByRole('button', { name: 'Punto hacia Dormitorio' }).click();
    await esperar('Dormitorio');
    assert.ok(Math.abs(await video.evaluate(v => v.currentTime) - 2.5) < 0.15);
    assert.equal(await video.evaluate(v => v.paused), true);
    assert.ok(Math.abs(await pagina.evaluate(() => pruebaGl.angulos[0]) - 43 * Math.PI / 180) < 0.001);
    assert.equal(await titulo.evaluate(el => el === document.activeElement), true);
    const volver = pagina.getByRole('button', { name: 'Ir a Sala' });
    await volver.focus();
    await pagina.keyboard.press('Enter');
    await esperar('Sala');
    assert.equal(await pagina.getByRole('button', { name: 'Punto hacia Cocina' }).isVisible(), false);
    const peticionLenta = pagina.waitForRequest(req => req.url().endsWith('/segundo-lento.mp4'));
    await pagina.getByRole('button', { name: 'Ir a Terraza' }).evaluate(boton => boton.click());
    await peticionLenta;
    await pagina.getByRole('button', { name: 'Ir a Cocina' }).evaluate(boton => boton.click());
    await esperar('Cocina');
    await pagina.waitForTimeout(750);
    assert.equal(await titulo.textContent(), 'Cocina');
    assert.ok(Math.abs(await video.evaluate(v => v.currentTime) - 1) < 0.15);
    await pagina.getByRole('button', { name: 'Ir a Sala' }).click();
    await esperar('Sala');
    await pagina.getByRole('button', { name: 'Ir a Ambiente no disponible' }).click();
    await pagina.getByText('El ambiente ya no está disponible.').waitFor();
    await pagina.getByRole('button', { name: 'Ir a Patio' }).click();
    await pagina.getByText(/No se pudo abrir el destino/).waitFor();
    assert.equal(await titulo.textContent(), 'Sala');
    assert.ok((await video.getAttribute('src')).includes('esferico'));
    t.diagnostic('Sala 0 s → Dormitorio 2,5 s rumbo 43° vía punto → Sala con teclado y foco en título. Cocina 1 s gana el salto rápido. Destino eliminado y error HTTP mantienen el video de Sala.');
  }, {}, manifiesto);
});
