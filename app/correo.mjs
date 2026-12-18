// Adaptador de correo para verificación y recuperación. El remitente y el origen de los
// enlaces se configuran en el servidor (MAIL_FROM y SITE_ORIGIN); el transporte concreto
// se inyecta para poder usar un buzón simulado en las pruebas sin enviar correo real.
const patronCorreo = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export class ErrorEntregaCorreo extends Error {
  constructor(message = 'No se pudo entregar el correo.', options) {
    super(message, options);
    this.name = 'ErrorEntregaCorreo';
    this.codigo = 'entrega_correo';
  }
}

export function validarRemitente(remitente) {
  if (typeof remitente !== 'string' || remitente.length > 320 || /[\r\n]/.test(remitente)) {
    throw new TypeError('MAIL_FROM debe contener un remitente válido.');
  }
  const valor = remitente.trim();
  const coincidencia = /^(?:[^<>]*<([^<>]+)>|([^<>]+))$/.exec(valor);
  const direccion = (coincidencia?.[1] ?? coincidencia?.[2])?.trim();
  if (!direccion || !patronCorreo.test(direccion)) {
    throw new TypeError('MAIL_FROM debe contener un correo remitente válido.');
  }
  return valor;
}

export function crearAdaptadorCorreo({ remitente, origen, transporte }) {
  const de = validarRemitente(remitente);
  let base;
  try {
    base = new URL(origen);
  } catch {
    throw new TypeError('SITE_ORIGIN no es una dirección válida para los enlaces de correo.');
  }
  if (!['http:', 'https:'].includes(base.protocol) || base.pathname !== '/' || base.search
    || base.hash || base.username || base.password) {
    throw new TypeError('SITE_ORIGIN debe contener solo protocolo, dominio y puerto opcional.');
  }
  if (typeof transporte !== 'function') {
    throw new TypeError('Falta el transporte del adaptador de correo.');
  }

  function construirEnlace(ruta, token) {
    const url = new URL(ruta, base);
    url.searchParams.set('token', token);
    return url.href;
  }

  async function entregar({ para, asunto, texto }) {
    try {
      await transporte({ de, para, asunto, texto });
    } catch (error) {
      throw new ErrorEntregaCorreo('No se pudo entregar el correo.', { cause: error });
    }
  }

  return Object.freeze({
    remitente: de,
    origen: base.origin,
    enlaceVerificacion: token => construirEnlace('/verificar', token),
    enlaceRecuperacion: token => construirEnlace('/recuperar', token),
    async enviarVerificacion({ para, token }) {
      const enlace = construirEnlace('/verificar', token);
      await entregar({
        para,
        asunto: 'Verifica tu correo · Casa Abierta',
        texto: `Confirma tu correo en Casa Abierta abriendo este enlace:\n\n${enlace}\n\nEl enlace caduca en 24 horas y funciona una sola vez.`
      });
    },
    async enviarRecuperacion({ para, token }) {
      const enlace = construirEnlace('/recuperar', token);
      await entregar({
        para,
        asunto: 'Restablece tu contraseña · Casa Abierta',
        texto: `Restablece la contraseña de tu cuenta en Casa Abierta abriendo este enlace:\n\n${enlace}\n\nEl enlace caduca en 1 hora y funciona una sola vez. Si no lo pediste, ignora este mensaje.`
      });
    }
  });
}
