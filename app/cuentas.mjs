import { argon2, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { PublicError } from './registro.mjs';

// Registro gratuito de anunciantes. La contraseña nunca se guarda en claro: se codifica
// como cadena PHC Argon2id con una sal aleatoria de 16 bytes por intento de alta.
export const PERMISOS_INICIALES_ANUNCIANTE = Object.freeze([
  'publicar', 'gestionar-propiedades', 'recibir-consultas', 'gestionar-citas'
]);

export const RESPUESTA_REGISTRO = Object.freeze({
  mensaje: 'Hemos recibido tu solicitud. Si el correo puede registrarse, recibirás indicaciones para continuar.'
});

export const RESPUESTA_VERIFICACION = Object.freeze({
  mensaje: 'Si el correo corresponde a una cuenta, recibirás un mensaje para verificarla.'
});

export const RESPUESTA_RECUPERACION = Object.freeze({
  mensaje: 'Si el correo corresponde a una cuenta, recibirás un mensaje para restablecer la contraseña.'
});

export const PROPOSITOS_TOKEN = Object.freeze({
  verificacion: 'verificacion',
  recuperacion: 'recuperacion'
});

export const DURACION_TOKEN_MS = Object.freeze({
  verificacion: 24 * 60 * 60 * 1000,
  recuperacion: 60 * 60 * 1000
});

const ENLACE_INVALIDO = 'El enlace no es válido o ya venció.';
const patronToken = /^[A-Za-z0-9_-]{32,128}$/;

const argon2id = Object.freeze({
  memory: 19456, // KiB (19 MiB)
  passes: 2,
  parallelism: 1,
  tagLength: 32,
  saltLength: 16
});
// La parte local no admite punto inicial, final ni consecutivo; el dominio usa etiquetas válidas.
const atomoLocal = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+";
const etiquetaDominio = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?';
const patronCorreo = new RegExp(`^${atomoLocal}(?:\\.${atomoLocal})*@(?:${etiquetaDominio}\\.)+${etiquetaDominio}$`);
const patronHash = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9_-]{16,})\$([A-Za-z0-9_-]{16,})$/;

export function normalizarCorreo(valor) {
  return typeof valor === 'string' ? valor.trim().toLowerCase() : '';
}

export function esCorreoValido(correo) {
  if (typeof correo !== 'string' || correo.length > 254 || !patronCorreo.test(correo)) return false;
  const arroba = correo.lastIndexOf('@');
  return arroba > 0 && arroba <= 64;
}

function validarContrasena(valor) {
  if (typeof valor !== 'string' || valor.length === 0) {
    throw new PublicError(422, 'Escribe una contraseña de entre 8 y 128 caracteres.');
  }
  const longitud = [...valor].length;
  if (longitud < 8 || longitud > 128 || valor.includes('\u0000')) {
    throw new PublicError(422, 'Escribe una contraseña de entre 8 y 128 caracteres.');
  }
  return valor;
}

export function validarRegistro(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PublicError(422, 'Revisa los datos del registro.');
  }
  const correo = normalizarCorreo(input.correo);
  if (!esCorreoValido(correo)) throw new PublicError(422, 'Escribe un correo válido.');
  const contrasena = validarContrasena(input.contrasena ?? input['contraseña']);
  return { correo, contrasena };
}

function derivarArgon2id({ mensaje, sal, memory, passes, parallelism, tagLength }) {
  return new Promise((resolve, reject) => {
    argon2('argon2id', {
      message: Buffer.from(mensaje, 'utf8'),
      nonce: sal,
      parallelism,
      tagLength,
      memory,
      passes
    }, (error, resultado) => error ? reject(error) : resolve(resultado));
  });
}

export async function hashContrasena(contrasena, sal = randomBytes(argon2id.saltLength)) {
  if (typeof contrasena !== 'string' || !Buffer.isBuffer(sal) || sal.length < argon2id.saltLength) {
    throw new TypeError('La contraseña y la sal deben ser válidas.');
  }
  const resultado = await derivarArgon2id({
    mensaje: contrasena,
    sal,
    memory: argon2id.memory,
    passes: argon2id.passes,
    parallelism: argon2id.parallelism,
    tagLength: argon2id.tagLength
  });
  return `$argon2id$v=19$m=${argon2id.memory},t=${argon2id.passes},p=${argon2id.parallelism}`
    + `$${sal.toString('base64url')}$${resultado.toString('base64url')}`;
}

function leerHash(almacenado) {
  if (typeof almacenado !== 'string') return null;
  const partes = patronHash.exec(almacenado);
  if (!partes) return null;
  const [, memory, passes, parallelism, salTexto, resultadoTexto] = partes;
  const parametros = { memory: Number(memory), passes: Number(passes), parallelism: Number(parallelism) };
  const nonce = Buffer.from(salTexto, 'base64url');
  const resultado = Buffer.from(resultadoTexto, 'base64url');
  if (!Number.isInteger(parametros.memory) || parametros.memory < 8 * parametros.parallelism
    || parametros.memory > 1024 * 1024 || !Number.isInteger(parametros.passes)
    || parametros.passes < 1 || parametros.passes > 20 || !Number.isInteger(parametros.parallelism)
    || parametros.parallelism < 1 || parametros.parallelism > 16
    || nonce.length < argon2id.saltLength || resultado.length < 16 || resultado.length > 64) {
    return null;
  }
  return { ...parametros, nonce, resultado };
}

export async function verificarContrasena(contrasena, almacenado) {
  if (typeof contrasena !== 'string') return false;
  const datos = leerHash(almacenado);
  if (!datos) return false;
  try {
    const resultado = await derivarArgon2id({
      mensaje: contrasena,
      sal: datos.nonce,
      memory: datos.memory,
      passes: datos.passes,
      parallelism: datos.parallelism,
      tagLength: datos.resultado.length
    });
    return resultado.length === datos.resultado.length && timingSafeEqual(resultado, datos.resultado);
  } catch {
    return false;
  }
}

export async function registrarCuenta(pool, input) {
  const { correo, contrasena } = validarRegistro(input);
  // Se deriva siempre el hash, también si el correo ya existe, para no distinguir el caso por tiempo.
  const hash = await hashContrasena(contrasena);
  const { rows } = await pool.query(
    `INSERT INTO cuentas (correo, contrasena_hash, rol, permisos)
     VALUES ($1, $2, 'anunciante', $3::text[])
     ON CONFLICT (correo) DO NOTHING
     RETURNING id`,
    [correo, hash, [...PERMISOS_INICIALES_ANUNCIANTE]]
  );
  return { creada: rows.length === 1 };
}

export function generarToken() {
  return randomBytes(32).toString('base64url');
}

export function huellaToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function fechaValida(valor) {
  const fecha = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
  if (Number.isNaN(fecha.getTime())) throw new TypeError('La fecha del reloj no es válida.');
  return fecha;
}

function validarSolicitudCorreo(input) {
  const correo = normalizarCorreo(input?.correo);
  if (!esCorreoValido(correo)) throw new PublicError(422, 'Escribe un correo válido.');
  return correo;
}

function comprobarAdaptador(adaptadorCorreo, metodo) {
  if (!adaptadorCorreo || typeof adaptadorCorreo[metodo] !== 'function') {
    throw new TypeError('Falta un adaptador de correo configurado.');
  }
}

async function entregarToken(pool, {
  registroId,
  cuenta,
  proposito,
  token,
  adaptadorCorreo,
  alFallarEntrega
}) {
  try {
    if (proposito === PROPOSITOS_TOKEN.verificacion) {
      await adaptadorCorreo.enviarVerificacion({ para: cuenta.correo, token });
    } else {
      await adaptadorCorreo.enviarRecuperacion({ para: cuenta.correo, token });
    }
    return { enviado: true };
  } catch {
    // Si la entrega falla, el token no debe quedar utilizable aunque el enlace no haya llegado.
    await pool.query(
      'DELETE FROM tokens_cuenta WHERE id = $1 AND consumido_en IS NULL',
      [registroId]
    ).catch(() => {});
    try {
      if (typeof alFallarEntrega === 'function') alFallarEntrega();
    } catch {}
    return { enviado: false, falloEntrega: true };
  }
}

async function emitirToken(pool, {
  cuenta,
  proposito,
  ahora,
  adaptadorCorreo,
  alFallarEntrega
}) {
  const token = generarToken();
  const huella = huellaToken(token);
  const expira = new Date(ahora.getTime() + DURACION_TOKEN_MS[proposito]);
  const { rows: [registro] } = await pool.query(
    `INSERT INTO tokens_cuenta (cuenta_id, proposito, huella, creado_en, expira_en)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [cuenta.id, proposito, huella, ahora, expira]
  );
  // La respuesta no espera al SMTP: una cuenta existente y una dirección desconocida
  // comparten el mismo recorrido de respuesta aunque la entrega tarde o falle.
  const entrega = entregarToken(pool, {
    registroId: registro.id,
    cuenta,
    proposito,
    token,
    adaptadorCorreo,
    alFallarEntrega
  });
  entrega.catch(() => {});
  return { enviado: true, entrega };
}

export async function solicitarVerificacion(pool, {
  correo,
  adaptadorCorreo,
  ahora = new Date(),
  alFallarEntrega
} = {}) {
  const direccion = validarSolicitudCorreo({ correo });
  const momento = fechaValida(ahora);
  comprobarAdaptador(adaptadorCorreo, 'enviarVerificacion');
  const { rows: [cuenta] } = await pool.query(
    'SELECT id, correo, correo_verificado_en FROM cuentas WHERE correo = $1',
    [direccion]
  );
  if (!cuenta || cuenta.correo_verificado_en) return { enviado: false };
  return emitirToken(pool, {
    cuenta,
    proposito: PROPOSITOS_TOKEN.verificacion,
    ahora: momento,
    adaptadorCorreo,
    alFallarEntrega
  });
}

export async function solicitarRecuperacion(pool, {
  correo,
  adaptadorCorreo,
  ahora = new Date(),
  alFallarEntrega
} = {}) {
  const direccion = validarSolicitudCorreo({ correo });
  const momento = fechaValida(ahora);
  comprobarAdaptador(adaptadorCorreo, 'enviarRecuperacion');
  const { rows: [cuenta] } = await pool.query(
    'SELECT id, correo FROM cuentas WHERE correo = $1',
    [direccion]
  );
  if (!cuenta) return { enviado: false };
  return emitirToken(pool, {
    cuenta,
    proposito: PROPOSITOS_TOKEN.recuperacion,
    ahora: momento,
    adaptadorCorreo,
    alFallarEntrega
  });
}

function validarTokenEntrada(token) {
  if (typeof token !== 'string' || !patronToken.test(token)) {
    throw new PublicError(400, ENLACE_INVALIDO);
  }
  return token;
}

export async function confirmarVerificacion(pool, { token, ahora = new Date() } = {}) {
  const valor = validarTokenEntrada(token);
  const momento = fechaValida(ahora);
  return pool.transaction(async q => {
    const { rows } = await q(
      `UPDATE tokens_cuenta
       SET consumido_en = $2
       WHERE huella = $1 AND proposito = 'verificacion'
         AND consumido_en IS NULL AND expira_en > $2
       RETURNING cuenta_id`,
      [huellaToken(valor), momento]
    );
    if (rows.length !== 1) throw new PublicError(400, ENLACE_INVALIDO);
    const { rows: [cuenta] } = await q(
      `UPDATE cuentas
       SET correo_verificado_en = COALESCE(correo_verificado_en, $2)
       WHERE id = $1
       RETURNING id, correo_verificado_en`,
      [rows[0].cuenta_id, momento]
    );
    if (!cuenta) throw new PublicError(400, ENLACE_INVALIDO);
    return { cuentaId: cuenta.id, correoVerificadoEn: cuenta.correo_verificado_en };
  });
}

export async function confirmarRecuperacion(pool, { token, contrasena: entrada, ahora = new Date() } = {}) {
  const valor = validarTokenEntrada(token);
  const contrasena = validarContrasena(entrada);
  const momento = fechaValida(ahora);
  // Argon2id se calcula antes de abrir la transacción para no retener el bloqueo de fila.
  const hash = await hashContrasena(contrasena);
  return pool.transaction(async q => {
    const { rows } = await q(
      `UPDATE tokens_cuenta
       SET consumido_en = $2
       WHERE huella = $1 AND proposito = 'recuperacion'
         AND consumido_en IS NULL AND expira_en > $2
       RETURNING cuenta_id`,
      [huellaToken(valor), momento]
    );
    if (rows.length !== 1) throw new PublicError(400, ENLACE_INVALIDO);
    const { rows: [cuenta] } = await q(
      `UPDATE cuentas
       SET contrasena_hash = $2,
           version_sesiones = version_sesiones + 1
       WHERE id = $1
       RETURNING id, version_sesiones`,
      [rows[0].cuenta_id, hash]
    );
    if (!cuenta) throw new PublicError(400, ENLACE_INVALIDO);
    return { cuentaId: cuenta.id, versionSesiones: cuenta.version_sesiones };
  });
}
