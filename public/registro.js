const form = document.getElementById('registro');
const message = document.getElementById('registro-msg');
const button = document.getElementById('registro-submit');

if (form && message && button) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled || !form.reportValidity()) return;
    const correo = form.elements.correo.value;
    const contrasena = form.elements.contrasena.value;
    button.disabled = true;
    message.textContent = 'Enviando tu registro…';
    try {
      const response = await fetch('/api/registro', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ correo, contrasena })
      });
      let result = {};
      try { result = await response.json(); } catch {}
      if (!response.ok) {
        throw new Error(result.error || 'No se pudo completar el registro. Intenta de nuevo.');
      }
      form.reset();
      message.textContent = result.mensaje || 'Solicitud recibida. Revisa tu correo.';
    } catch (error) {
      message.textContent = error instanceof TypeError
        ? 'Se interrumpió la conexión. Intenta de nuevo.'
        : error.message;
    } finally {
      button.disabled = false;
    }
  });
}
