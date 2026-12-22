import { argon2, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { PublicError } from './registro.mjs';
import { PERFILES_ANUNCIANTE } from './permisos.mjs';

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

// T-014: perfil del anunciante. La cuenta se resuelve siempre desde la sesión; el cuerpo
// de la petición solo aporta valores de campos, nunca la cuenta, el rol ni los permisos.
// Los campos públicos (tipo, nombre visible y descripción pública) se separan de los datos
// privados de contacto (correo y móvil) para que ninguna proyección pública los mezcle.

export const TIPOS_PERFIL = PERFILES_ANUNCIANTE;
export const CAMPOS_PERFIL_PUBLICOS = Object.freeze(['tipo', 'nombreVisible', 'descripcionPublica']);
export const CAMPOS_PERFIL_PRIVADOS = Object.freeze(['contactoCorreo', 'contactoMovil']);
export const CAMPOS_PERFIL = Object.freeze([...CAMPOS_PERFIL_PUBLICOS, ...CAMPOS_PERFIL_PRIVADOS]);

export const MENSAJES_PERFIL = Object.freeze({
  tipo: 'Elige un perfil entre propietario, corredor e inmobiliaria.',
  nombreVisible: 'Escribe un nombre visible de entre 2 y 80 caracteres.',
  descripcionPublica: 'La descripción pública admite hasta 500 caracteres.',
  contactoCorreo: 'Escribe un correo de contacto válido.',
  contactoMovil: 'Escribe tu móvil con código de país, por ejemplo +503 seguido de ocho dígitos.'
});

const LONGITUD_NOMBRE_VISIBLE = Object.freeze({ min: 2, max: 80 });
const LONGITUD_DESCRIPCION_PUBLICA = 500;
const patronMovil = /^\+[1-9]\d{7,14}$/;
const patronUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Un texto de perfil no admite caracteres de control ni ángulos: se muestra en HTML.
const patronTextoInvalido = /[\u0000-\u001f<>]/;

export class ErrorPerfil extends PublicError {
  constructor(campos, valores) {
    super(422, 'Revisa los datos del perfil.');
    this.name = 'ErrorPerfil';
    this.campos = campos;
    this.valores = valores;
  }
}

function compactar(valor) {
  return typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
}

function leerCampo(input, campo) {
  if (!Object.hasOwn(input, campo)) return { presente: false };
  const valor = input[campo];
  // Un valor ausente en JSON no existe; null sí vacía el campo de forma explícita.
  return valor === undefined ? { presente: false } : { presente: true, valor };
}

function validarTipo(valor) {
  if (valor === null) return { valor: null };
  if (typeof valor !== 'string') return { error: MENSAJES_PERFIL.tipo };
  const normalizado = valor.trim().toLowerCase();
  return TIPOS_PERFIL.includes(normalizado) ? { valor: normalizado } : { error: MENSAJES_PERFIL.tipo };
}

function validarNombreVisible(valor) {
  if (valor === null) return { valor: null };
  if (typeof valor !== 'string') return { error: MENSAJES_PERFIL.nombreVisible };
  const texto = compactar(valor);
  const longitud = [...texto].length;
  if (longitud < LONGITUD_NOMBRE_VISIBLE.min || longitud > LONGITUD_NOMBRE_VISIBLE.max
    || patronTextoInvalido.test(texto)) {
    return { error: MENSAJES_PERFIL.nombreVisible };
  }
  return { valor: texto };
}

function validarDescripcionPublica(valor) {
  if (valor === null) return { valor: null };
  if (typeof valor !== 'string') return { error: MENSAJES_PERFIL.descripcionPublica };
  const texto = compactar(valor);
  if ([...texto].length > LONGITUD_DESCRIPCION_PUBLICA || patronTextoInvalido.test(texto)) {
    return { error: MENSAJES_PERFIL.descripcionPublica };
  }
  return { valor: texto || null };
}

function validarContactoCorreo(valor) {
  if (valor === null) return { valor: null };
  if (typeof valor !== 'string') return { error: MENSAJES_PERFIL.contactoCorreo };
  const correo = normalizarCorreo(valor);
  if (!correo) return { valor: null };
  return esCorreoValido(correo) ? { valor: correo } : { error: MENSAJES_PERFIL.contactoCorreo };
}

function validarContactoMovil(valor) {
  if (valor === null) return { valor: null };
  if (typeof valor !== 'string') return { error: MENSAJES_PERFIL.contactoMovil };
  const entrada = compactar(valor);
  if (!entrada) return { valor: null };
  if (entrada.length > 36) return { error: MENSAJES_PERFIL.contactoMovil };
  let movil = entrada.replace(/[() .-]/g, '');
  if (/^[267]\d{7}$/.test(movil)) movil = '+503' + movil;
  return patronMovil.test(movil) ? { valor: movil } : { error: MENSAJES_PERFIL.contactoMovil };
}

const VALIDADORES_PERFIL = Object.freeze({
  tipo: validarTipo,
  nombreVisible: validarNombreVisible,
  descripcionPublica: validarDescripcionPublica,
  contactoCorreo: validarContactoCorreo,
  contactoMovil: validarContactoMovil
});

// Valida una actualización parcial sobre los valores vigentes. Devuelve los valores
// resultantes y un mensaje por campo; un campo con error conserva su valor vigente.
// Los campos que no pertenecen al perfil (rol, permisos, cuenta, correo de la cuenta)
// se ignoran: el servidor nunca los escribe desde esta ruta.
export function validarPerfil(input, actual = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PublicError(422, 'Revisa los datos del perfil.');
  }
  const campos = {};
  const valores = {};
  for (const campo of CAMPOS_PERFIL) {
    valores[campo] = actual[campo] ?? null;
    const leido = leerCampo(input, campo);
    if (!leido.presente) continue;
    const resultado = VALIDADORES_PERFIL[campo](leido.valor);
    if (resultado.error) campos[campo] = resultado.error;
    else valores[campo] = resultado.valor;
  }
  // El tipo y el nombre visible se guardan juntos, también en la restricción de la base.
  if (!campos.tipo && !campos.nombreVisible
    && (valores.tipo !== null) !== (valores.nombreVisible !== null)) {
    campos[valores.tipo !== null ? 'nombreVisible' : 'tipo'] = MENSAJES_PERFIL[
      valores.tipo !== null ? 'nombreVisible' : 'tipo'
    ];
  }
  return { valores, campos };
}

async function ejecutar(consulta, text, params = []) {
  if (typeof consulta === 'function') return consulta(text, params);
  return consulta.query(text, params);
}

const COLUMNA_PERFIL = `
  id::text AS "cuentaId",
  correo,
  correo_verificado_en IS NOT NULL AS "correoVerificado",
  estado,
  perfil_tipo,
  nombre_visible,
  descripcion_publica,
  contacto_correo,
  contacto_movil,
  perfil_actualizado_en`;

function proyectarPerfil(fila) {
  return {
    cuentaId: fila.cuentaId,
    correo: fila.correo,
    correoVerificado: Boolean(fila.correoVerificado),
    verificacionPendiente: !fila.correoVerificado,
    publico: {
      tipo: fila.perfil_tipo ?? null,
      nombreVisible: fila.nombre_visible ?? null,
      descripcionPublica: fila.descripcion_publica ?? null
    },
    privado: {
      contactoCorreo: fila.contacto_correo ?? null,
      contactoMovil: fila.contacto_movil ?? null
    },
    completo: Boolean(fila.perfil_tipo && fila.nombre_visible),
    actualizadoEn: fila.perfil_actualizado_en ?? null
  };
}

// Proyección pública del perfil: solo los campos que pueden aparecer en un anuncio.
export function perfilPublico(perfil) {
  const publico = perfil?.publico ?? {};
  return {
    tipo: publico.tipo ?? null,
    nombreVisible: publico.nombreVisible ?? null,
    descripcionPublica: publico.descripcionPublica ?? null
  };
}

async function leerFilaPerfil(consulta, cuentaId) {
  if (typeof cuentaId !== 'string' || !patronUuid.test(cuentaId)) {
    throw new PublicError(401, 'Inicia sesión para continuar.');
  }
  const { rows } = await ejecutar(consulta, `SELECT ${COLUMNA_PERFIL} FROM cuentas WHERE id = $1::uuid`, [cuentaId]);
  if (rows.length !== 1) throw new PublicError(401, 'Inicia sesión para continuar.');
  if (rows[0].estado !== 'activa') throw new PublicError(403, 'La cuenta no está activa.');
  return rows[0];
}

export async function obtenerPerfil(consulta, cuentaId) {
  return proyectarPerfil(await leerFilaPerfil(consulta, cuentaId));
}

// Guarda una actualización parcial del perfil de la cuenta indicada. La validación ocurre
// antes de escribir; ante un error no se modifica ningún campo y se devuelven los valores
// válidos junto con el mensaje de cada campo con problema.
export async function guardarPerfil(consulta, cuentaId, input, { ahora = new Date() } = {}) {
  const momento = fechaValida(ahora);
  const fila = await leerFilaPerfil(consulta, cuentaId);
  const { valores, campos } = validarPerfil(input, {
    tipo: fila.perfil_tipo,
    nombreVisible: fila.nombre_visible,
    descripcionPublica: fila.descripcion_publica,
    contactoCorreo: fila.contacto_correo,
    contactoMovil: fila.contacto_movil
  });
  if (Object.keys(campos).length) throw new ErrorPerfil(campos, valores);
  const { rows } = await ejecutar(consulta, `
    UPDATE cuentas
    SET perfil_tipo = $2,
        nombre_visible = $3,
        descripcion_publica = $4,
        contacto_correo = $5,
        contacto_movil = $6,
        perfil_actualizado_en = $7
    WHERE id = $1::uuid
    RETURNING ${COLUMNA_PERFIL}
  `, [
    fila.cuentaId,
    valores.tipo,
    valores.nombreVisible,
    valores.descripcionPublica,
    valores.contactoCorreo,
    valores.contactoMovil,
    momento
  ]);
  if (rows.length !== 1) throw new PublicError(401, 'Inicia sesión para continuar.');
  return proyectarPerfil(rows[0]);
}
