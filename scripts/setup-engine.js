// Builds engine/.venv, the Python the voices run in. It brings its own Python
// 3.12 (the voice libraries don't support Homebrew's newest one), so nothing
// outside this folder changes. Safe to rerun; does nothing when up to date.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = path.join(__dirname, '..', 'engine');
const VENV = path.join(DIR, '.venv'), TOOLS = path.join(DIR, '.tools'), STAMP = path.join(VENV, 'requirements.done');
const want = fs.readFileSync(path.join(DIR, 'requirements.txt'), 'utf8');

module.exports = function setupEngine() {
  try { if (fs.readFileSync(STAMP, 'utf8') === want) return; } catch { /* first run */ }
  console.log('setup-engine: installing the voices’ Python, about 1 GB');
  const env = { ...process.env, UV_PYTHON_INSTALL_DIR: path.join(TOOLS, 'python') };
  const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit', env });
  const uv = path.join(TOOLS, 'bin', 'uv');
  if (!fs.existsSync(uv)) { run('python3', '-m', 'venv', TOOLS); run(path.join(TOOLS, 'bin', 'pip'), 'install', '-q', '--disable-pip-version-check', 'uv'); }
  run(uv, 'venv', '-q', '--clear', '--managed-python', '-p', '3.12', VENV);
  run(uv, 'pip', 'install', '-q', '-p', path.join(VENV, 'bin', 'python'), '-r', path.join(DIR, 'requirements.txt'));
  fs.writeFileSync(STAMP, want);
};

if (require.main === module) module.exports();
