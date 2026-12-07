# Realstate SV 3D · Plan de arranque

**El Salvador · Piloto de 30 días · Investigación al 5 de diciembre de 2026**

**Decisión recomendada.** Vender a dos inmobiliarias independientes una herramienta que puedan usar con sus propios clientes. Cada inmueble tiene un enlace con la marca del agente, un recorrido que se abre en el teléfono y un registro privado de citas, propuestas y participación de los corredores. Probar Quest 3 en sala de ventas y con compradores remotos que tengan visor.

**Hipótesis inicial.** Empezar en un sector de Santa Tecla, La Libertad, con casas terminadas. Incluir dos terrenos y un proyecto para aprender qué contenido necesitan. Cambiar de zona si otra concentra más inmuebles autorizados y permite agrupar las capturas. El primer mes busca evidencia de uso y de pago. Una venta puede tardar más que el piloto.

[Mercado](#1-mercado-y-propuesta-de-valor) · [Visualización](#2-visualización-webxr-y-móvil) · [MVP](#3-primera-versión-funcional) · [Arquitectura](#4-arquitectura-y-despliegue) · [Plan de 30 días](#5-plan-de-30-días) · [Simulador de costos y comisiones](simulador-piloto.html)

## 1. Mercado y propuesta de valor

**Promesa al comprador.** Averigua si vale la pena visitar el inmueble, compártelo con tu familia y pide una cita presencial o por videollamada. Puedes hacerlo sin instalar una aplicación, comprar un visor o abrir una billetera.

**Promesa al agente.** Presenta tu inventario desde WhatsApp, conoce qué consultas terminaron en visitas y conserva evidencia de los acuerdos de colaboración. La agencia controla sus contactos. El propietario conoce el alcance del servicio y puede pedir la baja del anuncio.

| Segmento y decisión del comprador | Contenido imprescindible | Acción que mediremos |
|---|---|---|
| Terreno. ¿Puedo acceder y sirve para mi proyecto? | Croquis orientativo, superficie del lote y precio por unidad, frente y fondo si constan, acceso desde la calle, pendiente y servicios con fuente y fecha. Dos o tres vistas 360° desde acceso, centro y fondo. | Consulta por lote y visita de campo realizada. |
| Casa terminada. ¿Funciona la distribución para mi familia? | Fotos recientes, habitaciones, parqueos, área construida y de terreno separadas. Entre seis y ocho panoramas enlazados, croquis sencillo y detalles pendientes de reparación. | Cita realizada y razón para avanzar o descartar. |
| Preventa o remodelación. ¿Qué recibiré y qué puede cambiar? | Estado actual separado de la propuesta. Plano por modelo, vistas renderizadas o maqueta GLB, acabados incluidos, versión, fecha y entrega estimada por el promotor. | Solicitud de cotización del modelo o visita a sala. |

Marcar cada dato como **declarado**, **revisado con documento** o **sin confirmar**, según corresponda. Identificar renders y medidas aproximadas dentro del visor y en la ficha. Un croquis comercial, un teléfono y una imagen aérea no acreditan linderos, permisos, factibilidad de servicios ni titularidad.

### Qué adaptar de nueve mercados

Las referencias corresponden a páginas públicas, fichas o guías de los propios proveedores. Describen ofertas comerciales y patrones de producto. No acreditan conversión, cuotas de mercado ni funcionamiento en Quest 3. Los precios publicados son referencias puntuales y pueden cambiar.

| Mercado y referencia | Qué publica | Decisión para El Salvador |
|---|---|---|
| El Salvador · [Propi, venta](https://www.propilatam.com/sv/venta/vender-casa-apartamento-con-propi) | Anuncia multimedia y 360° incluidos, acceso a visitas y ofertas, y cobro cuando se vende. | Competir por el servicio a agencias con marca propia, distribución por enlace y acuerdos entre corredores. Preguntar por qué pagarían antes de vender. |
| El Salvador · [Salex, Quintas del Pacífico](https://salex.sv/lotificacion/cmqpm6l7f0003pc11zo1pdc9p) | Selección de lote, disponibilidad, cuota y consulta al asesor. | Usar identificador, fecha y estado por lote. Vincular cada punto del croquis con una vista del acceso. |
| El Salvador · [Agentiz](https://sv.agentiz.com/es/pricing) | Publicación gratuita para agencias y herramientas Pro anunciadas a US$9 al mes. | Probar el valor de las citas y la gestión compartida antes de cobrar una suscripción mayor. |
| México · [Inmuebles24](https://www.inmuebles24.com/blog/visitas-virtuales-inmobiliarias-que-son/) | Su guía explica la integración de recorridos de distintos proveedores en el anuncio. | Producir un enlace portátil. Verificar políticas de cada portal antes de ofrecer integración. |
| Ecuador · [Plusvalía](https://www.plusvalia.com/proyecto/casas) y [OCTA, Quito](https://octa.ec/) | Etapa y fecha de entrega en proyectos. OCTA pide el modelo de interés al agendar y ofrece WhatsApp. | Enviar al asesor el modelo consultado y mostrar la fecha como estimada. |
| Guatemala · [PREMIUM](https://www.premia.gt/) y [BAC Mi Casa 360](https://www.baccredomatic.com/es-gt/personas/proyectos-inmobiliarios) | PREMIUM enlaza tours por proyecto. BAC distingue modelos, precio y cuota. | Enlace por modelo. Mostrar cuotas después de conocer tasa, prima, plazo, gastos y vigencia. |
| Honduras · [Rentify](https://rentify.hn/recorridos-virtuales-tours-3d/) | Anuncia desde US$35 para 50 m² con tres meses de alojamiento, en Tegucigalpa y San Pedro Sula. | Cotizar por área, desplazamiento, edición y duración del alojamiento. Validar costos salvadoreños. |
| Panamá · [T3rravista](https://t3rravista.com/apartamentos/) | Recorridos por modelo y aviso sobre la naturaleza ilustrativa de las imágenes. | Conservar la etiqueta «propuesta ilustrativa» en cada vista y al compartirla. |
| Brasil · [QuintoAndar](https://www.quintoandar.com.br/ajuda/artigo/posso-enviar-a-proposta-antes-de-visitar-o-imovel-VFQGEFhyO7CfiEdaYhSes) | Distingue la visita, el envío de propuesta y el contrato posterior. | Separar esas etapas y adaptar los documentos a la jurisdicción local. |
| Estados Unidos · [Zillow 3D Home](https://www.zillow.com/3d-home/floor-plans/) y [Propy](https://propy.com/browse/real-estate-offer-management/) | Zillow relaciona recorrido y plano. Propy centraliza propuestas, respuestas y contraofertas. | Croquis con ambientes seleccionables y bandeja privada por inmueble. |
| España · [idealista/tools](https://www.idealista.com/tools/centrodeayuda/articulos/visita-virtual/) | Visita remota guiada con asesor. | Probar con salvadoreños en EE. UU. usando una videollamada habitual y el mismo enlace. |

### Oferta comercial para probar

Importes **hipotéticos en USD**, antes de impuestos. Presentar una cotización con entregables y plazo. Registrar a quién se ofreció, quién pagó y qué objeciones planteó.

| Quién paga | Producto de prueba | Riesgo y respuesta |
|---|---|---|
| Propietario | Una ficha básica gratuita por 30 días. Más adelante, destacado identificado como publicidad a US$15 por 30 días. | Sin tráfico, la visibilidad vale poco. Posponer destacados y publicar solo anuncios autorizados. |
| Agencia | US$49 al mes por diez fichas activas, enlaces con su marca, bandeja y reporte de citas. Captura aparte. | Otros ofrecen anuncios gratis. Pedir pago por la herramienta y comprobar la renovación al mes siguiente. |
| Agencia o propietario | US$135 por una captura local de hasta ocho puntos, una corrección y 90 días de alojamiento. Acordar exportación, renovación y baja por escrito. | Viajes y repeticiones reducen el margen. Agrupar visitas por zona, fijar radio y recotizar fuera de él. |
| Desarrollador | Cotización por modelo 3D reutilizable, complejidad, licencia y rondas de cambios. | El modelado puede consumir el piloto. Empezar con un archivo autorizado del promotor. |
| Corredores | Acuerdo separado de colaboración y reparto, con base y beneficiarios explícitos. | Una venta fuera del portal, un cliente previo o una disputa pueden impedir el cobro. Presupuestar cero ingresos por comisiones durante el piloto. |

**Economía de una captura.** Ejemplo de costo directo de US$85, compuesto por 3 horas a US$15, US$15 de transporte, US$12 de uso de equipo, US$8 de correcciones y US$5 de alojamiento reservado para 90 días. A US$135 quedan US$50 de contribución, un 37,0 %. Con US$25 adicionales de traslado quedarían US$25, un 18,5 %. Para llegar al 30 % con costo de US$85, el precio mínimo redondeado hacia arriba es US$121,43.

**Economía mensual.** Dos planes a US$49 con costo directo de US$12 por agencia y cuatro capturas pagadas a US$135 con costo de US$85 aportan US$274. Con US$200 de costos fijos hipotéticos quedan US$74 antes de inversión inicial, impuestos y gastos omitidos. Una sola captura gratis de esas cuatro lleva el resultado a −US$61. Separar siempre planes, ventas puntuales y comisiones. [Cambiar supuestos en el simulador](simulador-piloto.html).

**Adquisición y confianza.** Empezar con el tráfico propio de las agencias y enlaces etiquetados por campaña. Pedir autorización, confirmar disponibilidad semanalmente, detectar duplicados y ocultar dirección exacta, rostros, documentos y objetos sensibles. Un clic en WhatsApp únicamente indica intención de contacto. El asesor confirma conversación, cita y asistencia.

**Expansión regional.** Guardar país, moneda, zona horaria, división administrativa, unidad y valor de superficie originales. En El Salvador, mostrar USD, departamento, municipio, distrito, colonia y m² o varas². Si hay conversión, conservar el factor documentado y marcar la equivalencia como aproximada. Probar el próximo país con una agencia aliada y revisión propia de privacidad, contratos, impuestos y pagos.

## 2. Visualización WebXR y móvil

Una sola URL HTTPS abre la ficha con fotos. El comprador elige «Recorrer» y, si el dispositivo lo admite, «Entrar en VR». La ficha y las citas siguen disponibles aunque falle el visor.

| Opción | Qué puede hacer el comprador | Costo y límite |
|---|---|---|
| Panoramas 360° monoscópicos | Mirar alrededor de un punto y saltar a otro. Útiles para interiores y puntos de observación de un terreno. | Captura rápida. La traslación de la cabeza no revela profundidad ni objetos ocultos. Mantener el panorama centrado en la posición del visor. |
| Escena 3D en GLB | Girar una maqueta en móvil. En VR, percibir profundidad y desplazarse entre puntos permitidos si hay geometría a escala. | Exige modelado, optimización y validación de escala. Un archivo GLB por sí solo no aporta navegación ni colisiones. |
| Realidad aumentada, segunda fase | Situar una maqueta sobre una mesa en dispositivos compatibles. | Android con WebXR AR o Scene Viewer. iPhone con Quick Look y USDZ. La posición en AR no sirve para delimitar un terreno. |

### Presupuestos de rendimiento propuestos

Los objetivos siguientes son criterios internos que deben medirse en equipos físicos. MB indica tamaño transferido. La memoria gráfica puede ser mucho mayor.

| Componente | Objetivo inicial | Si se incumple |
|---|---|---|
| Ficha | Hasta 1 MB inicial con portada y sin librería 3D. | Cargar mapa, visor y galería ampliada bajo demanda. |
| 360° | Vista previa 2:1 de hasta 200 kB. Panorama móvil de 2048 × 1024 y hasta 1,2 MB. Variante Quest de 4096 × 2048 y hasta 3 MB por punto. | Mostrar primero la vista ligera. Precargar solo un vecino y liberar texturas al salir. Revisar nitidez en el visor. |
| GLB de demostración | Primer nivel de detalle de hasta 3 MB y hasta 10 MB por modelo optimizado. | Separar niveles en archivos, comprimir geometría con Meshopt y texturas con KTX2. Usar iluminación precalculada. |
| Móvil | Objetivo de 60 FPS, mínimo operativo de 30 FPS durante navegación. Primer panorama utilizable en hasta 4 s en el percentil 75. | Bajar resolución, limitar densidad de píxeles y ofrecer galería. Medir con caché fría, 10 Mbps y 100 ms de latencia. |
| Meta Quest 3 | Elegir 90 Hz si se sostiene o 72 Hz si la sesión lo admite. Presupuesto por cuadro de 11,1 ms o 13,9 ms, respectivamente. | Consultar frecuencias disponibles. Reducir resolución y complejidad. Exigir menos del 5 % de cuadros perdidos en una sesión de 10 minutos. |

### Controles y aceptación

- **Quest 3.** Usar Meta Horizon Browser, detectar `navigator.xr` y `isSessionSupported("immersive-vr")`. Solicitar sesión desde el botón del usuario, capturar rechazos y restaurar la vista normal al salir. Puntero del mando y gatillo, saltos entre puntos, giro por pasos en 3D, recentrado y salida visibles dentro de VR. Evitar recorridos automáticos.
- **iPhone, Android y escritorio.** Arrastrar para mirar, tocar un ambiente para saltar, pellizcar para ampliar y usar botones o teclado como alternativas. Giroscopio opcional con permiso. En Safari de iPhone ofrecer WebGL sin depender de WebXR. Si el navegador integrado de WhatsApp falla, ofrecer abrir en el navegador y conservar la galería.
- **Prueba mínima.** Quest 3 real, Safari en iPhone y Chrome en un Android de gama media. Diez cargas en frío por teléfono, diez cambios de punto, denegación del permiso, pérdida de conexión, salida y reentrada. Verificar que el formulario siga funcionando. Registrar modelo, navegador, versión, tiempos, FPS, errores y molestias.

Referencias técnicas · [Meta Browser](https://developers.meta.com/vr/documentation/web/) · [Frecuencia en WebXR](https://developers.meta.com/vr/documentation/web/webxr-frames/) · [Medición en Meta](https://developers.meta.com/vr/documentation/web/webxr-perf-workflow/) · [Compatibilidad](https://caniuse.com/webxr) · [Detección de sesión](https://developer.mozilla.org/en-US/docs/Web/API/XRSystem/isSessionSupported) · [Permisos](https://developer.mozilla.org/en-US/docs/Web/API/WebXR_Device_API/Permissions_and_security) · [Three.js y compresión](https://threejs.org/docs/pages/GLTFLoader.html) · [Modos de AR](https://modelviewer.dev/examples/augmentedreality/index.html)

## 3. Primera versión funcional

**Piloto cerrado con fichas públicas autorizadas.** Operación asistida por el fundador y dos agencias. La meta es publicar siete casas, dos terrenos y un proyecto. Tres casas y un terreno tendrán recorrido 360°. El proyecto puede comenzar con plano e imágenes autorizados. Si falta un proyecto real, dejar su ejemplo en una demo privada y reportar nueve fichas reales.

| Prioridad | Entrega | Prueba para aceptarla |
|---|---|---|
| Imprescindible | Alta moderada de propiedades, permisos de uso de imágenes, contacto autorizado y estado de disponibilidad. | El operador puede publicar, actualizar y retirar una ficha. La baja invalida la caché y retira los medios de distribución propia. |
| Imprescindible | Catálogo con filtros por zona, tipo, precio, área relevante, habitaciones y recorrido disponible. | La búsqueda tiene enlace compartible. Diferencia área del lote y construcción. Los inmuebles vendidos dejan de recibir solicitudes. |
| Imprescindible | Ficha con portada, atributos, zona aproximada, fecha de verificación, asesor y botón de recorrido. | Una persona abre desde WhatsApp, entiende el precio y agenda sin registrarse. |
| Imprescindible | Visor 360° con puntos conectados y lista de ambientes. | Funciona con mando en Quest y con tacto en ambos teléfonos. Si falla, permanecen fotos y contacto. |
| Imprescindible | Formulario con consentimiento, WhatsApp y dos horarios preferidos para visita presencial o remota. | El asesor recibe el aviso, confirma horario y registra asistencia. Mostrar hora de El Salvador y del comprador remoto. |
| Imprescindible | Bandeja privada por agencia, seguimiento de consultas, acuerdos de referencia y simulación de reparto. | Un agente de otra agencia no ve ofertas ni contactos. Un cliente previo puede impugnar la atribución. |
| Condicionado a revisión jurídica | Invitación a enviar una intención de compra privada con monto y condiciones. | Solo interesados y representantes autorizados pueden verla. Caduca o se retira. Sin aprobación jurídica, usar una solicitud de contacto y probar intenciones con datos ficticios. |
| Prueba técnica separada | Un GLB optimizado y una prueba de integridad de una propuesta sintética en una red de pruebas. | Prescindir de ambas si comprometen el catálogo o la captura. No prometer soporte general para archivos de terceros. |

**Después del piloto.** Carga de archivos en autoservicio, calendario sincronizado, editor de recorridos, pagos de planes, videollamada integrada, AR, múltiples países e integraciones con portales. Los contratos vinculantes, la custodia y los pagos automáticos requieren una evaluación específica antes de ofrecerlos.

### Ofertas, contratos y comisiones

Mantener tres expedientes distintos. Una visita, un clic o una propuesta no generan por sí mismos una orden de pago.

1. **Intención del comprador.** Recibir en privado el inmueble y su versión, monto, moneda, forma de financiamiento, contingencias y fecha de vencimiento. Verificar el canal de contacto. Permitir retirar, rechazar o solicitar una nueva versión. Guardar quién hizo cada cambio y cuándo. Evitar botones de aceptación contractual y depósitos durante el piloto. El efecto jurídico depende del contenido y las circunstancias, incluso con la etiqueta «no vinculante».
2. **Acuerdo entre participantes.** Antes de compartir un prospecto, documentar quién paga, quién capta el inmueble, quién refiere al comprador, cómo se reconocen clientes previos, plazo de atribución, precio base, porcentaje o importe, impuestos, reglas de redondeo y condiciones de pago. Registrar aceptación de las partes y versiones. El registro de origen ayuda a conciliar y permite objeciones.
3. **Cierre y liquidación.** El responsable verifica la evidencia prevista en el acuerdo, por ejemplo escritura, cobro efectivo y, cuando corresponda, inscripción. Un segundo responsable distinto confirma importe, destinatarios y ausencia de disputa. Para un primer caso real, el obligado paga directamente en USD por vía bancaria. Conciliar el comprobante, la factura y el identificador único de liquidación. La plataforma no recibe los fondos.

**Ejemplo de reparto.** Una base pactada de US$150.000 al 4 % da US$6.000. Si las partes acordaron 60 % y 40 % de esa comisión, corresponden US$3.600 y US$2.400 antes de impuestos. Son supuestos editables. La plataforma recibe cero salvo acuerdo explícito. [Probar el reparto y simular una disputa](simulador-piloto.html#comision).

**Límite en El Salvador.** El [Código Civil](https://www.jurisprudencia.gob.sv/DocumentosBoveda/D/2/1860-1869/1860/04/886D4.PDF?embedded=true#page=159), arts. 1605 y 667, distingue la escritura pública en la compraventa, la tradición y la inscripción para efectos frente a terceros. El art. 1425 regula la promesa de contrato. El [CNR](https://www.cnr.gob.sv/servicios/detalle-de-servicios-del-registro-de-la-propiedad-raiz-e-hipotecas/) tramita inscripciones. La [Ley de Firma Electrónica](https://firmaelectronica.economia.gob.sv/wp-content/uploads/2023/11/Ley-de-Firma-Electronica-Con-Membrete-nuevo.pdf#page=7), en los arts. 6 y 7, distingue efectos probatorios y contempla solemnidades especiales. Una firma con billetera o un registro en cadena no reemplazan estos trámites.

**Revisiones previas.** Un abogado y un notario salvadoreños deben revisar el formulario, los acuerdos y la función efectiva de la empresa como anunciante, intermediario o prestador de pagos. Considerar [protección de datos](https://transparencia.mh.gob.sv/downloads/pdf/700-UAIP-LY-2024-14993.pdf#page=3), [obligaciones del sector inmobiliario ante la UIF](https://www.fiscalia.gob.sv/uif-con-asistencia-internacional-impulsa-mentoring-camp-para-sujetos-obligados-del-sector-inmobiliario-para-fortalecer-capacidades-tecnicas-y-analiticas-para-elaboracion-del-ros/) y, si se transfieren o custodian activos digitales, [regulación de proveedores de la CNAD](https://cnad.gob.sv/wp-content/uploads/2024/08/2.-Reglamento-de-Proveedores-de-Servicios-de-Activos-Digitales-2023.08.11-ESP.pdf#page=4). Confirmar obligaciones de identificación, tributación, facturación y autorizaciones según el flujo concreto.

## 4. Arquitectura y despliegue

**Un repositorio y una aplicación modular.** Mantener las operaciones de negocio en el servidor y servir imágenes y modelos desde almacenamiento de objetos. Así se puede cambiar el visor sin reescribir las ofertas, o cambiar el proveedor de pagos sin afectar el catálogo.

| Capa | Elección inicial | Criterio |
|---|---|---|
| Web y API | Next.js, React y TypeScript. Fichas renderizadas en servidor, metadatos para buscadores y WhatsApp. | Un despliegue. Separar catálogo, contactos, propuestas y liquidaciones en módulos. |
| Visor | Three.js con WebGL 2, WebXR y GLTFLoader. Croquis SVG con puntos seleccionables. | Cargar el visor solo al abrirlo. Usar el mismo manifiesto del recorrido en teléfono y Quest. |
| Datos y acceso | PostgreSQL con PostGIS y Supabase Auth. Políticas de acceso por fila y organización. | Separar datos públicos y privados. Guardar importes en centavos, porcentajes en puntos básicos y fechas en UTC. |
| Medios | Cloudflare R2 y CDN. Depósitos separados para originales privados y derivados publicables. | Cargar con permisos temporales de alcance limitado. Publicar archivos versionados después de revisar contenido, tamaño y metadatos. |
| Procesamiento | Edición 360° asistida. Blender y glTF Transform para validar y optimizar el modelo. | Proceso fuera del servidor web. Añadir cola y trabajador cuando el volumen justifique la automatización. |
| Despliegue y operación | Vercel Pro, Supabase y GitHub Actions. Entornos de prueba y producción con credenciales separadas. | Pruebas de acceso por agencia, validación de medios y restauración de respaldos. Alertas de errores y gasto. |

**Referencia de infraestructura.** [Vercel Pro](https://vercel.com/docs/plans/pro-plan) anuncia US$20 al mes con un puesto de despliegue. [Supabase Pro](https://supabase.com/pricing) parte de US$25 e incluye un crédito que cubre una instancia Micro. La base combinada es US$45 al mes. Sumar [R2](https://developers.cloudflare.com/r2/pricing/), consumo adicional, otros entornos, dominio, correo, impuestos y trabajo. Poner límites de gasto antes de publicar. En el simulador, los US$200 de costos fijos ya incluyen la base de infraestructura.

**Evolución con Java.** Si el equipo de backend ya está asignado a Quarkus, usarlo como API modular desde el inicio y dejar a Next.js la presentación. Con una persona desarrollando, mantener la API en Next.js y evaluar Quarkus al integrar conciliación bancaria o sistemas externos.

### Datos y controles mínimos

- `organization`, `member`, `property`, `listing`, `project_unit`. Un inmueble puede tener varios anuncios autorizados. Publicar solo la ubicación aproximada y los datos aprobados.
- `tour`, `scene`, `hotspot`, `asset_variant`. Manifiesto versionado con tipo de contenido, autor, fecha, escena inicial, dirección de vista, destino de cada enlace y pesos por variante.
- `lead`, `appointment`, `offer_version`, `referral_agreement`, `settlement`, `audit_event`. Identificadores internos. Bloqueo de versiones vencidas, duplicados y modificaciones silenciosas.
- Credenciales privilegiadas solo en servidor. Verificación adicional para cuentas administrativas, límites de intentos y bitácora de cambios con retención definida. Privacidad y bajas también para copias en caché.
- Registrar visitas al sitio, inicio de recorrido, errores, clics de contacto, citas confirmadas y realizadas. Excluir de la analítica los documentos, teléfonos, montos de propuestas y movimientos de cabeza.

Referencias de implementación · [Carga diferida en Next.js](https://nextjs.org/docs/app/guides/lazy-loading) · [Acceso por fila](https://supabase.com/docs/guides/database/postgres/row-level-security) · [PostGIS](https://supabase.com/docs/guides/database/extensions/postgis) · [Carga temporal a R2](https://developers.cloudflare.com/r2/api/s3/presigned-urls/) · [Validación de archivos, OWASP](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)

### Blockchain en tres etapas

| Etapa | Función | Condición para avanzar |
|---|---|---|
| 1 · Piloto | Expediente privado y bitácora de versiones. En una red EVM de pruebas, un contrato registra una prueba de integridad de versiones ficticias. Otro ensayo calcula el reparto con fondos simulados. | Dos agencias explican qué desacuerdo resolverían verificando la misma versión sin depender del portal. Comparar costo y utilidad con documentos firmados. |
| 2 · Evidencia compartida | Con aprobación jurídica, mantener documentos cifrados fuera de la cadena. Calcular una huella por versión con un valor aleatorio secreto. Agrupar huellas y publicar una sola raíz verificable. Conservar comprobantes y claves privadas bajo controles de acceso. | Una parte verifica su versión sin acceder a las demás. Una modificación invalida la prueba. Revisar posibilidad de vincular metadatos con personas. |
| 3 · Reparto automatizado | Si hay demanda, crear una regla de liquidación con beneficiarios y proporciones pactadas. Para USD bancarios, integrarse con un prestador mediante API. Para activos digitales, evaluar proveedor y contrato auditado. | Exigir fondos disponibles, validación externa del hito de cierre, doble autorización, pausa por disputa, conciliación, protección contra doble pago y revisión regulatoria. |

Una huella permite comprobar si el contenido coincide con una versión registrada. Por sí sola no demuestra titularidad, identidad, veracidad ni pago. Un contrato en cadena necesita [información externa](https://ethereum.org/developers/docs/oracles/) para conocer el cierre y un proveedor para mover USD bancarios. No publicar nombres, DUI, direcciones, importes, escrituras ni ofertas legibles. En cadenas públicas, los pagos pueden exponer importes y vínculos entre direcciones. Si la confidencialidad lo impide, mantener la liquidación bancaria fuera de la cadena.

## 5. Plan de 30 días

**Capacidad supuesta.** Una persona de desarrollo a tiempo completo, apoyo parcial para visitas y capturas, dos agencias colaboradoras y consulta notarial. Con dedicación de noches o fines de semana, reducir a tres inmuebles con un recorrido por segmento y posponer el GLB y la prueba en cadena.

| Días | Responsable y trabajo | Entregable y decisión |
|---|---|---|
| 1–5 | Fundador. Entrevistar a seis agentes, dos propietarios o promotores y ocho compradores, incluidos tres salvadoreños en EE. UU. Consultar a un notario. | Documentar las últimas tres visitas fallidas de cada agencia, costos de captura, disputas y razones de descarte. Conseguir dos agencias y permisos. Si faltan inmuebles, cambiar zona antes de desarrollar. |
| 6–10 | Desarrollo y captura. Probar dos panoramas enlazados desde HTTPS en los tres dispositivos. Presentar precios y un ejemplo a las agencias. | Medir tiempo y costo por captura. Conseguir el primer pedido pagado. Si falla el visor, simplificarlo antes de modelar. |
| 11–18 | Desarrollo y agencias. Construir ficha, filtros, bandeja y agenda asistida. Publicar diez fichas y cuatro recorridos. | Verificar aislamiento entre agencias, autorizaciones, etiquetas y retirada de un anuncio. Hacer una cita de prueba de principio a fin. |
| 19–25 | Agencias. Distribuir enlaces con el mismo canal, precio y fotos. Comparar fichas de las mismas casas con y sin 360°. | Medir consultas, asistencia, tiempos de respuesta y causas de descarte. Lanzar prueba jurídica o técnica privada solo si queda capacidad. |
| 26–30 | Fundador y equipo. Revisar pagos, costos reales, citas y fallos por dispositivo. Ensayar un reparto y bloquearlo con una disputa ficticia. | Decidir si repetir en la misma zona, vender solo captura o modificar el producto. Programar seguimiento de renovación y cierres a 60 y 90 días. |

### Experimento y decisión del día 30

Asignar aleatoriamente cada visitante a fotos o fotos más recorrido, manteniendo la variante al volver. Comparar dentro de las tres casas con 360°. Mantener el botón de cita, asesor, precio y canal iguales. Identificar visitantes recurrentes de forma proporcionada y conforme al aviso de privacidad. Excluir tráfico interno. Registrar por separado tipo de dispositivo y canal.

**Indicador principal.** Citas realizadas por cada 100 visitantes únicos de la ficha asignados a cada versión, incluso si deciden no abrir el recorrido. Definir una ventana de seguimiento de siete días por visitante. Al día 30, usar solo cohortes con ventana completa y reportar agendamientos pendientes. Complementar con motivos de descarte temprano, ausencias, costo por cita realizada y minutos del agente por cita útil.

| Señal | Umbral de prueba, ajustable | Decisión |
|---|---|---|
| Demanda pagada | Dos agencias distintas pagan un plan o una captura. | Si pagan solo capturas, ofrecer el servicio por inmueble y volver a probar la suscripción. |
| Uso comercial | Ocho consultas con contacto confirmado, presupuesto y plazo compatibles. Cuatro citas realizadas en total. | Si hay clics sin citas, revisar respuesta del agente y disponibilidad antes de invertir en publicidad. |
| Economía | Margen de contribución mínimo del 30 % en capturas pagadas y registro de todas las gratuitas. | Si no alcanza, agrupar visitas, simplificar entregables o cambiar precio. |
| Técnica | Superar las pruebas de los tres dispositivos y las de privacidad de la sección 3. | Si falla Quest, continuar la validación móvil y suspender la promesa pública de VR hasta corregirlo. |
| Efecto del recorrido | Comparar tasas, asistencia y razones de descarte con igual seguimiento. | Cuatro citas son una señal operativa insuficiente para atribuir mejoras al 360°. Si la muestra es pequeña, prolongar el experimento. |

**Regla de continuidad.** Si hay pago, uso, margen y funcionamiento seguro, repetir otro ciclo local. Escalar publicidad después de verificar renovación y costo de adquisición. Escalar a otro país cuando haya una agencia operadora y reglas locales revisadas. Descartar la automatización en cadena si los corredores resuelven sus casos con acuerdos firmados y pagos conciliados.

### Cinco decisiones pendientes

1. ¿Cuánto puedes invertir en los primeros 30 días y qué gasto mensual puedes mantener durante tres meses?
2. ¿Cuántas horas semanales tienes y quién puede desarrollar, captar inmuebles y producir los recorridos?
3. ¿En qué zona de El Salvador tienes acceso autorizado a casas, terrenos o proyectos y a cuántos de cada tipo?
4. ¿Tienes un Quest 3, cámara 360°, iPhone, Android y modelos 3D utilizables o necesitas alquilar equipos o subcontratar?
5. ¿Quieres operar como portal o intermediar ventas, quién pagaría la comisión y prefieres liquidarla en USD bancarios o en activos digitales?
