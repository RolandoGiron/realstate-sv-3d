import { createPool, databaseUrl } from './db.mjs';
import { PublicError } from './registro.mjs';
import { MONEDA, OPERACIONES, analizarImporte, unidadDeOperacion } from '../public/moneda.js';

// Lectura pública de una casa. Devuelve la versión aprobada y disponible con los
// identificadores internos que el servidor necesita (versionId y responsableId). La ruta
// HTTP debe proyectar solo CAMPOS_PUBLICOS_CASA: nunca responsableId, cuentaId ni versiones
// pendientes o borradores.
const patronUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CAMPOS_PUBLICOS_CASA = Object.freeze([
  'casaId', 'versionId', 'alias', 'titulo', 'descripcion'
]);

export function vistaPublicaCasa(casa) {
  if (!casa || typeof casa !== 'object') throw new PublicError(404, 'Casa no encontrada.');
  return {
    casaId: casa.casaId,
    versionId: casa.versionId,
    alias: casa.alias,
    titulo: casa.titulo,
    descripcion: casa.descripcion
  };
}

function resolverArgumentos(primero, segundo) {
  if (typeof primero === 'string') {
    if (segundo === undefined) {
      const db = createPool(databaseUrl());
      return { db, casaId: primero, propio: true };
    }
    if (segundo && typeof segundo.query === 'function') {
      return { db: segundo, casaId: primero, propio: false };
    }
    if (segundo && typeof segundo.db?.query === 'function') {
      return { db: segundo.db, casaId: primero, propio: false };
    }
    throw new TypeError('La lectura pública necesita un grupo de conexiones válido.');
  }
  if (primero && typeof primero.query === 'function' && typeof segundo === 'string') {
    return { db: primero, casaId: segundo, propio: false };
  }
  throw new TypeError('Uso: obtenerCasaPublica(casaId) u obtenerCasaPublica(db, casaId).');
}

export async function obtenerCasaPublica(primero, segundo) {
  const { db, casaId, propio } = resolverArgumentos(primero, segundo);
  try {
    if (typeof casaId !== 'string' || !patronUuid.test(casaId)) {
      throw new PublicError(404, 'Casa no encontrada.');
    }
    const { rows } = await db.query(`
      SELECT ca.id::text AS "casaId",
             ve.id::text AS "versionId",
             ve.responsable_id::text AS "responsableId",
             an.alias,
             ve.titulo,
             ve.descripcion
      FROM anuncios an
      JOIN casas ca ON ca.id = an.casa_id AND ca.cuenta_id = an.cuenta_id
      JOIN cuentas cu ON cu.id = an.cuenta_id
      JOIN versiones_anuncio ve
        ON ve.id = an.version_aprobada_id
       AND ve.casa_id = an.casa_id
       AND ve.cuenta_id = an.cuenta_id
      WHERE an.casa_id = $1::uuid
        AND an.disponible = true
        AND ve.estado = 'aprobada'
        AND ve.responsable_id IS NOT NULL
    `, [casaId]);
    if (rows.length !== 1) throw new PublicError(404, 'Casa no encontrada.');
    const fila = rows[0];
    return {
      casaId: fila.casaId,
      versionId: fila.versionId,
      responsableId: fila.responsableId,
      alias: fila.alias,
      titulo: fila.titulo,
      descripcion: fila.descripcion
    };
  } finally {
    if (propio) await db.close();
  }
}

// T-016: alta de una casa desde el formulario de publicación. El cuerpo de la petición solo
// aporta los cuatro campos del anuncio: la cuenta sale siempre de la sesión, la unidad se
// deriva de la operación y el importe se convierte a centavos con los dígitos del valor,
// nunca con aritmética binaria. La identidad del propietario no se admite en el cuerpo.

export const CAMPOS_CASA = Object.freeze(['titulo', 'descripcion', 'operacion', 'importe']);

export const MENSAJES_CASA = Object.freeze({
  titulo: 'Escribe un título de entre 1 y 120 caracteres.',
  descripcion: 'La descripción admite hasta 10000 caracteres.',
  operacion: 'Elige una operación entre venta y alquiler.',
  importe: 'Escribe un importe positivo en dólares con punto decimal y hasta dos decimales.',
  propietario: 'La propiedad se asigna a la cuenta de tu sesión.'
});

const LONGITUD_TITULO = Object.freeze({ min: 1, max: 120 });
const LONGITUD_DESCRIPCION = 10000;
// Un texto de anuncio no admite caracteres de control ni ángulos: se muestra en HTML.
// El salto de línea y el tabulador se conservan en la descripción.
const patronTextoInvalido = /[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/;

export class ErrorCasa extends PublicError {
  constructor(campos, valores) {
    super(422, 'Revisa los datos de la casa.');
    this.name = 'ErrorCasa';
    this.campos = campos;
    this.valores = valores;
  }
}

function compactar(valor) {
  return typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
}

function normalizarDescripcion(valor) {
  return typeof valor === 'string' ? valor.replace(/\r\n?/g, '\n').trim() : '';
}

// Conserva la entrada escrita para que un rechazo no obligue a reescribirla.
function entradaConservada(valor) {
  if (typeof valor === 'string') return valor;
  if (typeof valor === 'number' && Number.isFinite(valor)) return String(valor);
  return '';
}

function fechaValida(valor) {
  const fecha = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
  if (Number.isNaN(fecha.getTime())) throw new TypeError('La fecha del reloj no es válida.');
  return fecha;
}

// Valida el anuncio completo. Devuelve los valores aceptados y un mensaje por campo con
// problema; un campo con error conserva en `valores` la entrada tal como llegó.
export function validarCasa(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PublicError(422, 'Revisa los datos de la casa.');
  }
  const campos = {};
  const valores = {};
  if (['propietario', 'cuentaId', 'anunciante', 'responsableId'].some(campo => Object.hasOwn(input, campo))) {
    campos.propietario = MENSAJES_CASA.propietario;
  }

  const tituloEntrada = input.titulo;
  const titulo = compactar(tituloEntrada);
  const longitudTitulo = [...titulo].length;
  if (typeof tituloEntrada !== 'string'
    || longitudTitulo < LONGITUD_TITULO.min || longitudTitulo > LONGITUD_TITULO.max
    || patronTextoInvalido.test(titulo)) {
    campos.titulo = MENSAJES_CASA.titulo;
    valores.titulo = entradaConservada(tituloEntrada);
  } else {
    valores.titulo = titulo;
  }

  const descripcionEntrada = input.descripcion;
  const descripcion = normalizarDescripcion(descripcionEntrada);
  if (typeof descripcionEntrada !== 'string'
    || [...descripcion].length > LONGITUD_DESCRIPCION || patronTextoInvalido.test(descripcion)) {
    campos.descripcion = MENSAJES_CASA.descripcion;
    valores.descripcion = entradaConservada(descripcionEntrada);
  } else {
    valores.descripcion = descripcion;
  }

  const operacionEntrada = input.operacion;
  const operacion = typeof operacionEntrada === 'string' ? operacionEntrada.trim().toLowerCase() : '';
  if (!OPERACIONES.includes(operacion)) {
    campos.operacion = MENSAJES_CASA.operacion;
    valores.operacion = entradaConservada(operacionEntrada);
  } else {
    valores.operacion = operacion;
  }

  const importeEntrada = input.importe;
  const analizado = analizarImporte(importeEntrada);
  if (analizado.error) {
    campos.importe = MENSAJES_CASA.importe;
    valores.importe = entradaConservada(importeEntrada);
  } else {
    valores.importe = entradaConservada(importeEntrada);
    valores.importeCentavos = analizado.centavos;
    valores.unidad = unidadDeOperacion(operacion);
  }

  return { valores, campos };
}

async function ejecutar(consulta, text, params = []) {
  if (typeof consulta === 'function') return consulta(text, params);
  return consulta.query(text, params);
}

// Crea la casa de la cuenta indicada y completa su versión inicial con la operación y el
// importe validados. La casa nace como borrador privado: no se publica hasta que T-020 la
// envíe a revisión y T-021 la apruebe.
export async function crearCasa(consulta, cuentaId, input, { ahora = new Date() } = {}) {
  if (typeof cuentaId !== 'string' || !patronUuid.test(cuentaId)) {
    throw new PublicError(401, 'Inicia sesión para continuar.');
  }
  const { valores, campos } = validarCasa(input);
  if (Object.keys(campos).length) throw new ErrorCasa(campos, valores);
  const momento = fechaValida(ahora);
  // El disparador casa_anuncio_inicial crea el anuncio y la versión número 1 en borrador.
  const { rows: [casa] } = await ejecutar(consulta, `
    INSERT INTO casas (cuenta_id, titulo)
    VALUES ($1::uuid, $2)
    RETURNING id::text AS "casaId"
  `, [cuentaId, valores.titulo]);
  if (!casa) throw new Error('No se pudo crear la casa.');
  const { rows: [version] } = await ejecutar(consulta, `
    UPDATE versiones_anuncio
    SET descripcion = $2,
        operacion = $3,
        importe_centavos = $4,
        unidad = $5,
        moneda = $6,
        revision = 1,
        actualizado_en = $7
    WHERE casa_id = $1::uuid AND numero = 1
    RETURNING id::text AS "versionId", revision
  `, [
    casa.casaId,
    valores.descripcion,
    valores.operacion,
    valores.importeCentavos,
    valores.unidad,
    MONEDA,
    momento
  ]);
  if (!version) throw new Error('La casa creada no tiene su versión inicial.');
  return { casaId: casa.casaId, versionId: version.versionId, revision: version.revision };
}
