const form = document.getElementById('ingreso');
const message = document.getElementById('ingreso-msg');
const button = document.getElementById('ingreso-submit');

if (form && message && button) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled || !form.reportValidity()) return;
    const correo = form.elements.correo.value;
    const contrasena = form.elements.contrasena.value;
    button.disabled = true;
    message.textContent = 'Comprobando tus datos…';
    try {
      const response = await fetch(form.dataset.api || form.action, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ correo, contrasena })
      });
      let result = {};
      try { result = await response.json(); } catch {}
      if (!response.ok) {
        throw new Error(result.error || 'No se pudo iniciar sesión. Intenta de nuevo.');
      }
      if (typeof result.csrfToken === 'string') {
        try { sessionStorage.setItem('casa:csrf', result.csrfToken); } catch {}
      }
      form.reset();
      message.textContent = result.mensaje || 'Sesión iniciada.';
      const publicar = new URLSearchParams(window.location.search).get('para') === 'publicar';
      window.location.assign(publicar ? '/publicar' : '/mis-propiedades');
    } catch (error) {
      message.textContent = error instanceof TypeError
        ? 'Se interrumpió la conexión. Intenta de nuevo.'
        : error.message;
    } finally {
      button.disabled = false;
    }
  });
}
