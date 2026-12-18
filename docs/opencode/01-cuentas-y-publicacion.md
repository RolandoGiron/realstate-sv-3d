# Instrucciones para OpenCode · Cuentas y publicación

[Tracker de implementación](../tracker-plataforma-inmobiliaria.md) · [Plan de la plataforma](../plan-plataforma-inmobiliaria.md)

Estas fichas describen trabajo por implementar sobre el piloto de Node.js 24. Consulta primero las dependencias en el tracker. Ejecuta los comandos desde la raíz del repositorio. Crea la prueba indicada junto con cada cambio y utiliza datos ficticios. Desde T-008, prepara PostgreSQL de ensayo con `TEST_DATABASE_URL` y aísla cada prueba en un esquema desechable. Si falta esa configuración, informa el bloqueo. Mantén `node --test tests/piloto.test.mjs` como control de regresión.

<a id="t-007"></a>

## T-007 · Versionar infraestructura

**Contexto.** El piloto usa una imagen precompilada detrás de Traefik. El archivo local `compose.traefik.yaml` necesita incorporarse a Git para reproducir el despliegue. `compose.yaml` ofrece la variante con Caddy.

**Implementación.** Revisa o crea `compose.traefik.yaml`. Documenta variables de ejemplo en `.env.example`. Usa una imagen precompilada con `pull_policy: never`, `SITE_ORIGIN=https://${SITE_DOMAIN}`, `TRUST_CADDY=1`, usuario de la imagen, puerto interno 3000, volumen en `/app/data` y comprobación `/salud`. Configura dominio, proyecto, router y servicio exclusivos de ensayo con Traefik, `websecure` y `letsencrypt`. Mantén `compose.yaml` como variante de Caddy.

**Pruebas.** Parte de una copia limpia del SHA base que entrega el coordinador. Construye allí la aplicación con `docker build -t realstate-sv-3d:ensayo-<SHA_BASE> .`. Esta tarea solo añade configuración y pruebas externas a la imagen. Copia la variante candidata de Compose a ese ensayo y usa la etiqueta construida en `APP_IMAGE`. Con `node --test tests/T-007.test.mjs` ejecuta `docker compose -f compose.traefik.yaml config --quiet` con `SITE_DOMAIN` y `APP_IMAGE` y comprueba que omitir cada variable produzca error. En ensayo verifica HTTPS, salud y persistencia de un archivo testigo tras recrear el contenedor.

**Evidencia.** En el único commit de implementación incluye SHA base, etiqueta de ensayo, huella del Compose validado y resultados fechados. Después, el coordinador enlaza el SHA de entrega. Si falta el entorno para verificar la recreación, registra el bloqueo.

<a id="t-008"></a>

## T-008 · PostgreSQL y migraciones

**Contexto.** `app/registro.mjs` abre SQLite para una sola ficha. El nuevo almacenamiento debe admitir varias cuentas y mantener operativo el piloto durante la transición.

**Implementación.** Incorpora `pg` y su archivo de bloqueo. Ajusta `.dockerignore` y `Dockerfile` para incluir migraciones y ejecutar `npm ci --omit=dev`. Añade PostgreSQL con volumen propio en una red privada de Compose, sin publicar el puerto. Crea el pool en `app/db.mjs` con `DATABASE_URL`, consultas parametrizadas y cierre ordenado. Implementa `tools/migrar.mjs` con bloqueo de ejecución, historial y una transacción por migración. Inicializa cuentas, casas, responsables, consultas y citas con integridad referencial. Impide solapamientos de reservas activas por responsable e intervalo UTC.

**Pruebas.** Ejecuta `node --test tests/T-008.test.mjs`. Inicializa una base vacía, inserta datos y reaplica migraciones en paralelo. Compara columnas, tipos, índices, claves, restricciones e historial antes y después. Fuerza un error intermedio y comprueba reversión, conservación de datos y aislamiento de la red. Dos reservas activas parcialmente solapadas para el mismo responsable deben dar una sola ganadora, incluso en casas distintas. Acepta intervalos contiguos, el mismo turno para otro responsable y la reutilización tras cancelar.

**Evidencia.** Registra versiones aplicadas, comparación del esquema y datos, matriz de reservas y resultado de la prueba de fallo.

<a id="t-009"></a>

## T-009 · Migrar SQLite y ensayar restauración

**Contexto.** El piloto separa `muestra.sqlite` de `casa.sqlite`. Una copia del archivo principal puede omitir escrituras pendientes del diario WAL.

**Implementación.** Crea `tools/importar-piloto.mjs` con entrada explícita de respaldo consistente, configuración de la casa y responsable asignado. Lee la copia mediante `node:sqlite`, valida su integridad e importa en una transacción de PostgreSQL. Conserva referencias, claves de reintento, huellas, campañas, consentimientos, fechas, duraciones y estados. Convierte los turnos de El Salvador a UTC. Separa la muestra en ensayo. Ante referencias repetidas con valores incompatibles, detén la operación y presenta el conflicto sin datos personales.

**Preparación del ensayo.** Genera `casa.sqlite` ficticia con el esquema de `app/registro.mjs` y crea `casa.sqlite` de respaldo usando `backup` de `node:sqlite` mientras el origen opera en WAL. Deja una escritura sin checkpoint para demostrar que la copia la conserva. Pasa al importador la ruta de ese respaldo y un JSON con `casaId`, `responsableId`, `esquema` y `muestra`. Restaura en otra base PostgreSQL y comprueba agenda ocupada y liberada. La muestra usa únicamente `TEST_DATABASE_URL` y un esquema separado que comienza con `muestra_`. La SQLite guarda el estado cancelado, pero no la hora de cancelación. Consérvalo usando `-infinity` como marca de hora desconocida y no la presentes como hora real.

**Pruebas.** Con `node --test tests/T-009.test.mjs` importa dos veces, compara los registros, restaura el respaldo en otra base y verifica turnos ocupados y cancelados. Simula una colisión y comprueba reversión.

**Evidencia.** Adjunta conteos y diferencias tras la primera importación y la repetición, tiempo de restauración en la base nueva, separación de la muestra, resultado de la colisión y procedimiento de corte. Suspende las escrituras SQLite para crear la copia final, compara agenda y conteos antes del cambio, y conserva un registro de las escrituras PostgreSQL posteriores. Si hay que volver atrás, concilia esas escrituras antes de reabrir SQLite y nunca reemplaces datos posteriores al corte con la copia inicial.

<a id="t-010"></a>

## T-010 · Registro gratuito

**Contexto.** El formulario de la ficha captura interesados. La creación de cuentas necesita su propia ruta y debe permitir registrarse sin aportar datos de pago.

**Implementación.** Añade la vista SSR `GET /registro` y conecta `POST /api/registro` en `server.mjs` con `app/cuentas.mjs`. Recibe correo y contraseña. Normaliza el correo, valida ambos campos y almacena solo el hash Argon2id con sal aleatoria. Usa una restricción de unicidad para resolver altas simultáneas. Devuelve la misma respuesta genérica 202 para correo nuevo o registrado. Rechaza datos inválidos con 422 y limita intentos por origen y cuenta. Asigna en servidor los permisos iniciales del anunciante.

**Pruebas.** Ejecuta `node --test tests/T-010.test.mjs` con altas simultáneas, variantes de mayúsculas, correo inválido, rol administrativo inyectado y límite agotado. Verifica una sola cuenta y un hash comprobable.

**Evidencia.** Adjunta resultados y captura del registro gratuito con datos ficticios.

<a id="t-011"></a>

## T-011 · Verificación y recuperación

**Contexto.** El alta de T-010 requiere confirmar el correo. La recuperación debe funcionar incluso si la persona perdió acceso a todas sus sesiones.

**Implementación.** En `app/cuentas.mjs` genera tokens aleatorios por cuenta y propósito. Guarda su huella, caducidad y consumo. Usa un adaptador de correo con remitente configurado y enlaces construidos desde `SITE_ORIGIN`. Ofrece solicitud y confirmación mediante POST para verificación y recuperación. Abrir el enlace muestra el formulario sin consumir el token. Consume y aplica el cambio en una transacción. Al restablecer, reemplaza el hash Argon2id e incrementa en la misma transacción el contador de versión de sesiones de la cuenta. Devuelve respuestas genéricas al solicitar y limita reenvíos.

**Pruebas.** Ejecuta `node --test tests/T-011.test.mjs` con buzón simulado y reloj controlado. Prueba éxito, propósito incorrecto, vencimiento, doble confirmación concurrente, fallo de entrega y un único incremento de la versión de sesiones.

**Evidencia.** Registra resultados por escenario, excluyendo correos, enlaces y tokens.

<a id="t-012"></a>

## T-012 · Sesiones

**Contexto.** Las vistas privadas requieren identificar al anunciante en cada petición, admitir cierre de sesión y respetar los cambios de contraseña.

**Implementación.** Añade `GET /ingresar`, `POST /api/sesiones` y `DELETE /api/sesiones/actual`. Comprueba Argon2id, limita intentos y responde 401 de forma uniforme ante credenciales inválidas. Emite un identificador opaco aleatorio, guarda su huella con vencimiento y la versión de sesiones de T-011, rechaza versiones anteriores en cada lectura y envía una cookie `HttpOnly`, `Secure`, `SameSite=Lax` y `Path=/`. En `app/sesiones.mjs`, la función asíncrona `usuarioDeSesion(req)` devuelve `{ cuentaId, rol, correoVerificado }` o `null`. Revoca en servidor al salir, expira la cookie y protege las escrituras autenticadas con validación de origen y token CSRF.

**Pruebas.** Ejecuta `node --test tests/T-012.test.mjs`. Comprueba login, rotación del identificador, salida, expiración, reutilización de cookie revocada tras cerrar sesión y tras restablecer contraseña con T-011, origen externo y token ausente.

**Evidencia.** Adjunta los atributos de la cookie con el valor oculto y los resultados HTTP.

<a id="t-013"></a>

## T-013 · Roles y permisos

**Contexto.** Las operaciones privadas deben autorizarse en el servidor aunque se invoquen directamente. Propietario, corredor e inmobiliaria comparten permisos de anunciante.

**Implementación.** Centraliza en `app/permisos.mjs` la función asíncrona `autorizarCasa(usuario, casaId, accion)`. Recibe el usuario de T-012, comprueba cuenta activa, permiso y pertenencia en PostgreSQL y devuelve el recurso autorizado. Exige correo verificado para enviar a publicación. Responde 401 sin sesión, 403 ante privilegios insuficientes y 404 para casas ajenas o inexistentes. Restringe `/admin` y sus operaciones al rol administrativo. Impide que el usuario elija su rol o se asigne una casa mediante parámetros de cliente. Revalida permisos dentro de las escrituras críticas.

**Pruebas.** Ejecuta `node --test tests/T-013.test.mjs` con dos anunciantes y un administrador. Intenta lectura y edición cruzadas, publicación sin verificar, escalamiento de rol y acceso con cuenta suspendida.

**Evidencia.** Adjunta la matriz de acciones, perfiles y respuestas observadas.

<a id="t-014"></a>

## T-014 · Perfil y panel

**Contexto.** Tras el ingreso, cada anunciante debe poder seleccionar su perfil, revisar su correo y completar los datos que utilizará para publicar.

**Implementación.** Crea la vista SSR `/mis-propiedades` y el formulario de perfil mediante `GET` y `PATCH /api/perfil`. Resuelve siempre la cuenta desde la sesión. En `app/cuentas.mjs` valida el nombre visible y el tipo de perfil entre propietario, corredor e inmobiliaria. Separa datos privados de contacto de los campos públicos. Muestra la verificación pendiente y permite solicitar otro correo mediante T-011. Conserva los valores válidos tras un error y asocia los mensajes a sus campos. Reserva el listado de casas para T-019.

**Pruebas.** Ejecuta `node --test tests/T-014.test.mjs`. Guarda cada perfil, vuelve a ingresar y comprueba persistencia. Prueba tipo inválido, cambio de cuenta ajena y envío de rol administrativo.

**Evidencia.** Registra la reapertura de los tres perfiles y una captura móvil con datos ficticios.

<a id="t-015"></a>

## T-015 · Modelo de propiedades y anuncios

**Contexto.** T-008 crea la identidad de la casa. Cada revisión posterior debe conservarla, incluso cuando T-009 importe primero la ficha del piloto.

**Implementación.** Añade una migración versionada que relacione cada casa con su anunciante, un alias público único estable y versiones independientes. Vincula la versión inicial a la casa importada y conserva sus referencias. Admite también la importación sobre el esquema ampliado. En `app/propiedades.mjs` implementa la función asíncrona `obtenerCasaPublica(casaId)`. Devuelve la versión aprobada y disponible con `casaId`, `versionId` y `responsableId` para uso interno, o 404. Expón en `GET /api/casas/:id` únicamente campos públicos. Impide referencias a versiones de otra casa.

**Pruebas.** Ejecuta `node --test tests/T-015.test.mjs`. Comprueba alias repetido, dos casas por cuenta, edición pendiente junto a versión aprobada, borrador privado y ambos órdenes de importación.

**Evidencia.** Adjunta las comprobaciones de identidad, integridad y contenido público.

<a id="t-016"></a>

## T-016 · Formulario de venta y alquiler

**Contexto.** El piloto muestra un precio único en dólares. El anunciante necesita distinguir el importe total de venta de la renta mensual.

**Implementación.** Renderiza `GET /publicar` para una sesión válida y conecta el formulario a `POST /api/casas`. Recibe título, descripción, operación e importe decimal en USD. En `app/propiedades.mjs` valida campos y convierte el importe a centavos mediante sus dígitos, evitando redondeos binarios. Deriva la unidad de la operación y asigna la cuenta desde la sesión. Devuelve 201 con `casaId`, `versionId` y `revision`. Comparte el formato monetario entre formulario y vista previa. Responde 422 por campo inválido preservando las entradas.

**Pruebas.** Ejecuta `node --test tests/T-016.test.mjs`. Guarda venta y alquiler con centavos, comprueba sus unidades y rechaza cero, negativos, decimales excesivos, operación desconocida y propietario inyectado.

**Evidencia.** Adjunta ejemplos ficticios del importe almacenado y mostrado en ambas operaciones.

<a id="t-017"></a>

## T-017 · Ubicación y características

**Contexto.** La ficha actual combina zona y textos descriptivos. Los filtros del catálogo requerirán valores comparables sin divulgar la dirección exacta.

**Implementación.** Amplía el formulario de T-016 y sus validaciones de servidor con departamento, municipio, zona aproximada, dormitorios, baños, parqueos y superficies de terreno y construcción en metros cuadrados. Valida la relación departamento–municipio con una fuente territorial versionada e identifica su fecha. Conserva por separado ambas áreas. Distingue cantidades cero de datos pendientes. Rechaza cantidades negativas y superficies informadas que no sean positivas. Limita los campos de ubicación en la respuesta pública y en el HTML. Incluye la revisión de texto libre en la moderación de T-021.

**Pruebas.** Ejecuta `node --test tests/T-017.test.mjs`. Comprueba persistencia, cero parqueos, áreas distintas, combinación geográfica inválida, cifras malformadas e intento de enviar dirección o coordenadas privadas.

**Evidencia.** Adjunta una comparación entre formulario, valores guardados y proyección pública.

<a id="t-018"></a>

## T-018 · Borradores

**Contexto.** El anunciante puede interrumpir la carga de datos y continuar después desde otra sesión. Dos pestañas pueden conservar revisiones distintas del mismo borrador.

**Implementación.** Añade la lectura privada `GET /api/casas/:id/borrador` y la escritura `PATCH /api/casas/:id`. Usa `autorizarCasa` y recibe `versionId`, `revision` y los campos modificados. Acepta información parcial válida. En una transacción actualiza únicamente la versión editable de la casa cuya revisión coincida e incrementa el contador. Devuelve la revisión nueva. Ante conflicto responde 409 y ofrece recuperar la copia actual conservando localmente las entradas pendientes. Evita guardar datos privados en cachés compartidas.

**Pruebas.** Ejecuta `node --test tests/T-018.test.mjs`. Recupera el borrador al volver a ingresar, simula dos ediciones concurrentes y verifica una sola ganadora. Rechaza accesos cruzados y cambios sobre una versión enviada.

**Evidencia.** Registra las revisiones antes y después y la respuesta de conflicto.

<a id="t-019"></a>

## T-019 · Mis propiedades

**Contexto.** Extiende el panel de T-014 con el inventario privado de la cuenta. Una persona puede administrar varias casas sin límite comercial de anuncios.

**Implementación.** Añade en `app/propiedades.mjs` una consulta paginada por cuenta autenticada, ordenada por última modificación e identificador. Renderiza en `/mis-propiedades` título, operación, precio, situación pública y revisión en curso. Incluye acceso a `/publicar` y a la edición de cada borrador mediante T-018. Muestra un enlace para compartir únicamente cuando la ficha pública esté disponible. Distingue una cuenta vacía de un fallo de consulta. Valida la paginación y vuelve a comprobar permisos al abrir una casa.

**Pruebas.** Ejecuta `node --test tests/T-019.test.mjs`. Crea cuatro casas en una cuenta y otra en una segunda. Comprueba paginación, ausencia de duplicados, separación de datos y acceso directo a un ID ajeno.

**Evidencia.** Adjunta el recuento por cuenta y capturas del panel vacío y con cuatro casas.

<a id="t-020"></a>

## T-020 · Previsualización y envío

**Contexto.** Antes de la revisión, el anunciante necesita ver la ficha completa y confirmar que puede anunciar la casa, distribuir los medios y recibir contactos.

**Implementación.** Reutiliza `app/pagina.mjs` en `GET /mis-propiedades/:id/previsualizar` con autorización, caché privada y exclusión de buscadores. Configura responsable, contacto y horarios validados. En `POST /api/casas/:id/enviar` valida correo verificado, versión y revisión, campos completos, permisos explícitos y medios listos. Usa medios de muestra solo en ensayo hasta el hito 3. Guarda actor, fecha y autorizaciones. Congela el contenido enviado y crea una única solicitud por versión dentro de la misma transacción.

**Pruebas.** Ejecuta `node --test tests/T-020.test.mjs`. Repite el envío en paralelo y comprueba la misma referencia. Rechaza versión desactualizada, autorización ausente, horarios superpuestos, medios incompletos y previsualización ajena.

**Evidencia.** Adjunta la previsualización ficticia y el conteo de solicitudes tras el reintento.

<a id="t-021"></a>

## T-021 · Moderación y reportes

**Contexto.** Administración debe examinar el contenido enviado y su autorización. La ficha visible solo puede cambiar al aprobar la versión concreta revisada.

**Implementación.** Incorpora en `/admin` una cola privada y una vista por versión. Revisa responsable, derechos, privacidad, ubicación y medios. En `POST /api/admin/revisiones/:versionId/decision` exige rol administrativo, comprueba la revisión bajo bloqueo y registra actor, fecha, decisión y motivo. Si otra decisión ganó, devuelve 409. Al aprobar, cambia el enlace a la versión visible en la misma transacción. Al pedir correcciones, conserva la versión observada y facilita un borrador sucesor. Recibe reportes en `POST /api/casas/:id/reportes`, limita envíos y permite ocultar anuncios o suspender cuentas con trazabilidad.

**Pruebas.** Ejecuta `node --test tests/T-021.test.mjs`. Comprueba aprobación, corrección motivada y reenvío, dos decisiones incompatibles, usuario sin privilegios y suspensión con sesión activa.

**Evidencia.** Adjunta historial anonimizado y prueba de que solo se publicó la versión revisada.

<a id="t-022"></a>

## T-022 · Cambios y bajas

**Contexto.** Una casa publicada puede necesitar correcciones, una pausa o el cierre del anuncio. Las consultas y citas previas deben permanecer consultables por su responsable.

**Implementación.** En `app/propiedades.mjs` crea o recupera el borrador sucesor sin modificar la versión aprobada. Reutiliza T-020 y T-021 para autorizar cambios. Añade `POST /api/casas/:id/disponibilidad` para pausar, marcar venta o alquiler y retirar. Valida propiedad y operación. Bloquea la casa al aplicar el cambio y registra actor, fecha y motivo. Haz que catálogo, solicitudes, reservas y entrega de medios consulten la misma disponibilidad. Invalida cachés propias y conserva las citas pendientes para el aviso de T-036.

**Pruebas.** Ejecuta `node --test tests/T-022.test.mjs`. Comprueba revisión pendiente, baja repetida, cambio ajeno, acción incompatible, rechazo de nuevas solicitudes e historial intacto. Repite la carrera con una reserva real al integrar T-035.

**Evidencia.** Adjunta la visibilidad y los conteos de solicitudes antes y después de cada baja.
