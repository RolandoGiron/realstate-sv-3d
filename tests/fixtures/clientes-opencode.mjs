import processTools from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// Solo se precarga en el checkout temporal. Git y node --test se ejecutan de verdad.
const original = processTools.spawnSync;
const success = stdout => ({ status:0, stdout });
const model = 'opencode-go/deepseek-v4.1-flash';
const tracker = 'docs/tracker-plataforma-inmobiliaria.md';
const testFile = 'tests/T-007.test.mjs';

function implement(args) {
  assert.equal(args[0],'run');
  assert.equal(args[args.indexOf('--model') + 1],model);
  assert.match(args.at(-1),/EJECUTAR T-007/);
  const rows = readFileSync(tracker,'utf8').split(/\r?\n/);
  const index = rows.findIndex(line => line.startsWith('| T-007 ·'));
  const cells = rows[index].split('|');
  cells[6] = ' 🟣 En revisión ';
  cells[8] = ' Base ' + process.env.BASE_ESPERADA + ' · Ejecución sintética ';
  rows[index] = cells.join('|');
  writeFileSync(tracker,rows.join('\n'));
  writeFileSync(testFile, process.env.CORREGIR ? 'import "node:test";\n' : 'throw Error("Fallo de prueba");\n');
  processTools.execFileSync('git',['add','--',testFile,tracker]);
  processTools.execFileSync('git',['commit','-m','T-007: cambio sintético']);
}

processTools.spawnSync = function (program,args,options) {
  if (program === 'simular-go') {
    if (args[0] === 'models') return success(model);
    implement(args);
    return success('');
  }
  if (program === 'simular-codex') {
    assert.equal(args[args.indexOf('--sandbox') + 1],'read-only');
    assert.ok(options.input.includes(process.env.BASE_ESPERADA + '..'));
    assert.match(options.input, /tests \d+, pass \d+, fail \d+, cancelled \d+, skipped \d+, todo \d+/);
    const output = args[args.indexOf('--output-last-message') + 1];
    writeFileSync(output,JSON.stringify({dictamen:'APROBADA',resumen:'Dictamen simulado. '.repeat(30) + 'Última comprobación'}));
    return success('');
  }
  assert.ok(program === 'git' || program === process.execPath);
  return original(program,args,options);
};
syncBuiltinESMExports();
