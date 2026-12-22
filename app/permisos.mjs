import { createPool, databaseUrl } from './db.mjs';
import { PublicError } from './registro.mjs';

// T-013: autorización de operaciones privadas. Cada llamada consulta la cuenta y la casa
// en PostgreSQL; nunca confía en rol, permisos, correo verificado ni pertenencia enviados
// por el cliente. Las escrituras críticas pueden pasar la consulta de su transacción y
// `bloquear: true` para revalidar y bloquear la cuenta y la casa dentro de la misma transacción.

export const ROL_ANUNCIANTE = 'anunciante';
export const ROL_ADMINISTRADOR = 'administrador';
// Propietario, corredor e inmobiliaria comparten el rol y los permisos de anunciante.
export const PERFILES_ANUNCIANTE = Object.freeze(['propietario', 'corredor', 'inmobiliaria']);

export const ACCIONES_CASA = Object.freeze({
  leer: Object.freeze({ permiso: 'gestionar-propiedades' }),
  editar: Object.freeze({ permiso: 'gestionar-propiedades' }),
  medios: Object.freeze({ permiso: 'gestionar-propiedades' }),
  publicar: Object.freeze({ permiso: 'publicar', requiereCorreoVerificado: true }),
  consultas: Object.freeze({ permiso: 'recibir-consultas' }),
  citas: Object.freeze({ permiso: 'gestionar-citas' })
});

const ALIAS_ACCIONES = new Map([
  ['leer', 'leer'], ['lectura', 'leer'], ['ver', 'leer'], ['consultar', 'leer'],
  ['gestionar-propiedades', 'editar'],
  ['editar', 'editar'], ['edicion', 'editar'], ['actualizar', 'editar'],
  ['borrador', 'editar'], ['guardar', 'editar'], ['gestionar', 'editar'],
  ['medios', 'medios'], ['subir-medios', 'medios'],
  ['publicar', 'publicar'], ['publicacion', 'publicar'], ['enviar', 'publicar'],
  ['enviar-publicacion', 'publicar'], ['enviar-a-publicacion', 'publicar'],
  ['consultas', 'consultas'], ['recibir-consultas', 'consultas'],
  ['citas', 'citas'], ['gestionar-citas', 'citas']
]);

const patronUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esConsulta(valor) {
  return typeof valor === 'function' || (valor && typeof valor.query === 'function');
}

async function ejecutar(consulta, text, params = []) {
  if (typeof consulta === 'function') return consulta(text, params);
  return consulta.query(text, params);
}

function resolverContexto(opciones) {
  if (opciones === undefined || opciones === null) {
    const db = createPool(databaseUrl());
    return { consulta: db, propio: true, bloquear: false };
  }
  if (esConsulta(opciones)) {
    return { consulta: opciones, propio: false, bloquear: false };
  }
  if (typeof opciones !== 'object' || Array.isArray(opciones)) {
    throw new TypeError('Las opciones de autorización no son válidas.');
  }
  const bloquear = opciones.bloquear === 'actualizar' ? 'actualizar' : Boolean(opciones.bloquear);
  if (esConsulta(opciones.consulta)) return { consulta: opciones.consulta, propio: false, bloquear };
  if (esConsulta(opciones.db)) return { consulta: opciones.db, propio: false, bloquear };
  if (esConsulta(opciones.pool)) return { consulta: opciones.pool, propio: false, bloquear };
  if (typeof opciones.obtenerPool === 'function') {
    return { consulta: opciones.obtenerPool(), propio: false, bloquear };
  }
  const db = createPool(databaseUrl());
  return { consulta: db, propio: true, bloquear };
}

function comprobarUsuario(usuario) {
  if (!usuario || typeof usuario !== 'object' || Array.isArray(usuario)
    || typeof usuario.cuentaId !== 'string' || !patronUuid.test(usuario.cuentaId)) {
    throw new PublicError(401, 'Inicia sesión para continuar.');
  }
}

function normalizarAccion(accion) {
  if (typeof accion !== 'string' || !accion.trim()) return null;
  return ALIAS_ACCIONES.get(accion.trim().toLowerCase()) || null;
}

async function leerCuenta(contexto, cuentaId) {
  const bloqueo = contexto.bloquear === 'actualizar' ? ' FOR UPDATE'
    : contexto.bloquear ? ' FOR SHARE' : '';
  const { rows } = await ejecutar(contexto.consulta, `
    SELECT id::text AS "cuentaId",
           rol,
           permisos,
           estado,
           correo_verificado_en IS NOT NULL AS "correoVerificado"
    FROM cuentas
    WHERE id = $1::uuid
    ${bloqueo}
  `, [cuentaId]);
  return rows[0] || null;
}

async function cerrarContexto(contexto) {
  if (contexto.propio && typeof contexto.consulta.close === 'function') {
    await contexto.consulta.close();
  }
}

// Devuelve la cuenta activa o lanza 401/403. Se usa en vistas privadas que no operan sobre una casa.
export async function exigirCuentaActiva(usuario, opciones = {}) {
  comprobarUsuario(usuario);
  const contexto = resolverContexto(opciones);
  try {
    const cuenta = await leerCuenta(contexto, usuario.cuentaId);
    if (!cuenta) throw new PublicError(401, 'Inicia sesión para continuar.');
    if (cuenta.estado !== 'activa') throw new PublicError(403, 'La cuenta no está activa.');
    return cuenta;
  } finally {
    await cerrarContexto(contexto);
  }
}

// Restringe las vistas y operaciones administrativas al rol administrativo vigente en PostgreSQL.
export async function autorizarAdministrador(usuario, opciones = {}) {
  const cuenta = await exigirCuentaActiva(usuario, opciones);
  if (cuenta.rol !== ROL_ADMINISTRADOR) {
    throw new PublicError(403, 'No tienes acceso a la administración.');
  }
  return cuenta;
}

export async function autorizarCasa(usuario, casaId, accion, opciones = {}) {
  comprobarUsuario(usuario);
  const nombreAccion = normalizarAccion(accion);
  if (!nombreAccion) throw new PublicError(400, 'Acción de casa no válida.');
  const requisito = ACCIONES_CASA[nombreAccion];
  const contexto = resolverContexto(opciones);
  try {
    const cuenta = await leerCuenta(contexto, usuario.cuentaId);
    if (!cuenta) throw new PublicError(401, 'Inicia sesión para continuar.');
    if (cuenta.estado !== 'activa') throw new PublicError(403, 'La cuenta no está activa.');
    if (!Array.isArray(cuenta.permisos) || !cuenta.permisos.includes(requisito.permiso)) {
      throw new PublicError(403, 'No tienes permisos para realizar esta acción.');
    }
    if (typeof casaId !== 'string' || !patronUuid.test(casaId)) {
      throw new PublicError(404, 'Casa no encontrada.');
    }
    const bloqueoCasa = contexto.bloquear ? ' FOR UPDATE OF ca, an' : '';
    const { rows } = await ejecutar(contexto.consulta, `
      SELECT ca.id::text AS "casaId",
             ca.cuenta_id::text AS "cuentaId",
             ca.titulo,
             ca.creado_en AS "creadoEn",
             an.alias,
             an.disponible,
             an.version_aprobada_id::text AS "versionAprobadaId",
             an.version_pendiente_id::text AS "versionPendienteId",
             ultima.id::text AS "versionId",
             ultima.numero AS "versionNumero",
             ultima.estado AS "versionEstado",
             ultima.titulo AS "versionTitulo",
             ultima.descripcion AS "versionDescripcion",
             ultima.responsable_id::text AS "responsableId",
             ultima.creado_en AS "versionCreadaEn",
             ultima.actualizado_en AS "versionActualizadaEn"
      FROM casas ca
      JOIN anuncios an ON an.casa_id = ca.id AND an.cuenta_id = ca.cuenta_id
      LEFT JOIN LATERAL (
        SELECT ve.id, ve.numero, ve.estado, ve.titulo, ve.descripcion,
               ve.responsable_id, ve.creado_en, ve.actualizado_en
        FROM versiones_anuncio ve
        WHERE ve.casa_id = ca.id AND ve.cuenta_id = ca.cuenta_id
        ORDER BY ve.numero DESC, ve.id DESC
        LIMIT 1
      ) ultima ON true
      WHERE ca.id = $1::uuid AND ca.cuenta_id = $2::uuid
      ${bloqueoCasa}
    `, [casaId, cuenta.cuentaId]);
    if (rows.length !== 1) throw new PublicError(404, 'Casa no encontrada.');
    if (requisito.requiereCorreoVerificado
      && (!cuenta.correoVerificado || usuario.correoVerificado !== true)) {
      throw new PublicError(403, 'Verifica tu correo antes de enviar a publicación.');
    }
    const fila = rows[0];
    const version = fila.versionId ? {
      versionId: fila.versionId,
      numero: fila.versionNumero,
      estado: fila.versionEstado,
      titulo: fila.versionTitulo,
      descripcion: fila.versionDescripcion,
      responsableId: fila.responsableId,
      creadoEn: fila.versionCreadaEn,
      actualizadoEn: fila.versionActualizadaEn
    } : null;
    return {
      casaId: fila.casaId,
      cuentaId: fila.cuentaId,
      titulo: fila.titulo,
      creadoEn: fila.creadoEn,
      alias: fila.alias,
      disponible: fila.disponible,
      versionAprobadaId: fila.versionAprobadaId,
      versionPendienteId: fila.versionPendienteId,
      versionId: fila.versionId,
      version,
      accion: nombreAccion,
      permiso: requisito.permiso,
      rol: cuenta.rol,
      permisos: cuenta.permisos,
      correoVerificado: cuenta.correoVerificado
    };
  } finally {
    await cerrarContexto(contexto);
  }
}
