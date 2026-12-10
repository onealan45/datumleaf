#!/usr/bin/env node
// Run the bounded CAD regressions without confusing them with full PRD signoff.
// Build once before invoking: npm ci && npm run build
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const options = { suites: [], tests: [], reportDir: 'reports/formcad', list: false, requireComplete: false, requireStable: false };
function usage() {
  console.log(`Usage: node scripts/formcad-ci.mjs [options]
  --suite document|kernel|browser|all  Repeat or comma-separate; default document,kernel
  --test TEST_ID                     Run named tests only; repeatable
  --report-dir PATH                  Default reports/formcad (relative to repo)
  --list                            Validate matrix and list selected tests; no tests run
  --require-stable                   Fail if source inputs change during this run
  --require-complete-prd             Additionally fail on incomplete PRD requirements

Run npm run build first. The runner does not clean or build shared outputs.
Exit: 0 selected regressions passed; 1 regression failed/blocked; 2 bad invocation;
      3 --require-complete-prd not met; 4 --require-stable not met.
Green regressions alone never mean full MCAD-PRD acceptance.`);
}
try {
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === '--help' || flag === '-h') { usage(); process.exit(0); }
    if (flag === '--list') { options.list = true; continue; }
    if (flag === '--require-complete-prd') { options.requireComplete = true; continue; }
    if (flag === '--require-stable') { options.requireStable = true; continue; }
    if (!['--suite', '--test', '--report-dir'].includes(flag)) throw new Error(`Unknown argument: ${flag}`);
    const value = argv[++index];
    if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value`);
    if (flag === '--suite') options.suites.push(...value.split(','));
    if (flag === '--test') options.tests.push(value);
    if (flag === '--report-dir') options.reportDir = value;
  }
} catch (error) {
  console.error(error.message);
  process.exit(2);
}

const matrixPath = path.join(root, 'tests/formcad-acceptance.json');
const matrix = JSON.parse(await readFile(matrixPath, 'utf8'));
const allowedSuites = ['document', 'kernel', 'browser'];
const allowedStatus = ['complete', 'partial', 'blocked'];
const testsById = new Map();
function insideRepo(relativePath) {
  if (typeof relativePath !== 'string' || !relativePath || path.isAbsolute(relativePath)) return false;
  const resolved = path.relative(root, path.resolve(root, relativePath));
  return resolved !== '..' && !resolved.startsWith(`..${path.sep}`) && !path.isAbsolute(resolved);
}
try {
  if (matrix.schema !== 'formcad.acceptance/v1') throw new Error('Unsupported acceptance matrix schema');
  if (!allowedStatus.includes(matrix.deliveryStatus)) throw new Error('Invalid delivery status');
  for (const test of matrix.testRegistry) {
    if (!/^[a-z0-9][a-z0-9-]*$/u.test(test.id) || testsById.has(test.id)) throw new Error(`Invalid or duplicate test ID: ${test.id}`);
    if (!allowedSuites.includes(test.suite)) throw new Error(`Invalid suite: ${test.suite}`);
    if (Object.hasOwn(test, 'argv')) throw new Error(`Use args instead of argv for test arguments: ${test.id}`);
    if (Object.hasOwn(test, 'args') && (!Array.isArray(test.args) || test.args.some(argument => typeof argument !== 'string'))) {
      throw new Error(`Test args must be an array of strings: ${test.id}`);
    }
    if (!insideRepo(test.source) || !insideRepo(test.entry)) throw new Error(`Test path outside repository: ${test.id}`);
    if (!Number.isInteger(test.timeoutSeconds) || test.timeoutSeconds <= 0 || test.timeoutSeconds > 1800) throw new Error(`Invalid timeout: ${test.id}`);
    await access(path.join(root, test.source));
    testsById.set(test.id, test);
  }
  for (const requirement of matrix.requirements) {
    if (!allowedStatus.includes(requirement.implementationStatus)) throw new Error(`Invalid requirement status: ${requirement.id}`);
    for (const source of requirement.sourceEvidence) await access(path.join(root, source));
  }
  for (const item of [...matrix.requirements, ...matrix.scenarios]) {
    for (const id of item.supportingTests) if (!testsById.has(id)) throw new Error(`${item.id} refers to unknown test: ${id}`);
  }
  for (const suite of options.suites) if (![...allowedSuites, 'all'].includes(suite)) throw new Error(`Unknown suite: ${suite}`);
  for (const id of options.tests) if (!testsById.has(id)) throw new Error(`Unknown test: ${id}`);
} catch (error) {
  console.error(`Invalid acceptance configuration: ${error.message}`);
  process.exit(2);
}

const suites = options.suites.length ? options.suites : ['document', 'kernel'];
const selected = matrix.testRegistry.filter(test => options.tests.length
  ? options.tests.includes(test.id)
  : suites.includes('all') || suites.includes(test.suite));
if (options.list) {
  for (const test of selected) console.log(`${test.suite.padEnd(8)} ${test.id} (${test.timeoutSeconds}s)`);
  console.log(`${selected.length} selected; declared PRD delivery status: ${matrix.deliveryStatus}`);
  process.exit(0);
}

const startedAt = new Date().toISOString();
const runId = startedAt.replace(/[:.]/gu, '-') + `-${process.pid}`;
const reportBase = path.resolve(root, options.reportDir);
const reportDir = path.join(reportBase, runId);
await mkdir(reportDir, { recursive: true });

async function sha256(file) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}
async function fingerprint() {
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
      const relative = path.posix.join(directory, entry.name);
      if (entry.isDirectory()) await walk(relative);
      else if (entry.isFile()) files.push(relative);
    }
  }
  await Promise.all(['src', 'scripts', 'tests'].map(walk));
  for (const file of ['package.json', 'package-lock.json', 'tsconfig.json']) {
    try { await access(path.join(root, file)); files.push(file); } catch { /* optional */ }
  }
  files.sort();
  const digest = createHash('sha256');
  for (const file of files) digest.update(file).update('\0').update(await sha256(path.join(root, file))).update('\n');
  return { algorithm: 'sha256-path-and-content-v1', digest: digest.digest('hex'), fileCount: files.length };
}
function git(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024 });
  return result.status === 0 ? result.stdout.trim() : null;
}
async function htmlArtifact() {
  const file = path.join(root, 'dist/Datumleaf.html');
  try {
    return { path: 'dist/Datumleaf.html', sha256: await sha256(file), bytes: (await stat(file)).size };
  } catch { return null; }
}

const initialInputs = await fingerprint();
const report = {
  schema: 'formcad.regression-run/v1', runId, startedAt,
  environment: { node: process.version, platform: process.platform, arch: process.arch, osRelease: os.release(),
    cpuModel: os.cpus()[0]?.model ?? null, logicalCpus: os.cpus().length, totalMemoryBytes: os.totalmem(),
    githubRunId: process.env.GITHUB_RUN_ID ?? null, githubJob: process.env.GITHUB_JOB ?? null },
  revision: { commit: git(['rev-parse', 'HEAD']), trackedChanges: git(['status', '--porcelain', '--untracked-files=no']), initialInputs },
  acceptanceMatrixSha256: await sha256(matrixPath), artifactAtStart: await htmlArtifact(),
  declaredDeliveryStatus: matrix.deliveryStatus,
  warning: 'Only executed assertions are verified. This report does not certify complete MCAD-PRD compliance or target-hardware performance.',
  selectedTests: selected.map(test => test.id), results: [],
};

async function checkpoint(final = false) {
  const body = JSON.stringify(report, null, 2) + '\n';
  await writeFile(path.join(reportDir, 'report.json.tmp'), body);
  await rename(path.join(reportDir, 'report.json.tmp'), path.join(reportDir, 'report.json'));
  if (final) {
    await writeFile(path.join(reportBase, `latest-${[...new Set(selected.map(test => test.suite))].join('-')}.json`), body);
  }
}

async function run(test) {
  const logFile = path.join(reportDir, `${test.id}.log`);
  const result = { id: test.id, suite: test.suite, command: [process.execPath, test.entry, ...(test.args ?? [])],
    startedAt: new Date().toISOString(), sourceSha256: await sha256(path.join(root, test.source)),
    log: path.relative(root, logFile).split(path.sep).join('/') };
  try { result.entrySha256 = await sha256(path.join(root, test.entry)); }
  catch (error) {
    result.status = 'blocked'; result.reason = `Entry unavailable. Run npm run build first: ${test.entry}`;
    result.durationMs = 0; result.finishedAt = new Date().toISOString();
    await writeFile(logFile, `${result.reason}\n${error.message}\n`);
    return result;
  }
  const log = createWriteStream(logFile);
  log.write(`Test: ${test.id}\nEntry SHA256: ${result.entrySha256}\nStarted: ${result.startedAt}\n\n`);
  const clock = performance.now();
  let tail = '';
  let timedOut = false;
  let spawnError = null;
  const child = spawn(process.execPath, [test.entry, ...(test.args ?? [])], {
    cwd: root, env: { ...process.env, FORCE_COLOR: '0' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32',
  });
  for (const stream of [child.stdout, child.stderr]) stream?.on('data', chunk => {
    log.write(chunk);
    tail = (tail + chunk.toString('utf8')).slice(-16_384);
  });
  let forceTimer;
  function terminate(force = false) {
    if (!child.pid) return;
    try {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } else process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM');
    } catch { /* Process may have exited between timeout and termination. */ }
  }
  const timeout = setTimeout(() => {
    timedOut = true;
    log.write(`\nTIMEOUT after ${test.timeoutSeconds} seconds\n`);
    terminate();
    forceTimer = setTimeout(() => terminate(true), 1500);
  }, test.timeoutSeconds * 1000);
  const exit = await new Promise(resolve => {
    child.on('error', error => { spawnError = error.message; });
    child.on('close', (code, signal) => resolve({ code, signal }));
  });
  clearTimeout(timeout);
  if (forceTimer) clearTimeout(forceTimer);
  await new Promise(resolve => log.end(resolve));
  Object.assign(result, { finishedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - clock),
    exitCode: exit.code, signal: exit.signal, status: timedOut ? 'timed-out' : spawnError ? 'blocked' : exit.code === 0 ? 'passed' : 'failed' });
  if (spawnError) result.reason = spawnError;
  if (result.status !== 'passed') result.outputTail = tail;
  return result;
}

console.log(`Datumleaf: ${selected.length} regressions; run ${runId}`);
console.log(`Declared PRD implementation: ${matrix.deliveryStatus}; logs: ${path.relative(root, reportDir)}`);
await checkpoint();
for (const [index, test] of selected.entries()) {
  console.log(`[${index + 1}/${selected.length}] ${test.id}`);
  const result = await run(test);
  report.results.push(result);
  console.log(`  ${result.status} (${(result.durationMs / 1000).toFixed(2)}s)`);
  if (result.status !== 'passed') console.error(result.reason ?? result.outputTail?.slice(-3000) ?? 'No failure output');
  await checkpoint();
}
report.finishedAt = new Date().toISOString();
report.revision.finalInputs = await fingerprint();
report.revision.inputsStable = report.revision.initialInputs.digest === report.revision.finalInputs.digest;
report.artifactAtEnd = await htmlArtifact();
report.summary = Object.fromEntries(['passed', 'failed', 'blocked', 'timed-out'].map(status => [status, report.results.filter(item => item.status === status).length]));
report.regressionStatus = report.results.every(result => result.status === 'passed') ? 'passed' : 'failed';
report.unmetRequirements = matrix.requirements.filter(item => item.implementationStatus !== 'complete').map(item => item.id);
report.unmetScenarios = matrix.scenarios.filter(item => item.coverageStatus !== 'complete').map(item => item.id);
report.fullPrdAccepted = matrix.deliveryStatus === 'complete'
  && report.unmetRequirements.length === 0 && report.unmetScenarios.length === 0
  && report.regressionStatus === 'passed' && report.revision.inputsStable
  && selected.length === matrix.testRegistry.length
  && (matrix.externalGates ?? []).every(gate => gate.status === 'verified');
await checkpoint(true);
console.log(JSON.stringify({ regressionStatus: report.regressionStatus, ...report.summary,
  inputsStable: report.revision.inputsStable, fullPrdAccepted: report.fullPrdAccepted,
  report: path.relative(root, path.join(reportDir, 'report.json')) }, null, 2));
process.exitCode = report.regressionStatus !== 'passed' ? 1
  : options.requireStable && !report.revision.inputsStable ? 4
    : options.requireComplete && !report.fullPrdAccepted ? 3 : 0;
