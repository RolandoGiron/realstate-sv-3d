import test from 'node:test';
import assert from 'node:assert/strict';
import { platform, release, arch } from 'node:os';
import { conVisor360, sinChromium } from './ayuda/visor360.mjs';

const premium = process.env.T047_FICHA_PREMIUM;
const gratuita = process.env.T047_FICHA_GRATUITA;
const abrir = pagina => pagina.getByRole('button', { name: 'Recorrer en 360°' });
const reproducir = pagina => pagina.getByRole('button', { name: 'Reproducir', exact: true });
const video = pagina => pagina.locator('[data-panel-360] video');

test('el visor libera sus recursos y devuelve la ficha al perder WebGL, la reproducción o la red', {
  skip: sinChromium, timeout: 40000
}, async t => {
  for (const motivo of ['WebGL', 'reproducción', 'red']) {
    await conVisor360(async pagina => {
      if (motivo === 'red') await pagina.route('**/esferico.mp4', ruta => ruta.abort('internetdisconnected'));
      if (motivo === 'reproducción') {
        await pagina.evaluate(() => {
          HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException('Prueba', 'NotAllowedError'));
        });
      }
      await abrir(pagina).click();
      if (motivo === 'WebGL') {
        await pagina.waitForFunction(() => pruebaGl.fotogramas > 0);
        await pagina.locator('[data-panel-360] canvas').evaluate(canvas => {
          canvas.getContext('webgl').getExtension('WEBGL_lose_context').loseContext();
        });
      }
      if (motivo === 'reproducción') await reproducir(pagina).click();
      await pagina.getByText(/puedes usar el video guiado/i).waitFor();
      assert.ok(await pagina.getByRole('region', { name: 'Fotos de la casa' }).isVisible());
      assert.ok(await pagina.getByText('Contacto de ensayo').isVisible());
      assert.equal(await video(pagina).getAttribute('src'), null);
      assert.deepEqual(await pagina.evaluate(() => pruebaGl.recursos), { Texture: 0, Buffer: 0, Program: 0 });
      assert.equal(await abrir(pagina).evaluate(boton => boton === document.activeElement), true);
      t.diagnostic(motivo + ': recurso liberado y regreso a la ficha con el foco recuperado.');
    });
  }
});

function medirWebGL() {
  const activos = { Texture: 0, Buffer: 0, Program: 0 };
  window.ensayoVisor = { activos, dibujados: 0, primerFotograma: null, clic: null };
  document.addEventListener('click', evento => {
    if (evento.target.closest('[data-abrir-360]')) {
      ensayoVisor.clic = performance.now();
      ensayoVisor.primerFotograma = null;
    }
  });
  const gl = WebGLRenderingContext.prototype;
  const dibujar = gl.drawArrays;
  gl.drawArrays = function (...args) {
    dibujar.apply(this, args);
    ensayoVisor.dibujados++;
    ensayoVisor.primerFotograma ??= performance.now();
  };
  for (const tipo of Object.keys(activos)) {
    const crear = gl['create' + tipo];
    const borrar = gl['delete' + tipo];
    const recursos = new Set();
    gl['create' + tipo] = function (...args) {
      const recurso = crear.apply(this, args);
      if (recurso) recursos.add(recurso);
      activos[tipo] = recursos.size;
      return recurso;
    };
    gl['delete' + tipo] = function (recurso) {
      recursos.delete(recurso);
      activos[tipo] = recursos.size;
      borrar.call(this, recurso);
    };
  }
}

test('mide el recorrido del VPS y comprueba el retorno al portal gratuito', {
  skip: sinChromium || !premium || !gratuita, timeout: 75000
}, async t => {
  const { chromium } = await import(process.env.T034_PLAYWRIGHT);
  const navegador = await chromium.launch({ executablePath: process.env.T034_CHROME,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const pagina = await navegador.newPage({ viewport: { width: 1280, height: 800 } });
    pagina.setDefaultTimeout(15000);
    await pagina.addInitScript(medirWebGL);
    await pagina.goto(premium);
    for (const caso of ['contexto nuevo', 'reapertura en el mismo contexto']) {
      await abrir(pagina).click();
      await pagina.waitForFunction(() => ensayoVisor.primerFotograma !== null);
      await reproducir(pagina).click();
      await pagina.waitForFunction(() => document.querySelector('[data-panel-360] video').currentTime > 0.2);
      const lienzo = pagina.locator('[data-panel-360] canvas');
      const inicial = await pagina.evaluate(() => ({ ahora: performance.now(), dibujados: ensayoVisor.dibujados }));
      await lienzo.press('ArrowLeft');
      await lienzo.press('ArrowRight');
      await lienzo.press('+');
      const zona = await lienzo.boundingBox();
      assert.ok(zona);
      const x = zona.x + zona.width / 2;
      const y = zona.y + zona.height / 2;
      await pagina.mouse.move(x, y);
      await pagina.mouse.down();
      await pagina.mouse.move(x + zona.width / 5, y, { steps: 24 });
      await pagina.mouse.up();
      await pagina.waitForFunction(inicio => performance.now() - inicio > 1200, inicial.ahora);
      const medicion = await pagina.evaluate(inicio => {
        const clip = document.querySelector('[data-panel-360] video');
        const calidad = clip.getVideoPlaybackQuality();
        return {
          aperturaMs: Math.round(ensayoVisor.primerFotograma - ensayoVisor.clic),
          dibujosPorSegundo: Math.round((ensayoVisor.dibujados - inicio.dibujados) * 1000 / (performance.now() - inicio.ahora)),
          total: calidad.totalVideoFrames,
          perdidos: calidad.droppedVideoFrames
        };
      }, inicial);
      assert.ok(medicion.aperturaMs >= 0 && medicion.total > 0 && medicion.dibujosPorSegundo > 0);
      await pagina.getByRole('button', { name: 'Pausar', exact: true }).click();
      await pagina.getByRole('slider', { name: 'Posición del video' }).evaluate(control => {
        control.value = '2';
        control.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await pagina.waitForFunction(() => {
        const clip = document.querySelector('[data-panel-360] video');
        return !clip.seeking && Math.abs(clip.currentTime - 2) < 0.15;
      });
      await pagina.getByRole('button', { name: 'Ir a Dormitorio' }).click();
      await pagina.getByRole('heading', { name: 'Dormitorio', exact: true }).waitFor();
      assert.ok(await video(pagina).evaluate(clip => clip.paused));
      await pagina.getByRole('button', { name: 'Cerrar recorrido' }).click();
      assert.deepEqual(await pagina.evaluate(() => ensayoVisor.activos), { Texture: 0, Buffer: 0, Program: 0 });
      t.diagnostic(`${caso}: ${medicion.aperturaMs} ms hasta primer dibujo. ${medicion.dibujosPorSegundo} dibujos/s. ${medicion.perdidos}/${medicion.total} cuadros perdidos. 0 recursos al cerrar.`);
    }
    await abrir(pagina).click();
    await pagina.waitForFunction(() => ensayoVisor.primerFotograma !== null);
    await pagina.locator('[data-panel-360] canvas').evaluate(canvas => {
      canvas.getContext('webgl').getExtension('WEBGL_lose_context').loseContext();
    });
    await pagina.getByText(/puedes usar el video guiado/i).waitFor();
    assert.ok(await pagina.getByRole('region', { name: 'Fotografías' }).isVisible());
    assert.ok(await pagina.getByRole('button', { name: 'Ver recorrido en video' }).isVisible());
    assert.ok(await pagina.locator('.contacto-ficha #lead').isVisible());
    await pagina.getByRole('radio', { name: 'Agendar visita' }).check();
    await pagina.waitForFunction(() => document.querySelector('#horario').options.length > 1);
    await pagina.goto(gratuita);
    assert.equal(await abrir(pagina).count(), 0);
    const guiado = pagina.getByRole('button', { name: 'Ver recorrido en video' });
    await guiado.click();
    await pagina.waitForFunction(() => document.querySelector('section[aria-label="Recorrido"] video').readyState >= 2);
    t.diagnostic(`Chromium ${navegador.version()}, ${platform()} ${release()} ${arch()}, 1280 × 800, SwiftShader, HTTPS desde el VPS sin limitar ancho de banda ni latencia.`);
  } finally {
    await navegador.close();
  }
});
