import test from 'node:test';
import assert from 'node:assert/strict';
import { conVisor360, sinChromium } from './ayuda/visor360.mjs';

test('el video esférico proyecta fotogramas, busca en pausa y libera WebGL al cerrar', {
  skip: sinChromium, timeout: 30000
}, async t => conVisor360(async (pagina, romper) => {
  const abrir = pagina.getByRole('button', { name: 'Recorrer en 360°' });
  const cerrar = pagina.getByRole('button', { name: 'Cerrar recorrido' });
  const video = pagina.locator('[data-panel-360] video');
  const posicion = pagina.getByRole('slider', { name: 'Posición del video' });
  assert.equal(await video.getAttribute('src'), null);

  await abrir.click();
  await pagina.getByRole('button', { name: 'Reproducir', exact: true }).click();
  await pagina.waitForFunction(() => pruebaGl.fotogramas > 3 && document.querySelector('[data-panel-360] video').currentTime >= 0.3);
  await pagina.getByRole('button', { name: 'Pausar', exact: true }).click();
  const previa = await pagina.evaluate(() => ({ ...pruebaGl, tiempo: document.querySelector('[data-panel-360] video').currentTime }));
  await posicion.evaluate(control => {
    control.value = '3';
    control.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await pagina.waitForFunction(fotogramas => {
    const video = document.querySelector('[data-panel-360] video');
    return video.paused && !video.seeking && Math.abs(video.currentTime - 3) < 0.15 && pruebaGl.fotogramas > fotogramas;
  }, previa.fotogramas);
  assert.deepEqual(await pagina.evaluate(() => pruebaGl.angulos), previa.angulos);
  assert.ok(Math.abs(previa.angulos[0] - 37 * Math.PI / 180) < 0.001);
  await cerrar.click();
  assert.equal(await video.getAttribute('src'), null);
  assert.deepEqual(await pagina.evaluate(() => pruebaGl.recursos), { Texture: 0, Buffer: 0, Program: 0 });

  await abrir.click();
  await pagina.getByRole('button', { name: 'Reproducir', exact: true }).waitFor();
  await cerrar.click();
  romper();
  await abrir.click();
  await pagina.getByText(/puedes usar el video guiado/i).waitFor();
  assert.equal(await pagina.getByRole('region', { name: 'Fotos de la casa' }).isVisible(), true);
  assert.equal(await video.getAttribute('src'), null);
  assert.deepEqual(await pagina.evaluate(() => pruebaGl.recursos), { Texture: 0, Buffer: 0, Program: 0 });
  t.diagnostic(`Rumbo 37° e inclinación 12°, pausa en ${previa.tiempo.toFixed(2)} s y búsqueda a 3 s. Reapertura y error limpian textura, búfer, programa y fuente.`);
}));
