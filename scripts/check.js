'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..', 'src');
const files = [];

function collect(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) collect(target);
    else if (entry.isFile() && target.endsWith('.js')) files.push(target);
  }
}

collect(root);
files.sort();

for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout || ('Falha de sintaxe: ' + file + '\n'));
    process.exit(result.status || 1);
  }
}

process.stdout.write('Sintaxe validada em ' + files.length + ' arquivos JavaScript.\n');
