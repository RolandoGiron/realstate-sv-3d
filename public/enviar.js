const formulario = document.getElementById('enviar-revision');
const mensaje = document.getElementById('envio-msg');

formulario?.addEventListener('submit', async evento => {
  evento.preventDefault();
  const boton = formulario.querySelector('button');
  if (boton.disabled) return;
  const datos = new FormData(formulario);
  const dias = datos.getAll('dia');
  const desde = datos.getAll('desde');
  const hasta = datos.getAll('hasta');
  const horarios = dias.map((dia, i) => ({ dia: Number(dia), desde: desde[i], hasta: hasta[i] }))
    .filter(h => h.dia || h.desde || h.hasta);
  boton.disabled = true;
  try {
    const respuesta = await fetch(formulario.action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': formulario.dataset.csrf },
      body: JSON.stringify({
        versionId: formulario.dataset.version, revision: Number(formulario.dataset.revision),
        responsableId: datos.get('responsableId'), contacto: datos.get('contacto'), horarios,
        autorizaciones: Object.fromEntries(['anunciar', 'distribuirMedios', 'recibirContactos']
          .map(campo => [campo, datos.has(campo)]))
      })
    });
    const cuerpo = await respuesta.json();
    mensaje.textContent = respuesta.ok ? 'Anuncio enviado. Referencia: ' + cuerpo.solicitudId : cuerpo.error;
    if (respuesta.ok) return;
  } catch {
    mensaje.textContent = 'No se pudo confirmar el envío. Puedes reintentar.';
  }
  boton.disabled = false;
});
