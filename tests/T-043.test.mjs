import test from 'node:test';
import assert from 'node:assert/strict';
import { conVisor360, sinChromium } from './ayuda/visor360.mjs';

const estado = pagina => pagina.evaluate(() => ({
  giro: pruebaGl.angulos[0], inclinacion: pruebaGl.angulos[1],
  campo: Math.round(2 * Math.atan(pruebaGl.optica[1]) * 180 / Math.PI),
  tiempo: document.querySelector('[data-panel-360] video').currentTime
}));

test('Chromium permite mirar en pausa con botones, teclado, ratón, rueda y pellizco', {
  skip: sinChromium, timeout: 30000
}, async t => conVisor360(async pagina => {
  const abrir = pagina.getByRole('button', { name: 'Recorrer en 360°' });
  await abrir.click();
  await pagina.waitForFunction(() => pruebaGl.fotogramas > 0);
  const canvas = pagina.locator('[data-panel-360] canvas');
  const inicial = await estado(pagina);
  assert.equal(inicial.campo, 75);
  await pagina.getByRole('button', { name: 'Girar a la derecha' }).click();
  assert.ok((await estado(pagina)).giro > inicial.giro);
  await canvas.press('ArrowUp');
  assert.ok((await estado(pagina)).inclinacion > inicial.inclinacion);
  for (let paso = 0; paso < 10; paso++) await canvas.press('+');
  assert.equal((await estado(pagina)).campo, 35);
  for (let paso = 0; paso < 15; paso++) await canvas.press('-');
  assert.equal((await estado(pagina)).campo, 100);
  await pagina.getByRole('button', { name: 'Centrar vista' }).click();
  assert.deepEqual(await estado(pagina), inicial);

  await canvas.scrollIntoViewIfNeeded();
  const caja = await canvas.boundingBox();
  const x = caja.x + caja.width / 2;
  const y = caja.y + caja.height / 2;
  await canvas.evaluate(elemento => elemento.addEventListener('pointerdown', evento => {
    elemento.dataset.punteroPrueba = evento.pointerId;
  }));
  await pagina.mouse.move(x, y);
  await pagina.mouse.down();
  await pagina.mouse.move(x + 50, y);
  const arrastre = await estado(pagina);
  assert.ok(arrastre.giro < inicial.giro);
  await canvas.evaluate(elemento => elemento.dispatchEvent(new PointerEvent('pointercancel', {
    pointerId: Number(elemento.dataset.punteroPrueba), bubbles: true
  })));
  await pagina.mouse.move(x + 90, y);
  await pagina.mouse.up();
  assert.deepEqual(await estado(pagina), arrastre);
  await pagina.mouse.wheel(0, -120);
  await pagina.waitForFunction(() => Math.round(2 * Math.atan(pruebaGl.optica[1]) * 180 / Math.PI) === 70);

  const tactil = await pagina.context().newCDPSession(pagina);
  const dedos = separacion => [{ x: x - separacion, y, id: 1 }, { x: x + separacion, y, id: 2 }];
  await tactil.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: dedos(30) });
  await tactil.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: dedos(60) });
  await pagina.waitForFunction(() => Math.round(2 * Math.atan(pruebaGl.optica[1]) * 180 / Math.PI) <= 45);
  await tactil.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });

  await pagina.getByRole('button', { name: 'Reproducir', exact: true }).click();
  await pagina.waitForFunction(() => document.querySelector('[data-panel-360] video').currentTime > 0.2);
  await pagina.getByRole('button', { name: 'Alejar' }).click();
  assert.ok((await estado(pagina)).tiempo > inicial.tiempo);
  await pagina.getByRole('button', { name: 'Cerrar recorrido' }).click();
  assert.equal(await abrir.evaluate(boton => boton === document.activeElement), true);

  await pagina.evaluate(() => window.scrollTo(0, 0));
  await pagina.mouse.move(5, 450);
  await pagina.mouse.wheel(0, 450);
  await pagina.waitForFunction(() => window.scrollY > 100);
  t.diagnostic('Botones y flechas cambian el rumbo y la inclinación; teclado limita 35°–100°; centrar recupera 75° sin cambiar el tiempo. Arrastre cancelado deja de mover. Rueda 75°→70°, pellizco hasta 45° o menos, foco recuperado y desplazamiento fuera del visor.');
}, { hasTouch: true }));
