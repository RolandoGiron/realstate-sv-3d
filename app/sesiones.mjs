import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { esCorreoValido, normalizarCorreo, verificarContrasena } from './cuentas.mjs';

// Ingreso, lectura, cookie y revocación de sesiones. La sesión guarda solo la huella SHA-256
// del identificador opaco; la versión de T-011 se contrasta con la cuenta en cada lectura
// para que restablecer la contraseña invalide las sesiones anteriores.
export const DURACION_SESION_MS = 30 * 24 * 60 * 60 * 1000;
export const COOKIE_SESION = 'casa_sesion';
const patronToken = /^[A-Za-z0-9_-]{32,128}$/;
// Hash ficticio con parámetros Argon2id reales para igualar el trabajo ante un correo inexistente.
const HASH_FICTICIO = '$argon2id$v=19$m=19456,t=2,p=1$BwcHBwcHBwcHBwcHBwcHBw$iFRH44WfUR6mcLDJhn5JBPxG35vVhwjc8F1xYrZR5r4';

export function generarTokenSesion() {
  return randomBytes(32).toString('base64url');
}

export function huellaSesion(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function tokenCsrfSesion(token) {
  if (typeof token !== 'string' || !patronToken.test(token)) return null;
  return createHmac('sha256', token).update('casa-abierta:csrf:v1').digest('base64url');
}

function fechaValida(valor) {
  const fecha = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
  if (Number.isNaN(fecha.getTime())) throw new TypeError('La fecha del reloj no es válida.');
  return fecha;
}

export function tokenSesionDeSolicitud(req) {
  const cabecera = req?.headers?.cookie;
  if (typeof cabecera !== 'string' || !cabecera) return null;
  let encontrado = null;
  for (const parte of cabecera.split(';')) {
    const indice = parte.indexOf('=');
    if (indice < 0) continue;
    if (parte.slice(0, indice).trim() !== COOKIE_SESION) continue;
    const valor = parte.slice(indice + 1).trim();
    if (encontrado !== null || !patronToken.test(valor)) return null;
    encontrado = valor;
  }
  return encontrado;
}

export function tokenCsrfDeSolicitud(req) {
  const token = tokenSesionDeSolicitud(req);
  return token ? tokenCsrfSesion(token) : null;
}

export function csrfValido(req, tokenSesion) {
  const recibido = req?.headers?.['x-csrf-token'];
  if (typeof recibido !== 'string' || typeof tokenSesion !== 'string') return false;
  const esperado = tokenCsrfSesion(tokenSesion);
  if (!esperado) return false;
  const a = Buffer.from(recibido, 'utf8');
  const b = Buffer.from(esperado, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function cookieSesion(token, expiraEn, ahora = new Date()) {
  if (typeof token !== 'string' || !patronToken.test(token)) {
    throw new TypeError('El identificador de sesión no es válido.');
  }
  const expira = fechaValida(expiraEn);
  const momento = fechaValida(ahora);
  const segundos = Math.max(0, Math.floor((expira.getTime() - momento.getTime()) / 1000));
  return `${COOKIE_SESION}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${segundos}; Expires=${expira.toUTCString()}`;
}

export function cookieSesionExpirada() {
  return `${COOKIE_SESION}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

export async function crearSesion(pool, {
  cuentaId,
  ahora = new Date(),
  duracionMs = DURACION_SESION_MS
} = {}) {
  if (typeof cuentaId !== 'string' || !cuentaId) throw new TypeError('La sesión necesita una cuenta.');
  const momento = fechaValida(ahora);
  if (!Number.isFinite(duracionMs) || duracionMs <= 0) throw new TypeError('La duración de la sesión no es válida.');
  const { rows: [cuenta] } = await pool.query(
    'SELECT id, version_sesiones FROM cuentas WHERE id = $1',
    [cuentaId]
  );
  if (!cuenta) throw new TypeError('La cuenta de la sesión no existe.');
  const token = generarTokenSesion();
  const expira = new Date(momento.getTime() + duracionMs);
  await pool.query(
    `INSERT INTO sesiones (cuenta_id, huella, version_sesiones, creado_en, expira_en)
     VALUES ($1, $2, $3, $4, $5)`,
    [cuenta.id, huellaSesion(token), cuenta.version_sesiones, momento, expira]
  );
  return { token, expiraEn: expira, versionSesiones: cuenta.version_sesiones };
}

export async function iniciarSesion(pool, {
  correo: entradaCorreo,
  contrasena,
  ahora = new Date(),
  duracionMs = DURACION_SESION_MS,
  tokenAnterior = null
} = {}) {
  const correo = normalizarCorreo(entradaCorreo);
  const momento = fechaValida(ahora);
  if (!Number.isFinite(duracionMs) || duracionMs <= 0) throw new TypeError('La duración de la sesión no es válida.');
  let fila = null;
  if (esCorreoValido(correo)) {
    const { rows } = await pool.query(
      `SELECT id, rol, correo_verificado_en IS NOT NULL AS correo_verificado,
              contrasena_hash, version_sesiones
       FROM cuentas WHERE correo = $1 AND estado = 'activa'`,
      [correo]
    );
    fila = rows[0] || null;
  }
  // Se verifica siempre con Argon2id, incluso sin cuenta o con contraseña mal formada,
  // para no distinguir credenciales inválidas por tiempo de respuesta.
  const clave = typeof contrasena === 'string' ? contrasena : '';
  const valida = await verificarContrasena(clave, fila?.contrasena_hash || HASH_FICTICIO);
  if (!fila || !fila.contrasena_hash || !valida) return null;

  const token = generarTokenSesion();
  const expira = new Date(momento.getTime() + duracionMs);
  const huella = huellaSesion(token);
  const resultado = await pool.transaction(async q => {
    const { rows } = await q(
      `SELECT id, rol, correo_verificado_en IS NOT NULL AS correo_verificado,
              contrasena_hash, version_sesiones
       FROM cuentas
       WHERE id = $1 AND contrasena_hash = $2 AND estado = 'activa'
       FOR UPDATE`,
      [fila.id, fila.contrasena_hash]
    );
    if (rows.length !== 1) return null;
    const cuenta = rows[0];
    // La rotación reemplaza la sesión que traía la cookie por un identificador nuevo.
    if (typeof tokenAnterior === 'string' && patronToken.test(tokenAnterior)) {
      await q(
        `UPDATE sesiones
         SET revocada_en = $2
         WHERE huella = $1 AND revocada_en IS NULL`,
        [huellaSesion(tokenAnterior), momento]
      );
    }
    await q(
      `INSERT INTO sesiones (cuenta_id, huella, version_sesiones, creado_en, expira_en)
       VALUES ($1, $2, $3, $4, $5)`,
      [cuenta.id, huella, cuenta.version_sesiones, momento, expira]
    );
    return {
      token,
      expiraEn: expira,
      versionSesiones: cuenta.version_sesiones,
      usuario: {
        cuentaId: cuenta.id,
        rol: cuenta.rol,
        correoVerificado: cuenta.correo_verificado
      }
    };
  });
  if (!resultado) return null;
  return { ...resultado, csrfToken: tokenCsrfSesion(resultado.token) };
}

export async function leerSesion(pool, { token, ahora = new Date() } = {}) {
  if (typeof token !== 'string' || !patronToken.test(token)) return null;
  const momento = fechaValida(ahora);
  const { rows } = await pool.query(
    `SELECT c.id AS cuenta_id, c.rol, c.correo_verificado_en IS NOT NULL AS correo_verificado
     FROM sesiones s
     JOIN cuentas c ON c.id = s.cuenta_id
     WHERE s.huella = $1
       AND s.revocada_en IS NULL
       AND s.expira_en > $2
       AND s.version_sesiones = c.version_sesiones
     LIMIT 1`,
    [huellaSesion(token), momento]
  );
  if (rows.length !== 1) return null;
  const fila = rows[0];
  return {
    cuentaId: fila.cuenta_id,
    rol: fila.rol,
    correoVerificado: fila.correo_verificado
  };
}

export async function usuarioDeSesion(req, contexto = req?.contextoSesiones) {
  const token = tokenSesionDeSolicitud(req);
  if (!token || !contexto) return null;
  const pool = typeof contexto.obtenerPool === 'function' ? contexto.obtenerPool() : contexto.pool;
  if (!pool) return null;
  const ahora = typeof contexto.ahora === 'function' ? contexto.ahora() : (contexto.ahora ?? new Date());
  return leerSesion(pool, { token, ahora });
}

export async function revocarSesion(pool, { token, ahora = new Date() } = {}) {
  if (typeof token !== 'string' || !patronToken.test(token)) return false;
  const momento = fechaValida(ahora);
  const resultado = await pool.query(
    `UPDATE sesiones
     SET revocada_en = $2
     WHERE huella = $1 AND revocada_en IS NULL`,
    [huellaSesion(token), momento]
  );
  return resultado.rowCount === 1;
}
