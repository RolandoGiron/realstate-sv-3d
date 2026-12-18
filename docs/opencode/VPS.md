# OpenCode desde el VPS

El checkout está en `/home/rolando/realstate-sv-3d`. Entra por SSH como `rolando` y ejecuta desde esa carpeta.

```bash
cd /home/rolando/realstate-sv-3d
git pull --ff-only origin mvp-propia
bash tools/casa.sh instalar
bash tools/casa.sh pruebas
bash tools/casa.sh modelos
bash tools/casa.sh abrir
```

Dentro de OpenCode escribe `/casa`. La selección y la revisión usan el entorno del VPS. También puedes ejecutar una tarea directamente con `bash tools/casa.sh ejecutar`, revisar con `bash tools/casa.sh revisar` y consultar el avance con `bash tools/casa.sh estado`. Usa una sola sesión de ejecución por checkout.

## PostgreSQL de ensayo

Para tareas de datos, abre OpenCode con una base PostgreSQL temporal:

```bash
sg docker -c 'bash tools/casa.sh ensayo abrir'
```

El proceso crea una red interna, entrega `TEST_DATABASE_URL` y elimina la base al salir. También puedes ejecutar una ficha con pruebas y revisión en ese entorno mediante `sg docker -c 'bash tools/casa.sh ensayo ejecutar T-009'`. Para las tareas que verifican el proxy o TLS, sigue el ensayo físico de la ficha.

## Node y ejecutables

El proyecto y sus pruebas requieren Node 24 o posterior. Tener Node dentro del contenedor de la web no lo instala en la sesión SSH. El instalador descarga Node 24 de nodejs.org, verifica SHA-256 y lo guarda en `~/.local/share/casa-abierta/node` (o bajo `XDG_DATA_HOME`). Mantiene el Node del sistema. Repetir `instalar` reutiliza un Node compatible.

El lanzador añade los directorios locales de Node, OpenCode y Codex al PATH antes de abrir el programa. Así, los subagentes pueden ejecutar los comandos Node de las fichas. Inicia OpenCode con `bash tools/casa.sh abrir` después de instalar el entorno.

En este VPS se usa `--standalone` para evitar conflictos con el puerto del servicio compartido de otra sesión. La apertura, la consulta del catálogo y las ejecuciones directas respetan ese modo. Se conserva el almacén del mismo usuario para conexiones e historial.

OpenCode se busca en `~/.opencode/bin`, `~/.local/bin` y el PATH. Codex se busca en `~/.local/bin` y el PATH. Para ubicaciones personalizadas configura `OPENCODE_BIN` y `CODEX_BIN` con rutas al ejecutable, sin argumentos.

## Conexiones y permisos

- Usa `/connect` dentro de OpenCode para conectar tu Go en el VPS. La sesión del escritorio y la del servidor pueden ser diferentes.
- Comprueba Codex con `codex login status` desde una sesión con el PATH configurado. Si falta la conexión, usa el inicio de sesión del CLI para servidores. Mantén las credenciales en el almacén del usuario.
- El checkout debe ser escribible por `rolando`. Si Git avisa de propiedad dudosa porque los archivos pertenecen a root, corrige el propietario del directorio concreto desde una cuenta administradora después de confirmar el destino. Ejecuta OpenCode como el dueño del proyecto.
- Si `git pull --ff-only` rechaza la actualización, conserva tus commits y cambios locales y revisa `git status -sb` y `git log -5 --oneline` antes de integrarlos.

El comando `bash tools/casa.sh diagnostico` informa de la ruta, Node, rama, estado de Git y ubicación de clientes. `modelos` consulta el catálogo sin ejecutar una tarea de IA.

Los cambios de producto se prueban en ensayo según sus fichas. El lanzamiento del entorno de desarrollo no despliega la aplicación. Los commits de implementación y revisión siguen el flujo descrito en [la guía](README.md).
