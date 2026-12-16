# Casa Abierta · Plan de la plataforma inmobiliaria 3D

**El Salvador · 16 de diciembre de 2026 · Rama `mvp-propia`**

[Tracker de 66 tareas](tracker-plataforma-inmobiliaria.md) · [Piloto de referencia](https://github.com/RolandoGiron/realstate-sv-3d/tree/071d2c16b91b5c8d4a1a649cbb0b5e01001fb55f) · [Plan de arranque](plan-de-arranque.md)

## Objetivo y primera entrega

Una persona que quiere vender o alquilar su casa podrá registrarse gratis, cargar sus archivos desde el teléfono, enviar el anuncio a revisión y compartir la ficha aprobada. Quien reciba el enlace podrá ver el inmueble, contactar al anunciante y reservar una visita sin abrir una cuenta.

El primer lanzamiento termina en **T-038**. El portal gratuito incluirá catálogo, publicación, revisión, reproducción de video y gestión de interesados. El siguiente lanzamiento, **T-048**, probará Premium con activación manual por casa, antes de contratar una pasarela de pago.

El [plan de arranque](plan-de-arranque.md) conserva la investigación comercial original. Esta hoja de ruta da prioridad al autoservicio del anunciante y sustituye las hipótesis anteriores de caducidad, cantidad de anuncios y arquitectura para esta versión. Los precios del [simulador](simulador-piloto.html) sirven para experimentar. El precio y la vigencia comerciales de Premium se decidirán en T-062.

## Producto y acceso

| Capacidad | Publicación gratuita | Premium por casa |
| --- | --- | --- |
| Registro y cantidad de casas | Gratis, sin límite comercial de anuncios | La misma cuenta elige las casas que quiere mejorar |
| Anuncio de venta o alquiler | Fotos, ficha compartible, contacto, agenda y bandeja privada | Incluido |
| Video convencional | Subida y reproducción con pausa y avance | Incluido |
| Video 360° | Subida y reproducción de una versión guiada | Giro libre de la vista, zoom, centrado y saltos a ambientes |
| Modelo 3D a escala | Portada y video guiado disponibles | Recorrido caminable tras validación, desde el hito 6 |
| Realidad virtual | Ficha y reproducción convencional | Entrada al visor en equipos compatibles tras pruebas físicas |
| Reconstrucción desde capturas | Se conserva la ficha básica | Servicio sujeto a viabilidad y revisión, desde el hito 7 |

**Ejemplo de acceso.** Una corredora publica dos casas. Solicita Premium para la casa A y el administrador lo activa tras revisar el recorrido. Cualquiera que visite A puede explorarla. La casa B conserva la reproducción guiada. Al vencer A, su enlace, fotos, video guiado, consultas y agenda siguen disponibles.

La experiencia depende del material de origen. Una grabación convencional reproduce el encuadre del teléfono. Un video 360° permite orientar la mirada a lo largo del trayecto grabado. Caminar por una ruta diferente requiere un modelo con geometría y zonas transitables validadas.

## Experiencia y operación

### Anunciante

1. Entrar en **Publica tu casa gratis**, crear la cuenta, verificar el correo y elegir perfil de propietario, corredor o inmobiliaria. Los tres perfiles comparten permisos de anunciante durante el piloto.
2. Elegir venta o alquiler. Indicar título, descripción, precio en USD, departamento, municipio, zona aproximada, dormitorios, baños, parqueos y superficies de terreno y construcción por separado. Mostrar el alquiler por mes y el precio de venta como importe total.
3. Guardar un borrador y retomarlo desde **Mis propiedades**. Subir y ordenar fotos, seleccionar portada e incorporar video convencional o 360° opcional. Mostrar avance, errores recuperables y versión procesada.
4. Configurar responsable, contacto autorizado y horarios de visita. Confirmar permiso para anunciar la casa y distribuir sus medios. Previsualizar la ficha tal como se verá desde un enlace compartido.
5. Enviar la versión a revisión. Recibir el motivo de cualquier corrección y reenviar desde el mismo borrador. Tras la aprobación, copiar el enlace y administrar visitas, disponibilidad y solicitudes de Premium desde el panel.

### Visitante

La portada reúne las casas disponibles. Los filtros de operación, ubicación, rango de precio, habitaciones, baños y tipo de recorrido se conservan en la URL. Cada resultado describe el precio con su unidad y abre una ficha pública con portada, galería, características, video, fecha de actualización y contacto.

La ficha se renderiza en el servidor. Al compartirla por WhatsApp se usa su propia URL, título e imagen. El visor pesado se carga al pulsar **Recorrer**. Si falla la reproducción o el dispositivo carece de WebGL, permanecen disponibles las fotos, la consulta y la agenda.

### Administración y ciclo de publicación

| Estado o acción | Resultado visible y regla de operación |
| --- | --- |
| Borrador | Solo el anunciante ve y modifica la versión en preparación. |
| En revisión | Administración revisa la versión enviada, el contacto, la autorización, la privacidad y los medios procesados. |
| Correcciones solicitadas | El anunciante ve el motivo, corrige y reenvía. La primera publicación espera aprobación. |
| Aprobación | Se publica exactamente la versión revisada, con fecha, autor de la decisión y enlace estable. |
| Edición de una casa publicada | Se crea una revisión independiente. La ficha anterior sigue visible hasta aprobar la nueva. |
| Pausa, venta, alquiler o retiro | Sale del catálogo y se cierran nuevas solicitudes. Se conserva el historial privado y se avisa al responsable de las citas pendientes. |
| Reporte o suspensión | Administración puede ocultar inmediatamente el anuncio o suspender la cuenta. Se registra el motivo y se corta la entrega de medios. |

La aprobación de contenido y la vigencia Premium son decisiones independientes. Una activación exige un recorrido compatible listo y aprobado. Un cambio de plan jamás publica un borrador. El administrador puede revisar reportes, gestionar usuarios, activar o revocar Premium y consultar uso de almacenamiento, errores de procesamiento, visitas e interesados.

## Entregas y calendario

Estimación inicial para **una persona desarrolladora a tiempo completo**, contada desde el inicio de la implementación. Las semanas son acumuladas. El tracker especifica qué prueba permite cerrar cada tarea.

| Hito | Tareas | Esfuerzo | Semana de salida | Resultado comprobable |
| --- | --- | ---: | ---: | --- |
| 0 · Piloto | T-001 a T-006 | Realizado | Base | Una ficha, panorama fotográfico, contacto, agenda, despliegue y seis pruebas |
| 1 · Infraestructura y cuentas | T-007 a T-014 | 2 semanas | 2 | Dos anunciantes verificados operan con datos aislados |
| 2 · Publicación | T-015 a T-022 | 2 semanas | 4 | Varias casas por anunciante y revisión por versión |
| 3 · Medios | T-023 a T-030 | 2 semanas | 6 | Cargas reanudables, fotos y videos reproducibles |
| 4 · Portal gratuito | T-031 a T-038 | 2 semanas | **8** | Buscar, compartir, contactar y agendar de extremo a extremo |
| 5 · Premium 360° | T-039 a T-048 | 3 semanas | **11** | Una casa habilitada y otra gratuita en la misma cuenta |
| 6 · Modelos caminables | T-049 a T-055 | 4 semanas | 15 | Dos habitaciones conectadas y prueba en Quest 3 |
| 7 · Reconstrucción | T-056 a T-061 | 6–10 semanas | 21–25 | Captura guiada, evaluación de calidad y modelo revisado |
| 8 · Cobro en línea | T-062 a T-066 | 2 semanas | 23–27 | Pago conciliado y activación única por propiedad |

La secuencia de la tabla supone una sola línea de trabajo. El hito 8 puede adelantarse tras T-048 si se valida la demanda. El hito 7 comienza con un experimento. Sus estimaciones se revisan al medir costo, duración y calidad en T-057.

## Diseño técnico

### Base y transición

El piloto [071d2c1](https://github.com/RolandoGiron/realstate-sv-3d/commit/071d2c16b91b5c8d4a1a649cbb0b5e01001fb55f) carga una sola casa desde JSON al arrancar. SQLite guarda consultas y citas. El visor aplica WebGL y WebXR a imágenes panorámicas. El MP4 de campaña es una animación plana generada desde una foto.

Mantener Node.js 24, JavaScript modular, renderizado HTML en servidor y los formularios del piloto. Incorporar PostgreSQL en la red privada de Docker, un trabajador de medios y almacenamiento externo Cloudflare R2. Conservar Traefik como punto de entrada HTTPS en Hostinger.

```mermaid
flowchart LR
    V[Visitante] --> T[Traefik HTTPS]
    A[Anunciante] --> T
    M[Administración] --> T
    T --> W[Web y API Node.js]
    W --> D[(PostgreSQL)]
    W -->|Autoriza cargas y lecturas| R[(Cloudflare R2)]
    A -->|Carga temporal por partes| R
    D -->|Trabajos pendientes| F[Trabajador de medios]
    F -->|Lee originales y guarda versiones| R
    F -->|Estado y resultados| D
    V -->|Acceso autorizado a versiones publicadas| R
```

### Datos, permisos y migración

| Área | Datos y reglas |
| --- | --- |
| Identidad | Cuenta, perfil, correo verificado, sesiones y tokens de un solo uso. Contraseñas con Argon2id y cookies de sesión seguras. Solo administración concede privilegios administrativos. |
| Inmuebles | Cada casa pertenece a un anunciante. Una publicación apunta a una versión aprobada y admite otra en revisión. Identificador estable, alias público único, moneda y precio en centavos. |
| Medios | Archivo, versión procesada, escena, capítulo, destino interactivo y trabajo. Registrar propietario, casa, tipo, tamaño, estado y versión. |
| Interesados | La consulta vincula casa, versión, responsable, consentimiento, origen de campaña y referencia. El anunciante solo ve sus propios contactos. |
| Agenda | Guardar instantes en UTC y presentar horas de El Salvador. Reservar de forma transaccional por responsable e intervalo. Impedir que el mismo responsable atienda dos casas simultáneamente y permitir horarios coincidentes a responsables distintos. |
| Premium | Guardar casa, inicio, vencimiento, estado, motivo y actor. En la fase de cobro se vincula la transacción confirmada. |
| Operación | Historial de moderación, bajas y cambios de plan. Métricas agregadas de carga, visualización, consultas y citas. Excluir datos de contacto de la analítica. |

**Migración del piloto.** Crear la estructura con migraciones versionadas. Respaldar SQLite de forma consistente y ensayar la importación con una copia. Vincular la ficha anterior y sus registros al responsable asignado. Mantener las referencias, fechas, duraciones, estados, campañas y consentimientos. Separar los registros de muestra de los reales. Repetir la importación y comparar conteos y referencias para comprobar que el proceso evita duplicados.

Durante el cambio, suspender brevemente las escrituras, importar el último estado y verificar la agenda antes de abrir el tráfico. Si falla la validación, recuperar la imagen y el respaldo anteriores. Tras admitir nuevas escrituras, preservar y reconciliar cualquier cambio posterior al corte antes de volver atrás.

### Rutas previstas

| Ruta | Contrato de uso |
| --- | --- |
| `/` y `/casas/:slug` | Catálogo y ficha aprobada, con filtros compartibles y metadatos propios |
| `/registro` y `/ingresar` | Registro, verificación, sesión y recuperación |
| `/publicar` y `/mis-propiedades` | Borradores, envío a revisión, edición, disponibilidad, consultas y Premium |
| `/casas/:slug/recorrido` | Vista guiada o interactiva según material y vigencia |
| `/admin` | Cola de revisión, reportes, cuentas, activaciones y métricas |
| `/api/casas` y `/api/casas/:id` | Lectura pública de versiones aprobadas y escritura autenticada según propietario |
| `/api/medios` | Autorizar, reanudar, finalizar o cancelar una carga y consultar el procesamiento |
| `/api/casas/:id/recorrido` | Manifiesto con las escenas, capítulos y versiones autorizadas para esa casa |
| `/api/casas/:id/horarios` y `/api/casas/:id/solicitudes` | Disponibilidad y solicitudes idempotentes por inmueble |
| `/salud` | Comprobación del servicio para Docker y monitoreo externo |

Las rutas antiguas de recorrido, horarios y solicitudes permanecerán vinculadas únicamente a la ficha original durante la transición. Identificar la muestra como demostración y excluirla de los anuncios reales. Autorizar cada operación en el servidor, incluso al acceder directamente por identificador.

### Carga y reproducción

1. Comprobar sesión, propiedad del borrador, tipo previsto y límites técnicos antes de autorizar la subida. Reservar espacio para el archivo y emitir permisos temporales restringidos a esa carga.
2. Subir por partes a un depósito privado y guardar el progreso. Reintentar partes fallidas, cancelar cargas abandonadas y verificar tamaño e integridad final. [Cargas de objetos en R2](https://developers.cloudflare.com/r2/objects/upload-objects/)
3. Encolar el procesamiento fuera del servidor web. Validar contenido real, duración, resolución y proyección, eliminar metadatos sensibles y generar miniaturas. Comprobar que el video panorámico esté cosido y correctamente orientado mediante una previsualización.
4. Producir una versión MP4 compatible con reproducción convencional y búsqueda temporal. Para 360°, generar además una vista guiada con encuadre revisable y una versión esférica interactiva. [Filtros de FFmpeg](https://ffmpeg.org/ffmpeg-filters.html#v360)
5. Mantener originales privados. Entregar solo versiones procesadas y aprobadas. Usar enlaces de corta duración para recursos interactivos y reevaluar permisos al renovar. Al retirar la casa, invalidar cachés propias y dejar de emitir enlaces. Al vencer Premium, conservar los recursos gratuitos.
6. Establecer límites configurables por tamaño, duración, concurrencia y capacidad disponible. Medir bytes almacenados, consumo por trabajo y fallos. Mostrar al usuario el límite aplicable antes de iniciar una carga. El número de anuncios permanece libre de cuotas comerciales.

### Recorridos y cobros

- **Video 360°.** Reutilizar proyección, giro, zoom y centrado del visor actual. Actualizar la textura con cada fotograma y permitir mirar alrededor durante una pausa. Añadir controles visibles, pellizco, ratón y teclado. El editor asociará cada ambiente con un instante y una orientación o con otra escena de la propiedad. Liberar recursos al cerrar.
- **Casa caminable.** Aceptar GLB autocontenido, revisar escala, texturas, entrada, superficies de tránsito y colisiones. Usar Three.js para cargar el modelo bajo demanda. Ofrecer controles de primera persona, regreso al inicio y entrada y salida de WebXR cuando se compruebe su compatibilidad. [GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html)
- **Reconstrucción.** Probar fotogrametría con imágenes superpuestas o fotogramas de una captura guiada desde distintas posiciones. Verificar cobertura, escala con una medida conocida, continuidad entre ambientes, privacidad y costo de cómputo. Cuando falte cobertura, indicar la zona que debe repetirse. Publicar únicamente el resultado aprobado. [Tutorial de COLMAP](https://colmap.github.io/tutorial.html)
- **Cobro futuro.** Tras validar el piloto, definir precio en USD, vigencia y renovación. Comparar pasarelas aplicables a El Salvador. Activar Premium con una confirmación verificada del proveedor y una referencia de pago única. Probar reenvíos, pagos fallidos, reembolsos y conciliación antes de habilitar cobros reales.

## Pruebas y lanzamiento

| Escenario de aceptación | Resultado exigido |
| --- | --- |
| Dos cuentas, tres casas y un administrador | Cada anunciante opera únicamente sus propias casas, archivos, consultas y citas. Un intento de acceso cruzado se rechaza. |
| Revisión y modificación concurrente | La aprobación publica la revisión exacta que examinó administración. Una edición pendiente conserva la ficha aprobada anterior. |
| Dos reservas y un reintento | Una sola reserva gana el intervalo en conflicto. Un reintento idéntico recupera la referencia inicial. Otro responsable puede reservar a esa hora. |
| Carga interrumpida o archivo inválido | La carga válida continúa desde su progreso. El archivo inválido se rechaza con un motivo y puede reemplazarse. |
| Una casa Premium y otra gratuita | Cambiar el plan de A solo modifica A. Al vencer, se bloquean nuevas autorizaciones interactivas y se comprueba que caducan las antiguas. |
| Navegación en móvil y escritorio | Probar Safari en iPhone, Chrome en Android y escritorio con teclado y ratón. Confirmar reproducción, pausa, giro, zoom, centrado y dos ambientes. |
| Dispositivo sin visor disponible | El visitante conserva la ficha, fotografías, contacto y agenda. En Quest 3 se exige una prueba física de entrada, navegación y salida. |
| Retiro o cierre | La propiedad desaparece de resultados, cesan nuevas reservas y se conserva el historial del responsable. |
| Despliegue y recuperación | Comprobar migración, restauración, redirección HTTPS, certificado, salud, recursos multimedia y una solicitud de prueba en el entorno de ensayo. |

Preparar un entorno de ensayo separado. Construir imágenes identificadas por commit y desplegarlas detrás del Traefik existente. Guardar las credenciales fuera del repositorio. Antes de cada salida, registrar respaldo, versión previa, pruebas ejecutadas y resultado en el [tracker](tracker-plataforma-inmobiliaria.md).

En la primera semana de cada lanzamiento, revisar diariamente errores de registro, cargas fallidas, trabajos atascados, consumo, fallos del visor, consultas y reservas. Si se detecta acceso entre cuentas, suspender la operación afectada. Ante fallos del visor, mantener la ficha básica disponible mientras se corrige la versión interactiva.
