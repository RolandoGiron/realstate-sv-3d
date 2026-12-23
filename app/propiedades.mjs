import { createPool, databaseUrl } from './db.mjs';
import { createHash } from 'node:crypto';
import { consentText, consentVersion } from './config.mjs';
import { PublicError, validateEntry } from './registro.mjs';
import { DEPARTAMENTOS_SV, buscarDepartamento, buscarMunicipio } from './territorio.mjs';
import { MONEDA, OPERACIONES, analizarImporte, importeDeCentavos, unidadDeOperacion } from '../public/moneda.js';

// Lectura pública de una casa. Devuelve la versión aprobada y disponible con los
// identificadores internos que el servidor necesita (versionId y responsableId). La ruta
// HTTP debe proyectar solo CAMPOS_PUBLICOS_CASA: nunca responsableId, cuentaId ni versiones
// pendientes o borradores.
const patronUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listarMisPropiedades(db, cuentaId, paginaEntrada = '1') {
  const limite = 3;
  const pagina = Number(paginaEntrada);
  if (!/^[1-9]\d*$/.test(paginaEntrada) || !Number.isSafeInteger(pagina)
    || pagina > Math.floor(Number.MAX_SAFE_INTEGER / limite)) {
    throw new PublicError(400, 'Indica una página válida.');
  }
  const { rows } = await db.query(`
    SELECT c.id::text AS id, v.titulo, v.operacion, v.importe_centavos::text AS importe,
           v.estado, v.revision, a.situacion, a.version_aprobada_id IS NOT NULL AS aprobada,
           (a.disponible AND visible.estado = 'aprobada' AND visible.responsable_id IS NOT NULL) IS TRUE AS publica
    FROM casas c
    JOIN anuncios a ON a.casa_id = c.id AND a.cuenta_id = c.cuenta_id
    JOIN LATERAL (
      SELECT * FROM versiones_anuncio
      WHERE casa_id = c.id AND cuenta_id = c.cuenta_id
      ORDER BY numero DESC, id DESC LIMIT 1
    ) v ON true
    LEFT JOIN versiones_anuncio visible ON visible.id = a.version_aprobada_id
      AND visible.casa_id = c.id AND visible.cuenta_id = c.cuenta_id
    WHERE c.cuenta_id = $1::uuid
    ORDER BY v.actualizado_en DESC, c.id DESC
    LIMIT $2 OFFSET $3
  `, [cuentaId, limite + 1, (pagina - 1) * limite]);
  return { pagina, siguiente: rows.length > limite, casas: rows.slice(0, limite) };
}

// T-017: la proyección pública incluye la ubicación aproximada (departamento, municipio y
// zona) y las características comparables. La dirección exacta y las coordenadas no se
// guardan ni se publican: el servidor las rechaza al recibirlas.
export const CAMPOS_PUBLICOS_CASA = Object.freeze([
  'casaId', 'versionId', 'alias', 'titulo', 'descripcion',
  'departamento', 'municipio', 'zona',
  'dormitorios', 'banos', 'parqueos',
  'areaTerrenoM2', 'areaConstruccionM2'
]);

export function vistaPublicaCasa(casa) {
  if (!casa || typeof casa !== 'object') throw new PublicError(404, 'Casa no encontrada.');
  const publica = {};
  for (const campo of CAMPOS_PUBLICOS_CASA) publica[campo] = casa[campo] ?? null;
  // Las fichas con ubicación requieren una aprobación de moderación de esa versión.
  // Las fichas legadas conservan sus textos salvo direcciones o coordenadas reconocibles.
  for (const campo of CAMPOS_TEXTO_LIBRE) {
    if ((!casa.textoRevisado && (casa.departamento != null || casa.municipio != null || casa.zona != null))
      || contieneUbicacionExacta(publica[campo])) publica[campo] = null;
  }
  return publica;
}

// Las superficies se guardan como numeric(12,2) y se leen como texto exacto. La proyección
// pública las entrega como número: con dos decimales y menos de diez dígitos enteros, el
// valor se vuelve a escribir igual en JSON.
function areaPublica(texto) {
  if (texto === null || texto === undefined) return null;
  const numero = Number(texto);
  return Number.isFinite(numero) ? numero : null;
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

const anunciosVisibles = `
      FROM anuncios an
      JOIN casas ca ON ca.id = an.casa_id AND ca.cuenta_id = an.cuenta_id
      JOIN cuentas cu ON cu.id = an.cuenta_id
      JOIN versiones_anuncio ve
        ON ve.id = an.version_aprobada_id
       AND ve.casa_id = an.casa_id
       AND ve.cuenta_id = an.cuenta_id
      WHERE cu.estado = 'activa'
        AND an.disponible = true
        AND an.situacion = 'activa'
        AND ve.estado = 'aprobada'
        AND ve.responsable_id IS NOT NULL
`;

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
             EXISTS (SELECT 1 FROM decisiones_revision d WHERE d.version_id = ve.id AND d.decision = 'aprobar') AS "textoRevisado",
             ve.titulo,
             ve.descripcion,
             ve.departamento,
             ve.municipio,
             ve.zona,
             ve.dormitorios,
             ve.banos,
             ve.parqueos,
             ve.area_terreno_m2::text AS "areaTerreno",
             ve.area_construccion_m2::text AS "areaConstruccion"
      ${anunciosVisibles} AND an.casa_id = $1::uuid
    `, [casaId]);
    if (rows.length !== 1) throw new PublicError(404, 'Casa no encontrada.');
    const fila = rows[0];
    return {
      casaId: fila.casaId,
      versionId: fila.versionId,
      responsableId: fila.responsableId,
      textoRevisado: fila.textoRevisado,
      alias: fila.alias,
      titulo: fila.titulo,
      descripcion: fila.descripcion,
      departamento: fila.departamento,
      municipio: fila.municipio,
      zona: fila.zona,
      dormitorios: fila.dormitorios,
      banos: fila.banos,
      parqueos: fila.parqueos,
      areaTerrenoM2: areaPublica(fila.areaTerreno),
      areaConstruccionM2: areaPublica(fila.areaConstruccion)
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

// T-017: ubicación aproximada y características. La ubicación es un bloque: o se informan
// departamento, municipio y zona aproximada, o queda pendiente. Las cantidades admiten cero
// (un dato informado) y NULL (pendiente); las superficies informadas deben ser positivas.
export const CAMPOS_UBICACION = Object.freeze(['departamento', 'municipio', 'zona']);
export const CAMPOS_CANTIDADES = Object.freeze(['dormitorios', 'banos', 'parqueos']);
export const CAMPOS_AREAS = Object.freeze(['areaTerrenoM2', 'areaConstruccionM2']);
export const CAMPOS_CASA_AMPLIADOS = Object.freeze([
  ...CAMPOS_CASA, ...CAMPOS_UBICACION, ...CAMPOS_CANTIDADES, ...CAMPOS_AREAS
]);

// Texto libre que escribe el anunciante. T-021 debe revisarlo en moderación: la zona
// aproximada y los textos pueden contener una dirección exacta aunque el formulario no la
// pida. La lista se exporta para que la moderación la consuma sin duplicar criterios.
export const CAMPOS_TEXTO_LIBRE = Object.freeze(['titulo', 'descripcion', 'zona']);

// Campos que el formulario no acepta: la dirección exacta y las coordenadas no se guardan.
export const CAMPOS_UBICACION_PRIVADA = Object.freeze([
  'direccion', 'direccionExacta', 'direccionPrivada', 'direccionCompleta',
  'ubicacionExacta', 'puntoExacto', 'puntoDeEncuentro',
  'coordenadas', 'coordenada', 'latitud', 'longitud', 'lat', 'lng', 'lon',
  'geo', 'gps', 'geolocalizacion', 'mapa'
]);

export const MENSAJES_CASA = Object.freeze({
  titulo: 'Escribe un título de entre 1 y 120 caracteres.',
  descripcion: 'La descripción admite hasta 10000 caracteres.',
  operacion: 'Elige una operación entre venta y alquiler.',
  importe: 'Escribe un importe positivo en dólares con punto decimal y hasta dos decimales.',
  propietario: 'La propiedad se asigna a la cuenta de tu sesión.',
  departamento: 'Elige un departamento de El Salvador.',
  municipio: 'Elige un municipio que pertenezca al departamento elegido.',
  zona: 'Escribe la zona aproximada con entre 1 y 120 caracteres, sin la dirección exacta ni coordenadas.',
  dormitorios: 'Escribe los dormitorios como número entero entre 0 y 99, o déjalo vacío si aún no lo sabes.',
  banos: 'Escribe los baños como número entero entre 0 y 99, o déjalo vacío si aún no lo sabes.',
  parqueos: 'Escribe los parqueos como número entero entre 0 y 99, o déjalo vacío si aún no lo sabes.',
  areaTerrenoM2: 'Escribe la superficie de terreno en metros cuadrados, mayor que cero y con hasta dos decimales.',
  areaConstruccionM2: 'Escribe la superficie de construcción en metros cuadrados, mayor que cero y con hasta dos decimales.',
  ubicacionPrivada: 'No envíes la dirección exacta ni coordenadas: solo se publica la ubicación aproximada.'
});

const LONGITUD_TITULO = Object.freeze({ min: 1, max: 120 });
const LONGITUD_DESCRIPCION = 10000;
const LONGITUD_ZONA = 120;
export const MAX_CANTIDAD = 99;
export const MAX_DIGITOS_ENTEROS_AREA = 9;
// Un texto de anuncio no admite caracteres de control ni ángulos: se muestra en HTML.
// El salto de línea y el tabulador se conservan en la descripción.
const patronTextoInvalido = /[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/;
// Filtro de entrada para formatos comunes. La proyección nunca lo usa como
// única garantía para publicar texto libre de una ficha con ubicación.
const patronCoordenadas = /[+-]?\d{1,3}[.,]\d{3,}\s*°?\s*(?:[NS]\b\s*)?[,;/\s]+\s*[+-]?\d{1,3}[.,]\d{3,}|[+-]?\d{1,3}\s*°\s*(?:\d{1,2}\s*['′]\s*)?(?:\d{1,2}(?:[.,]\d+)?\s*["″]\s*)?[NSEOW]\b/iu;
const patronDireccion = /\b(?:casa|lote|apartamento|apto\.?|inmueble|puerta)\s*(?:n(?:[.º°]|umero)?\s*|#\s*)?\d+\b|\b(?:calle|avenida|pasaje|pje\.?|av\.?)\b[^\n,;]{0,60}(?:#\s*\d+|\bnumero\s+\d+)|\b(?:calle|avenida|pasaje)\s+\d+\b/iu;

function contieneUbicacionExacta(texto) {
  if (typeof texto !== 'string') return false;
  const normalizado = texto.normalize('NFKC').replace(/\p{Cf}/gu, '');
  const sinTildes = normalizado.normalize('NFD').replace(/\p{M}/gu, '');
  return patronCoordenadas.test(normalizado) || patronDireccion.test(sinTildes);
}
const patronEntero = /^\d+$/;
const patronEnteroNegativo = /^-\d+$/;
const patronArea = /^(\d*)(?:\.(\d{1,2}))?$/;
const patronAreaNegativa = /^-(?:\d+(?:\.\d*)?|\.\d+)$/;

// Texto libre de una versión para la moderación de T-021.
export function textoLibreDeVersion(version) {
  if (!version || typeof version !== 'object') return null;
  const texto = {};
  for (const campo of CAMPOS_TEXTO_LIBRE) texto[campo] = version[campo] ?? null;
  return texto;
}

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

// Un campo ausente, nulo o vacío queda pendiente: no es un cero ni un error.
function esPendiente(valor) {
  if (valor === undefined || valor === null) return true;
  return typeof valor === 'string' && valor.trim() === '';
}

// Compara nombres de campo sin distinguir mayúsculas ni tildes.
function claveCampo(nombre) {
  return String(nombre).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

const CAMPOS_PRIVADOS = new Set(CAMPOS_UBICACION_PRIVADA.map(claveCampo));

// Las cantidades solo admiten texto con dígitos enteros: el formulario las envía como texto
// y el servidor no interpreta números binarios. El cero es un valor válido; los negativos, los
// decimales y cualquier otro formato se rechazan.
function analizarCantidad(valor) {
  if (esPendiente(valor)) return { pendiente: true };
  if (typeof valor !== 'string') return { error: 'formato' };
  const texto = valor.trim();
  if (patronEnteroNegativo.test(texto)) return { error: 'negativo' };
  if (!patronEntero.test(texto)) return { error: 'formato' };
  const cantidad = Number(texto);
  if (!Number.isSafeInteger(cantidad) || cantidad > MAX_CANTIDAD) return { error: 'rango' };
  return { valor: cantidad };
}

// Las superficies se guardan con dos decimales exactos a partir de los dígitos escritos.
// Una superficie informada debe ser positiva: el cero y los negativos se rechazan.
function analizarArea(valor) {
  if (esPendiente(valor)) return { pendiente: true };
  if (typeof valor !== 'string') return { error: 'formato' };
  const texto = valor.trim();
  if (patronAreaNegativa.test(texto)) return { error: 'negativo' };
  const partes = patronArea.exec(texto);
  if (!partes) return { error: 'formato' };
  const [, enteros, decimales = ''] = partes;
  if (!enteros && !decimales) return { error: 'formato' };
  const digitosEnteros = enteros.replace(/^0+(?=\d)/, '') || '0';
  if (digitosEnteros.length > MAX_DIGITOS_ENTEROS_AREA) return { error: 'rango' };
  if (digitosEnteros === '0' && !/[1-9]/.test(decimales)) return { error: 'no_positiva' };
  return { valor: `${digitosEnteros}.${decimales.padEnd(2, '0')}` };
}

// La ubicación aproximada es un bloque: se informan departamento, municipio y zona, o queda
// pendiente. La relación departamento–municipio se valida contra la fuente territorial
// versionada y se guarda con los nombres canónicos de esa fuente. Si el departamento falta o
// no existe, el municipio no se valida todavía: se revisa al corregir el departamento.
function validarUbicacion(input, campos, valores) {
  const informados = CAMPOS_UBICACION.filter(campo => !esPendiente(input[campo]));
  if (!informados.length) return;

  const departamento = buscarDepartamento(input.departamento);
  const departamentoPendiente = esPendiente(input.departamento);

  if (departamentoPendiente || !departamento) {
    campos.departamento = MENSAJES_CASA.departamento;
    valores.departamento = entradaConservada(input.departamento);
  } else {
    valores.departamento = departamento.nombre;
  }

  if (esPendiente(input.municipio)) {
    campos.municipio = MENSAJES_CASA.municipio;
    valores.municipio = entradaConservada(input.municipio);
  } else if (departamento) {
    const municipio = buscarMunicipio(departamento.nombre, input.municipio);
    if (!municipio) {
      campos.municipio = MENSAJES_CASA.municipio;
      valores.municipio = entradaConservada(input.municipio);
    } else {
      valores.municipio = municipio;
    }
  }

  if (esPendiente(input.zona)) {
    campos.zona = MENSAJES_CASA.zona;
    valores.zona = entradaConservada(input.zona);
  } else {
    const zona = compactar(input.zona);
    if (typeof input.zona !== 'string'
      || [...zona].length > LONGITUD_ZONA
      || patronTextoInvalido.test(zona)
      || contieneUbicacionExacta(zona)) {
      campos.zona = MENSAJES_CASA.zona;
      valores.zona = entradaConservada(input.zona);
    } else {
      valores.zona = zona;
    }
  }
}

// Valida el anuncio completo. Devuelve los valores aceptados y un mensaje por campo con
// problema; un campo con error conserva en `valores` la entrada tal como llegó. Los campos
// pendientes no aparecen en `valores`: la ausencia distingue el dato pendiente del cero.
export function validarCasa(input, { permitirImportePendiente = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PublicError(422, 'Revisa los datos de la casa.');
  }
  const campos = {};
  const valores = {};
  if (['propietario', 'cuentaId', 'anunciante', 'responsableId'].some(campo => Object.hasOwn(input, campo))) {
    campos.propietario = MENSAJES_CASA.propietario;
  }
  if (Object.keys(input).some(campo => CAMPOS_PRIVADOS.has(claveCampo(campo)))) {
    campos.ubicacionPrivada = MENSAJES_CASA.ubicacionPrivada;
  }

  const tituloEntrada = input.titulo;
  const titulo = compactar(tituloEntrada);
  const longitudTitulo = [...titulo].length;
  if (typeof tituloEntrada !== 'string'
    || longitudTitulo < LONGITUD_TITULO.min || longitudTitulo > LONGITUD_TITULO.max
    || patronTextoInvalido.test(titulo) || contieneUbicacionExacta(titulo)) {
    campos.titulo = MENSAJES_CASA.titulo;
    valores.titulo = entradaConservada(tituloEntrada);
  } else {
    valores.titulo = titulo;
  }

  const descripcionEntrada = input.descripcion;
  const descripcion = normalizarDescripcion(descripcionEntrada);
  if (typeof descripcionEntrada !== 'string'
    || [...descripcion].length > LONGITUD_DESCRIPCION || patronTextoInvalido.test(descripcion) || contieneUbicacionExacta(descripcion)) {
    campos.descripcion = MENSAJES_CASA.descripcion;
    valores.descripcion = entradaConservada(descripcionEntrada);
  } else {
    valores.descripcion = descripcion;
  }

  // Operación e importe forman un bloque en PostgreSQL. Un borrador anterio
  // puede conservar ambos pendientes, pero si se envía uno se validan juntos.
  if (!permitirImportePendiente || Object.hasOwn(input, 'operacion') || Object.hasOwn(input, 'importe')) {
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
  }

  validarUbicacion(input, campos, valores);

  for (const campo of CAMPOS_CANTIDADES) {
    const resultado = analizarCantidad(input[campo]);
    if (resultado.pendiente) continue;
    if (resultado.error) {
      campos[campo] = MENSAJES_CASA[campo];
      valores[campo] = entradaConservada(input[campo]);
    } else {
      valores[campo] = resultado.valor;
    }
  }

  for (const campo of CAMPOS_AREAS) {
    const resultado = analizarArea(input[campo]);
    if (resultado.pendiente) continue;
    if (resultado.error) {
      campos[campo] = MENSAJES_CASA[campo];
      valores[campo] = entradaConservada(input[campo]);
    } else {
      valores[campo] = resultado.valor;
    }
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
  // Un campo pendiente no aparece en `valores`: la ausencia se guarda como NULL y el cero
  // informado se guarda como cero.
  const informado = campo => (Object.hasOwn(valores, campo) ? valores[campo] : null);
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
        actualizado_en = $7,
        departamento = $8,
        municipio = $9,
        zona = $10,
        dormitorios = $11,
        banos = $12,
        parqueos = $13,
        area_terreno_m2 = $14::numeric,
        area_construccion_m2 = $15::numeric
    WHERE casa_id = $1::uuid AND numero = 1
    RETURNING id::text AS "versionId", revision
  `, [
    casa.casaId,
    valores.descripcion,
    valores.operacion,
    valores.importeCentavos,
    valores.unidad,
    MONEDA,
    momento,
    informado('departamento'),
    informado('municipio'),
    informado('zona'),
    informado('dormitorios'),
    informado('banos'),
    informado('parqueos'),
    informado('areaTerrenoM2'),
    informado('areaConstruccionM2')
  ]);
  if (!version) throw new Error('La casa creada no tiene su versión inicial.');
  return { casaId: casa.casaId, versionId: version.versionId, revision: version.revision };
}

// T-018: borradores. La lectura privada y la escritura parcial trabajan siempre sobre la
// versión editable (la última versión de la casa, solo si está en estado «borrador»). El
// cliente envía versionId y revision: si otra pestaña guardó primero, la revisión ya no
// coincide y la respuesta 409 entrega la copia actual para conservar las entradas locales.
export const MENSAJES_BORRADOR = Object.freeze({
  versionId: 'Indica la versión del borrador.',
  revision: 'Indica la revisión del borrador.',
  campos: 'Envía al menos un campo del anuncio para actualizar.',
  noEditable: 'La versión ya no es un borrador editable.',
  version: 'La versión del borrador cambió en otra sesión. Recupera la copia actual sin perder tus cambios pendientes.',
  conflictoRevision: 'El borrador cambió en otra sesión. Recupera la copia actual sin perder tus cambios pendientes.'
});

export class ErrorConflictoBorrador extends PublicError {
  constructor(mensaje, { tipo, esperada, actual, borrador = null }) {
    super(409, mensaje);
    this.name = 'ErrorConflictoBorrador';
    this.conflicto = { tipo, esperada, actual };
    this.borrador = borrador;
  }
}

const SELECT_VERSION_EDITABLE = `
  SELECT ve.id::text AS "versionId",
         ve.casa_id::text AS "casaId",
         ve.cuenta_id::text AS "cuentaId",
         ve.numero,
         ve.estado,
         ve.titulo,
         ve.descripcion,
         ve.operacion,
         ve.importe_centavos::text AS "importeCentavos",
         ve.unidad,
         ve.revision,
         ve.departamento,
         ve.municipio,
         ve.zona,
         ve.dormitorios,
         ve.banos,
         ve.parqueos,
         ve.area_terreno_m2::text AS "areaTerrenoM2",
         ve.area_construccion_m2::text AS "areaConstruccionM2"
  FROM versiones_anuncio ve
  WHERE ve.casa_id = $1::uuid AND ve.cuenta_id = $2::uuid
  ORDER BY ve.numero DESC, ve.id DESC
  LIMIT 1
`;

// Copia privada del borrador con los mismos nombres que usa el formulario. El importe se
// devuelve como texto decimal y las superficies con sus dos decimales guardados.
export function vistaBorradorCasa(fila) {
  return {
    casaId: fila.casaId,
    versionId: fila.versionId,
    revision: fila.revision,
    titulo: fila.titulo ?? null,
    descripcion: fila.descripcion ?? null,
    operacion: fila.operacion ?? null,
    importe: fila.importeCentavos == null ? null : importeDeCentavos(Number(fila.importeCentavos)),
    departamento: fila.departamento ?? null,
    municipio: fila.municipio ?? null,
    zona: fila.zona ?? null,
    dormitorios: fila.dormitorios ?? null,
    banos: fila.banos ?? null,
    parqueos: fila.parqueos ?? null,
    areaTerrenoM2: fila.areaTerrenoM2 ?? null,
    areaConstruccionM2: fila.areaConstruccionM2 ?? null
  };
}

function entradaDesdeBorrador(fila) {
  const entrada = {};
  if (fila.titulo != null) entrada.titulo = fila.titulo;
  if (fila.descripcion != null) entrada.descripcion = fila.descripcion;
  if (fila.operacion != null) entrada.operacion = fila.operacion;
  if (fila.importeCentavos != null) entrada.importe = importeDeCentavos(Number(fila.importeCentavos));
  for (const campo of CAMPOS_UBICACION) {
    if (fila[campo] != null) entrada[campo] = fila[campo];
  }
  // Las cantidades vuelven al validador como texto, igual que las envía el formulario.
  for (const campo of CAMPOS_CANTIDADES) {
    if (fila[campo] != null) entrada[campo] = String(fila[campo]);
  }
  for (const campo of CAMPOS_AREAS) {
    if (fila[campo] != null) entrada[campo] = fila[campo];
  }
  return entrada;
}

function validarControlBorrador(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PublicError(422, 'Revisa los datos del borrador.');
  }
  const campos = {};
  const valores = {};
  const versionId = typeof input.versionId === 'string' && patronUuid.test(input.versionId)
    ? input.versionId : null;
  if (!versionId) {
    campos.versionId = MENSAJES_BORRADOR.versionId;
    valores.versionId = entradaConservada(input.versionId);
  }
  const revision = Number.isSafeInteger(input.revision) && input.revision >= 1
    ? input.revision : null;
  if (revision === null) {
    campos.revision = MENSAJES_BORRADOR.revision;
    valores.revision = entradaConservada(input.revision);
  }
  if (!CAMPOS_CASA_AMPLIADOS.some(campo => Object.hasOwn(input, campo))) {
    campos.campos = MENSAJES_BORRADOR.campos;
  }
  if (Object.keys(campos).length) throw new ErrorCasa(campos, valores);
  return { versionId, revision };
}

// Lectura privada del borrador editable. Una versión enviada, aprobada o rechazada ya no
// es editable y responde 409 con su estado, sin devolver una copia como si fuera borrador.
export async function obtenerBorradorCasa(consulta, recurso) {
  if (!recurso || typeof recurso.casaId !== 'string' || typeof recurso.cuentaId !== 'string') {
    throw new PublicError(404, 'Casa no encontrada.');
  }
  const { rows: [fila] } = await ejecutar(consulta, SELECT_VERSION_EDITABLE, [recurso.casaId, recurso.cuentaId]);
  if (!fila) throw new PublicError(404, 'Casa no encontrada.');
  if (fila.estado !== 'borrador') {
    const actual = { versionId: fila.versionId, revision: fila.revision, estado: fila.estado };
    throw new ErrorConflictoBorrador(MENSAJES_BORRADOR.noEditable, {
      tipo: 'no-editable', esperada: null, actual, borrador: null
    });
  }
  return vistaBorradorCasa(fila);
}

// Escritura parcial del borrador. Revalida y bloquea la casa con autorizarCasa dentro de la
// transacción del llamador; después actualiza solo la versión editable cuya revisión coincide
// y avanza el contador. Ante una revisión o versión desactualizada responde 409 con la copia
// vigente para que el cliente pueda conservar localmente lo que había escrito.
export async function guardarBorradorCasa(consulta, recurso, input, { ahora = new Date() } = {}) {
  const { versionId, revision } = validarControlBorrador(input);
  const momento = fechaValida(ahora);
  if (!recurso || typeof recurso.casaId !== 'string' || typeof recurso.cuentaId !== 'string') {
    throw new PublicError(404, 'Casa no encontrada.');
  }
  const { rows: [fila] } = await ejecutar(consulta,
    `${SELECT_VERSION_EDITABLE} FOR UPDATE`, [recurso.casaId, recurso.cuentaId]);
  if (!fila) throw new PublicError(404, 'Casa no encontrada.');
  const actual = { versionId: fila.versionId, revision: fila.revision, estado: fila.estado };
  const esperada = { versionId, revision };
  if (fila.estado !== 'borrador') {
    throw new ErrorConflictoBorrador(MENSAJES_BORRADOR.noEditable, {
      tipo: 'no-editable', esperada, actual, borrador: null
    });
  }
  if (fila.versionId !== versionId) {
    throw new ErrorConflictoBorrador(MENSAJES_BORRADOR.version, {
      tipo: 'version', esperada, actual, borrador: vistaBorradorCasa(fila)
    });
  }
  if (fila.revision !== revision) {
    throw new ErrorConflictoBorrador(MENSAJES_BORRADOR.conflictoRevision, {
      tipo: 'revision', esperada, actual, borrador: vistaBorradorCasa(fila)
    });
  }
  // Los campos ausentes conservan el valor guardado; los enviados reemplazan el suyo. La
  // ubicación sigue siendo un bloque y se valida con los valores que quedarán en la versión.
  const { valores, campos } = validarCasa(
    { ...entradaDesdeBorrador(fila), ...input }, { permitirImportePendiente: true }
  );
  if (Object.keys(campos).length) throw new ErrorCasa(campos, valores);
  const informado = campo => (Object.hasOwn(valores, campo) ? valores[campo] : null);
  const { rows: [actualizada] } = await ejecutar(consulta, `
    UPDATE versiones_anuncio
    SET titulo = $4,
        descripcion = $5,
        operacion = $6,
        importe_centavos = $7,
        unidad = $8,
        moneda = $9,
        revision = revision + 1,
        actualizado_en = $10,
        departamento = $11,
        municipio = $12,
        zona = $13,
        dormitorios = $14,
        banos = $15,
        parqueos = $16,
        area_terreno_m2 = $17::numeric,
        area_construccion_m2 = $18::numeric
    WHERE id = $1::uuid
      AND casa_id = $2::uuid
      AND cuenta_id = $3::uuid
      AND estado = 'borrador'
      AND revision = $19
    RETURNING revision
  `, [
    fila.versionId, recurso.casaId, recurso.cuentaId,
    valores.titulo, valores.descripcion, informado('operacion'),
    informado('importeCentavos'), informado('unidad'), MONEDA, momento,
    informado('departamento'), informado('municipio'), informado('zona'),
    informado('dormitorios'), informado('banos'), informado('parqueos'),
    informado('areaTerrenoM2'), informado('areaConstruccionM2'),
    revision
  ]);
  if (!actualizada) {
    throw new ErrorConflictoBorrador(MENSAJES_BORRADOR.conflictoRevision, {
      tipo: 'revision', esperada, actual, borrador: vistaBorradorCasa(fila)
    });
  }
  return { casaId: recurso.casaId, versionId: fila.versionId, revision: actualizada.revision };
}

export async function copiarVersionBorrador(q, casaId, versionId, ahora) {
  const { rows: [version] } = await q(
    "INSERT INTO versiones_anuncio (casa_id, cuenta_id, numero, titulo, descripcion, responsable_id, creado_en, actualizado_en, operacion, importe_centavos, unidad, departamento, municipio, zona, dormitorios, banos, parqueos, area_terreno_m2, area_construccion_m2) " +
    "SELECT v.casa_id, v.cuenta_id, (SELECT max(numero) + 1 FROM versiones_anuncio WHERE casa_id = v.casa_id), v.titulo, v.descripcion, v.responsable_id, $3, $3, v.operacion, v.importe_centavos, v.unidad, v.departamento, v.municipio, v.zona, v.dormitorios, v.banos, v.parqueos, v.area_terreno_m2, v.area_construccion_m2 " +
    "FROM versiones_anuncio v WHERE v.id = $2 AND v.casa_id = $1 RETURNING id::text AS \"versionId\", revision",
    [casaId, versionId, ahora]
  );
  if (version) {
    await q('INSERT INTO galeria_fotos (version_id, medio_id, posicion, portada) SELECT $1, medio_id, posicion, portada FROM galeria_fotos WHERE version_id = $2',
      [version.versionId, versionId]);
  }
  return version;
}

export async function crearBorradorSucesor(q, recurso, ahora) {
  if (recurso.versionPendienteId) throw new PublicError(409, 'La versión enviada está en revisión.');
  const { rows: [ultima] } = await q(SELECT_VERSION_EDITABLE, [recurso.casaId, recurso.cuentaId]);
  if (ultima?.estado === 'borrador') {
    return { versionId: ultima.versionId, revision: ultima.revision, repetida: true };
  }
  if (!recurso.versionAprobadaId) throw new PublicError(409, 'Todavía no hay una versión aprobada para editar.');
  const version = await copiarVersionBorrador(q, recurso.casaId, recurso.versionAprobadaId, ahora);
  return { ...version, repetida: false };
}

const ACCIONES_DISPONIBILIDAD = new Map([
  ['pausar', 'pausada'], ['vender', 'vendida'], ['alquilar', 'alquilada'], ['retirar', 'retirada']
]);

export async function cambiarDisponibilidad(q, recurso, input, ahora) {
  const siguiente = ACCIONES_DISPONIBILIDAD.get(input?.accion);
  const motivo = typeof input?.motivo === 'string' ? input.motivo.trim() : '';
  if (!siguiente || motivo.length < 5 || motivo.length > 500) {
    throw new PublicError(422, 'Elige una acción y escribe un motivo de 5 a 500 caracteres.');
  }
  const { rows: [anuncio] } = await q(
    'SELECT a.situacion, v.operacion FROM anuncios a LEFT JOIN versiones_anuncio v ON v.id = a.version_aprobada_id WHERE a.casa_id = $1',
    [recurso.casaId]
  );
  if (anuncio.situacion === siguiente) return { situacion: siguiente, repetida: true };
  if (!['activa', 'pausada'].includes(anuncio.situacion)) throw new PublicError(409, 'El anuncio ya está cerrado.');
  if ((siguiente === 'vendida' && anuncio.operacion !== 'venta') ||
    (siguiente === 'alquilada' && anuncio.operacion !== 'alquiler')) {
    throw new PublicError(422, 'La acción no corresponde a la operación aprobada.');
  }
  await q('UPDATE anuncios SET situacion = $2, disponible = false, actualizado_en = $3 WHERE casa_id = $1',
    [recurso.casaId, siguiente, ahora]);
  await q('INSERT INTO cambios_disponibilidad (casa_id, actor_id, situacion, motivo, aplicada_en) VALUES ($1,$2,$3,$4,$5)',
    [recurso.casaId, recurso.cuentaId, siguiente, motivo, ahora]);
  return { situacion: siguiente, repetida: false };
}

// Consulta pública de contacto. Comparte el bloqueo del anuncio con las bajas y nunca
// cambia registros históricos. La reserva por horario se conecta en T-035.
export async function registrarContactoCasa(q, casaId, input, ahora) {
  if (!patronUuid.test(casaId)) throw new PublicError(404, 'Casa no encontrada.');
  await q('SELECT cu.id FROM cuentas cu JOIN casas c ON c.cuenta_id = cu.id WHERE c.id = $1 FOR SHARE OF cu', [casaId]);
  await q('SELECT casa_id FROM anuncios WHERE casa_id = $1 FOR SHARE', [casaId]);
  const casa = await obtenerCasaPublica({ query: q }, casaId);
  const entrada = validateEntry(input);
  if (entrada.tipo !== 'contacto') throw new PublicError(422, 'La agenda de esta ficha aún no admite reservas.');
  const { rows: [responsable] } = await q('SELECT nombre FROM responsables WHERE id = $1', [casa.responsableId]);
  const huella = createHash('sha256').update(JSON.stringify(entrada)).digest('hex');
  const { rows: [nueva] } = await q(
    'INSERT INTO consultas (solicitud,casa_id,version_id,responsable_id,huella,tipo,nombre,correo,movil,consentimiento,aviso,fuente,medio,campana,contenido,creado_en) ' +
    'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT (solicitud) DO NOTHING RETURNING id::text AS referencia',
    [entrada.solicitud, casaId, casa.versionId, casa.responsableId, huella, entrada.tipo, entrada.nombre,
      entrada.correo, entrada.movil, consentText({ responsable: responsable.nombre }), consentVersion,
      entrada.fuente, entrada.medio, entrada.campana, entrada.contenido, ahora]
  );
  if (nueva) return { ...nueva, repetida: false };
  const { rows: [previa] } = await q('SELECT id::text AS referencia, huella FROM consultas WHERE solicitud = $1 AND casa_id = $2',
    [entrada.solicitud, casaId]);
  if (previa?.huella !== huella) throw new PublicError(409, 'La solicitud cambió. Inicia otra.');
  return { referencia: previa.referencia, repetida: true };
}

// La galería puede reutilizar fotos de otra versión de la misma casa.
// Para video se exige el trabajo listo y enviado en la versión publicada.
const fotosVisibles = `
    SELECT g.medio_id, f.variantes
    FROM galeria_fotos g JOIN fotos_procesadas f ON f.medio_id = g.medio_id
    JOIN medios m ON m.id = g.medio_id AND m.version_id = f.version_id
    WHERE g.version_id = c."versionId"
      AND m.casa_id = c."casaId" AND m.cuenta_id = c.cuenta_id
      AND m.estado = 'cargado' AND m.tipo = 'foto' AND m.limpiado_en IS NULL
      AND f.variantes#>>'{miniatura,clave}' IS NOT NULL
    ORDER BY g.portada DESC, g.posicion`;

const mediosPublicos = `
  FROM (
    SELECT ca.id AS "casaId", ve.id AS "versionId", an.alias,
      ve.titulo, ve.departamento, ve.municipio, ve.zona, ve.operacion,
      ve.importe_centavos AS "importeCentavos", ve.aprobada_en, ve.actualizado_en,
      ve.dormitorios, ve.banos, an.cuenta_id,
      EXISTS (SELECT 1 FROM decisiones_revision d
              WHERE d.version_id = ve.id AND d.decision = 'aprobar') AS "textoRevisado"
    ${anunciosVisibles}
      AND NOT starts_with(current_schema(), 'muestra_')
      AND NOT EXISTS (SELECT 1 FROM solicitudes_revision s WHERE s.version_id = ve.id
                      AND s.condiciones->>'medioMuestra' IS NOT NULL)
  ) c
  LEFT JOIN LATERAL (
    ${fotosVisibles} LIMIT 1
  ) foto ON true
  LEFT JOIN LATERAL (
    SELECT t.resultado->'salidas' AS salidas
    FROM medios m JOIN trabajos_medios t ON t.medio_id = m.id AND t.version_id = m.version_id
    JOIN solicitudes_revision s ON s.version_id = m.version_id
    WHERE m.version_id = c."versionId" AND m.casa_id = c."casaId" AND m.cuenta_id = c.cuenta_id
      AND m.tipo IN ('video','video360') AND m.estado = 'cargado' AND m.limpiado_en IS NULL
      AND s.condiciones->'videos' @> jsonb_build_array(jsonb_build_object('id', m.id, 'estado', 'listo'))
      AND t.estado = 'listo' AND t.resultado#>>'{salidas,guiado,clave}' IS NOT NULL
    ORDER BY m.creado_en, m.id LIMIT 1
  ) video ON true`;

const clavePortada = "COALESCE(foto.variantes#>>'{miniatura,clave}', video.salidas#>>'{portada,clave}')";

function filtrosCatalogo(parametros) {
  const filtros = {};
  for (const nombre of ['operacion', 'departamento', 'municipio', 'precioMin', 'precioMax', 'habitaciones', 'banos', 'recorrido']) {
    const valores = parametros.getAll(nombre);
    if (valores.length > 1) throw new PublicError(400, 'Cada filtro admite un solo valor.');
    if (valores[0]) filtros[nombre] = valores[0];
  }
  if (filtros.operacion && !OPERACIONES.includes(filtros.operacion)) {
    throw new PublicError(400, 'Elige venta o alquiler.');
  }
  if (filtros.recorrido && !['fotos', 'video'].includes(filtros.recorrido)) {
    throw new PublicError(400, 'Elige fotos o video.');
  }
  if (filtros.departamento) {
    const departamento = buscarDepartamento(filtros.departamento);
    if (!departamento) throw new PublicError(400, 'Departamento desconocido.');
    filtros.departamento = departamento.nombre;
  }
  if (filtros.municipio) {
    const opciones = filtros.departamento ? [buscarDepartamento(filtros.departamento)] : DEPARTAMENTOS_SV;
    const municipio = opciones.map(d => buscarMunicipio(d.nombre, filtros.municipio)).find(Boolean);
    if (!municipio) throw new PublicError(400, 'El municipio debe corresponder al departamento.');
    filtros.municipio = municipio;
  }
  for (const campo of ['habitaciones', 'banos']) {
    if (filtros[campo] && !/^(0|[1-9]\d?)$/.test(filtros[campo])) {
      throw new PublicError(400, 'Indica una cantidad entera de 0 a 99.');
    }
  }
  const precios = {};
  for (const campo of ['precioMin', 'precioMax']) {
    if (!filtros[campo]) continue;
    const importe = analizarImporte(filtros[campo]);
    if (!/^\d+(\.\d{1,2})?$/.test(filtros[campo]) || (importe.error && importe.error !== 'cero')) {
      throw new PublicError(400, 'Indica un precio válido en USD, con hasta dos decimales.');
    }
    precios[campo] = importe.centavos ?? 0;
  }
  if (precios.precioMin > precios.precioMax) throw new PublicError(400, 'El precio máximo es menor que el mínimo.');
  return { filtros, precios };
}

export async function listarCatalogo(db, parametros) {
  const limite = 12;
  const valor = parametros.get('pagina') ?? '1';
  const pagina = Number(valor);
  if (!/^[1-9]\d*$/.test(valor) || !Number.isSafeInteger(pagina * limite) || parametros.getAll('pagina').length > 1) {
    throw new PublicError(400, 'Indica una página válida.');
  }
  const { filtros, precios } = filtrosCatalogo(parametros);
  const valores = [limite + 1, (pagina - 1) * limite];
  const condiciones = [
    `${clavePortada} IS NOT NULL`,
    'c.operacion IS NOT NULL AND c."importeCentavos" IS NOT NULL',
    'c.departamento IS NOT NULL AND c.municipio IS NOT NULL AND c.zona IS NOT NULL'
  ];
  function filtrar(expresion, valor) {
    if (valor !== undefined) condiciones.push(`${expresion} $${valores.push(valor)}`);
  }
  filtrar('c.operacion =', filtros.operacion);
  filtrar('c.departamento =', filtros.departamento);
  filtrar('c.municipio =', filtros.municipio);
  filtrar('c."importeCentavos" >=', precios.precioMin);
  filtrar('c."importeCentavos" <=', precios.precioMax);
  filtrar('c.dormitorios >=', filtros.habitaciones);
  filtrar('c.banos >=', filtros.banos);
  if (filtros.recorrido) condiciones.push(filtros.recorrido === 'video' ? 'video.salidas IS NOT NULL' : 'video.salidas IS NULL');
  const { rows } = await db.query(`
    SELECT c.*,
      CASE WHEN video.salidas IS NULL THEN 'fotos' ELSE 'video' END AS recorrido
    ${mediosPublicos}
    WHERE ${condiciones.join(' AND ')}
    ORDER BY c.aprobada_en DESC NULLS LAST, c."casaId" DESC
    LIMIT $1 OFFSET $2`, valores);
  const casas = rows.slice(0, limite).map(fila => {
    const { casaId, versionId, alias, titulo, departamento, municipio, zona } = vistaPublicaCasa(fila);
    return { casaId, versionId, alias, titulo, departamento, municipio, zona,
      operacion: fila.operacion, importeCentavos: fila.importeCentavos === null ? null : Number(fila.importeCentavos),
      recorrido: fila.recorrido, portada: `/api/casas/${casaId}/portada/${versionId}` };
  });
  return { pagina, siguiente: rows.length > limite, filtros, casas };
}

export async function clavePortadaPublica(db, casaId, versionId) {
  if (!patronUuid.test(casaId) || !patronUuid.test(versionId)) throw new PublicError(404, 'Portada no encontrada.');
  const { rows } = await db.query(`SELECT ${clavePortada} AS clave ${mediosPublicos}
    WHERE c."casaId" = $1 AND c."versionId" = $2`, [casaId, versionId]);
  if (!rows[0]?.clave) throw new PublicError(404, 'Portada no encontrada.');
  return rows[0].clave;
}


export async function obtenerFicha(db, alias) {
  // Lee texto y medios con la misma instantánea si se aprueba una versión en paralelo.
  return db.transaction(async query => {
    await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    const { rows: [anuncio] } = await query('SELECT casa_id FROM anuncios WHERE alias=$1', [alias]);
    if (!anuncio) throw new PublicError(404, 'Casa no encontrada.');
    const casa = vistaPublicaCasa(await obtenerCasaPublica({ query }, anuncio.casa_id));
    const { rows: [detalle] } = await query(`
      SELECT c.operacion, c."importeCentavos", COALESCE(c.aprobada_en, c.actualizado_en) AS fecha,
        ARRAY(SELECT medio_id FROM (${fotosVisibles}) galeria) AS fotos,
        video.salidas IS NOT NULL AS video, ${clavePortada} IS NOT NULL AS portada
      ${mediosPublicos}
      WHERE c."casaId"=$1 AND c."versionId"=$2`,
      [casa.casaId, casa.versionId]);
    if (!detalle) throw new PublicError(404, 'Casa no encontrada.');
    const fotos = detalle.fotos.map(id => `/api/casas/${casa.casaId}/fotos/${casa.versionId}/${id}`);
    const portada = fotos[0] ?? (detalle.portada ? `/api/casas/${casa.casaId}/portada/${casa.versionId}` : null);
    return { ...casa, operacion: detalle.operacion, importeCentavos: detalle.importeCentavos === null ? null : Number(detalle.importeCentavos),
      fecha: detalle.fecha, fotos, portada, video: detalle.video };
  });
}

export async function claveFotoPublica(db, casaId, versionId, medioId) {
  if (![casaId,versionId,medioId].every(id => patronUuid.test(id))) throw new PublicError(404, 'Foto no encontrada.');
  const { rows: [foto] } = await db.query(`
    SELECT COALESCE(galeria.variantes#>>'{portada,clave}', galeria.variantes#>>'{miniatura,clave}') AS clave
    ${mediosPublicos}
    JOIN LATERAL (${fotosVisibles}) galeria ON galeria.medio_id=$3
    WHERE c."casaId"=$1 AND c."versionId"=$2`, [casaId,versionId,medioId]);
  if (!foto?.clave) throw new PublicError(404, 'Foto no encontrada.');
  return foto.clave;
}

export async function leerVideoPublicado(query, casaId, versionId) {
  const { rows: [fila] } = await query(`
    SELECT video.salidas#>'{guiado}' AS guiado, video.salidas#>'{portada}' AS portada
    ${mediosPublicos} WHERE c."casaId"=$1 AND c."versionId"=$2`, [casaId, versionId]);
  return fila ?? null;
}
