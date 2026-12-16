import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// T-007 valida la variante Traefik con el CLI de Docker Compose, que no necesita el
// demonio. La construcción de la imagen, HTTPS, la salud y la persistencia tras recrear
// el contenedor se comprueban aparte en el entorno de ensayo autorizado.
const root = fileURLToPath(new URL('../', import.meta.url));
const composeFile = join(root, 'compose.traefik.yaml');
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
function compose(args, variables) {
  if (!temp) {
    temp = mkdtempSync(join(tmpdir(), 't007-compose-'));
    writeFileSync(join(temp, 'vacia.env'), '');
  }
  // Un archivo de entorno vacío evita leer el .env local; se descartan las variables
  // heredadas del shell para que cada caso reciba solo las suyas.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(SITE_DOMAIN|APP_IMAGE|COMPOSE_)/.test(key)));
  return spawnSync(docker, ['compose', '-f', composeFile, '--env-file', join(temp, 'vacia.env'), ...args],
    { cwd: root, env: { ...env, ...variables }, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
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
  assert.deepEqual(app.environment, { SITE_ORIGIN: 'https://' + domain, TRUST_CADDY: '1' });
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
