import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const targets = {
  'win32-x64': { platform: 'win32', vcvars: 'x64', exe: 'fancy-audio-host.exe' },
  'win32-arm64': { platform: 'win32', vcvars: 'x64_arm64', exe: 'fancy-audio-host.exe' },
  'darwin-x64': { platform: 'darwin', arch: 'x86_64', exe: 'fancy-audio-host' },
  'darwin-arm64': { platform: 'darwin', arch: 'arm64', exe: 'fancy-audio-host' },
};

function readTarget(argv) {
  const equalsArg = argv.find((arg) => arg.startsWith('--target='));
  if (equalsArg) return equalsArg.slice('--target='.length);
  const index = argv.indexOf('--target');
  return index >= 0 ? argv[index + 1] : undefined;
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    stdio: 'inherit',
    ...options,
  });
  if (result.error) fail(result.error.message);
  if (result.status !== 0) fail(`${command} exited with code ${result.status ?? 'unknown'}`);
}

function capture(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    encoding: 'utf8',
    ...options,
  });
  if (result.error) fail(result.error.message);
  if (result.status !== 0) {
    fail((result.stderr || result.stdout || `${command} failed`).trim());
  }
  return result.stdout.trim();
}

function windowsDeveloperEnvironment(vcvars) {
  const programFilesX86 = process.env['ProgramFiles(x86)'];
  if (!programFilesX86) fail('ProgramFiles(x86) is unavailable');
  const vswhere = join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  if (!existsSync(vswhere)) fail(`Visual Studio locator not found: ${vswhere}`);

  const installation = capture(vswhere, [
    '-latest', '-products', '*',
    '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
    '-property', 'installationPath',
  ]);
  if (!installation) fail('A Visual Studio C++ toolchain was not found');

  const vcvarsall = join(installation, 'VC', 'Auxiliary', 'Build', 'vcvarsall.bat');
  if (!existsSync(vcvarsall)) fail(`vcvarsall.bat not found: ${vcvarsall}`);
  const commandInterpreter = process.env.ComSpec || 'cmd.exe';
  const temporaryDirectory = mkdtempSync(join(tmpdir(), 'fancy-audio-build-'));
  const environmentScript = join(temporaryDirectory, 'environment.cmd');
  let output;
  try {
    writeFileSync(
      environmentScript,
      `@call "${vcvarsall}" ${vcvars} >nul\r\n@set\r\n`,
      'utf8',
    );
    output = capture(commandInterpreter, ['/d', '/c', environmentScript]);
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
  const environment = { ...process.env };
  for (const line of output.split(/\r?\n/)) {
    const equals = line.indexOf('=');
    if (equals > 0) environment[line.slice(0, equals)] = line.slice(equals + 1);
  }
  return environment;
}

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDirectory, '..');
const targetName = readTarget(process.argv.slice(2));
const target = targetName && targets[targetName];

if (!target) {
  fail(`Pass --target followed by one of: ${Object.keys(targets).join(', ')}`);
}
if (process.platform !== target.platform) {
  fail(`Target ${targetName} must be built on ${target.platform}, not ${process.platform}`);
}

for (const [name, candidate] of Object.entries(targets)) {
  const generated = join(projectRoot, 'media', 'native', name, candidate.exe);
  if (existsSync(generated)) rmSync(generated);
}

const output = join(projectRoot, 'media', 'native', targetName, target.exe);
mkdirSync(dirname(output), { recursive: true });

const sources = [
  join(projectRoot, 'native', 'audio-host', 'main.c'),
  join(projectRoot, 'native', 'audio-host', 'protocol.c'),
  join(projectRoot, 'native', 'audio-host', 'player.c'),
  join(projectRoot, 'native', 'vendor', 'cjson', 'cJSON.c'),
];

if (target.platform === 'win32') {
  const environment = windowsDeveloperEnvironment(target.vcvars);
  const objectDirectory = mkdtempSync(join(tmpdir(), 'fancy-audio-objects-'));
  try {
    run('cl.exe', [
      '/nologo', '/std:c11', '/O2', '/W4', '/WX',
      '/D_CRT_SECURE_NO_WARNINGS', '/DCJSON_HIDE_SYMBOLS',
      `/Fo:${objectDirectory}\\`,
      ...sources,
      `/Fe:${output}`,
      '/link', '/INCREMENTAL:NO',
    ], { env: environment });
  } finally {
    rmSync(objectDirectory, { recursive: true, force: true });
  }
} else {
  run('cc', [
    '-std=c11', '-O2', '-Wall', '-Wextra', '-Werror', '-Wno-deprecated-declarations',
    '-DCJSON_HIDE_SYMBOLS',
    '-arch', target.arch,
    ...sources,
    '-framework', 'CoreAudio',
    '-framework', 'AudioToolbox',
    '-framework', 'CoreFoundation',
    '-lpthread', '-lm', '-ldl',
    '-o', output,
  ]);
  chmodSync(output, 0o755);
  run('codesign', ['--force', '--sign', '-', output]);
}

process.stdout.write(`Built ${output}\n`);
