import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { PublicError } from './registro.mjs';

// Registro gratuito de anunciantes. La contraseña nunca se guarda en claro: se codifica
// como cadena PHC Argon2id con una sal aleatoria de 16 bytes por intento de alta.
export const PERMISOS_INICIALES_ANUNCIANTE = Object.freeze([
  'publicar', 'gestionar-propiedades', 'recibir-consultas', 'gestionar-citas'
]);

export const RESPUESTA_REGISTRO = Object.freeze({
  mensaje: 'Hemos recibido tu solicitud. Si el correo puede registrarse, recibirás indicaciones para continuar.'
});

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

export function validarRegistro(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PublicError(422, 'Revisa los datos del registro.');
  }
  const correo = normalizarCorreo(input.correo);
  if (!esCorreoValido(correo)) throw new PublicError(422, 'Escribe un correo válido.');
  const contrasena = input.contrasena ?? input['contraseña'];
  if (typeof contrasena !== 'string' || contrasena.length === 0) {
    throw new PublicError(422, 'Escribe una contraseña de entre 8 y 128 caracteres.');
  }
  const longitud = [...contrasena].length;
  if (longitud < 8 || longitud > 128 || contrasena.includes('\u0000')) {
    throw new PublicError(422, 'Escribe una contraseña de entre 8 y 128 caracteres.');
  }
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
