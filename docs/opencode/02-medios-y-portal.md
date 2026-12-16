# Medios y portal gratuito · Hitos 3 y 4

[Dependencias, responsables y seguimiento](../tracker-plataforma-inmobiliaria.md) · [Decisiones de producto](../plan-plataforma-inmobiliaria.md)

Trabaja una ficha por ejecución. Las rutas, tablas, módulos y pruebas de estas fichas son entregables previstos. Antes de crearlos, identifica lo ya implementado y extiéndelo. Cada comando de prueba presupone que has escrito el caso indicado. Ejecuta desde la raíz con Node.js 24 y conserva `node --test tests/piloto.test.mjs`.

Para pruebas de integración usa una base PostgreSQL desechable mediante `TEST_DATABASE_URL`. Antes de usar `node tools/migrar.mjs`, comprueba que `DATABASE_URL` apunta a esa misma base de ensayo. Emplea dos cuentas verificadas, dos casas de la primera y una de la segunda. Usa archivos sintéticos y un adaptador de almacenamiento local. Documenta qué comprobaciones requieren R2, FFmpeg o dispositivos físicos. Evita gastos, cambios en producción y publicación de datos privados. Un resultado simulado solo acredita el contrato local.

<a id="t-023"></a>

## T-023 · Almacenamiento en R2

**Contexto.** El piloto sirve fotos locales desde `app/config.mjs` y `server.mjs`. Conserva la muestra y añade almacenamiento privado para los archivos nuevos.

**Implementación.** Crea `app/almacenamiento.mjs` con operaciones de carga por partes, consulta de tamaño, lectura temporal y eliminación por clave generada en servidor. Inyecta cliente compatible con S3. Separa originales y derivados por depósito y entorno. Declara nombres de variables sin valores sensibles en `.env.example`. Restringe CORS al origen de ensayo, permite leer ETag y limita las directivas CSP a los orígenes requeridos. [CORS de R2](https://developers.cloudflare.com/r2/buckets/cors/)

**Pruebas.** `node --test tests/T-023.test.mjs` debe verificar aislamiento entre depósitos, caducidad y fallo ante configuración incompleta. En R2 autorizado, confirmar que la lectura anónima de un original falla.

**Evidencia.** Adjunta resultados por entorno, método HTTP y código, omitiendo firmas y claves.

<a id="t-024"></a>

## T-024 · Cargas privadas y reanudables

**Contexto.** La API del piloto limita el JSON a 8 KiB. Transfiere los archivos directamente al almacenamiento. [Cargas por partes](https://developers.cloudflare.com/r2/objects/upload-objects/)

**Implementación.** En `app/medios.mjs` expón `POST /api/medios` con `{casaId,versionId,tipo,bytes,nombre}`. Comprueba `usuarioDeSesion(req)`, `autorizarCasa(usuario,casaId,accion)`, versión editable y límites. Guarda la carga en PostgreSQL y devuelve `{medioId,partes}` con permisos temporales. Bajo `/api/medios/:medioId` admite consulta, renovación de partes pendientes, finalización idempotente y cancelación. Revalida la propiedad en cada llamada. Comprueba las partes y bytes reales con el proveedor antes de procesar.

**Pruebas.** `node --test tests/T-024.test.mjs` debe reanudar tras interrumpir la segunda parte, rechazar permisos caducados o ajenos y completar una sola vez ante reintentos.

**Evidencia.** Muestra partes transferidas y reutilizadas, códigos de rechazo y número de archivos finales.

<a id="t-025"></a>

## T-025 · Galería y portada

**Contexto.** La portada de muestra procede del JSON. Cada versión editable necesitará su propio orden de fotos y portada.

**Implementación.** Para `tipo=foto`, decodifica el archivo real con límites de píxeles y tamaño. Corrige orientación, vuelve a codificar sin GPS ni EXIF y genera miniaturas, portada e imagen social. En `public/` incorpora selección, reordenamiento accesible y retirada. Guarda los identificadores ordenados y la portada dentro de la versión en una transacción. Al retirar la portada, selecciona otra foto válida o pide una antes de enviar a revisión. Conserva los archivos de revisiones aprobadas.

**Pruebas.** `node --test tests/T-025.test.mjs` debe comprobar orientación, ausencia de GPS, persistencia del orden y rechazo de imágenes dañadas, duplicadas o ajenas.

**Evidencia.** Adjunta vista previa tras recargar, dimensiones y comprobación de metadatos con material sintético.

<a id="t-026"></a>

## T-026 · Validar video normal y 360°

**Contexto.** El MP4 de campaña muestra una animación plana. Úsalo como caso convencional junto con una muestra esférica autorizada.

**Implementación.** Añade en `app/` un validador para `video` y `video360` que ejecute `ffprobe` con argumentos separados, límite de tiempo y archivo temporal local. Contrasta pistas, códec, duración, resolución, tipo declarado y límites configurados. Para 360° exige proyección equirectangular 2:1 y previsualización de orientación y costura. Ante metadatos ambiguos solicita revisión explícita antes de habilitar la versión esférica. Guarda el diagnóstico y permite corregir la selección.

**Pruebas.** `node --test tests/T-026.test.mjs` debe cubrir vídeo plano 2:1, panorámico válido, archivo truncado, duración excesiva y fallo de la herramienta.

**Evidencia.** Registra clasificación esperada y obtenida, motivo de rechazo y versión de `ffprobe`.

<a id="t-027"></a>

## T-027 · Trabajador de FFmpeg

**Contexto.** Las cargas completas quedan privadas. Procesarlas dentro de la petición HTTP bloquearía la respuesta y dificultaría recuperar fallos.

**Implementación.** Añade una migración para trabajos únicos por medio, versión y operación. Encola al confirmar la carga. Crea un servicio Docker independiente con límites de CPU y memoria. Reclama trabajos mediante `pg` y `FOR UPDATE SKIP LOCKED` en una transacción breve. Registra vencimiento renovable, intentos y propietario del trabajo. Procesa con FFmpeg en un directorio temporal aislado. Valida el resultado y la titularidad del intento antes de asociar los derivados. Limpia temporales al terminar.

**Pruebas.** `node --test tests/T-027.test.mjs` debe lanzar dos consumidores, simular reinicio y descartar el resultado tardío del primer intento. Verifica que `/salud` sigue respondiendo.

**Evidencia.** Adjunta tiempos, reintentos y conteo de derivados completos por versión.

<a id="t-028"></a>

## T-028 · Miniaturas y reproducción guiada

**Contexto.** Ambos tipos de video necesitan una versión convencional que permita buscar en el tiempo. El material 360° requiere además una versión esférica independiente.

**Implementación.** Extiende el trabajador con perfiles reproducibles. Genera portada y MP4 compatible con móviles, H.264, formato de píxel `yuv420p`, audio AAC si existe e índice adelantado. En panoramas usa el [filtro v360 de FFmpeg](https://ffmpeg.org/ffmpeg-filters.html#v360) para obtener un encuadre rectilíneo revisable. Conserva aparte la variante esférica privada. Comprueba dimensiones y duración de cada salida antes de marcarla lista.

**Pruebas.** `node --test tests/T-028.test.mjs` debe procesar un video silencioso y uno panorámico con audio, decodificar el inicio y un punto intermedio y detectar una salida truncada.

**Evidencia.** Adjunta tamaños, duración, fotogramas de control y lista de variantes visibles al visitante gratuito.

<a id="t-029"></a>

## T-029 · Progreso y recuperación

**Contexto.** El anunciante puede perder conexión al cargar un video desde el teléfono o regresar mientras se procesa.

**Implementación.** Desde el editor de `public/` consulta `GET /api/medios/:medioId` con la sesión del titular o revisor autorizado. Distingue bytes transferidos de procesamiento, finalización y error. Ofrece cancelar, reintentar o reemplazar. Tras recargar recupera la sesión de carga, solicita volver a seleccionar el mismo archivo si hace falta y comprueba su identidad antes de reanudar. Interrumpe consultas al salir, ignora respuestas de versiones reemplazadas y evita reintentos infinitos.

**Pruebas.** `node --test tests/T-029.test.mjs` debe simular desconexión, enlace vencido, cancelación y respuesta tardía. En navegador interrumpe la red y verifica la reanudación y los mensajes accesibles.

**Evidencia.** Documenta la secuencia observada, los bytes retransmitidos y el resultado tras recargar.

<a id="t-030"></a>

## T-030 · Control de consumo y limpieza

**Contexto.** Se admite cualquier cantidad de anuncios. Los límites técnicos protegen el almacenamiento y la capacidad del trabajador.

**Implementación.** Publica en el editor límites configurados de tamaño, duración y concurrencia. Reserva bytes transaccionalmente en `app/medios.mjs` antes de autorizar una carga y reconcilia con tamaños reales al finalizar o cancelar. Agrega métricas de bytes, trabajos, errores y antigüedad de la cola al panel administrativo. Implementa una limpieza con vista previa que revalide referencias, cargas activas y trabajos en curso antes de retirar temporales abandonados.

**Pruebas.** `node --test tests/T-030.test.mjs` debe combinar dos reservas concurrentes, cancelación repetida, archivo compartido entre revisiones y carga caducada. Ejecuta la limpieza dos veces sobre datos desechables.

**Evidencia.** Presenta el inventario antes y después, bytes recuperados y referencias conservadas.

<a id="t-031"></a>

## T-031 · Portada y catálogo móvil

**Contexto.** Hoy `server.mjs` prepara una sola página al arrancar. Conserva el modo de muestra para las pruebas originales y separa el catálogo real.

**Implementación.** Añade en `app/propiedades.mjs` una consulta paginada de versiones aprobadas y disponibles de cuentas activas, ordenada por publicación e identificador. Comparte la selección entre `GET /` y `GET /api/casas`. Renderiza en servidor tarjetas con portada optimizada, ubicación aproximada, precio en USD, operación, tipo de recorrido y enlace individual. En `public/` adapta la cuadrícula al teléfono y ofrece acceso a publicar, estado vacío y reintento tras fallo.

**Pruebas.** `node --test tests/T-031.test.mjs` debe excluir muestras, borradores, ventas cerradas y propietarios suspendidos. Revisa teclado y anchos de 360 y 1280 píxeles.

**Evidencia.** Adjunta capturas sintéticas y conteos coincidentes entre HTML y API.

<a id="t-032"></a>

## T-032 · Búsqueda y filtros

**Contexto.** El visitante debe poder copiar una búsqueda y recuperar la misma selección al volver desde una ficha.

**Implementación.** Añade un formulario GET en el catálogo. Usa `operacion`, `departamento`, `municipio`, `precioMin`, `precioMax`, `habitaciones`, `banos`, `recorrido` y `pagina` como parámetros compartidos con `/api/casas`. Convierte USD a centavos, exige enteros y rangos válidos, combina filtros mediante parámetros SQL y conserva el orden estable. Distingue renta mensual y precio total. Reinicia la página al cambiar filtros. Incluye limpiar búsqueda y mensaje para cero resultados.

**Pruebas.** `node --test tests/T-032.test.mjs` debe cubrir precios en los extremos, municipio incompatible, rango invertido, paginación sin duplicados y URL copiada. Compara ambos formatos de respuesta.

**Evidencia.** Registra URL sintética, identificadores esperados y obtenidos, y recuperación mediante el botón Atrás.

<a id="t-033"></a>

## T-033 · Fichas con enlace propio

**Contexto.** La función `page` de `app/pagina.mjs` usa datos de una casa fija. Ahora la versión depende del enlace solicitado.

**Implementación.** En `server.mjs` resuelve `GET /casas/:slug` a un identificador y llama a `obtenerCasaPublica(casaId)`. Renderiza título, operación, precio, características, galería aprobada, zona y fecha de actualización. Escapa los campos de usuario y omite información privada. Expón el identificador público necesario al cliente. Responde 404 para anuncios ocultos o inexistentes. Revalida la versión publicada y evita servir contenido retirado desde caché.

**Pruebas.** `node --test tests/T-033.test.mjs` debe solicitar dos fichas sin JavaScript, recargar, editar un borrador y retirar una casa. Comprueba que la segunda conserva su versión y portada.

**Evidencia.** Adjunta respuestas HTTP y comparación de títulos, imágenes y versiones antes y después de aprobar.

<a id="t-034"></a>

## T-034 · Reproductor gratuito

**Contexto.** La ficha admite solo fotos o un video convencional derivado. Reserva los recursos esféricos para la autorización del hito 5.

**Implementación.** En `app/recorrido.mjs` consulta `obtenerCasaPublica(casaId)`. Devuelve desde `GET /api/casas/:id/recorrido` el manifiesto `{casaId,versionId,guiado,interactivo:null}`. Usa `guiado:null` si falta video o `{url,portada,duracionSeg}` para el derivado aprobado. En `public/casa.js` abre el reproductor bajo demanda con controles nativos, reproducción en línea y carga parcial. Conserva fotos y contacto ante error. Deniega el acceso directo a originales y variantes interactivas.

**Pruebas.** `node --test tests/T-034.test.mjs` debe verificar manifiestos con y sin video, rechazo tras retirada y solicitudes de rango con HTTP 206. Prueba pausa y avance en navegador.

**Evidencia.** Registra códigos y variantes devueltas sin incluir URL firmadas.

<a id="t-035"></a>

## T-035 · Contacto y agenda por casa

**Contexto.** `app/registro.mjs` usa SQLite global. Conserva las validaciones, consentimiento y campañas del piloto y reutiliza `app/agenda.mjs`.

**Implementación.** Integra en `public/casa.js` y `server.mjs` las rutas `GET /api/casas/:id/horarios` y `POST /api/casas/:id/solicitudes`. Obtén `versionId` y `responsableId` de la ficha pública. En una transacción PostgreSQL revalida disponibilidad y serializa reservas por responsable. Compara intervalos completos UTC, presenta la hora salvadoreña y guarda la duración reservada. Una clave repetida por casa devuelve el comprobante original si coincide el contenido. Devuelve 409 ante cambios o solapamiento.

**Pruebas.** `node --test tests/T-035.test.mjs` debe competir por dos casas del mismo responsable, probar otro responsable, reintento, cancelación y falta de consentimiento.

**Evidencia.** Registra códigos, conteos y turnos liberados usando identificadores ficticios.

<a id="t-036"></a>

## T-036 · Bandeja de interesados

**Contexto.** La herramienta local `tools/gestionar.mjs` sirve al operador del piloto. El portal necesita acceso privado por cuenta y propiedad.

**Implementación.** En `/mis-propiedades` añade consultas y visitas filtrables por casa y estado. Implementa `GET /api/casas/:id/solicitudes` y `PATCH /api/casas/:id/solicitudes/:referencia` con sesión, autorización de la casa y referencia vinculada. Evita caché de datos privados. Permite registrar contacto, asistencia o cancelación según el tipo. Al retirar una casa, crea un aviso interno único con sus citas pendientes y conserva el historial.

**Pruebas.** `node --test tests/T-036.test.mjs` debe rechazar lectura y modificación cruzadas, transición inválida y referencia de otra casa. Comprueba que cancelar libera la franja y retirar dos veces conserva un aviso.

**Evidencia.** Adjunta matriz de permisos y resultado filtrado con datos ficticios.

<a id="t-037"></a>

## T-037 · WhatsApp y buscadores

**Contexto.** El botón de `public/casa.js` y las etiquetas de `app/pagina.mjs` comparten la raíz. Cada casa necesita una vista previa propia.

**Implementación.** Genera la URL canónica a partir de `SITE_ORIGIN` y el alias de la ficha aprobada. Devuelve título, descripción, URL e imagen social absoluta en el HTML. Publica la imagen optimizada mediante ruta estable que compruebe la vigencia. Usa el mismo enlace en compartir, WhatsApp y copiar. Añade los parámetros de campaña únicamente a los enlaces de distribución. Maneja cancelación y ausencia del portapapeles.

**Pruebas.** `node --test tests/T-037.test.mjs` debe comparar dos casas, caracteres especiales y parámetros de campaña. Comprueba que una baja retira la imagen y que el botón genera la URL correcta sin enviar mensajes.

**Evidencia.** Registra metadatos extraídos y destinos de prueba.

<a id="t-038"></a>

## T-038 · Lanzamiento gratuito

**Contexto.** Verifica las dependencias del tracker, la imagen anterior, el respaldo restaurable y el destino de ensayo antes de promover la versión.

**Implementación.** Prepara una imagen identificada por commit y un ensayo aislado con Traefik, PostgreSQL, trabajador y almacenamiento de prueba. Reproduce registro, revisión, carga interrumpida, aprobación, búsqueda, video, consulta y reserva. Ensaya reversión y conciliación de escrituras. Promueve solo con autorización explícita para el destino. Ante fallos de aislamiento detén la salida y conserva el informe.

**Pruebas.** Ejecuta `node --test` y `node --test tests/T-038.test.mjs` con dos anunciantes, tres casas y un administrador. Comprueba HTTPS, `/salud`, retirada, citas concurrentes y acceso cruzado. Tras una promoción autorizada verifica la URL pública sin crear contactos reales.

**Evidencia.** Distingue ensayo y producción. Adjunta commit, imagen, resultados, tiempos de restauración y verificaciones pendientes.
