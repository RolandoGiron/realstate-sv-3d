import pg from 'pg';

// Grupo de conexiones a PostgreSQL para el almacenamiento de varias cuentas. El piloto
// sigue leyendo SQLite desde app/registro.mjs: este módulo no abre nada al importarse y
// solo crea el grupo quien lo solicita. Toda consulta pasa por parámetros $1, $2…

const cerrado = 'El grupo de conexiones de PostgreSQL está cerrado.';
const poolsEnsayo = new WeakSet();

function mismaBase(actual, esperada) {
  if (!actual || !esperada) return false;
  try {
    const a = new URL(actual);
    const e = new URL(esperada);
    const parametrosUnicos = url => {
      const vistos = new Set();
      for (const [key] of url.searchParams) {
        if (vistos.has(key)) return false;
        vistos.add(key);
      }
      return true;
    };
    // pg interpreta algunos parámetros repetidos usando un solo valor. Rechazarlos
    // evita que la comparación ordenada autorice un destino efectivo distinto.
    if (!parametrosUnicos(a) || !parametrosUnicos(e)) return false;
    const params = url => JSON.stringify([...url.searchParams]
      .filter(([key]) => key !== 'options')
      .sort(([keyA, valueA], [keyB, valueB]) => keyA.localeCompare(keyB) || valueA.localeCompare(valueB)));
    return a.protocol === e.protocol && a.host === e.host && a.username === e.username
      && a.password === e.password && a.pathname === e.pathname && params(a) === params(e);
  } catch {
    return false;
  }
}

export function esPoolEnsayo(pool) {
  return poolsEnsayo.has(pool);
}

function validar(text, params) {
  if (typeof text !== 'string' || !text.trim()) throw new TypeError('La consulta debe ser texto SQL.');
  // Un arreglo obliga a usar marcadores: no se acepta un objeto de configuración ni un valor suelto.
  if (!Array.isArray(params)) throw new TypeError('Los parámetros de la consulta deben ir en un arreglo.');
}

function validarTransaccion(sql) {
  // Solo se leen las primeras palabras. El protocolo extendido de PostgreSQL se
  // encarga de rechazar varias sentencias en una misma consulta.
  const inicio = /[ \t\r\n\f\v]+|--[^\r\n]*|\/\*|;|[a-z_][a-z0-9_$]*/iy;
  const comentario = /\/\*|\*\//g;
  const palabras = [];
  while (palabras.length < 3) {
    const token = inicio.exec(sql)?.[0];
    if (!token || (token === ';' && palabras.length)) break;
    if (token === '/*') {
      let nivel = 1;
      comentario.lastIndex = inicio.lastIndex;
      while (nivel) {
        const marca = comentario.exec(sql)?.[0];
        if (!marca) return; // PostgreSQL rechazará el comentario incompleto.
        nivel += marca === '/*' ? 1 : -1;
      }
      inicio.lastIndex = comentario.lastIndex;
    } else if (/^[a-z_]/i.test(token)) {
      palabras.push(token.toUpperCase());
    }
  }
  const [comando, segundo, tercero] = palabras;
  const rollbackLocal = segundo === 'TO' || (['WORK', 'TRANSACTION'].includes(segundo) && tercero === 'TO');
  if (['BEGIN', 'START', 'COMMIT', 'END', 'ABORT'].includes(comando)
    || (comando === 'ROLLBACK' && !rollbackLocal) || (comando === 'PREPARE' && segundo === 'TRANSACTION')) {
    throw new Error('El grupo de conexiones controla la transacción.');
  }
}

function prepararConsulta(text, params) {
  validar(text, params);
  validarTransaccion(text);
  return { text, values: params, queryMode: 'extended' };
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
  const pendientes = new Set();
  let cierre;
  // Un cliente inactivo que pierde la conexión emite «error» en el grupo; sin receptor, Node detendría el proceso.
  // Solo se registra el código: nunca la dirección ni la clave.
  pool.on('error', error => console.error('Error de PostgreSQL:', error.code || error.cause?.code || error.name));

  function comprobarAbierto() { if (cierre) throw new Error(cerrado); }

  function seguir(operacion) {
    pendientes.add(operacion);
    const terminar = () => pendientes.delete(operacion);
    operacion.then(terminar, terminar);
    return operacion;
  }

  async function query(text, params = []) {
    comprobarAbierto();
    return seguir(pool.query(prepararConsulta(text, params)));
  }

  // Ejecuta la función dentro de una transacción sobre una conexión propia. Si la conexión falla,
  // el servidor revierte al cerrar la sesión y la conexión se descarta en lugar de volver al grupo.
  async function transaction(trabajo) {
    comprobarAbierto();
    if (typeof trabajo !== 'function') throw new TypeError('La transacción necesita una función.');
    return seguir(ejecutarTransaccion(trabajo));
  }

  async function prestarConexion(descartar = false) {
    const client = await pool.connect();
    const liberar = client.release.bind(client);
    let errorConexion;
    // pg-pool deja de escuchar errores mientras la conexión está prestada.
    const registrarError = error => { errorConexion = error; };
    client.on('error', registrarError);
    client.release = error => {
      client.removeListener('error', registrarError);
      liberar(error || errorConexion || descartar);
    };
    return client;
  }

  async function ejecutarTransaccion(trabajo) {
    const client = await prestarConexion();
    let sana = true;
    let fase = 'inicio';
    async function consulta(text, params = []) {
      if (fase !== 'cuerpo') throw new Error('La transacción ya no está activa.');
      return client.query(prepararConsulta(text, params));
    }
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
      const falloEnCuerpo = fase === 'cuerpo';
      fase = 'fallida';
      if (falloEnCuerpo) {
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

  // Drena el trabajo aceptado, incluso el que todavía espera una conexión.
  function close() {
    cierre ??= Promise.allSettled(pendientes).then(() => pool.end());
    return cierre;
  }

  function connect() {
    comprobarAbierto();
    // El migrador controla la sesión reservada. Al liberarla se descarta cualquier
    // estado de sesión o transacción abierta antes de aceptar consultas del grupo.
    return seguir(prestarConexion(true));
  }

  const facade = {
    query,
    transaction,
    connect,
    close,
    get cerrado() { return Boolean(cierre); }
  };
  // Una configuración de pg puede sustituir el transporte (stream) aun cuando
  // connectionString coincida. Solo una URL directa puede identificar el ensayo.
  if (typeof config === 'string' && mismaBase(config, process.env.TEST_DATABASE_URL)) poolsEnsayo.add(facade);
  return facade;
}
