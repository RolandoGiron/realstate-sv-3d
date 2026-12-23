for (const form of document.querySelectorAll('form[data-moderar]')) {
  form.addEventListener('submit', async evento => {
    evento.preventDefault();
    const boton = form.querySelector('button');
    const mensaje = form.querySelector('[role="status"]');
    if (boton.disabled) return;
    const campos = new FormData(form);
    const datos = form.dataset.metodo === 'PATCH' ? { estado: campos.get('estado') } : {
      motivo: campos.get('motivo'), accion: campos.get('accion'), decision: campos.get('decision'),
      revision: Number(form.dataset.revision),
      comprobaciones: Object.fromEntries(['responsable', 'derechos', 'privacidad', 'ubicacion', 'medios']
        .map(campo => [campo, campos.has(campo)]))
    };
    boton.disabled = true;
    try {
      const respuesta = await fetch(form.action, {
        method: form.dataset.metodo || 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': form.dataset.csrf },
        body: JSON.stringify(datos)
      });
      const cuerpo = await respuesta.json();
      mensaje.textContent = respuesta.ok ? 'Decisión guardada.' : cuerpo.error;
      if (respuesta.ok) {
        if (form.dataset.destino) window.location.assign(form.dataset.destino);
        else if ('recargar' in form.dataset) window.location.reload();
        return;
      }
    } catch {
      mensaje.textContent = 'No se pudo confirmar la decisión. Actualiza la página para comprobar su estado.';
    }
    boton.disabled = false;
  });
}
