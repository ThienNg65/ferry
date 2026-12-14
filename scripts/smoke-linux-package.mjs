import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function parseArgs(argv) {
  const options = {
    payloadDir: '/usr/lib/ferry',
    desktopFile: '',
    metainfoFile: '',
    expectPackaged: null,
    requireReleaseKeys: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--payload-dir' && argv[i + 1]) {
      options.payloadDir = path.resolve(argv[++i]);
    } else if (arg === '--desktop-file' && argv[i + 1]) {
      options.desktopFile = path.resolve(argv[++i]);
    } else if (arg === '--metainfo-file' && argv[i + 1]) {
      options.metainfoFile = path.resolve(argv[++i]);
    } else if (arg === '--expect-packaged') {
      options.expectPackaged = true;
    } else if (arg === '--expect-portable') {
      options.expectPackaged = false;
    } else if (arg === '--require-release-keys') {
      options.requireReleaseKeys = true;
    }
  }

  return options;
}

function assertExecutable(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing required file: ${filePath}`);
  }
  fs.accessSync(filePath, fs.constants.X_OK);
}

function assertNoWin32Koffi(dir) {
  const offenders = [];
  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      const lower = entry.name.toLowerCase();
      if (lower.includes('koffi') || lower.endsWith('.dll') || lower.endsWith('.exe')) {
        offenders.push(fullPath);
      }
      if (entry.isDirectory()) {
        walk(fullPath);
      }
    }
  }
  walk(dir);
  if (offenders.length > 0) {
    throw new Error(`Win32/koffi artifacts found in Linux bundle: ${offenders.join(', ')}`);
  }
}

function commandExists(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function normalizePemBody(pem) {
  return String(pem || '')
    .replace(/\\r|\\n|\r|\n|\s+/g, '')
    .replace(/-----BEGIN[^-]+-----/g, '')
    .replace(/-----END[^-]+-----/g, '');
}

function assertEmbeddedPublicKey(sidecarPath, envName, fallbackRequireHeader) {
  const content = fs.readFileSync(sidecarPath, 'utf8');
  const expectedPem = process.env[envName] || '';
  const expectedBody = normalizePemBody(expectedPem);
  if (expectedBody) {
    const blocks = content.match(/-----BEGIN PUBLIC KEY-----[^"'`]{1,2048}-----END PUBLIC KEY-----/g) ?? [];
    if (!blocks.some((block) => normalizePemBody(block) === expectedBody)) {
      throw new Error(`Embedded ${envName} in ${sidecarPath} does not match expected public key`);
    }
    return;
  }
  if (fallbackRequireHeader && !content.includes('BEGIN PUBLIC KEY')) {
    throw new Error(`Missing embedded public key in ${sidecarPath}`);
  }
}

function resolveSidecarEntry(payloadDir) {
  const candidates = [
    path.join(payloadDir, 'sidecar', 'index.cjs'),
    path.join(payloadDir, 'sidecar', 'sidecar.cjs'),
    path.join(payloadDir, 'sidecar', 'sidecar.mjs'),
    path.join(payloadDir, 'sidecar', 'sidecar.js'),
    path.join(payloadDir, 'sidecar', 'index.mjs'),
    path.join(payloadDir, 'sidecar', 'index.js'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new Error(`Missing sidecar entrypoint under ${path.join(payloadDir, 'sidecar')}`);
  }
  return found;
}

function verifySidecarHandshake(nodeBinary, sidecarEntry) {
  return new Promise((resolve, reject) => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ferry-linux-smoke-'));
    const dataDir = path.join(tempHome, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const key = Buffer.alloc(32, 7).toString('base64');
    const env = {
      ...process.env,
      HOME: tempHome,
      XDG_CONFIG_HOME: path.join(tempHome, 'config'),
      XDG_DATA_HOME: dataDir,
      XDG_CACHE_HOME: path.join(tempHome, 'cache'),
      FERRY_PACKAGED: '1',
      FERRY_ALLOW_EPHEMERAL_KEY: '1',
    };
    delete env.FERRY_MAS_BUILD;
    delete env.FERRY_DISTRIBUTION;

    const child = spawn(nodeBinary, [sidecarEntry], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
    });

    let stderr = '';
    let stdoutBuffer = '';
    let settled = false;

    const cleanup = () => {
      try {
        child.stdin.write(`${JSON.stringify({ type: 'shutdown' })}\n`);
        child.stdin.end();
      } catch {
        // ignore if stdin already closed
      }
      if (!child.killed) {
        setTimeout(() => child.kill('SIGKILL'), 2000).unref();
      }
      fs.rmSync(tempHome, { recursive: true, force: true });
    };

    const fail = (message) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(new Error(`${message}${stderr ? `\nstderr:\n${stderr}` : ''}`));
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve();
    };

    const timer = setTimeout(() => {
      fail('Timed out waiting for Linux sidecar handshake response');
    }, 15000);

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (error) => {
      fail(`Failed to spawn sidecar: ${error.message}`);
    });

    child.on('exit', (code) => {
      if (!settled) {
        fail(`Sidecar exited prematurely with code ${code}`);
      }
    });

    child.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk.toString('utf8');
      let nl;
      while ((nl = stdoutBuffer.indexOf('\n')) !== -1) {
        const line = stdoutBuffer.slice(0, nl).trim();
        stdoutBuffer = stdoutBuffer.slice(nl + 1);
        if (!line) continue;
        try {
          const parsed = JSON.parse(line);
          if (parsed.id === 'smoke-license-check') {
            const data = parsed.result?.data;
            if (!parsed.result?.ok || data?.tier !== 'free' || data?.isPro !== false || data?.storeBuild) {
              fail(`Unexpected license status in Linux sidecar response: ${line}`);
              return;
            }
            succeed();
            return;
          }
        } catch (error) {
          fail(`Invalid JSON line from sidecar: ${error instanceof Error ? error.message : String(error)}`);
          return;
        }
      }
    });

    child.stdin.write(`${JSON.stringify({ type: 'init', key, dataDir })}\n`);
    child.stdin.write(`${JSON.stringify({ id: 'smoke-license-check', channel: 'license:getStatus', args: [] })}\n`);
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const binaryPath = path.join(options.payloadDir, 'ferry');
  const nodePath = path.join(options.payloadDir, 'bin', 'node');
  const rendererIndex = path.join(options.payloadDir, 'renderer', 'index.html');
  const packagedMarker = path.join(options.payloadDir, '.packaged');

  assertExecutable(binaryPath);
  assertExecutable(nodePath);
  if (!fs.existsSync(rendererIndex)) {
    throw new Error(`Missing renderer entrypoint: ${rendererIndex}`);
  }

  assertNoWin32Koffi(options.payloadDir);

  if (options.expectPackaged === true && !fs.existsSync(packagedMarker)) {
    throw new Error(`Expected distro package marker at ${packagedMarker}`);
  }
  if (options.expectPackaged === false && fs.existsSync(packagedMarker)) {
    throw new Error(`Unexpected distro package marker in portable bundle at ${packagedMarker}`);
  }

  if (options.desktopFile && commandExists('desktop-file-validate')) {
    execFileSync('desktop-file-validate', [options.desktopFile], { stdio: 'inherit' });
  }
  if (options.metainfoFile && commandExists('appstreamcli')) {
    execFileSync('appstreamcli', ['validate', '--no-net', options.metainfoFile], { stdio: 'inherit' });
  }

  const sidecarEntry = resolveSidecarEntry(options.payloadDir);
  if (options.requireReleaseKeys) {
    assertEmbeddedPublicKey(sidecarEntry, 'FERRY_LICENSE_PUBLIC_KEY', true);
    assertEmbeddedPublicKey(sidecarEntry, 'FERRY_UPDATE_PUBLIC_KEY', true);
  }
  await verifySidecarHandshake(nodePath, sidecarEntry);
  console.log('Linux package smoke check passed');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
