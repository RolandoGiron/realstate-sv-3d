for (const form of document.querySelectorAll('form[data-api]')) {
  const message = form.querySelector('[role="status"], [role="alert"]');
  const button = form.querySelector('button[type="submit"]');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity() || button?.disabled) return;
    if (button) button.disabled = true;
    if (message) message.textContent = 'Enviando…';
    const datos = Object.fromEntries(new FormData(form).entries());
    try {
      const response = await fetch(form.dataset.api, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(datos)
      });
      let result = {};
      try { result = await response.json(); } catch {}
      if (!response.ok) {
        throw new Error(result.error || 'No se pudo completar la solicitud. Intenta de nuevo.');
      }
      if (form.dataset.limpiar === '1') form.reset();
      if (message) message.textContent = result.mensaje || 'Listo.';
    } catch (error) {
      if (message) {
        message.textContent = error instanceof TypeError
          ? 'Se interrumpió la conexión. Intenta de nuevo.'
          : error.message;
      }
    } finally {
      if (button) button.disabled = false;
    }
  });
}
