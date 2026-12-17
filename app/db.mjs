import pg from 'pg';

// Grupo de conexiones a PostgreSQL para el almacenamiento de varias cuentas. El piloto
// sigue leyendo SQLite desde app/registro.mjs: este módulo no abre nada al importarse y
// solo crea el grupo quien lo solicita. Toda consulta pasa por parámetros $1, $2…

const cerrado = 'El grupo de conexiones de PostgreSQL está cerrado.';

function validar(text, params) {
  if (typeof text !== 'string' || !text.trim()) throw new TypeError('La consulta debe ser texto SQL.');
  // Un arreglo obliga a usar marcadores: no se acepta un objeto de configuración ni un valor suelto.
  if (!Array.isArray(params)) throw new TypeError('Los parámetros de la consulta deben ir en un arreglo.');
}

export function databaseUrl(env = process.env) {
  const url = env.DATABASE_URL;
  if (typeof url !== 'string' || !url.trim()) throw new Error('Falta DATABASE_URL con la dirección de PostgreSQL.');
  let direccion;
  try { direccion = new URL(url); }
  catch { throw new Error('DATABASE_URL no es una dirección válida.'); }
  if (!['postgres:', 'postgresql:'].includes(direccion.protocol)) throw new Error('DATABASE_URL debe comenzar por postgresql://.');
  return url;
}

// Acepta una dirección `postgresql://usuario:clave@servidor:5432/base` o la configuración de pg.
export function createPool(config = databaseUrl()) {
  const options = typeof config === 'string' ? { connectionString: config } : { ...config };
  if (typeof options.connectionString !== 'string' || !options.connectionString) throw new Error('Falta la dirección de PostgreSQL.');
  const pool = new pg.Pool({ max: 10, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, ...options });
  let fin = false;
  // Un cliente inactivo que pierde la conexión emite «error» en el grupo; sin receptor, Node detendría el proceso.
  // Solo se registra el código: nunca la dirección ni la clave.
  pool.on('error', error => console.error('Error de PostgreSQL:', error.code || error.cause?.code || error.name));

  function comprobarAbierto() { if (fin) throw new Error(cerrado); }

  async function query(text, params = []) {
    comprobarAbierto();
    validar(text, params);
    return pool.query(text, params);
  }

  // Ejecuta la función dentro de una transacción sobre una conexión propia. Si la conexión falla,
  // el servidor revierte al cerrar la sesión y la conexión se descarta en lugar de volver al grupo.
  async function transaction(trabajo) {
    comprobarAbierto();
    if (typeof trabajo !== 'function') throw new TypeError('La transacción necesita una función.');
    const client = await pool.connect();
    let sana = true;
    let fase = 'inicio';
    const consulta = (text, params = []) => { validar(text, params); return client.query(text, params); };
    try {
      await client.query('BEGIN');
      fase = 'cuerpo';
      const resultado = await trabajo(consulta);
      fase = 'confirmar';
      const confirmacion = await client.query('COMMIT');
      if (confirmacion.command !== 'COMMIT') {
        throw new Error('PostgreSQL revirtió la transacción sin confirmarla.');
      }
      return resultado;
    } catch (error) {
      if (fase === 'cuerpo') {
        try { await client.query('ROLLBACK'); }
        catch { sana = false; }
      } else {
        // Falló BEGIN o COMMIT: el estado de la conexión ya no es confiable aunque ROLLBACK responda.
        sana = false;
        try { await client.query('ROLLBACK'); }
        catch {}
      }
      throw error;
    } finally {
      client.release(sana ? undefined : true);
    }
  }

  // Espera a que se devuelvan las conexiones en uso y cierra todas. Repetirlo no tiene efecto.
  async function close() {
    if (fin) return;
    fin = true;
    await pool.end();
  }

  return {
    query,
    transaction,
    connect: () => { comprobarAbierto(); return pool.connect(); },
    close,
    get cerrado() { return fin; }
  };
}
