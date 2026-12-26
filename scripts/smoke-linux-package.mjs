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
    const tempTmpDir = path.join(tempHome, 'tmp');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(tempTmpDir, { recursive: true });
    const key = Buffer.alloc(32, 7).toString('base64');
    const env = {
      ...process.env,
      HOME: tempHome,
      TMPDIR: tempTmpDir,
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
    let licenseVerified = false;
    let directEndpoint = null;
    let stageDropStarted = false;
    let rpcSeq = 0;
    const pendingRpcs = new Map();

    const invokeRpc = (channel, args, idOverride) =>
      new Promise((resolveRpc, rejectRpc) => {
        const id = idOverride || `smoke-rpc-${++rpcSeq}`;
        pendingRpcs.set(id, { resolve: resolveRpc, reject: rejectRpc });
        child.stdin.write(`${JSON.stringify({ id, channel, args })}\n`);
      });

    const cleanup = () => {
      clearTimeout(directEndpointTimer);
      for (const waiter of pendingRpcs.values()) {
        waiter.reject(new Error('Sidecar smoke check ended'));
      }
      pendingRpcs.clear();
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

    const maybeRunStageDropRoundTrip = () => {
      if (settled || stageDropStarted || !licenseVerified || !directEndpoint) {
        return;
      }
      stageDropStarted = true;
      (async () => {
        const payload = 'ferry-linux-smoke-stage-drop';
        const beginReply = await invokeRpc('fs:local:stage-drop-begin', [{ dirs: [] }]);
        const stageId = beginReply?.result?.data?.stageId;
        if (!beginReply?.result?.ok || typeof stageId !== 'string' || !stageId) {
          throw new Error(`Unexpected stage-drop-begin response: ${JSON.stringify(beginReply)}`);
        }

        const uploadUrl = `http://127.0.0.1:${directEndpoint.port}/stage-drop?stageId=${encodeURIComponent(stageId)}&relativePath=linux-smoke.txt`;
        const response = await fetch(uploadUrl, {
          method: 'POST',
          headers: {
            Origin: 'ferry://app',
            'X-Ferry-Token': directEndpoint.token,
          },
          body: payload,
        });
        if (response.status !== 200) {
          throw new Error(`Expected HTTP 200 from /stage-drop, got ${response.status}`);
        }
        const allowOrigin = response.headers.get('access-control-allow-origin');
        if (allowOrigin !== 'ferry://app') {
          throw new Error(`Unexpected Access-Control-Allow-Origin header: ${allowOrigin}`);
        }

        const finishReply = await invokeRpc('fs:local:stage-drop-finish', [{ stageId }]);
        const entries = finishReply?.result?.data;
        if (!finishReply?.result?.ok || !Array.isArray(entries) || entries.length !== 1) {
          throw new Error(`Unexpected stage-drop-finish response: ${JSON.stringify(finishReply)}`);
        }
        const stagedPath = entries[0].path;
        const stageRoot = path.dirname(stagedPath);
        const actualContent = fs.readFileSync(stagedPath, 'utf8');
        if (actualContent !== payload) {
          throw new Error(`Staged file content mismatch: expected "${payload}", got "${actualContent}"`);
        }
        const markerPath = path.join(stageRoot, '.ferry-stage-owner');
        const markerContent = fs.readFileSync(markerPath, 'utf8');
        if (markerContent !== 'ferry-stage-drop:v1\n') {
          throw new Error(`Unexpected .ferry-stage-owner marker content: ${JSON.stringify(markerContent)}`);
        }

        const cleanupReply = await invokeRpc('fs:local:cleanup-staged-drop', [{ paths: [stagedPath] }]);
        if (!cleanupReply?.result?.ok) {
          throw new Error(`Unexpected cleanup-staged-drop response: ${JSON.stringify(cleanupReply)}`);
        }
        if (fs.existsSync(stageRoot)) {
          throw new Error(`Staged root still exists after cleanup: ${stageRoot}`);
        }

        succeed();
      })().catch((error) => {
        fail(error instanceof Error ? error.message : String(error));
      });
    };

    const timer = setTimeout(() => {
      fail('Timed out waiting for Linux sidecar handshake response');
    }, 15000);

    const directEndpointTimer = setTimeout(() => {
      fail('Timed out waiting for sidecar:directEndpoint within 5000ms of init');
    }, 5000);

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
          if (parsed.event === 'sidecar:directEndpoint') {
            const port = parsed.payload?.port;
            const token = parsed.payload?.token;
            if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof token !== 'string' || !token) {
              fail(`Invalid sidecar:directEndpoint payload: ${line}`);
              return;
            }
            clearTimeout(directEndpointTimer);
            directEndpoint = { port, token };
            maybeRunStageDropRoundTrip();
            continue;
          }
          if (parsed.id && pendingRpcs.has(parsed.id)) {
            const waiter = pendingRpcs.get(parsed.id);
            pendingRpcs.delete(parsed.id);
            waiter.resolve(parsed);
            continue;
          }
        } catch (error) {
          fail(`Invalid JSON line from sidecar: ${error instanceof Error ? error.message : String(error)}`);
          return;
        }
      }
    });

    child.stdin.write(`${JSON.stringify({ type: 'init', key, dataDir })}\n`);
    invokeRpc('license:getStatus', [], 'smoke-license-check')
      .then((parsed) => {
        if (settled) return;
        const data = parsed.result?.data;
        if (!parsed.result?.ok || data?.tier !== 'free' || data?.isPro !== false || data?.storeBuild) {
          fail(`Unexpected license status in Linux sidecar response: ${JSON.stringify(parsed)}`);
          return;
        }
        licenseVerified = true;
        maybeRunStageDropRoundTrip();
      })
      .catch((error) => {
        if (!settled) {
          fail(error instanceof Error ? error.message : String(error));
        }
      });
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
