import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createPool, databaseUrl } from '../app/db.mjs';

// Migraciones versionadas de PostgreSQL. Cada archivo migraciones/NNN-nombre.sql se aplica dentro
// de una transacción propia y queda registrado en la tabla migraciones junto con su huella SHA-256.
// Un bloqueo consultivo de sesión, con llave fija por base de datos, impide que dos ejecuciones
// simultáneas apliquen la misma migración: la segunda espera el bloqueo y, al obtenerlo, encuentra
// el historial al día y no repite nada. Si el proceso termina, el servidor libera el bloqueo.

export const directorioMigraciones = fileURLToPath(new URL('../migraciones/', import.meta.url));
export const bloqueoMigraciones = [0x43415341, 0x4d494752]; // «CASA» y «MIGR» como dos enteros de 4 bytes
const crearHistorial = esquema => `CREATE TABLE IF NOT EXISTS ${esquema}.migraciones (
  version integer PRIMARY KEY,
  nombre text NOT NULL,
  sha256 text NOT NULL,
  aplicada_en timestamptz NOT NULL DEFAULT now(),
  duracion_ms integer NOT NULL
)`;

const patronMigracion = /^[0-9]{3}-[a-z0-9]+(?:-[a-z0-9]+)*\.sql$/;

// Ejecuta el SQL original dentro de un bloque DO de PL/pgSQL con EXECUTE. PostgreSQL analiza la
// gramática SQL y rechaza por sí mismo el control transaccional dentro del EXECUTE (SQLSTATE
// 0A000), de modo que el ejecutor mantiene la transacción externa y no depende de un analizador
// léxico propio. Los delimitadores de dólar se buscan ausentes en el contenido original.
function envolverMigracion(sql) {
  let sufijo = 0;
  let externo;
  let interno;
  do {
    externo = `$casa_migracion_${sufijo}$`;
    interno = `$casa_sql_${sufijo}$`;
    sufijo++;
  } while (sql.includes(externo) || sql.includes(interno));
  return `DO ${externo}\nBEGIN\n  EXECUTE ${interno}${sql}${interno};\nEND\n${externo};\n`;
}

// Oculta credenciales embebidas en direcciones si un mensaje de error las incluyera.
function redactarCredenciales(texto) {
  return String(texto).replace(/(postgres(?:ql)?:\/\/[^:@/\s]+):[^@/\s]+@/gi, '$1:***@');
}

export function leerMigraciones(directorio = directorioMigraciones) {
  const archivos = readdirSync(directorio).sort();
  const versiones = new Set();
  return archivos.map(archivo => {
    if (!patronMigracion.test(archivo)) throw new Error(`«${archivo}» no sigue el nombre NNN-descripcion.sql de las migraciones.`);
    const version = Number(archivo.slice(0, 3));
    if (versiones.has(version)) throw new Error(`Hay más de una migración con la versión ${version}.`);
    versiones.add(version);
    // Se normaliza el salto de línea para que la huella no dependa del sistema de quien hace checkout.
    const sql = readFileSync(join(directorio, archivo), 'utf8').replaceAll('\r\n', '\n');
    if (!sql.trim()) throw new Error(`La migración ${archivo} está vacía.`);
    return { version, nombre: archivo.slice(4, -4), archivo, sql,
      sha256: createHash('sha256').update(sql).digest('hex') };
  });
}

function comprobarHistorial(aplicadas, migraciones) {
  for (const fila of aplicadas) {
    const migracion = migraciones.find(m => m.version === fila.version);
    if (!migracion) throw new Error(`La versión ${fila.version} aplicada en la base no existe entre los archivos de migración.`);
    if (migracion.sha256 !== fila.sha256) throw new Error(`La migración ${migracion.archivo} cambió después de aplicarse. Restaura su contenido original.`);
  }
}

async function tomarBloqueo(client, esperaMs) {
  const limite = Date.now() + esperaMs;
  for (;;) {
    const { rows: [fila] } = await client.query('SELECT pg_try_advisory_lock($1, $2) AS tomado', bloqueoMigraciones);
    if (fila.tomado) return;
    if (Date.now() >= limite) throw new Error(`Otra migración está en curso en esta base. Se esperó ${esperaMs} ms y no quedó libre.`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

async function aplicar(client, migracion, esquema) {
  const inicio = Date.now();
  await client.query('BEGIN');
  try {
    // Cada archivo empieza en el destino original incluso si el anterior usó SET.
    await client.query("SELECT pg_catalog.set_config('search_path', $1, true)", [`${esquema}, public`]);
    // El ajuste dura lo que la transacción: si el archivo la cerrara, dejaría de valer «1».
    await client.query("SET LOCAL casa.migrando = '1'");
    await client.query(envolverMigracion(migracion.sql));
    const { rows: [estado] } = await client.query("SELECT pg_catalog.current_setting('casa.migrando', true) AS valor");
    if (estado.valor !== '1') throw new Error('la migración alteró la transacción externa del ejecutor');
    await client.query(`INSERT INTO ${esquema}.migraciones (version, nombre, sha256, duracion_ms) VALUES ($1, $2, $3, $4)`,
      [migracion.version, migracion.nombre, migracion.sha256, Date.now() - inicio]);
    const confirmacion = await client.query('COMMIT');
    if (confirmacion.command !== 'COMMIT') throw new Error('PostgreSQL revirtió la migración.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw new Error(`La migración ${migracion.archivo} falló y no se aplicó: ${redactarCredenciales(error.message)}`, { cause: error });
  }
}

// La aplicación solo opera sobre las tablas de negocio. El historial y el esquema
// pertenecen al rol que aplica las migraciones, también en volúmenes ya inicializados.
async function configurarAplicacion(client, clave, esquema) {
  const tablas = ['cuentas', 'responsables', 'casas', 'anuncios', 'versiones_anuncio', 'importaciones_piloto', 'consultas', 'citas', 'tokens_cuenta', 'sesiones', 'solicitudes_revision', 'decisiones_revision', 'reportes_anuncio', 'acciones_moderacion', 'cambios_disponibilidad', 'medios', 'fotos_procesadas', 'galeria_fotos', 'trabajos_medios', 'control_consumo_medios', 'avisos_retiro', 'derechos_premium', 'historial_premium', 'solicitudes_premium'].map(tabla => `${esquema}.${tabla}`);
  const tablasSql = tablas.join(', ');
  await client.query('BEGIN');
  try {
    await client.query('SET LOCAL search_path = pg_catalog');
    await client.query(`DO $$
      BEGIN
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'casa_app') THEN
          CREATE ROLE casa_app LOGIN;
        END IF;
        IF EXISTS (SELECT FROM pg_roles r WHERE rolname = 'casa_app' AND (
          rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls
          OR EXISTS (SELECT FROM pg_auth_members WHERE member = r.oid)
          OR EXISTS (SELECT FROM pg_shdepend WHERE refclassid = 'pg_authid'::regclass
                       AND refobjid = r.oid AND deptype = 'o')
        )) OR has_database_privilege('casa_app', current_database(), 'CREATE') THEN
          RAISE EXCEPTION 'El rol casa_app ya existe con privilegios incompatibles';
        END IF;
      END $$`);
    const { rows: [permisos] } = await client.query(
      "SELECT has_schema_privilege('casa_app', $1::regnamespace::oid, 'CREATE') AS crear", [esquema]);
    if (permisos.crear) throw new Error('El rol casa_app tiene permisos de creación en el esquema de destino.');
    await client.query(`GRANT USAGE ON SCHEMA ${esquema} TO casa_app`);
    await client.query(`REVOKE ALL PRIVILEGES ON ${tablasSql}, ${esquema}.migraciones FROM casa_app`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${tablasSql} TO casa_app`);
    const { rows: [historial] } = await client.query(`SELECT
      has_table_privilege('casa_app', $1::text, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      OR has_any_column_privilege('casa_app', $1::text, 'SELECT, INSERT, UPDATE, REFERENCES') AS acceso`,
    [`${esquema}.migraciones`]);
    if (historial.acceso) throw new Error('El rol casa_app conserva permisos sobre el historial de migraciones.');
    const { rows: permisosExcesivos } = await client.query(`SELECT tabla FROM unnest($1::text[]) AS tabla
      WHERE has_table_privilege('casa_app', tabla,
        'TRUNCATE, REFERENCES, TRIGGER, MAINTAIN, SELECT WITH GRANT OPTION, INSERT WITH GRANT OPTION,
        UPDATE WITH GRANT OPTION, DELETE WITH GRANT OPTION')
        OR has_any_column_privilege('casa_app', tabla,
          'REFERENCES, SELECT WITH GRANT OPTION, INSERT WITH GRANT OPTION, UPDATE WITH GRANT OPTION')`, [tablas]);
    if (permisosExcesivos.length) {
      throw new Error('El rol casa_app conserva permisos adicionales sobre las tablas de negocio.');
    }
    const { rows: [{ sentencia }] } = await client.query(
      "SELECT format('ALTER ROLE casa_app LOGIN PASSWORD %L', $1::text) AS sentencia", [clave]);
    try { await client.query(sentencia); }
    catch { throw new Error('No se pudo configurar la contraseña de casa_app.'); }
    const confirmacion = await client.query('COMMIT');
    if (confirmacion.command !== 'COMMIT') throw new Error('PostgreSQL revirtió la configuración de casa_app.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

// Aplica las migraciones pendientes con las consultas del grupo `db` y devuelve las que aplicó.
export async function migrar(db, { directorio = directorioMigraciones, esperaBloqueoMs = 30_000, claveAplicacion } = {}) {
  const migraciones = leerMigraciones(directorio);
  const client = await db.connect();
  let bloqueado = false;
  let sana = true;
  try {
    await tomarBloqueo(client, esperaBloqueoMs);
    bloqueado = true;
    // El identificador viene citado por PostgreSQL, nunca de SQL concatenado por el llamador.
    const { rows: [{ esquema }] } = await client.query(
      'SELECT pg_catalog.quote_ident(pg_catalog.current_schema()) AS esquema');
    if (!esquema) throw new Error('No hay un esquema de destino en la conexión de migración.');
    await client.query(crearHistorial(esquema));
    const { rows: aplicadas } = await client.query(`SELECT version, nombre, sha256 FROM ${esquema}.migraciones ORDER BY version`);
    comprobarHistorial(aplicadas, migraciones);
    const hechas = new Set(aplicadas.map(fila => fila.version));
    const resultado = { aplicadas: [], previas: aplicadas.map(fila => fila.version) };
    for (const migracion of migraciones) {
      if (hechas.has(migracion.version)) continue;
      await aplicar(client, migracion, esquema);
      resultado.aplicadas.push(migracion.version);
    }
    if (claveAplicacion !== undefined) await configurarAplicacion(client, claveAplicacion, esquema);
    return resultado;
  } finally {
    if (bloqueado) {
      // Si la conexión cayó, el servidor ya liberó el bloqueo; la sesión no vuelve al grupo.
      try { await client.query('SELECT pg_advisory_unlock($1, $2)', bloqueoMigraciones); }
      catch { sana = false; }
    }
    client.release(sana ? undefined : true);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Uso: DATABASE_URL=postgresql://... node tools/migrar.mjs
  let db;
  try {
    const url = databaseUrl();
    const configurar = process.argv.includes('--configurar-app');
    const claveAplicacion = configurar ? process.env.POSTGRES_APP_PASSWORD : undefined;
    if (configurar) {
      const direccion = new URL(url);
      if (!claveAplicacion || !/^[a-zA-Z0-9._~-]+$/.test(claveAplicacion)
        || claveAplicacion === decodeURIComponent(direccion.password) || direccion.username === 'casa_app') {
        throw new Error('Define POSTGRES_APP_PASSWORD con una clave válida y distinta de la del rol de migración.');
      }
    }
    db = createPool(url);
    const { aplicadas, previas } = await migrar(db, { claveAplicacion });
    console.log(JSON.stringify({ aplicadas, versiones: [...previas, ...aplicadas].sort((a, b) => a - b) }));
  } catch (error) {
    console.error('Migración no completada: ' + error.message);
    process.exitCode = 1;
  } finally {
    await db?.close();
  }
}
