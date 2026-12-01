#!/usr/bin/env node
// Project Doctor — deterministic "why won't it start?" diagnosis.
// Node 22+, zero dependencies, no network. Never prints secret values:
// .env checks compare key NAMES only.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createConnection } from 'node:net';

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outDir = outIdx >= 0 ? args[outIdx + 1] : null;
const root = args.find((a) => !a.startsWith('--') && a !== outDir) || '.';

const findings = [];
function add(sev, check, title, detail, fix) {
  findings.push({ severity: sev, check, title, detail, fix: fix || null });
}
function read(p) { try { return readFileSync(p, 'utf8'); } catch { return null; } }
function json(p) { const t = read(p); if (!t) return null; try { return JSON.parse(t); } catch { return null; } }
function sh(cmd, a, cwd) {
  try { return execFileSync(cmd, a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return null; }
}

// ---------- project type ----------
const pkg = json(join(root, 'package.json'));
const pyproject = read(join(root, 'pyproject.toml'));
const requirements = read(join(root, 'requirements.txt'));
const cargo = read(join(root, 'Cargo.toml'));
const goMod = read(join(root, 'go.mod'));
const types = [];
if (pkg) types.push('node');
if (pyproject || requirements) types.push('python');
if (cargo) types.push('rust');
if (goMod) types.push('go');
if (existsSync(join(root, 'docker-compose.yml')) || existsSync(join(root, 'compose.yml')) || existsSync(join(root, 'compose.yaml'))) types.push('docker');
if (types.length === 0) add('warn', 'project-type', 'No recognized project manifest', 'No package.json, pyproject.toml, requirements.txt, Cargo.toml or go.mod found at the project root. Checks below are limited to .env and git.', null);

// ---------- node ----------
function parseVer(v) { const m = String(v).match(/(\d+)\.(\d+)\.(\d+)/); return m ? [+m[1], +m[2], +m[3]] : null; }
function cmpVer(a, b) { for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] - b[i]; } return 0; }
function satisfies(range, ver) {
  // Handles the common engines forms: >=x, >x, <=x, <x, ^x, ~x, exact, x.y.x, || unions, space-AND.
  const v = parseVer(ver); if (!v) return null;
  return range.split('||').some((part) => part.trim().split(/\s+/).every((tok) => {
    if (!tok || tok === '*' || tok.toLowerCase() === 'x') return true;
    const m = tok.match(/^([><]=?|\^|~|=)?\s*v?(\d+)(?:\.(\d+|x|X|\*))?(?:\.(\d+|x|X|\*))?$/);
    if (!m) return true; // unknown token: don't claim a mismatch we can't prove
    const op = m[1] || '=';
    const t = [+m[2], m[3] && !/x|\*/i.test(m[3]) ? +m[3] : 0, m[4] && !/x|\*/i.test(m[4]) ? +m[4] : 0];
    const c = cmpVer(v, t);
    if (op === '>=') return c >= 0;
    if (op === '>') return c > 0;
    if (op === '<=') return c <= 0;
    if (op === '<') return c < 0;
    if (op === '^') return v[0] === t[0] && c >= 0;
    if (op === '~') return v[0] === t[0] && v[1] === t[1] && c >= 0;
    return v[0] === t[0] && (m[3] === undefined || /x|\*/i.test(m[3]) || v[1] === t[1]);
  }));
}
if (pkg) {
  const nodeVer = process.version;
  const want = pkg.engines && pkg.engines.node;
  if (want) {
    const ok = satisfies(String(want), nodeVer);
    if (ok === false) add('blocker', 'node-version', `Node ${nodeVer} does not satisfy engines "${want}"`, `package.json requires Node "${want}" but the current runtime is ${nodeVer}. This is a classic won't-start cause.`, `nvm install ${String(want).replace(/[^0-9.]/g, '') || ''} && nvm use`);
    else if (ok === true) add('pass', 'node-version', `Node ${nodeVer} satisfies engines "${want}"`, '', null);
  } else add('info', 'node-version', 'No engines.node declared', `Running Node ${nodeVer}; package.json does not pin a Node range, so version drift will not be caught early.`, null);

  const locks = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb'].filter((f) => existsSync(join(root, f)));
  if (locks.length === 0) add('warn', 'lockfile', 'No lockfile', 'No package-lock.json, pnpm-lock.yaml, yarn.lock or bun.lockb — installs are not reproducible.', 'npm install   # creates package-lock.json');
  else if (locks.length > 1) add('warn', 'lockfile', `Multiple lockfiles: ${locks.join(', ')}`, 'Mixed package managers cause "works on my machine" installs. Keep one.', `rm ${locks.slice(1).join(' ')}`);
  else add('pass', 'lockfile', `Lockfile present (${locks[0]})`, '', null);

  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const depCount = Object.keys(deps).length;
  const nm = join(root, 'node_modules');
  if (depCount > 0 && !existsSync(nm)) add('blocker', 'dependencies', 'node_modules missing', `${depCount} dependencies declared but node_modules/ does not exist. The project cannot start.`, locks[0] === 'pnpm-lock.yaml' ? 'pnpm install' : locks[0] === 'yarn.lock' ? 'yarn install' : 'npm install');
  else if (depCount > 0) {
    let installed = 0;
    for (const d of Object.keys(deps)) if (existsSync(join(nm, d, 'package.json'))) installed++;
    if (installed < depCount) add('warn', 'dependencies', `${depCount - installed} of ${depCount} declared dependencies not installed`, 'node_modules is incomplete (partial install or stale after a branch switch).', locks[0] === 'pnpm-lock.yaml' ? 'pnpm install' : 'npm install');
    else add('pass', 'dependencies', `All ${depCount} declared dependencies installed`, '', null);
  }

  const scripts = pkg.scripts || {};
  if (scripts.build) {
    const outs = ['dist', 'build', '.next', 'out'].filter((d) => existsSync(join(root, d)));
    if (outs.length === 0) add('info', 'build-artifacts', 'Build output not present', 'A build script exists but no dist/, build/, .next/ or out/ directory was found. Fine for dev servers; required for production starts.', 'npm run build');
    else add('pass', 'build-artifacts', `Build output present (${outs.join(', ')})`, '', null);
  }
  // ports mentioned in scripts
  const ports = new Set();
  for (const s of Object.values(scripts)) {
    for (const m of String(s).matchAll(/(?:PORT=|--port[= ]|-p[= ]|localhost:)(\d{2,5})/g)) ports.add(+m[1]);
  }
  pkg._ports = [...ports];
}

// ---------- python ----------
if (pyproject || requirements) {
  const py = sh('python3', ['--version']) || sh('python', ['--version']);
  if (!py) add('blocker', 'python', 'Python not found on PATH', 'This is a Python project but no python3/python executable was found.', 'Install Python 3 and reopen the terminal');
  else {
    const reqM = pyproject && pyproject.match(/requires-python\s*=\s*"([^"]+)"/);
    if (reqM) {
      const ok = satisfies(reqM[1].replace(/,/g, ' '), py);
      if (ok === false) add('blocker', 'python', `${py} does not satisfy requires-python "${reqM[1]}"`, '', null);
      else add('pass', 'python', `${py} satisfies requires-python "${reqM[1]}"`, '', null);
    } else add('info', 'python', `${py} found; no requires-python pin`, '', null);
  }
  const venv = ['.venv', 'venv', 'env'].find((d) => existsSync(join(root, d)));
  if (!venv) add('warn', 'python-venv', 'No virtualenv found', 'No .venv/, venv/ or env/ directory. Dependencies may be missing or installed globally.', 'python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt');
  else add('pass', 'python-venv', `Virtualenv present (${venv}/)`, '', null);
}

// ---------- .env parity (names only) ----------
function envKeys(text) {
  const keys = new Map();
  for (const line of (text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m) keys.set(m[1], m[2].trim());
  }
  return keys;
}
const envExampleName = ['.env.example', '.env.sample', '.env.template'].find((f) => existsSync(join(root, f)));
const envText = read(join(root, '.env'));
if (envExampleName) {
  const want = envKeys(read(join(root, envExampleName)));
  if (!envText) add('blocker', 'env', `.env missing (${envExampleName} exists)`, `The project ships ${envExampleName} with ${want.size} variables but there is no .env. Most won't-start crashes trace to this.`, `cp ${envExampleName} .env   # then fill in real values`);
  else {
    const have = envKeys(envText);
    const missing = [...want.keys()].filter((k) => !have.has(k));
    const placeholders = [...have.entries()].filter(([, v]) => /^(changeme|xxx+|your[-_]|<.*>|todo|placeholder)/i.test(v.replace(/^["']|["']$/g, ''))).map(([k]) => k);
    if (missing.length) add('blocker', 'env', `.env is missing ${missing.length} variable(s): ${missing.join(', ')}`, `Declared in ${envExampleName} but absent from .env (values never read or printed).`, `Add ${missing.join(', ')} to .env (copy the names from ${envExampleName})`);
    else add('pass', 'env', `.env covers all ${want.size} variables from ${envExampleName}`, '', null);
    if (placeholders.length) add('warn', 'env', `Placeholder values still in .env: ${placeholders.join(', ')}`, 'These variables hold template text, not real values — services using them will fail at runtime.', 'Replace the placeholder values in .env');
  }
} else if (envText) add('info', 'env', '.env present, no .env.example to diff against', 'Key parity cannot be verified without an example file.', null);

// ---------- git ----------
const inGit = existsSync(join(root, '.git')) || sh('git', ['rev-parse', '--is-inside-work-tree'], root) === 'true';
if (inGit) {
  const trackedEnv = sh('git', ['ls-files', '.env'], root);
  if (trackedEnv) add('blocker', 'git', '.env is tracked by git', 'A committed .env can leak secrets to anyone with repo access. Untrack it and rotate any real values it contained.', 'git rm --cached .env && echo ".env" >> .gitignore');
  const dirty = sh('git', ['status', '--porcelain'], root);
  if (dirty) add('info', 'git', `${dirty.split('\n').length} uncommitted change(s)`, 'Uncommitted changes can make "won\'t start" reports hard to reproduce — note them before debugging further.', null);
  else add('pass', 'git', 'Working tree clean', '', null);
}

// ---------- ports ----------
async function portBusy(port) {
  return new Promise((res) => {
    const s = createConnection({ host: '127.0.0.1', port, timeout: 400 });
    s.on('connect', () => { s.destroy(); res(true); });
    s.on('timeout', () => { s.destroy(); res(false); });
    s.on('error', () => res(false));
  });
}
const portsToCheck = pkg && pkg._ports ? pkg._ports : [];
for (const p of portsToCheck) {
  if (await portBusy(p)) add('warn', 'ports', `Port ${p} is already in use`, `A dev script references port ${p} and something is already listening on it. The start will fail with EADDRINUSE.`, `lsof -i :${p}   # find the process, then stop it or pick another port`);
  else add('pass', 'ports', `Port ${p} is free`, '', null);
}

// ---------- verdict ----------
const blockers = findings.filter((f) => f.severity === 'blocker');
const warns = findings.filter((f) => f.severity === 'warn');
const verdict = blockers.length ? 'BLOCKED' : warns.length ? 'DEGRADED' : 'HEALTHY';
const icon = { BLOCKED: '🔴', DEGRADED: '🟡', HEALTHY: '🟢' }[verdict];

const report = {
  tool: 'project-doctor', version: '1.0.0', root, projectTypes: types,
  verdict, counts: { blocker: blockers.length, warn: warns.length, pass: findings.filter((f) => f.severity === 'pass').length, info: findings.filter((f) => f.severity === 'info').length },
  findings,
};
if (outDir) {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'doctor.json'), JSON.stringify(report, null, 2));
}
console.log(`${icon} ${verdict} — ${basename(root === '.' ? process.cwd() : root)} (${types.join(', ') || 'unknown type'})`);
console.log(`${blockers.length} blocker(s), ${warns.length} warning(s), ${report.counts.pass} pass, ${report.counts.info} note(s)\n`);
for (const sev of ['blocker', 'warn', 'pass', 'info']) {
  for (const f of findings.filter((x) => x.severity === sev)) {
    const mark = { blocker: '✗ BLOCKER', warn: '! WARN', pass: '✓ PASS', info: '· NOTE' }[sev];
    console.log(`${mark} [${f.check}] ${f.title}`);
    if (f.detail) console.log(`   ${f.detail}`);
    if (f.fix) console.log(`   Fix: ${f.fix}`);
  }
}
if (blockers.length) console.log(`\nStart with the ${blockers.length} blocker(s) above — each has its fix command. Re-run the doctor after fixing; a project that still won't start after a clean doctor run has a code bug, not an environment bug.`);
process.exit(blockers.length ? 1 : 0);
