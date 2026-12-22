import { createHash } from 'node:crypto';

// T-017: fuente territorial versionada para validar la relación departamento–municipio.
//
// La fuente es la división política vigente de El Salvador: 14 departamentos y 44 municipios,
// creada por la Ley Especial para la Reestructuración Municipal (Decreto Legislativo 762,
// publicado en el Diario Oficial N.º 110, Tomo N.º 439, del 14 de junio de 2023) y en vigor
// desde el 1 de mayo de 2024. Los 262 municipios anteriores pasaron a ser distritos.
//
// Este archivo es la copia versionada que usa el servidor: no se consulta la red al validar.
// Cada actualización debe cambiar `version`, `fecha` y `consultado`, y volver a comprobar la
// huella. Los nombres se guardan tal como los publica la fuente; la validación acepta
// variantes de mayúsculas, tildes y espacios y devuelve siempre el nombre canónico.

const FUENTE = [
  {
    nombre: 'Ahuachapán',
    municipios: ['Ahuachapán Norte', 'Ahuachapán Centro', 'Ahuachapán Sur']
  },
  {
    nombre: 'Cabañas',
    municipios: ['Cabañas Este', 'Cabañas Oeste']
  },
  {
    nombre: 'Chalatenango',
    municipios: ['Chalatenango Norte', 'Chalatenango Centro', 'Chalatenango Sur']
  },
  {
    nombre: 'Cuscatlán',
    municipios: ['Cuscatlán Norte', 'Cuscatlán Sur']
  },
  {
    nombre: 'La Libertad',
    municipios: [
      'La Libertad Norte', 'La Libertad Centro', 'La Libertad Oeste',
      'La Libertad Este', 'La Libertad Costa', 'La Libertad Sur'
    ]
  },
  {
    nombre: 'La Paz',
    municipios: ['La Paz Oeste', 'La Paz Centro', 'La Paz Este']
  },
  {
    nombre: 'La Unión',
    municipios: ['La Unión Norte', 'La Unión Sur']
  },
  {
    nombre: 'Morazán',
    municipios: ['Morazán Norte', 'Morazán Sur']
  },
  {
    nombre: 'San Miguel',
    municipios: ['San Miguel Norte', 'San Miguel Centro', 'San Miguel Oeste']
  },
  {
    nombre: 'San Salvador',
    municipios: [
      'San Salvador Norte', 'San Salvador Oeste', 'San Salvador Este',
      'San Salvador Centro', 'San Salvador Sur'
    ]
  },
  {
    nombre: 'San Vicente',
    municipios: ['San Vicente Norte', 'San Vicente Sur']
  },
  {
    nombre: 'Santa Ana',
    municipios: ['Santa Ana Norte', 'Santa Ana Centro', 'Santa Ana Este', 'Santa Ana Oeste']
  },
  {
    nombre: 'Sonsonate',
    municipios: ['Sonsonate Norte', 'Sonsonate Centro', 'Sonsonate Este', 'Sonsonate Oeste']
  },
  {
    nombre: 'Usulután',
    municipios: ['Usulután Norte', 'Usulután Este', 'Usulután Oeste']
  }
];

export const TOTAL_DEPARTAMENTOS = 14;
export const TOTAL_MUNICIPIOS = 44;

export const DEPARTAMENTOS_SV = Object.freeze(FUENTE.map(departamento => Object.freeze({
  nombre: departamento.nombre,
  municipios: Object.freeze([...departamento.municipios])
})));

export const NOMBRES_DEPARTAMENTOS = Object.freeze(DEPARTAMENTOS_SV.map(departamento => departamento.nombre));

// Metadatos de la fuente: versión, fecha de la norma, vigencia, fecha de consulta y huella
// del contenido exacto que valida el servidor.
export const TERRITORIO = Object.freeze({
  version: '2023-06-14',
  fecha: '2023-06-14',
  vigencia: '2024-05-01',
  consultado: '2026-12-21',
  norma: 'Decreto Legislativo 762, Ley Especial para la Reestructuración Municipal, '
    + 'Diario Oficial N.º 110, Tomo N.º 439, del 14 de junio de 2023',
  fuentes: Object.freeze([
    Object.freeze({
      titulo: 'Anexo:Municipios y distritos de El Salvador',
      url: 'https://es.wikipedia.org/w/index.php?title=Anexo:Municipios_y_distritos_de_El_Salvador&oldid=176719681',
      fecha: '2026-12-12'
    }),
    Object.freeze({
      titulo: 'List of municipalities and districts of El Salvador',
      url: 'https://en.wikipedia.org/w/index.php?title=List_of_municipalities_and_districts_of_El_Salvador&oldid=1391221118',
      fecha: '2026-12-13'
    })
  ]),
  totalDepartamentos: TOTAL_DEPARTAMENTOS,
  totalMunicipios: TOTAL_MUNICIPIOS,
  huella: createHash('sha256').update(JSON.stringify(DEPARTAMENTOS_SV)).digest('hex')
});

// Compara nombres sin distinguir mayúsculas, tildes ni espacios repetidos.
function clave(valor) {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const departamentosPorClave = new Map(DEPARTAMENTOS_SV.map(departamento => [clave(departamento.nombre), departamento]));

// Autocomprobación de la copia: si alguien edita la fuente sin actualizar sus metadatos, el
// servidor debe detenerse en lugar de validar contra una división incompleta o duplicada.
{
  const vistos = new Set();
  for (const departamento of DEPARTAMENTOS_SV) {
    const claveDepartamento = clave(departamento.nombre);
    if (vistos.has(claveDepartamento)) throw new Error('La fuente territorial repite un departamento.');
    vistos.add(claveDepartamento);
    if (!departamento.municipios.length) throw new Error(`El departamento ${departamento.nombre} no tiene municipios.`);
  }
  const totalMunicipios = DEPARTAMENTOS_SV.reduce((total, departamento) => total + departamento.municipios.length, 0);
  if (DEPARTAMENTOS_SV.length !== TOTAL_DEPARTAMENTOS || totalMunicipios !== TOTAL_MUNICIPIOS) {
    throw new Error('La fuente territorial no coincide con los totales declarados.');
  }
}

// Devuelve el departamento canónico de la fuente o null cuando no existe.
export function buscarDepartamento(valor) {
  if (typeof valor !== 'string') return null;
  return departamentosPorClave.get(clave(valor)) ?? null;
}

// Devuelve el nombre canónico del municipio dentro del departamento indicado, o null cuando
// el municipio no existe o pertenece a otro departamento.
export function buscarMunicipio(departamento, municipio) {
  const encontrado = buscarDepartamento(departamento);
  if (!encontrado || typeof municipio !== 'string') return null;
  const claveMunicipio = clave(municipio);
  return encontrado.municipios.find(nombre => clave(nombre) === claveMunicipio) ?? null;
}

export function combinacionValida(departamento, municipio) {
  return buscarMunicipio(departamento, municipio) !== null;
}
