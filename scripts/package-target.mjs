import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const supportedTargets = new Set([
  'win32-x64',
  'win32-arm64',
  'darwin-x64',
  'darwin-arm64',
]);

function readTarget(argv) {
  const equalsArg = argv.find((arg) => arg.startsWith('--target='));
  if (equalsArg) return equalsArg.slice('--target='.length);
  const index = argv.indexOf('--target');
  if (index >= 0) return argv[index + 1];
  const inferred = `${process.platform}-${process.arch}`;
  return supportedTargets.has(inferred) ? inferred : undefined;
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function run(command, args, capture = false) {
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    encoding: capture ? 'utf8' : undefined,
    stdio: capture ? 'pipe' : 'inherit',
  });
  if (result.error) fail(result.error.message);
  if (result.status !== 0) {
    fail(capture
      ? (result.stderr || result.stdout || `${command} failed`).trim()
      : `${command} exited with code ${result.status ?? 'unknown'}`);
  }
  return capture ? result.stdout : '';
}

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = readTarget(process.argv.slice(2));
if (!target || !supportedTargets.has(target)) {
  fail(`Pass --target followed by one of: ${[...supportedTargets].join(', ')}`);
}

const packageJson = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'));
const npmCli = process.env.npm_execpath
  || join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
const vsceCli = join(projectRoot, 'node_modules', '@vscode', 'vsce', 'vsce');
const artifacts = join(projectRoot, 'artifacts');
const output = join(artifacts, `fancy-editor-sounds-${packageJson.version}-${target}.vsix`);
mkdirSync(artifacts, { recursive: true });

run(process.execPath, [join(projectRoot, 'scripts', 'build-native.mjs'), '--target', target]);
run(process.execPath, [npmCli, 'run', 'check:types']);
run(process.execPath, [npmCli, 'run', 'build']);
run(process.execPath, [
  vsceCli,
  'package',
  '--target', target,
  '--out', output,
]);

if (!existsSync(output)) fail(`VSIX was not created: ${output}`);
const listing = process.platform === 'win32'
  ? run('tar.exe', ['-tf', output], true)
  : run('unzip', ['-Z1', output], true);
const entries = listing.split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean);
const windows = target.startsWith('win32-');
const expected = `extension/media/native/${target}/${windows ? 'fancy-audio-host.exe' : 'fancy-audio-host'}`;
const helpers = entries.filter((entry) =>
  /^extension\/media\/native\/.+\/fancy-audio-host(?:\.exe)?$/.test(entry));

if (!entries.includes(expected)) fail(`VSIX is missing ${expected}`);
if (helpers.length !== 1 || helpers[0] !== expected) {
  fail(`VSIX contains mismatched native helpers: ${helpers.join(', ') || 'none'}`);
}
if (entries.some((entry) => entry.endsWith('windowsAudioHost.ps1'))) {
  fail('VSIX still contains the obsolete PowerShell audio host');
}
const forbiddenDevelopmentTrees = [
  'extension/.worktrees/',
  'extension/worktrees/',
  'extension/node_modules/',
  'extension/native/',
  'extension/scripts/',
  'extension/.github/',
];
const leakedTree = entries.find((entry) =>
  forbiddenDevelopmentTrees.some((prefix) => entry.startsWith(prefix)));
if (leakedTree) fail(`VSIX contains a development-only path: ${leakedTree}`);

process.stdout.write(`Packaged and inspected ${output}\n`);
