import test from 'node:test';
import assert from 'node:assert/strict';
import { conPortal } from './ayuda/portal.mjs';
import { sinBase } from './ayuda/borradores.mjs';

test('cada ficha tiene metadatos y destino de WhatsApp propios', { skip: sinBase }, async t =>
  conPortal(async ({ request, casas: [a,b], post,pool,settings }) => {
    await pool.query("UPDATE versiones_anuncio SET titulo=$2,descripcion=$3 WHERE id=$1",
      [a.versionId,'Jardín & terraza','Vista a "Los volcanes"']);
    const html = async casa => {
      const { alias } = await (await request('/api/casas/' + casa.casaId)).json();
      const ruta = '/casas/' + alias;
      const documento = await (await request(ruta+'?utm_source=otro&utm_campaign=prueba')).text();
      const canonica = new URL(ruta,settings.origin).href;
      const meta = nombre => documento.match(new RegExp('<meta property="'+nombre+'" content="([^"]+)">'))?.[1];
      assert.ok(documento.includes('<link rel="canonical" href="'+canonica+'">'));
      assert.equal(meta('og:url'),canonica);
      assert.equal(meta('og:image'),canonica+'/compartir.jpg');
      assert.ok(meta('og:description'));
      const whatsapp = new URL(documento.match(/href="(https:\/\/wa\.me\/[^"]+)"/)[1]);
      const distribuida = new URL(whatsapp.searchParams.get('text'));
      assert.equal(distribuida.origin+distribuida.pathname,canonica);
      assert.equal(distribuida.searchParams.get('utm_source'),'compartido');
      assert.equal(distribuida.searchParams.get('utm_campaign'),'casa');
      assert.ok(documento.includes('data-compartir-casa="'+distribuida.href.replaceAll('&','&amp;')+'"'));
      const social = new URL(meta('og:image')).pathname;
      const imagen = await request(social);
      assert.equal(imagen.status,200);
      assert.equal(imagen.headers.get('content-type'),'image/jpeg');
      assert.equal(imagen.headers.get('cache-control'),'no-store');
      t.diagnostic(`${meta('og:title')} · ${canonica} · ${meta('og:image')} · WhatsApp ${distribuida.pathname+distribuida.search}`);
      return { social, titulo:meta('og:title'), descripcion:meta('og:description'), bytes:Buffer.from(await imagen.arrayBuffer()) };
    };
    const primera = await html(a);
    const segunda = await html(b);
    assert.equal(primera.titulo,'Jardín &amp; terraza');
    assert.equal(primera.descripcion,'Vista a &quot;Los volcanes&quot;');
    assert.notEqual(primera.titulo,segunda.titulo);
    assert.ok(!primera.bytes.equals(segunda.bytes));
    await post('/api/casas/'+a.casaId+'/disponibilidad',a.sesion,{accion:'retirar',motivo:'Retirada de ensayo.'});
    assert.equal((await request(primera.social)).status,404);
    assert.equal((await request(segunda.social)).status,200);
  }));

test('Chromium comparte, cancela y ofrece copiar el mismo enlace sin portapapeles', {
  skip: sinBase || !process.env.T034_CHROME || !process.env.T034_PLAYWRIGHT
}, async () => conPortal(async ({ request, server, casas: [a], settings }) => {
  const { chromium } = await import(process.env.T034_PLAYWRIGHT);
  const browser = await chromium.launch({ executablePath: process.env.T034_CHROME });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { alias } = await (await request('/api/casas/' + a.casaId)).json();
    const pagina = await browser.newPage({ viewport: { width: 360, height: 800 } });
    await pagina.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined });
      Object.defineProperty(navigator, 'share', { value: async datos => {
        document.documentElement.dataset.destinoCompartido = datos.url;
        throw new DOMException('Cancelado', 'AbortError');
      } });
    });
    await pagina.goto('http://127.0.0.1:' + server.address().port + '/casas/' + alias + '?utm_source=entrada');
    const whatsapp = new URL(await pagina.getByRole('link', { name: 'WhatsApp' }).getAttribute('href'));
    const url = whatsapp.searchParams.get('text');
    assert.equal(new URL(url).origin, settings.origin);
    await pagina.getByRole('button', { name: 'Compartir', exact: true }).click();
    assert.equal(await pagina.locator('html').getAttribute('data-destino-compartido'), url);
    const manual = pagina.getByRole('textbox', { name: 'Enlace para compartir', includeHidden: true });
    assert.equal(await manual.isVisible(), false);
    await pagina.getByRole('button', { name: 'Copiar enlace' }).click();
    assert.equal(await manual.isVisible(), true);
    assert.equal(await manual.inputValue(), url);
  } finally {
    await browser.close();
  }
}));
