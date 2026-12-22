# T-017 · Ubicación y características · Evidencia

21 de diciembre de 2026 · Modelo `opencode-go/minimax-m4` (casa-web) · Base `b03f340dfe83abe2c0acdbe758c7eb5bf36489e5`.

Todas las cuentas, casas, zonas y cifras son ficticias. No hay cookies, tokens, correos reales ni datos de interesados.

## Fuente territorial versionada

| Dato | Valor |
| --- | --- |
| Versión | `2023-06-14` |
| Fecha de la norma | 2023-06-14 |
| Vigencia | 2024-05-01 |
| Consultada | 2026-12-21 |
| Norma | Decreto Legislativo 762, Ley Especial para la Reestructuración Municipal, Diario Oficial N.º 110, Tomo N.º 439, del 14 de junio de 2023 |
| Contenido | 14 departamentos y 44 municipios; los 262 municipios anteriores pasaron a ser distritos |
| Huella SHA-256 del contenido | `64c25bd4ed46905b0243a67b33315a29de58ab9c08685500897c36c78a4a71e5` |
| Copia versionada | `app/territorio.mjs` (sin consultas a la red al validar) |

Fuentes consultadas el 21 de diciembre de 2026: `https://es.wikipedia.org/w/index.php?title=Anexo:Municipios_y_distritos_de_El_Salvador&oldid=176719681` y `https://en.wikipedia.org/w/index.php?title=List_of_municipalities_and_districts_of_El_Salvador&oldid=1391221118`. Ambas coinciden en los 14 departamentos y en los 44 municipios con su departamento.

## Comparación: formulario → valores guardados → proyección pública

Casa ficticia enviada en `POST /api/casas` (respuesta 201 con `casaId`, `versionId` y `revision` 1). La versión se aprobó en el ensayo para leer `GET /api/casas/:id`.

| Campo del formulario | Valor enviado | Valor guardado en `versiones_anuncio` | Proyección pública |
| --- | --- | --- | --- |
| `departamento` | `La Libertad` | `La Libertad` | `La Libertad` |
| `municipio` | `La Libertad Centro` | `La Libertad Centro` | `La Libertad Centro` |
| `zona` | `Colonia San Benito, cerca del parque` | `Colonia San Benito, cerca del parque` | `Colonia San Benito, cerca del parque` |
| `dormitorios` | `3` | `3` | `3` |
| `banos` | `2` | `2` | `2` |
| `parqueos` | `1` | `1` | `1` |
| `areaTerrenoM2` | `120.5` | `120.50` (`numeric(12,2)`) | `120.5` |
| `areaConstruccionM2` | `85.75` | `85.75` (`numeric(12,2)`) | `85.75` |

Segunda casa ficticia, cero parqueos con el resto pendiente:

| Campo del formulario | Valor enviado | Valor guardado | Proyección pública |
| --- | --- | --- | --- |
| `parqueos` | `0` | `0` | `0` |
| `dormitorios`, `banos` | vacío | `NULL` | `null` |
| `areaTerrenoM2`, `areaConstruccionM2` | vacío | `NULL` | `null` |
| `departamento`, `municipio`, `zona` | informados | informados | informados |

Tercera casa ficticia sin ubicación ni características: las ocho columnas quedan en `NULL` y la ficha base de T-016 sigue siendo válida.

La dirección exacta y las coordenadas no se guardan ni se publican. `GET /api/casas/:id` devuelve exactamente `CAMPOS_PUBLICOS_CASA`: `casaId`, `versionId`, `alias`, `titulo`, `descripcion`, `departamento`, `municipio`, `zona`, `dormitorios`, `banos`, `parqueos`, `areaTerrenoM2` y `areaConstruccionM2`. No incluye `responsableId`, `cuentaId`, `estado`, `disponible` ni campos de dirección o coordenadas.

## Límites del formulario y del HTML

- `GET /publicar` ofrece 12 controles con identificadores únicos: los cuatro de T-016 más `departamento`, `municipio`, `zona`, `dormitorios`, `banos`, `parqueos`, `areaTerrenoM2` y `areaConstruccionM2`.
- El HTML incluye las 14 opciones de departamento y las 44 de municipio, y ningún control de dirección exacta ni de coordenadas.
- El selector de municipio filtra en el navegador las opciones del departamento elegido (6 en La Libertad, 3 en La Paz) y limpia una selección incompatible; el servidor vuelve a validar la combinación.

## Rechazos comprobados

- 4 combinaciones geográficas inválidas (municipio de otro departamento o distrito) → 422 en `campos.municipio`.
- 5 departamentos inexistentes → 422 en `campos.departamento`.
- 4 ubicaciones incompletas → 422 en los campos de ubicación que faltan.
- 34 cifras malformadas (negativos, decimales, textos, tipos distintos de texto y rangos) → 422 en su campo.
- 12 envíos con dirección exacta o coordenadas privadas → 422 en `campos.ubicacionPrivada` o `campos.zona`.
- Después de todos los rechazos: 0 casas, 0 versiones y 0 filas con ubicación.
- 8 actualizaciones directas rechazadas por la base con `23514`: dormitorios, baños y parqueos fuera de rango; terreno y construcción no positivos; ubicación incoherente (departamento sin municipio ni zona); zona vacía y zona de 121 caracteres.

## Comandos y resultados

- `bash tools/casa.sh ensayo pruebas tests/T-017.test.mjs` con PostgreSQL 18 temporal: 4 pruebas, 4 aprobadas, 0 fallidas, 0 omitidas.
- `bash tools/casa.sh ensayo pruebas tests/T-017.test.mjs tests/T-016.test.mjs tests/T-015.test.mjs tests/piloto.test.mjs tests/opencode.test.mjs`: 33 pruebas, 33 aprobadas, 0 fallidas, 0 omitidas.
- `node --test tests/piloto.test.mjs tests/opencode.test.mjs`: 11 pruebas, 11 aprobadas, 0 fallidas, 0 omitidas.
- `bash tools/casa.sh ensayo pruebas` (suite completa): 124 pruebas, 114 aprobadas, 0 fallidas, 10 omitidas solo por ensayos externos ajenos a T-017 (8 de Traefik de T-007, 1 de Traefik de T-008 y 1 de R2 de T-023).
- `node --test tests/T-017.test.mjs` sin `TEST_DATABASE_URL`: 1 aprobada y 3 omitidas solo por falta de PostgreSQL de ensayo.
- `git diff --check`: código 0.

## Pendientes

- T-021 debe consumir `CAMPOS_TEXTO_LIBRE` y `textoLibreDeVersion` de `app/propiedades.mjs` para revisar título, descripción y zona aproximada en moderación; T-017 solo expone esos campos.
- T-018 y T-031 usarán las columnas nuevas para borradores parciales y filtros del catálogo.
