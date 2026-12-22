// Formato monetario compartido entre el formulario de publicación y su vista previa.
// Lo importan el navegador (public/publicar.js) y el servidor (app/propiedades.mjs y
// app/pagina.mjs): el mismo módulo convierte el importe y lo muestra en ambos lados.
// El importe viaja y se guarda en centavos enteros de dólar; aquí nunca se opera con
// decimales binarios, solo se concatenan y se agrupan los dígitos del valor.

export const MONEDA = 'USD';
export const OPERACIONES = Object.freeze(['venta', 'alquiler']);

// La unidad se deriva siempre de la operación: el cliente no puede elegirla.
export const UNIDAD_POR_OPERACION = Object.freeze({ venta: 'total', alquiler: 'mensual' });
export const ETIQUETA_OPERACION = Object.freeze({ venta: 'Venta', alquiler: 'Alquiler' });
export const ETIQUETA_UNIDAD = Object.freeze({
  total: 'Importe total de venta',
  mensual: 'Renta mensual'
});

export const MAX_DIGITOS_DECIMALES = 2;
// Once dígitos enteros y dos decimales: 99 999 999 999.99 USD, por debajo del entero seguro.
export const MAX_DIGITOS_ENTEROS = 11;
export const MAX_CENTAVOS = 9999999999999;

const PATRON_IMPORTE = /^([+-]?)(\d*)(?:\.(\d*))?$/;

export function unidadDeOperacion(operacion) {
  return UNIDAD_POR_OPERACION[operacion] ?? null;
}

export function etiquetaOperacion(operacion) {
  return ETIQUETA_OPERACION[operacion] ?? '';
}

export function etiquetaUnidad(operacion) {
  const unidad = UNIDAD_POR_OPERACION[operacion];
  return unidad ? ETIQUETA_UNIDAD[unidad] : '';
}

// Convierte un importe decimal en centavos usando sus dígitos. Devuelve { centavos } o
// { error } con el motivo del rechazo: un valor con más de dos decimales se rechaza en
// lugar de redondearse, para que el importe guardado sea exactamente el escrito.
export function analizarImporte(valor) {
  if (valor === null || valor === undefined) return { error: 'vacio' };
  let texto;
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return { error: 'formato' };
    texto = String(valor);
  } else if (typeof valor === 'string') {
    texto = valor;
  } else {
    return { error: 'formato' };
  }
  const recortado = texto.trim();
  if (!recortado) return { error: 'vacio' };
  const partes = PATRON_IMPORTE.exec(recortado);
  if (!partes) return { error: 'formato' };
  const [, signo, enteros, decimales = ''] = partes;
  if (!enteros && !decimales) return { error: 'formato' };
  if (decimales.length > MAX_DIGITOS_DECIMALES) return { error: 'decimales' };
  const digitosEnteros = enteros.replace(/^0+(?=\d)/, '');
  if (digitosEnteros.length > MAX_DIGITOS_ENTEROS) return { error: 'rango' };
  const centavos = Number(
    `${digitosEnteros || '0'}${decimales.padEnd(MAX_DIGITOS_DECIMALES, '0')}`
  );
  if (!Number.isSafeInteger(centavos) || centavos > MAX_CENTAVOS) return { error: 'rango' };
  if (centavos === 0) return { error: 'cero' };
  if (signo === '-') return { error: 'negativo' };
  return { centavos };
}

function digitosDeCentavos(centavos) {
  const texto = String(centavos).padStart(MAX_DIGITOS_DECIMALES + 1, '0');
  return {
    enteros: texto.slice(0, -MAX_DIGITOS_DECIMALES),
    decimales: texto.slice(-MAX_DIGITOS_DECIMALES)
  };
}

// Devuelve el importe decimal equivalente para volver a escribirlo en el campo del formulario.
export function importeDeCentavos(centavos) {
  if (!Number.isSafeInteger(centavos) || centavos < 0) return '';
  const { enteros, decimales } = digitosDeCentavos(centavos);
  return `${enteros}.${decimales}`;
}

// Muestra el importe con el formato de dólares que usa la ficha del piloto y lo distingue
// por operación: el alquiler agrega «al mes» y la venta muestra el importe total.
export function formatearImporte(centavos, operacion) {
  if (!Number.isSafeInteger(centavos) || centavos <= 0) return '';
  const { enteros, decimales } = digitosDeCentavos(centavos);
  const importe = `$${enteros.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${decimales}`;
  return UNIDAD_POR_OPERACION[operacion] === 'mensual' ? `${importe} al mes` : importe;
}
