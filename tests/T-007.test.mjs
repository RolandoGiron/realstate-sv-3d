import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { connect } from 'node:tls';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

// T-007 valida la variante Traefik con el CLI de Docker Compose, que no necesita el
// demonio. La construcción de la imagen se hace aparte, desde una copia limpia del SHA
// base. Las comprobaciones externas de ensayo se activan con T007_ENSAYO=1 sobre el
// despliegue de compose.traefik.yaml; sin ese entorno se omiten con el comando pendiente.
const root = fileURLToPath(new URL('../', import.meta.url));
const composeFile = join(root, 'compose.traefik.yaml');
const postgresFile = join(root, 'compose.traefik.postgres.yaml');
const yaml = readFileSync(composeFile, 'utf8').replaceAll('\r\n', '\n');
const project = 'realstate-sv-3d-ensayo';
const domain = 'ensayo.casa.ejemplo.com';
const image = 'realstate-sv-3d:ensayo-0123456789abcdef0123456789abcdef01234567';
const router = `traefik.http.routers.${project}`;
const service = `traefik.http.services.${project}`;

function findCompose() {
  const probe = (program, args) => spawnSync(program, args, { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  if (probe('docker', ['compose', 'version']).status === 0) return 'docker';
  // Docker Desktop para Windows puede quedar fuera de PATH.
  const desktop = join(process.env.ProgramFiles || '', 'Docker', 'Docker', 'resources', 'bin', 'docker.exe');
  if (process.platform === 'win32' && existsSync(desktop) && probe(desktop, ['compose', 'version']).status === 0) return desktop;
  return null;
}
const docker = findCompose();
const pending = 'Docker Compose no está disponible. Pendiente: docker compose -f compose.traefik.yaml config --quiet con SITE_DOMAIN y APP_IMAGE.';

let temp;
after(() => { if (temp) rmSync(temp, { recursive: true, force: true }); });
function compose(args, variables, timeout = 60_000, files = [composeFile]) {
  if (!temp) {
    temp = mkdtempSync(join(tmpdir(), 't007-compose-'));
    writeFileSync(join(temp, 'vacia.env'), '');
  }
  // Un archivo de entorno vacío evita leer el .env local; se descartan las variables
  // heredadas del shell para que cada caso reciba solo las suyas.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(SITE_DOMAIN|APP_IMAGE|COMPOSE_|POSTGRES_|TRAEFIK_NETWORK|MEDIOS_)/.test(key)));
  return spawnSync(docker, ['compose', ...files.flatMap(file => ['-f', file]), '--env-file', join(temp, 'vacia.env'), ...args],
    { cwd: root, env: { ...env, ...variables }, encoding: 'utf8', windowsHide: true, timeout });
}

test('la variante Traefik versionada declara el contrato de ensayo y compose.yaml conserva Caddy', () => {
  const lines = yaml.split('\n');
  for (const line of [
    `name: ${project}`,
    '    pull_policy: never',
    '      TRUST_CADDY: "1"',
    '      - casa_data:/app/data',
    `      ${router}.rule: "Host(\`\${SITE_DOMAIN}\`)"`,
    `      ${router}.entrypoints: websecure`,
    `      ${router}.tls.certresolver: letsencrypt`,
    `      ${service}.loadbalancer.server.port: "3000"`
  ]) assert.ok(lines.includes(line), 'Falta la línea: ' + line);
  // Las dos variables obligatorias detienen la interpolación si faltan.
  assert.match(yaml, /^    image: "\$\{APP_IMAGE:\?[^}]*\}"$/m);
  assert.match(yaml, /^      SITE_ORIGIN: "https:\/\/\$\{SITE_DOMAIN:\?[^}]*\}"$/m);
  assert.match(yaml, /fetch\('http:\/\/127\.0\.0\.1:3000\/salud'\)/);
  assert.doesNotMatch(yaml, /^      traefik\.http\.(routers|services)\.realstate-sv-3d\./m);
  // Ni puertos publicados ni un usuario que pise el de la imagen.
  assert.doesNotMatch(yaml, /^\s+(ports|user|container_name):/m);
  assert.match(readFileSync(join(root, '.env.example'), 'utf8'), /^APP_IMAGE=realstate-sv-3d:ensayo-[0-9a-f]{40}\r?$/m);
  const caddy = readFileSync(join(root, 'compose.yaml'), 'utf8');
  assert.match(caddy, /^\s+build: \.$/m);
  assert.match(caddy, /image: caddy:2-alpine/);
  assert.doesNotMatch(caddy, /traefik|ensayo/);
});

test('Compose valida compose.traefik.yaml con SITE_DOMAIN y APP_IMAGE', { skip: docker ? false : pending }, () => {
  const result = compose(['config', '--quiet'], { SITE_DOMAIN: domain, APP_IMAGE: image });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
});

test('Compose rechaza la configuración cuando falta SITE_DOMAIN', { skip: docker ? false : pending }, () => {
  const result = compose(['config', '--quiet'], { APP_IMAGE: image });
  assert.notEqual(result.status, 0, 'Se esperaba un error por SITE_DOMAIN ausente.');
  assert.match(result.stderr, /required variable SITE_DOMAIN is missing/);
});

test('Compose rechaza la configuración cuando falta APP_IMAGE', { skip: docker ? false : pending }, () => {
  const result = compose(['config', '--quiet'], { SITE_DOMAIN: domain });
  assert.notEqual(result.status, 0, 'Se esperaba un error por APP_IMAGE ausente.');
  assert.match(result.stderr, /required variable APP_IMAGE is missing/);
});

test('la configuración resuelta publica solo Traefik de ensayo y conserva la imagen, su usuario, el puerto 3000 y el volumen', { skip: docker ? false : pending }, () => {
  const result = compose(['config', '--format', 'json'], { SITE_DOMAIN: domain, APP_IMAGE: image });
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(result.stdout);
  const app = config.services.app;
  assert.equal(config.name, project);
  assert.equal(app.image, image);
  assert.equal(app.pull_policy, 'never');
  assert.deepEqual(app.environment, {
    SITE_ORIGIN: 'https://' + domain, TRUST_CADDY: '1',
    MEDIOS_MAX_MIB_TOTAL: '6000', MEDIOS_MAX_MIB_CUENTA: '1200', MEDIOS_CARGAS_SIMULTANEAS: '3'
  });
  assert.equal(app.user, undefined);
  assert.equal(app.ports, undefined);
  assert.ok(app.volumes.some(mount => mount.type === 'volume' && mount.source === 'casa_data' && mount.target === '/app/data'));
  assert.equal(config.volumes.casa_data.name, `${project}_casa_data`);
  assert.ok(app.healthcheck.test.includes("fetch('http://127.0.0.1:3000/salud').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"));
  assert.deepEqual(app.labels, {
    'traefik.enable': 'true',
    [`${router}.rule`]: `Host(\`${domain}\`)`,
    [`${router}.entrypoints`]: 'websecure',
    [`${router}.tls.certresolver`]: 'letsencrypt',
    [`${service}.loadbalancer.server.port`]: '3000'
  });
});

// Comprobaciones externas de ensayo. Necesitan el despliegue activo de compose.traefik.yaml
// con la imagen construida y solo se activan de forma explícita con T007_ENSAYO=1, porque
// una de ellas recrea el contenedor de ensayo:
//   T007_ENSAYO=1 SITE_DOMAIN=<ensayo> APP_IMAGE=<imagen> T007_OTRO_ORIGEN=<demo de lectura> node --test tests/T-007.test.mjs
const ensayo = { SITE_DOMAIN: process.env.SITE_DOMAIN ?? '', APP_IMAGE: process.env.APP_IMAGE ?? '' };
const enEnsayo = { skip: process.env.T007_ENSAYO === '1' ? false : 'Pendiente: despliega compose.traefik.yaml en ensayo y repite con T007_ENSAYO=1, SITE_DOMAIN y APP_IMAGE.' };
const volumenEnsayo = `${project}_casa_data`;
function requerirEnsayo() {
  assert.ok(docker, 'Docker Compose no está disponible.');
  assert.ok(ensayo.SITE_DOMAIN && ensayo.APP_IMAGE, 'La verificación de ensayo necesita SITE_DOMAIN y APP_IMAGE.');
  return ensayo;
}
function revisar(result) {
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function dockerInspect(args) {
  return revisar(spawnSync(docker, args, { encoding: 'utf8', windowsHide: true, timeout: 30_000 }));
}

function inspeccionarEnsayo(archivos) {
  const variables = { ...requerirEnsayo() };
  assert.match(variables.APP_IMAGE, /^realstate-sv-3d:ensayo-[0-9a-f]{40}$/, 'APP_IMAGE debe ser la etiqueta realstate-sv-3d:ensayo-<SHA_BASE> construida por commit.');
  const id = dockerInspect(['ps', '--no-trunc', '-q', '--filter', 'label=com.docker.compose.project=' + project,
    '--filter', 'label=com.docker.compose.service=app']);
  assert.match(id, /^[0-9a-f]{64}$/);
  const [imagen, idImagen, usuario, salud, puertos, ...montajes] = dockerInspect(['inspect', id, '--format',
    '{{.Config.Image}}\n{{.Image}}\n{{.Config.User}}\n{{.State.Health.Status}}\n{{json .HostConfig.PortBindings}}\n{{range .Mounts}}{{.Type}} {{.Name}} {{.Destination}}\n{{end}}']).split('\n');
  assert.equal(imagen, variables.APP_IMAGE);
  assert.equal(idImagen, dockerInspect(['image', 'inspect', variables.APP_IMAGE, '--format', '{{.Id}}']));
  assert.equal(usuario, 'node');
  assert.notEqual(revisar(compose(['exec', '-T', 'app', 'id', '-u'], variables)), '0');
  assert.equal(salud, 'healthy');
  assert.equal(puertos, '{}', 'El contenedor de ensayo no debe publicar puertos.');
  assert.deepEqual(montajes.filter(Boolean), [`volume ${volumenEnsayo} /app/data`],
    'El ensayo solo debe montar su propio volumen de datos.');
  assert.equal(revisar(compose(['exec', '-T', 'app', 'sh', '-c', 'printf "%s|%s" "$SITE_ORIGIN" "$TRUST_CADDY"'], variables)), `https://${variables.SITE_DOMAIN}|1`);
  const etiquetas = JSON.parse(dockerInspect(['inspect', id, '--format', '{{json .Config.Labels}}']));
  assert.equal(etiquetas['com.docker.compose.project'], project);
  const files = archivos ?? etiquetas['com.docker.compose.project.config_files']?.split(',');
  assert.ok(files?.length && files.every(file => existsSync(file)), 'Faltan los archivos Compose del despliegue activo.');
  const huellaVersionada = createHash('sha256').update(yaml).digest('hex');
  assert.equal(createHash('sha256').update(readFileSync(files[0], 'utf8').replaceAll('\r\n', '\n')).digest('hex'),
    huellaVersionada, 'El Compose base del despliegue debe ser el Compose versionado que se está probando.');
  const esperados = [composeFile];
  const complemento = files[1];
  if (complemento && basename(complemento) === basename(postgresFile)) {
    assert.equal(readFileSync(complemento, 'utf8').replaceAll('\r\n', '\n'),
      readFileSync(postgresFile, 'utf8').replaceAll('\r\n', '\n'), 'El complemento de PostgreSQL debe ser el versionado.');
    esperados.push(postgresFile);
    for (const clave of ['POSTGRES_USER', 'POSTGRES_DB', 'POSTGRES_PASSWORD', 'POSTGRES_APP_PASSWORD', 'TRAEFIK_NETWORK']) {
      if (process.env[clave] !== undefined) variables[clave] = process.env[clave];
    }
  }
  const live = (args, timeout) => compose(args, variables, timeout, files);
  const config = JSON.parse(revisar(live(['config', '--format', 'json'])));
  assert.equal(config.name, project);
  assert.equal(config.services.app.image, imagen);
  assert.equal(config.services.app.user ?? usuario, usuario, 'La configuración resuelta debe conservar el usuario node.');
  assert.deepEqual(config.services.app.labels, Object.fromEntries(Object.entries(etiquetas).filter(([key]) => key.startsWith('traefik.'))),
    'Las etiquetas resueltas deben conservar el router activo.');
  assert.deepEqual(config.services.app.healthcheck.test,
    JSON.parse(dockerInspect(['inspect', id, '--format', '{{json .Config.Healthcheck.Test}}'])),
    'La comprobación de salud resuelta debe coincidir con la activa.');
  assert.equal(config.services.app.environment.SITE_ORIGIN, 'https://' + variables.SITE_DOMAIN);
  assert.equal(config.services.app.environment.TRUST_CADDY, '1');
  assert.equal(config.services.app.ports, undefined);
  const montaje = config.services.app.volumes?.find(mount => mount.target === '/app/data');
  assert.equal(montaje?.type, 'volume', 'La recreación debe conservar el volumen de datos.');
  assert.equal(config.volumes[montaje.source]?.name, volumenEnsayo,
    'El volumen resuelto debe coincidir con el volumen activo antes de escribir o recrear.');
  const baseConfig = JSON.parse(revisar(compose(['config', '--format', 'json'], variables, 60_000, esperados)));
  assert.deepEqual(config.volumes, baseConfig.volumes,
    'La superposición debe conservar la definición versionada del volumen, sin enlaces a datos compartidos.');
  if (esperados.includes(postgresFile)) {
    const privada = config.networks.privada;
    assert.deepEqual(privada, baseConfig.networks.privada, 'La red privada de PostgreSQL debe conservar su configuración interna.');
    const [redActiva] = JSON.parse(dockerInspect(['network', 'inspect', privada.name]));
    assert.equal(redActiva.Internal, true, 'La red privada de PostgreSQL debe ser interna en Docker.');
    assert.equal(redActiva.Labels?.['com.docker.compose.project'], project);
    assert.equal(redActiva.Labels?.['com.docker.compose.network'], 'privada');
    const destinoTraefik = config.services.app.labels['traefik.docker.network'];
    assert.notEqual(destinoTraefik, privada.name, 'Traefik debe usar una red distinta de la privada.');
    assert.ok(Object.keys(config.services.app.networks).some(key => config.networks[key].name === destinoTraefik));

    const postgres = revisar(live(['ps', '-q', 'postgres']));
    const [idPostgres, redesPostgres, puertosPostgres] = dockerInspect(['inspect', postgres, '--format',
      '{{.Id}}\n{{json .NetworkSettings.Networks}}\n{{json .HostConfig.PortBindings}}']).split('\n');
    assert.deepEqual(Object.keys(JSON.parse(redesPostgres)), [privada.name]);
    assert.deepEqual(JSON.parse(puertosPostgres) ?? {}, {});
    assert.deepEqual(Object.keys(redActiva.Containers ?? {}).sort(), [id, idPostgres].sort(),
      'La red privada de PostgreSQL solo admite los contenedores activos app y postgres.');
  }
  assert.ok(isDeepStrictEqual(config.services.app.labels, baseConfig.services.app.labels),
    'El complemento versionado solo puede añadir la etiqueta de red prevista a Traefik.');
  const esperado = structuredClone(baseConfig.services);
  const resuelto = structuredClone(config.services);
  delete esperado.app.networks;
  delete resuelto.app.networks;
  assert.ok(isDeepStrictEqual(resuelto, esperado), 'La superposición del ensayo solo puede adaptar las redes de app.');
  const [volumen] = JSON.parse(dockerInspect(['volume', 'inspect', volumenEnsayo]));
  assert.equal(volumen.Driver, 'local');
  assert.equal(volumen.Scope, 'local');
  assert.equal(Object.keys(volumen.Options ?? {}).length, 0, 'El volumen activo debe ser local y sin opciones de montaje compartido.');
  assert.equal(volumen.Labels?.['com.docker.compose.project'], project);
  assert.equal(volumen.Labels?.['com.docker.compose.volume'], 'casa_data');
  const redes = Object.keys(JSON.parse(dockerInspect(['inspect', id, '--format', '{{json .NetworkSettings.Networks}}']))).sort();
  const previstas = Object.keys(config.services.app.networks).map(key => config.networks[key].name).sort();
  assert.deepEqual(redes, previstas, 'La configuración resuelta debe conservar las redes activas.');
  const huella = revisar(live(['config', '--hash', 'app'])).split(/\s+/);
  assert.equal(huella.length, 2);
  assert.equal(huella[0], 'app');
  assert.equal(huella[1], etiquetas['com.docker.compose.config-hash'],
    'La configuración completa debe coincidir con el despliegue activo antes de mutar.');
  const redPrivada = esperados.includes(postgresFile) ? config.networks.privada.name : undefined;
  return { id, variables, live, imagen, idImagen, usuario, salud, files, redPrivada };
}

async function verificarDestinoHTTPS(id, origen) {
  // Marca efímera en la imagen pública del contenedor de ensayo para identificar el
  // backend real. La imagen se restaura incluso si la petición llega a otro backend.
  const marca = randomBytes(16).toString('hex');
  const foto = '/app/media/muestra/portada.jpg';
  const backup = '/tmp/t007-portada-' + marca + '.jpg';
  const preparar = "const fs=require('node:fs'),c=require('node:crypto');const [foto,backup,marca]=process.argv.slice(1);fs.copyFileSync(foto,backup);fs.appendFileSync(foto,marca);console.log(c.createHash('sha256').update(fs.readFileSync(foto)).digest('hex'));";
  const restaurar = "const fs=require('node:fs');const [foto,backup]=process.argv.slice(1);fs.copyFileSync(backup,foto);fs.unlinkSync(backup);";
  const huella = dockerInspect(['exec', id, 'node', '-e', preparar, foto, backup, marca]);
  try {
    const respuesta = await fetch(origen + '/media/muestra/portada.jpg?t007=' + marca,
      { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000) });
    assert.equal(respuesta.status, 200);
    const bytes = Buffer.from(await respuesta.arrayBuffer());
    assert.equal(createHash('sha256').update(bytes).digest('hex'), huella,
      'La respuesta HTTPS no proviene del contenedor de ensayo inspeccionado.');
  } finally {
    dockerInspect(['exec', id, 'node', '-e', restaurar, foto, backup]);
  }
}

test('ensayo: el contenedor activo usa la imagen por commit, el usuario de la imagen, el volumen de ensayo, las etiquetas de Traefik y está sano', enEnsayo, t => {
  const { id, imagen, idImagen, usuario, salud, files } = inspeccionarEnsayo();
  t.diagnostic(`Contenedor ${id.slice(0, 12)} · ${imagen} (${idImagen.replace('sha256:', '').slice(0, 12)}) · usuario ${usuario} · volumen ${volumenEnsayo} en /app/data · ${salud} · Compose: ${files.join(', ')}`);
});

test('ensayo: HTTPS sirve con certificado válido, HTTP redirige a HTTPS y /salud responde ok', enEnsayo, async t => {
  const { id, variables: { SITE_DOMAIN } } = inspeccionarEnsayo();
  const origen = 'https://' + SITE_DOMAIN;
  await verificarDestinoHTTPS(id, origen);
  const salud = await fetch(`${origen}/salud`, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
  assert.equal(salud.status, 200);
  assert.deepEqual(await salud.json(), { estado: 'ok' });
  const redireccion = await fetch(`http://${SITE_DOMAIN}/salud`, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  assert.ok([301, 302, 307, 308].includes(redireccion.status), `Se esperaba una redirección de HTTP y llegó ${redireccion.status}.`);
  assert.equal(redireccion.headers.get('location'), `${origen}/salud`);
  // rejectUnauthorized y servername obligan a validar la cadena de confianza y el nombre del host.
  const certificado = await new Promise((resolve, reject) => {
    const socket = connect({ host: SITE_DOMAIN, port: 443, servername: SITE_DOMAIN, rejectUnauthorized: true },
      () => { const par = socket.getPeerCertificate(); socket.destroy(); resolve(par); });
    socket.setTimeout(20_000, () => socket.destroy(new Error('Tiempo agotado al conectar por TLS.')));
    socket.on('error', reject);
  });
  assert.ok(Date.parse(certificado.valid_to) > Date.now(), 'El certificado está vencido.');
  assert.ok(String(certificado.subjectaltname).split(', ').includes('DNS:' + SITE_DOMAIN), 'El certificado no cubre el dominio de ensayo.');
  const emisor = [certificado.issuer.O, certificado.issuer.CN].filter(Boolean).join(' ');
  assert.match(emisor, /Let's Encrypt/i);
  t.diagnostic(`Certificado de ${emisor} válido hasta ${certificado.valid_to} · SHA-256 ${certificado.fingerprint256.replaceAll(':', '').toLowerCase()} · HTTP ${redireccion.status} hacia HTTPS`);
});

async function verificarPersistencia(t, archivos) {
  // Cada prueba valida el despliegue por sí misma antes de escribir o recrear.
  // Un fallo de una prueba anterior no detiene automáticamente las siguientes en node:test.
  const { id: antes, variables, live } = inspeccionarEnsayo(archivos);
  await verificarDestinoHTTPS(antes, 'https://' + variables.SITE_DOMAIN);
  const ejecutar = orden => revisar(live(['exec', '-T', 'app', 'sh', '-c', orden]));
  const archivo = '/app/data/testigo-t007-' + randomBytes(8).toString('hex') + '.txt';
  // Un contenido distinto en cada ejecución demuestra que lo leído se escribió antes de recrear.
  const testigo = randomBytes(8).toString('hex');
  ejecutar(`printf '%s\\n' '${testigo}' > ${archivo}`);
  try {
    // La comprobación de salud de la imagen tarda 30 s en informar, por eso el plazo es mayor.
    revisar(live(['up', '-d', '--no-deps', '--force-recreate', '--wait', 'app'], 180_000));
    const despues = revisar(live(['ps', '-q', 'app']));
    assert.notEqual(despues, antes, 'docker compose debió recrear el contenedor.');
    assert.equal(inspeccionarEnsayo().id, despues, 'Reinspeccionar la configuración y la salud después de recrear.');
    assert.equal(ejecutar(`cat ${archivo}`), testigo);
    // Traefik actualiza su configuración un instante después de sustituir el contenedor.
    let intento = 0;
    let estado;
    do {
      assert.ok(intento < 10, `Tras recrear, /salud por HTTPS no respondió 200: ${estado}.`);
      if (intento++) await new Promise(resolve => setTimeout(resolve, 2000));
      try {
        const respuesta = await fetch(`https://${variables.SITE_DOMAIN}/salud`,
          { redirect: 'error', signal: AbortSignal.timeout(15_000) });
        estado = respuesta.status;
        if (estado === 200) assert.deepEqual(await respuesta.json(), { estado: 'ok' });
      }
      catch (error) { estado = error.name; }
    } while (estado !== 200);
    await verificarDestinoHTTPS(despues, 'https://' + variables.SITE_DOMAIN);
    t.diagnostic(`Contenedor ${antes.slice(0, 12)} recreado como ${despues.slice(0, 12)} · testigo ${testigo} conservado en /app/data del volumen ${volumenEnsayo} · /salud por HTTPS respondió 200 en el intento ${intento}`);
  } finally {
    live(['exec', '-T', 'app', 'rm', '-f', archivo]);
  }
}

test('ensayo: un archivo testigo de /app/data persiste tras recrear el contenedor y este vuelve a responder por HTTPS',
  enEnsayo, async t => verificarPersistencia(t));

test('ensayo: una superposición con volumen incorrecto se rechaza sin recrear ni escribir', enEnsayo, async t => {
  const { id, files } = inspeccionarEnsayo();
  const antes = dockerInspect(['exec', id, 'ls', '-a', '/app/data']);
  const override = join(temp, 'volumen-incorrecto.yaml');
  writeFileSync(override, 'services:\n  app:\n    volumes:\n      - otro:/app/data\nvolumes:\n  otro:\n    name: realstate-sv-3d-ensayo_otro\n');
  await assert.rejects(() => verificarPersistencia(t, [...files, override]), /El volumen resuelto debe coincidir/);
  assert.equal(dockerInspect(['ps', '--no-trunc', '-q', '--filter',
    'label=com.docker.compose.project=' + project, '--filter', 'label=com.docker.compose.service=app']), id);
  assert.equal(dockerInspect(['exec', id, 'ls', '-a', '/app/data']), antes);
  assert.equal(dockerInspect(['volume', 'ls', '-q', '--filter', 'name=realstate-sv-3d-ensayo_otro']), '');
});

test('ensayo: una superposición con usuario root se rechaza sin recrear ni escribir', enEnsayo, async t => {
  const { id, files } = inspeccionarEnsayo();
  const antes = dockerInspect(['exec', id, 'ls', '-a', '/app/data']);
  const override = join(temp, 'usuario-incorrecto.yaml');
  writeFileSync(override, 'services:\n  app:\n    user: root\n');
  await assert.rejects(() => verificarPersistencia(t, [...files, override]), /conservar el usuario node/);
  assert.equal(dockerInspect(['ps', '--no-trunc', '-q', '--filter',
    'label=com.docker.compose.project=' + project, '--filter', 'label=com.docker.compose.service=app']), id);
  assert.equal(dockerInspect(['exec', id, 'ls', '-a', '/app/data']), antes);
});

test('ensayo: otro backend que responde salud ok se rechaza como destino', enEnsayo, async () => {
  const otro = process.env.T007_OTRO_ORIGEN;
  assert.ok(otro, 'Indica T007_OTRO_ORIGEN con una demo autorizada para lectura.');
  const { id, variables } = inspeccionarEnsayo();
  assert.notEqual(new URL(otro).hostname, variables.SITE_DOMAIN);
  const salud = await fetch(otro + '/salud', { signal: AbortSignal.timeout(20_000) });
  assert.equal(salud.status, 200);
  assert.deepEqual(await salud.json(), { estado: 'ok' });
  await assert.rejects(() => verificarDestinoHTTPS(id, otro), /no proviene del contenedor de ensayo/);
});

test('ensayo: una redirección al backend correcto se rechaza como destino', enEnsayo, async t => {
  const { id, variables } = inspeccionarEnsayo();
  let solicitudes = 0;
  const redirector = createServer((req, res) => {
    solicitudes++;
    res.writeHead(302, { Location: 'https://' + variables.SITE_DOMAIN + req.url });
    res.end();
  });
  await new Promise(resolve => redirector.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => redirector.close(resolve)));
  await assert.rejects(() => verificarDestinoHTTPS(id, 'http://127.0.0.1:' + redirector.address().port),
    error => error.cause?.message === 'unexpected redirect');
  assert.equal(solicitudes, 1);
});

test('ensayo: un volumen compartido, una red PostgreSQL abierta o un contenedor ajeno se rechazan antes de mutar', enEnsayo, async t => {
  const { id, files, variables, redPrivada } = inspeccionarEnsayo();
  const antes = dockerInspect(['exec', id, 'ls', '-a', '/app/data']);
  const override = join(temp, 'montaje-compartido.yaml');
  writeFileSync(override, 'volumes:\n  casa_data:\n    driver_opts:\n      type: none\n      o: bind\n      device: /tmp/t007-datos-ajenos\n');
  await assert.rejects(() => verificarPersistencia(t, [...files, override]), /sin enlaces a datos compartidos/);
  if (redPrivada) {
    const redAbierta = join(temp, 'postgres-red-abierta.yaml');
    writeFileSync(redAbierta, 'networks:\n  privada:\n    internal: false\n');
    await assert.rejects(() => verificarPersistencia(t, [...files, redAbierta]), /red privada de PostgreSQL debe conservar su configuración interna/);
    const ajeno = dockerInspect(['run', '--detach', '--rm', '--pull=never', '--network', redPrivada, '--label', 'traefik.enable=false',
      '--entrypoint', 'node', variables.APP_IMAGE, '-e', 'setInterval(() => {}, 1000)']);
    try {
      await assert.rejects(() => verificarPersistencia(t), /solo admite los contenedores activos app y postgres/);
    } finally {
      dockerInspect(['rm', '-f', ajeno]);
    }
    t.diagnostic('Se rechazaron internal: false y un tercer contenedor unido a la red privada.');
  }
  assert.equal(dockerInspect(['ps', '--no-trunc', '-q', '--filter',
    'label=com.docker.compose.project=' + project, '--filter', 'label=com.docker.compose.service=app']), id);
  assert.equal(dockerInspect(['exec', id, 'ls', '-a', '/app/data']), antes);
});
