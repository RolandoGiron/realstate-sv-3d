import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
export async function comprobarVideo(url) {
  const { chromium } = await import(pathToFileURL(process.env.T034_PLAYWRIGHT));
  const browser = await chromium.launch({executablePath:process.env.T034_CHROME,args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    const page = await browser.newPage({viewport:{width:360,height:780}});
    let solicitudes = 0;
    page.on('request', req => { if(req.url().endsWith('/guiado')) solicitudes++ });
    await page.goto(url);
    assert.equal(solicitudes,0);
    await page.getByText('Ver recorrido en video').click();
    await page.waitForFunction(() => document.querySelector('video').currentTime>0.1, null, {timeout:5000});
    assert.ok(solicitudes>=1);
    const video = page.locator('video');
    assert(await video.evaluate(v => v.controls && v.playsInline));
    await video.evaluate(v => v.pause());
    assert(await video.evaluate(v => v.paused));
    await video.evaluate(v => v.currentTime = 3);
    await page.waitForFunction(() => {
      const v=document.querySelector('video');
      return v.paused && !v.seeking && v.currentTime>=2.9;
    });
    await page.route('**/guiado',r=>r.abort());
    await page.reload();
    await page.getByText('Ver recorrido en video').click();
    await page.getByText('El video no está disponible.',{exact:false}).waitFor();
    assert(await page.locator('.portada').isVisible());
    await page.locator('[name=nombre]').fill('Visitante ficticio');
    await page.locator('[name=correo]').fill('visitante@example.test');
    await page.locator('[name=movil]').fill('+50370000000');
    const consentimiento = await page.locator('.agree span').textContent();
    const aviso = await page.locator('[name=autorizo]').getAttribute('value');
    await page.locator('[name=autorizo]').check();
    const recibido = page.waitForResponse(r => r.url().endsWith('/solicitudes') && r.status() === 201);
    await page.getByText('Solicitar contacto').click();
    await recibido;
    await page.getByText('Recibimos tus datos.').waitFor();
    await page.unroute('**/guiado');
    await page.reload();
    await page.locator('.ficha').evaluate(ficha => { ficha.dataset.version = 'version-anterior'; });
    await page.getByText('Ver recorrido en video').click();
    await page.getByRole('link',{name:'Recargar la ficha'}).click();
    await page.getByText('Ver recorrido en video').click();
    await page.waitForFunction(() => document.querySelector('video').currentTime > 0.1);
    console.log('Chromium 360 px: carga al pulsar, pausa, posición 3 s y fotos visibles con fallo de video.');
    return { consentimiento, aviso };
  } finally {await browser.close();}
}
