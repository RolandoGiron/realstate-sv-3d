import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync, cpSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { canContinueReview, parseTracker, preservesOtherCards, selectTask } from '../tools/opencode.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const tracker = 'docs/tracker-plataforma-inmobiliaria.md';
const source = readFileSync(join(root, tracker), 'utf8');
const fixture = () => {
  const tasks = parseTracker(source);
  for (const [id, row] of tasks) {
    row.state = '🟡 Pendiente';
    if (id < 'T-007') row.state = '🟢 Completada';
    if (id >= 'T-049') row.state = '⚪ Planificada';
  }
  return tasks;
};

test('las 66 fichas enlazan al agente asignado y conservan las pruebas específicas', () => {
  const tasks = parseTracker(source);
  assert.equal(tasks.size, 66);
  assert.equal(tasks.get('T-007').agent,'casa-datos');
  assert.equal(tasks.get('T-016').agent,'casa-web');
  assert.equal(tasks.get('T-052').agent,'casa-visor');
  for (const [id, task] of tasks) {
    assert.ok(task.card.startsWith('## ' + id + ' · ' + task.title), id);
    if (id >= 'T-007' && id !== 'T-062') assert.ok(task.card.includes(`tests/${id}.test.mjs`), id);
  }
  assert.throws(() => parseTracker(source.replace('opencode/00-piloto.md#t-001','opencode/00-piloto.md#t-002')));
  assert.throws(() => parseTracker(source.replace('`minimax-m4`','`proveedor-ajeno`')));
});

test('solo se despachan tareas pendientes con requisitos aprobados', () => {
  const tasks = fixture();
  assert.equal(selectTask(tasks).id, 'T-007');
  assert.throws(() => selectTask(tasks, 'T-008'), /requiere T-007/);
  assert.throws(() => selectTask(tasks, 'T-001'), /Completada/);
  assert.throws(() => selectTask(tasks, 'T-049'), /Planificada/);
  tasks.get('T-007').state = '🔴 Bloqueada';
  assert.throws(() => selectTask(tasks), /No quedan/);
  tasks.get('T-007').state = '🟢 Completada';
  assert.equal(selectTask(tasks).id, 'T-008');
  assert.equal(selectTask(tasks, 'T-023').id, 'T-023');
  for (const state of ['🟣 En revisión', '🟠 Correcciones']) {
    tasks.get('T-023').state = state;
    assert.equal(selectTask(tasks).id, 'T-023');
    assert.throws(() => selectTask(tasks, 'T-008'), /Primero resuelve/);
  }
  tasks.get('T-008').state = '🔵 En progreso';
  assert.throws(() => selectTask(tasks), /más de una tarea activa/);
});

test('una revisión reanudada exige registrar la reactivación y conserva la base', () => {
  assert.equal(canContinueReview({state:'🔴 Bloqueada'}, {
    state:'🟣 En revisión', evidence:'Base abc · Reactivación comprobada con la prueba pendiente.'
  }), true);
  assert.equal(canContinueReview({state:'🔴 Bloqueada'}, {
    state:'🟣 En revisión', evidence:'Base abc · Pruebas locales aprobadas.'
  }), false);
  assert.equal(canContinueReview({state:'🟠 Correcciones'}, {
    state:'🟣 En revisión', evidence:'Base abc · Reactivación comprobada.'
  }), false);
  assert.equal(canContinueReview({state:'🟣 En revisión'}, {
    state:'🟣 En revisión', evidence:'Base abc · Revisión reiterada comprobada con el mismo SHA.'
  }), true);
});

test('la ficha activa puede aclararse y las fichas vecinas de su mismo archivo quedan protegidas', () => {
  const guide = readFileSync(join(root, 'docs/opencode/01-cuentas-y-publicacion.md'), 'utf8').trimEnd();
  const ownChange = guide.replace('Genera `casa.sqlite` ficticia', 'Genera `casa.sqlite` controlada y ficticia');
  assert.notEqual(ownChange, guide);
  assert.equal(preservesOtherCards(guide, ownChange, 't-009'), true);
  const neighborChange = guide.replace('El formulario de la ficha captura interesados.',
    'El formulario de la ficha captura otros interesados.');
  assert.notEqual(neighborChange, guide);
  assert.equal(preservesOtherCards(guide, neighborChange, 't-009'), false);
});

test('Git real y clientes simulados: una prueba fallida impide aprobar y la corrección conserva el diff original', t => {
  const dir = mkdtempSync(join(tmpdir(),'casa-opencode-test-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const env = { ...process.env, OPENCODE_BIN:'simular-go', CODEX_BIN:'simular-codex', GIT_CONFIG_NOSYSTEM:'1' };
  for (const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR','GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_PREFIX','GIT_CONFIG_COUNT','NODE_TEST_CONTEXT','CORREGIR']) delete env[key];
  const command = (program, args, expected = 0) => {
    const result = spawnSync(program,args,{cwd:dir, env, encoding:'utf8', windowsHide:true});
    assert.equal(result.status,expected, [result.error,result.stdout,result.stderr].join('\n'));
    return result.stdout.trim();
  };
  const git = (...args) => command('git',args);
  const execute = () => command(process.execPath,['--import','./clientes.mjs','tools/opencode.mjs','ejecutar']);
  const files = ['tools/opencode.mjs','tools/revision.schema.json','docs/opencode','.opencode/agents'];
  for (const file of files) cpSync(join(root,file), join(dir,file), {recursive:true});
  mkdirSync(join(dir,'tests'));
  for (const name of ['opencode','piloto']) writeFileSync(join(dir,`tests/${name}.test.mjs`),'// control aislado\n');
  cpSync(join(root,'tests/fixtures/clientes-opencode.mjs'),join(dir,'clientes.mjs'));
  const rows = fixture();
  const baseline = source.split(/\r?\n/).map(line => {
    if (!line.startsWith('| T-')) return line;
    const task = rows.get(line.slice(2,7));
    const cells = [...task.cells];
    cells[5] = task.state;
    cells[7] = '—';
    return '| ' + cells.join(' | ') + ' |';
  }).join('\n');
  writeFileSync(join(dir,tracker),baseline);
  git('init','-b','mvp-propia');
  git('config','user.name','Prueba de Casa Abierta');
  git('config','user.email','prueba@example.test');
  git('config','commit.gpgsign','false');
  git('config','core.hooksPath',join(dir,'sin-hooks'));
  git('add','--','.');
  git('commit','-m','Base de prueba');
  const original = git('rev-parse','HEAD');
  env.BASE_ESPERADA = original;
  assert.match(execute(), /🟠 Correcciones/);
  env.CORREGIR = '1';
  assert.match(execute(), /🟢 Completada/);
  const tasks = parseTracker(readFileSync(join(dir,tracker),'utf8'));
  const evidence = tasks.get('T-007').evidence;
  assert.equal(evidence.split('Base ' + original).length, 2);
  assert.ok(evidence.endsWith('Última comprobación'));
  assert.equal(selectTask(tasks).id, 'T-008');
  assert.equal(git('rev-list','--count','HEAD'), '5');
  assert.equal(git('status','--porcelain'), '');
});
