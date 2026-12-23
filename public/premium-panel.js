for (const formulario of document.querySelectorAll('form[data-premium]')) {
  formulario.addEventListener('submit', async evento => {
    evento.preventDefault();
    const boton = formulario.querySelector('button[type=submit]');
    const aviso = formulario.querySelector('[role=status]');
    if (boton.disabled) return;
    boton.disabled = true;
    try {
      const datos = Object.fromEntries(new FormData(formulario));
      if ('referencia' in formulario.dataset) {
        formulario.dataset.referencia ||= crypto.randomUUID();
        datos.referencia = formulario.dataset.referencia;
        datos.inicio = new Date(datos.inicio).toISOString();
        datos.venceEn = new Date(datos.venceEn).toISOString();
      }
      const respuesta = await fetch(formulario.action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': formulario.dataset.csrf },
        body: JSON.stringify(datos)
      });
      const resultado = await respuesta.json();
      if (!respuesta.ok) throw new Error(resultado.error || 'No se pudo guardar la solicitud.');
      window.location.reload();
    } catch (error) {
      aviso.textContent = error instanceof TypeError ? 'Reintenta para comprobar el resultado.' : error.message;
      boton.disabled = false;
    }
  });
}
