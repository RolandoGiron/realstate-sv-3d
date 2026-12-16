# Casa Abierta · Premium, casas caminables y reconstrucción

[Tracker de implementación](../tracker-plataforma-inmobiliaria.md) · [Plan de trabajo](../plan-plataforma-inmobiliaria.md)

Las fichas T-039 a T-061 describen trabajo previsto. Crear las pruebas indicadas en cada ficha y ejecutarlas con Node.js 24 desde la raíz. Usar PostgreSQL de ensayo, medios sintéticos y un almacenamiento de prueba. Se requiere autorización para usar material real, contratar cómputo o transferir capturas a servicios externos. Guardar los originales en privado y retirar de la evidencia las credenciales, URL firmadas, datos de contacto y ubicaciones exactas.

### Contratos compartidos

En T-042 a T-045 usa un manifiesto de ensayo y un video sintético para desarrollar la navegación en privado. La emisión pública de recursos interactivos se habilita en T-046 después de validar acceso en el servidor.

- Antes de ejecutar `node tools/migrar.mjs`, comprobar que `DATABASE_URL` y `TEST_DATABASE_URL` apuntan a la misma base desechable. Usar el pool de `app/db.mjs` y transacciones de `pg` con una única conexión por operación.
- En el panel y administración, resolver `usuarioDeSesion(req)` y llamar a `autorizarCasa(usuario, casaId, accion)` de `app/permisos.mjs`. En lecturas públicas, `obtenerCasaPublica(casaId)` de `app/propiedades.mjs` proporciona `casaId`, `versionId` y `responsableId`. Conservar el identificador del responsable dentro del servidor.
- Extender en `app/recorrido.mjs` el manifiesto de T-034, `{casaId,versionId,guiado,interactivo}`. Mantener `guiado` como `{url,portada,duracionSeg}` o `null`. Usar `interactivo:null` sin acceso y `{escenas,ambientes}` con acceso. Cada escena identifica `recursoId` y `tipo` (`video360` o `glb`). T-046 entrega `{url,venceEnUTC}` por recurso. Cada ambiente referencia una escena, su orientación y un instante de video o anclaje 3D.
- Reutilizar `POST /api/medios` de `app/medios.mjs` con `{casaId,versionId,tipo,bytes,nombre}`. Ampliar los tipos permitidos con `glb` en T-049 y `captura` en T-058. Los permisos para revisar un borrador se resuelven por la ruta privada de T-029.

<a id="t-039"></a>

## T-039 · Derechos por propiedad

**Contexto.** Una cuenta administra las casas A y B. Cualquier visitante puede explorar A durante su vigencia Premium. B conserva su video guiado. Las decisiones de moderación corresponden a cada versión del anuncio.

**Implementación.** Añadir una migración PostgreSQL para registrar por casa inicio, vencimiento, revocación, actor, motivo y referencia única de operación. En `app/premium.mjs`, implementar `resolverAcceso(casaId, ahora)` consultando la cuenta, versión publicada y derivados aprobados. Resolver el acceso con reloj UTC inyectable e intervalo de inicio inclusivo y fin exclusivo. Ocultar casas indisponibles. Ante una vigencia ausente, futura o vencida, ofrecer solo contenido gratuito elegible.

**Pruebas.** Crear y ejecutar `node --test tests/T-039.test.mjs`. Comparar A y B antes, durante y al vencer. Repetir con cuenta suspendida, casa retirada, video plano y borrador pendiente.

**Evidencia.** Adjuntar la matriz de permisos por casa e instante y el resultado de reaplicar la migración.

<a id="t-040"></a>

## T-040 · Activación, renovación y vencimiento

**Contexto.** Administración concede acceso a una casa con recorrido compatible y aprobado. Una nueva edición pendiente de moderación debe seguir siendo privada.

**Implementación.** En `server.mjs`, registrar `POST /api/admin/casas/:id/premium`. Exigir sesión administrativa, protección contra solicitudes cruzadas, acción, motivo, referencia y fechas aplicables. En `app/premium.mjs`, implementar `aplicarCambioPremium(cliente, cambio)` para bloquear la casa dentro de una transacción, validar la versión y registrar el cambio y su historial juntos. Una renovación amplía el vencimiento. Una revocación surte efecto al confirmar. Devolver el resultado previo ante una repetición idéntica y 409 si cambia la operación con la misma referencia.

**Pruebas.** Ejecutar `node --test tests/T-040.test.mjs` con administrador, anunciante, video incompatible, doble renovación concurrente y vencimiento por reloj controlado.

**Evidencia.** Mostrar fechas y motivos anonimizados, una sola renovación efectiva y el retorno al modo guiado.

<a id="t-041"></a>

## T-041 · Solicitar Premium

**Contexto.** Desde Mis propiedades, el anunciante necesita identificar qué casa puede mejorar, conocer los requisitos y consultar la decisión administrativa sin introducir información de pago.

**Implementación.** Añadir al panel un selector de casa y vista previa del recorrido aprobado. Implementar en `server.mjs` las operaciones GET y POST sobre `/api/casas/:id/solicitudes-premium`. Verificar sesión, titularidad y compatibilidad en el servidor. En PostgreSQL, impedir dos peticiones abiertas para la misma casa y versión. Recuperar la referencia existente al reintentar. Vincular la respuesta administrativa con T-040 y mostrar el motivo cuando sea necesario corregir el recorrido.

**Pruebas.** Ejecutar `node --test tests/T-041.test.mjs`. Probar envío doble, recarga, cambio de cuenta, ID ajeno y retirada de la casa antes de enviar.

**Evidencia.** Adjuntar capturas del panel y el recuento de solicitudes por casa tras los reintentos.

<a id="t-042"></a>

## T-042 · Reproducir video esférico en WebGL

**Contexto.** `public/visor.js` proyecta fotos panorámicas. El nuevo reproductor recibe el derivado esférico validado en T-028 y comparte la proyección existente. La demo fotográfica conserva su ruta original.

**Implementación.** Al pulsar Recorrer, cargar el módulo de video desde `public/casa.js`. Preparar un elemento de video con reproducción en línea y acceso de origen autorizado. Actualizar la textura por fotograma decodificado y redibujar al buscar o girar en pausa. Cancelar callbacks, detener audio, soltar la fuente y liberar texturas al salir o cambiar de escena. Si falla la decodificación, ofrecer el video guiado y la galería.

**Pruebas.** Ejecutar `node --test tests/T-042.test.mjs tests/piloto.test.mjs`. En navegador, pausar, buscar, reabrir y simular un archivo ilegible.

**Evidencia.** Registrar orientación y tiempo antes y después de buscar, y recursos activos tras cerrar.

<a id="t-043"></a>

## T-043 · Zoom y giro

**Contexto.** La cámara sigue el trayecto grabado. El visitante puede elegir hacia dónde mirar y cuánto ampliar, incluso cuando el video está en pausa.

**Implementación.** Extraer de `public/visor.js` las operaciones de giro, inclinación, campo visual y centrado. Conservar los límites de 35° a 100° y los 75° iniciales del piloto. Enlazar botones rotulados, flechas, teclas de aumento y reducción, arrastre, rueda y pellizco. Centrar restaura el rumbo del ambiente sin alterar el tiempo. Limitar la captura de gestos al visor activo y devolver el foco al botón de apertura al cerrar.

**Pruebas.** Ejecutar `node --test tests/T-043.test.mjs`. Comprobar límites, gestos cancelados y giro en pausa. Probar el desplazamiento de la ficha fuera del visor.

**Evidencia.** Adjuntar una secuencia reproducible por método de entrada con valores iniciales y finales.

<a id="t-044"></a>

## T-044 · Editor de ambientes

**Contexto.** El anunciante marca sala y dormitorio en un video o enlaza escenas distintas de su casa. Los cambios pasan por la revisión habitual del anuncio.

**Implementación.** Incorporar al panel una vista privada del derivado procesado con acciones para nombrar, marcar el instante y guardar la orientación. En `server.mjs`, aceptar `PUT /api/casas/:id/versiones/:versionId/ambientes`. Validar titularidad del borrador y revisión esperada. Guardar en una transacción los identificadores, tiempos en milisegundos, rumbo, inclinación y enlaces entre ambientes. Verificar destinos de la misma versión y tiempos dentro de la duración obtenida por el trabajador. Rechazar ediciones obsoletas con 409.

**Pruebas.** Ejecutar `node --test tests/T-044.test.mjs` con dos ambientes, tiempo negativo, instante final, destino ajeno y edición concurrente.

**Evidencia.** Comparar la vista previa reabierta con la versión pública anterior y registrar los rechazos.

<a id="t-045"></a>

## T-045 · Puntos interactivos

**Contexto.** Un visitante debe poder ir de la sala al dormitorio y volver tanto desde un punto visible en la escena como desde una lista accesible.

**Implementación.** Leer las conexiones aprobadas de `GET /api/casas/:id/recorrido`. En el visor de `public/`, proyectar cada punto según cámara y campo visual. Ocultar los que quedan detrás. Compartir la acción de navegación entre puntos y lista. Cargar el destino autorizado, esperar la búsqueda temporal y aplicar su orientación. Conservar la pausa y descartar respuestas tardías de saltos anteriores. Si falla el destino, mantener el ambiente utilizable y anunciar el error.

**Pruebas.** Ejecutar `node --test tests/T-045.test.mjs`. Recorrer ida y vuelta, usar solo teclado y simular dos saltos rápidos, destino eliminado y error de red.

**Evidencia.** Registrar ambiente, instante, orientación y foco final en cada recorrido.

<a id="t-046"></a>

## T-046 · Proteger recursos Premium

**Contexto.** El manifiesto y cada recurso interactivo requieren autorización independiente. Un visitante anónimo puede explorar una casa habilitada y seguir viendo su versión guiada al vencer Premium.

**Implementación.** En `server.mjs`, resolver `GET /api/casas/:id/recorrido` con T-039. Devolver la versión publicada, el guiado disponible y únicamente las escenas autorizadas. En `POST /api/casas/:id/recorrido/recursos/:recursoId`, comprobar nuevamente casa, versión, recurso y vigencia. Firmar solo el derivado aprobado en R2 con caducidad breve limitada por el vencimiento. Marcar respuestas privadas con `no-store`. Renovar antes de caducar y volver al guiado si se deniega. Los originales permanecen privados.

**Pruebas.** Ejecutar `node --test tests/T-046.test.mjs`. Repetir los recorridos de T-042 a T-045 contra el manifiesto real en ensayo. Probar recurso ajeno, enlace vencido, revocación, suspensión, renovación y búsqueda temporal con rangos HTTP.

**Evidencia.** Registrar códigos y tiempos de expiración, incluida la ventana residual del enlace ya emitido.

<a id="t-047"></a>

## T-047 · Pruebas de dispositivos y rendimiento

**Contexto.** Verificar la experiencia completa en Safari de iPhone, Chrome de Android y escritorio con teclado y ratón. Las pruebas automatizadas cubren los contratos y complementan las mediciones físicas.

**Implementación.** Preparar en ensayo una casa habilitada con dos ambientes y otra gratuita. Medir desde el clic hasta el primer fotograma utilizable, fotogramas perdidos, fluidez durante el giro y recursos retenidos al cerrar. Repetir con caché fría y caliente bajo condiciones de red documentadas. Simular pérdida del contexto WebGL, rechazo de reproducción y corte de red. Revisar que sigan utilizables fotos, consulta y agenda.

**Pruebas.** Ejecutar `node --test tests/T-047.test.mjs` y repetir físicamente giro, pausa, búsqueda, zoom, cambio de ambiente y cierre en cada equipo.

**Evidencia.** Adjuntar tabla fechada con equipo, sistema, navegador, versión, métricas, fallos y dispositivos pendientes de comprobar.

<a id="t-048"></a>

## T-048 · Piloto Premium

**Contexto.** Validar el ciclo manual completo antes de definir precios. Usar dos casas de una misma cuenta, un administrador y un navegador anónimo con sesiones independientes.

**Implementación.** En ensayo, solicitar Premium para A, aprobarlo, compartir ambas fichas y renovar A. Revocar y repetir con una vigencia corta hasta observar el vencimiento. Desde `app/`, registrar en forma agregada aperturas, interacciones, errores y retornos al guiado. Comprobar que B conserva su experiencia gratuita y que ambas mantienen sus enlaces, citas y contactos. Preparar la desactivación del visor como recuperación ante un fallo del piloto.

**Pruebas.** Ejecutar `node --test tests/T-048.test.mjs`. Repetir una operación administrativa y probar la renovación de un acceso revocado.

**Evidencia.** Adjuntar cronología de A y B, conteos agregados, incidencias y resultado de recuperar el reproductor gratuito.

<a id="t-049"></a>

## T-049 · Validar GLB

**Contexto.** La primera casa caminable parte de un modelo GLB autocontenido y autorizado. Usar el flujo de carga privada de T-024 y conservar la referencia de la casa y su versión.

**Implementación.** Añadir al trabajador de medios un validador aislado sin acceso de red. Comprobar cabecera, longitud, estructura glTF, referencias internas, geometría, texturas y extensiones compatibles. Aplicar límites configurables de memoria, tamaño descomprimido y complejidad antes de procesar. Rechazar recursos externos, referencias fuera del archivo y contenido incompleto. Guardar diagnóstico y huella del original en privado. La navegación requiere la validación posterior de escala y tránsito.

**Pruebas.** Ejecutar `node --test tests/T-049.test.mjs` con GLB mínimo válido, archivo truncado, textura remota y geometría fuera del presupuesto.

**Evidencia.** Adjuntar diagnósticos por muestra y confirmar que el validador evitó solicitudes externas.

<a id="t-050"></a>

## T-050 · Optimizar la escena

**Contexto.** Un GLB validado debe conservar escala, puertas y detalles útiles en móvil. El responsable aporta una medida conocida e identifica sus dos extremos en la escena.

**Implementación.** Incorporar al trabajador una transformación reproducible con glTF Transform. Registrar versiones y parámetros. Normalizar unidades a metros, eliminar duplicados y reducir texturas y geometría dentro del presupuesto del dispositivo. Conservar anclajes, superficies de tránsito y referencias para colisiones. Medir nuevamente la distancia conocida y validar el GLB resultante con T-049. Guardar un derivado privado versionado. Si la escala o la apertura de una puerta cambia fuera de tolerancia, devolverlo a revisión.

**Pruebas.** Ejecutar `node --test tests/T-050.test.mjs`. Comparar una escena con distancia conocida, otra sin referencia y una con escala incorrecta.

**Evidencia.** Registrar bytes, triángulos, dimensiones de texturas, distancia, desviación y vistas equivalentes antes y después.

<a id="t-051"></a>

## T-051 · Integrar Three.js

**Contexto.** La ficha debe abrir rápidamente con fotos y video guiado. La descarga de geometría comienza cuando el visitante elige explorar una casa habilitada.

**Implementación.** Integrar Three.js y GLTFLoader como módulos locales versionados, servidos desde `public/` por `server.mjs`. Importarlos bajo demanda desde la vista de recorrido. Obtener el derivado mediante T-046, mostrar progreso y permitir cancelar. Configurar cámara, escala y renderizado adaptable. Al cerrar, detener el bucle, cancelar descargas y liberar geometrías, materiales, texturas y eventos. Ignorar resultados de aperturas canceladas. Ante un error, restaurar el foco, la ficha y el guiado.

**Pruebas.** Ejecutar `node --test tests/T-051.test.mjs`. En navegador comprobar la carga inicial, tres reaperturas, descarga interrumpida, permiso vencido y WebGL ausente.

**Evidencia.** Adjuntar tráfico sin firmas, memoria observada y captura del retorno a la ficha.

<a id="t-052"></a>

## T-052 · Movimiento y colisiones

**Contexto.** Caminar requiere geometría transitable aprobada. Preparar una escena a escala con entrada, dos habitaciones, puerta abierta, pared cerrada y un borde fuera de la vivienda.

**Implementación.** Asociar al derivado un punto inicial, una malla de navegación y obstáculos verificados. En `public/`, separar del renderizado el cálculo de posición. Proyectar cada movimiento sobre la superficie permitida y comprobar el volumen del visitante contra paredes y techo. Subdividir desplazamientos grandes para evitar atravesar obstáculos en equipos lentos. Mantener altura respecto del suelo. Si faltan datos de tránsito fiables, ofrecer el guiado. Restablecer posición y orientación desde la entrada validada.

**Pruebas.** Ejecutar `node --test tests/T-052.test.mjs`. Cruzar la puerta, intentar atravesar la pared, forzar un salto temporal y reiniciar.

**Evidencia.** Adjuntar coordenadas de prueba y comprobación de límites para cada trayecto.

<a id="t-053"></a>

## T-053 · Controles móviles y ambientes

**Contexto.** El recorrido caminable comparte los nombres de ambientes de la ficha. Cada destino debe corresponder a una posición segura y alcanzable del modelo activo.

**Implementación.** Añadir a la interfaz de `public/` avance táctil, arrastre de mirada, teclado, selector de ambientes y regreso a la entrada. Conectar todas las acciones a T-052. Resolver la ruta entre anclajes sobre la malla transitable y comprobar cada tramo. Si un destino está desconectado, informar del problema y conservar la última posición segura. Limpiar movimientos al perder foco, cancelar un gesto o cerrar el visor. Permitir salir mediante teclado.

**Pruebas.** Ejecutar `node --test tests/T-053.test.mjs`. Recorrer dos ambientes por puerta abierta, bloquear la conexión y repetir con tacto y teclado.

**Evidencia.** Adjuntar secuencia de posiciones, destinos elegibles, foco de salida y resultado de interrumpir un gesto.

<a id="t-054"></a>

## T-054 · WebXR para Quest 3

**Contexto.** La vista inmersiva usa el modelo autorizado y los límites de tránsito de la experiencia estándar. Mantener independiente la proyección fotográfica del piloto.

**Implementación.** Detectar contexto HTTPS y compatibilidad con `immersive-vr`. Solicitar la sesión desde el botón del visitante. Conectar el renderizador de Three.js a WebXR y usar un único bucle de dibujo. Incorporar puntero y gatillo para seleccionar posiciones válidas, giro por pasos, recentrado y salida. Al finalizar la sesión o perder el mando, limpiar eventos y movimiento. Si se rechaza la entrada, recuperar la vista en pantalla con controles activos.

**Pruebas.** Ejecutar `node --test tests/T-054.test.mjs` con sesión simulada, permiso denegado, destino inválido y cierre inesperado. Reservar la comprobación física para T-055.

**Evidencia.** Documentar eventos, restauración del foco y ausencia de bucles duplicados al reingresar.

<a id="t-055"></a>

## T-055 · Validación física y primera casa 3D

**Contexto.** Antes de publicar el primer recorrido, comprobar físicamente el mismo modelo autorizado en Quest 3, teléfono y escritorio. Identificar versión del anuncio, huella del derivado y navegador.

**Implementación.** En ensayo, revisar texturas, reflejos, objetos privados y posibles indicios de ubicación exacta. Recorrer desde la entrada hasta la segunda habitación y volver. Comprobar escala, paso por puerta, bloqueo de paredes, legibilidad, centrado, salida y retorno al guiado. Medir tiempo de apertura y fluidez. Si aparece una filtración visual o falla una ruta esencial, conservar el guiado y corregir el modelo antes de habilitarlo.

**Pruebas.** Ejecutar `node --test tests/T-055.test.mjs` y completar el recorrido en los tres equipos, incluida entrada y salida con mando en Quest.

**Evidencia.** Adjuntar resultados físicos fechados, revisión de privacidad, incidencias y versión aprobada.

<a id="t-056"></a>

## T-056 · Prototipo con capturas autorizadas

**Contexto.** Determinar si varias vistas desde posiciones diferentes permiten reconstruir dos habitaciones y su conexión. Usar material autorizado con una distancia conocida y preparar otra muestra que omita parte de la puerta.

**Implementación.** En un entorno aislado de `tools/`, registrar las entradas por huella. Extraer fotogramas nítidos y solapados si el origen es video. Ensayar COLMAP para estimar poses y geometría. Generar una malla con textura, ajustar la escala y exportar un GLB privado para T-049. Identificar las áreas sin cobertura y los puntos donde haría falta repetir la captura. Registrar cualquier intervención manual.

**Pruebas.** Ejecutar `node --test tests/T-056.test.mjs` para preparar y comparar ambos conjuntos. Repetir el procesamiento local con los parámetros registrados.

**Evidencia.** Adjuntar inventario anonimizado, cobertura, tiempos, fallos y comparación de las puertas reconstruidas.

<a id="t-057"></a>

## T-057 · Evaluación de viabilidad

**Contexto.** La decisión de automatizar depende de los resultados de T-056. Acordar con producto la tolerancia de escala, cobertura mínima, tiempo y costo admisibles antes de evaluar las muestras.

**Implementación.** Crear en `tools/` un informe reproducible que compare distancias independientes de la usada para calibrar, habitaciones conectadas, defectos visibles y capturas repetidas. Separar tiempo de cómputo, intervención humana, almacenamiento y costo estimado por casa utilizable. Incluir intentos fallidos. Registrar supuestos de precio y tratar cualquier dato ausente como desconocido. Si faltan mediciones esenciales o se exceden los criterios, mantener el flujo de modelos preparados y detener T-058 a T-061.

**Pruebas.** Ejecutar `node --test tests/T-057.test.mjs` con datos dentro y fuera de tolerancia, costos ausentes y cero resultados utilizables.

**Evidencia.** Adjuntar tabla de resultados, decisión fechada, responsable y límites del experimento.

<a id="t-058"></a>

## T-058 · Asistente de captura

**Contexto.** Tras una decisión favorable en T-057, guiar al anunciante desde el teléfono para cubrir cada ambiente, sus accesos y una referencia de escala.

**Implementación.** En el panel de `public/`, organizar las capturas por habitación y conexión. Mostrar ejemplos de posiciones diferentes, solapamiento y protección de datos personales. Permitir seleccionar archivos desde el teléfono y reanudar las cargas privadas de T-024. Asociar cada toma al borrador y al ambiente. Combinar detección de desenfoque y cobertura declarada con el diagnóstico del procesamiento. Señalar cada vista que debe repetirse y conservar las demás al reemplazarla.

**Pruebas.** Ejecutar `node --test tests/T-058.test.mjs`. Completar dos ambientes, interrumpir la carga, retomar y corregir una puerta omitida. Intentar reutilizar una captura ajena.

**Evidencia.** Adjuntar capturas del asistente con medios sintéticos y el listado de vistas solicitadas de nuevo.

<a id="t-059"></a>

## T-059 · Generación en segundo plano

**Contexto.** El conjunto de capturas de T-058 pertenece a una revisión concreta. Su procesamiento puede ser largo y debe sobrevivir a reinicios del trabajador.

**Implementación.** Ampliar la cola PostgreSQL de T-027 con trabajos por casa, versión, huella del conjunto y versión del proceso. Reservar el trabajo de forma transaccional. Registrar etapas recuperables, límites de cómputo y vencimiento de la reserva. Aplicar el proceso validado en T-056, seguido de T-049 y T-050. Guardar el derivado en R2 privado y enlazarlo al borrador solo al terminar. Diferenciar fallos temporales de falta de cobertura e indicar ambientes afectados.

**Pruebas.** Ejecutar `node --test tests/T-059.test.mjs`. Simular dos trabajadores, reinicio, entrada incompleta, cancelación y sustitución de capturas durante el cálculo.

**Evidencia.** Mostrar una única salida válida, recuperación por etapa y diagnóstico accionable del caso incompleto.

<a id="t-060"></a>

## T-060 · Revisión y corrección

**Contexto.** El modelo generado necesita una revisión humana vinculada a su versión y huella. Una corrección debe poder evaluarse sin afectar la publicación aprobada anterior.

**Implementación.** Ampliar `/admin` con una vista privada del resultado y referencias autorizadas. Registrar mediciones de escala, continuidad de puertas, zonas no transitables, obstáculos y exposición de información privada. Permitir solicitar correcciones por ambiente y devolver al anunciante solo las indicaciones necesarias. Guardar decisión, actor, fecha y motivo con la huella revisada. Rechazar una aprobación obsoleta con 409. Una regeneración exige revisar el nuevo resultado.

**Pruebas.** Ejecutar `node --test tests/T-060.test.mjs`. Revisar una escena correcta, otra con huecos y otra con información sensible ficticia. Reemplazar el modelo mientras se revisa.

**Evidencia.** Adjuntar historial anonimizado de rechazo, corrección y nueva revisión, con las huellas respectivas.

<a id="t-061"></a>

## T-061 · Publicar el modelo reconstruido

**Contexto.** El modelo aprobado en T-060 utiliza la misma experiencia caminable y vigencia por casa que un GLB preparado. La ficha y el guiado continúan disponibles al vencer el acceso interactivo.

**Implementación.** Vincular en PostgreSQL la revisión aprobada con el derivado validado, anclajes y malla transitable. Actualizar el manifiesto de `GET /api/casas/:id/recorrido` mediante T-039 y autorizar cada recurso con T-046. Reutilizar el cargador, movimiento y controles de T-051 a T-054. Mantener privadas las capturas y geometrías intermedias. Si falla la carga o cambia la vigencia, regresar a la experiencia guiada.

**Pruebas.** Ejecutar `node --test tests/T-061.test.mjs`. Comparar ambos orígenes de modelo, probar una versión rechazada, acceso cruzado, retirada y vencimiento.

**Evidencia.** Adjuntar matriz de paridad, comprobación física de navegación y resultado de volver al guiado.
