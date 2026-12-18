import { createHash, randomBytes } from 'node:crypto';

// Lectura y emisión de sesiones para comprobar la versión de T-011. T-012 añade el ingreso,
// la cookie y la revocación; esta base ya rechaza en cada lectura cualquier sesión emitida
// con una versión anterior a la cuenta, como ocurre tras restablecer la contraseña.
export const DURACION_SESION_MS = 30 * 24 * 60 * 60 * 1000;
const patronToken = /^[A-Za-z0-9_-]{32,128}$/;

export function generarTokenSesion() {
  return randomBytes(32).toString('base64url');
}

export function huellaSesion(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function fechaValida(valor) {
  const fecha = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
  if (Number.isNaN(fecha.getTime())) throw new TypeError('La fecha del reloj no es válida.');
  return fecha;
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
