import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const readmePath = path.join(root, 'README.md');
const changelogPath = path.join(root, 'docs', 'CHANGELOG.md');
const start = '<!-- BEGIN COMPLETE CHANGELOG -->';
const end = '<!-- END COMPLETE CHANGELOG -->';

const readme = fs.readFileSync(readmePath, 'utf8');
const source = fs.readFileSync(changelogPath, 'utf8').trimEnd();
const body = source.replace(/^# /, '## ');
const section = start + '\n' + body + '\n' + end;
const hasStart = readme.includes(start);
const hasEnd = readme.includes(end);
if (hasStart !== hasEnd) throw new Error('Incomplete README changelog markers.');
const next = hasStart
  ? readme.slice(0, readme.indexOf(start)) + section + readme.slice(readme.indexOf(end) + end.length)
  : readme.trimEnd() + '\n\n' + section + '\n';

if (process.argv.includes('--check')) {
  if (readme !== next) throw new Error('README changelog is out of sync.');
  console.log('README contains the complete changelog.');
} else {
  fs.writeFileSync(readmePath, next);
  console.log('Synced complete changelog into README.md.');
}
