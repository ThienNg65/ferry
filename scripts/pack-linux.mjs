import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NODE_VERSION = '24.22.3';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const options = {
    arch: process.arch === 'arm64' ? 'arm64' : 'x64',
    outDir: path.join(ROOT_DIR, 'dist', 'linux'),
    skipBuild: false,
    skipNfpm: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--arch' && argv[i + 1]) {
      options.arch = argv[++i];
    } else if (arg === '--out-dir' && argv[i + 1]) {
      options.outDir = path.resolve(argv[++i]);
    } else if (arg === '--skip-build') {
      options.skipBuild = true;
    } else if (arg === '--skip-nfpm') {
      options.skipNfpm = true;
    }
  }

  if (options.arch !== 'x64' && options.arch !== 'arm64') {
    throw new Error(`Unsupported Linux arch: ${options.arch}`);
  }

  return options;
}

function readPackageVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  return pkg.version;
}

function run(command, args, options = {}) {
  const env = { ...process.env, ...(options.env ?? {}) };
  delete env.FERRY_MAS_BUILD;
  execFileSync(command, args, {
    cwd: options.cwd ?? ROOT_DIR,
    stdio: 'inherit',
    env,
  });
}

async function fetchText(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  }
  return response.text();
}

async function fetchBuffer(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

async function ensureNodeBinary(arch) {
  const tarballName = `node-v${NODE_VERSION}-linux-${arch}.tar.xz`;
  const cacheDir = path.join(ROOT_DIR, 'dist', '.cache', `node-v${NODE_VERSION}-linux-${arch}`);
  const cachedNode = path.join(cacheDir, 'bin', 'node');
  if (fs.existsSync(cachedNode)) {
    return cachedNode;
  }

  const baseUrl = `https://nodejs.org/dist/v${NODE_VERSION}`;
  const shasumsText = await fetchText(`${baseUrl}/SHASUMS256.txt`);
  const expectedLine = shasumsText
    .split('\n')
    .find((line) => line.trim().endsWith(` ${tarballName}`));
  if (!expectedLine) {
    throw new Error(`Missing SHA-256 entry for ${tarballName}`);
  }
  const expectedHash = expectedLine.trim().split(/\s+/)[0];

  const tarballBuffer = await fetchBuffer(`${baseUrl}/${tarballName}`);
  const actualHash = sha256Buffer(tarballBuffer);
  if (actualHash !== expectedHash) {
    throw new Error(`SHA-256 mismatch for ${tarballName}: expected ${expectedHash}, got ${actualHash}`);
  }

  fs.mkdirSync(cacheDir, { recursive: true });
  const tempTarball = path.join(os.tmpdir(), `${tarballName}.${process.pid}`);
  fs.writeFileSync(tempTarball, tarballBuffer);
  try {
    run('tar', ['-xJf', tempTarball, '--strip-components=1', '-C', cacheDir, `node-v${NODE_VERSION}-linux-${arch}/bin/node`]);
  } finally {
    fs.rmSync(tempTarball, { force: true });
  }

  fs.chmodSync(cachedNode, 0o755);
  return cachedNode;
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
    throw new Error(`Disallowed Win32/koffi files detected in Linux bundle:\n${offenders.join('\n')}`);
  }
}

function resolveIconPath() {
  const candidates = [
    path.join(ROOT_DIR, 'resources', 'ferry.png'),
    path.join(ROOT_DIR, 'resources', '1024x1024.png'),
    path.join(ROOT_DIR, 'build', 'icon.png'),
    path.join(ROOT_DIR, 'resources', 'icon.png'),
    path.join(ROOT_DIR, 'assets', 'icon.png'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function copyDir(src, dst) {
  fs.cpSync(src, dst, { recursive: true, dereference: false });
}

function stagePayload(payloadDir, rustBinaryPath, nodeBinaryPath) {
  fs.rmSync(payloadDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(payloadDir, 'bin'), { recursive: true });

  fs.copyFileSync(rustBinaryPath, path.join(payloadDir, 'ferry'));
  fs.chmodSync(path.join(payloadDir, 'ferry'), 0o755);

  fs.copyFileSync(nodeBinaryPath, path.join(payloadDir, 'bin', 'node'));
  fs.chmodSync(path.join(payloadDir, 'bin', 'node'), 0o755);

  const rendererOut = path.join(ROOT_DIR, 'out', 'renderer');
  const sidecarOut = path.join(ROOT_DIR, 'out', 'sidecar');
  if (!fs.existsSync(rendererOut)) {
    throw new Error(`Missing built renderer directory at ${rendererOut}`);
  }
  if (!fs.existsSync(sidecarOut)) {
    throw new Error(`Missing built sidecar directory at ${sidecarOut}`);
  }

  copyDir(rendererOut, path.join(payloadDir, 'renderer'));
  copyDir(sidecarOut, path.join(payloadDir, 'sidecar'));

  assertNoWin32Koffi(payloadDir);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const version = readPackageVersion();
  const rustTarget = options.arch === 'arm64' ? 'aarch64-unknown-linux-gnu' : 'x86_64-unknown-linux-gnu';
  const hostArch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const isCross = options.arch !== hostArch;

  if (!options.skipBuild) {
    run('npm', ['run', 'build']);
    const cargoArgs = ['build', '--release', '--manifest-path', path.join(ROOT_DIR, 'linux', 'Cargo.toml')];
    if (isCross) {
      cargoArgs.push('--target', rustTarget);
    }
    run('cargo', cargoArgs);
  }

  const rustBinaryPath = isCross
    ? path.join(ROOT_DIR, 'linux', 'target', rustTarget, 'release', 'ferry')
    : path.join(ROOT_DIR, 'linux', 'target', 'release', 'ferry');
  if (!fs.existsSync(rustBinaryPath)) {
    throw new Error(`Missing compiled Linux shell binary at ${rustBinaryPath}`);
  }

  const nodeBinaryPath = await ensureNodeBinary(options.arch);

  fs.mkdirSync(options.outDir, { recursive: true });
  const stageRoot = path.join(ROOT_DIR, 'dist', `linux-stage-${options.arch}`);
  fs.rmSync(stageRoot, { recursive: true, force: true });

  const portableRoot = path.join(stageRoot, 'portable', `ferry-${version}-linux-${options.arch}`);
  stagePayload(path.join(portableRoot, 'lib', 'ferry'), rustBinaryPath, nodeBinaryPath);
  const ferryLauncher = fs.readFileSync(path.join(ROOT_DIR, 'build', 'linux', 'ferry.sh'), 'utf8').replace(/\r\n/g, '\n');
  fs.writeFileSync(path.join(portableRoot, 'ferry'), ferryLauncher, 'utf8');
  fs.chmodSync(path.join(portableRoot, 'ferry'), 0o755);

  const tarballName = `Ferry-${version}-linux-${options.arch}.tar.gz`;
  const tarballPath = path.join(options.outDir, tarballName);
  run('tar', ['-czf', tarballPath, '-C', path.join(stageRoot, 'portable'), `ferry-${version}-linux-${options.arch}`]);

  const distroStage = path.join(stageRoot, 'distro');
  const usrLibFerry = path.join(distroStage, 'usr', 'lib', 'ferry');
  stagePayload(usrLibFerry, rustBinaryPath, nodeBinaryPath);
  fs.writeFileSync(path.join(usrLibFerry, '.packaged'), 'distro\n', 'utf8');

  fs.mkdirSync(path.join(distroStage, 'usr', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(distroStage, 'usr', 'bin', 'ferry'), ferryLauncher, 'utf8');
  fs.chmodSync(path.join(distroStage, 'usr', 'bin', 'ferry'), 0o755);

  fs.mkdirSync(path.join(distroStage, 'usr', 'share', 'applications'), { recursive: true });
  const desktopEntry = fs
    .readFileSync(path.join(ROOT_DIR, 'build', 'linux', 'com.ferryssh.Ferry.desktop'), 'utf8')
    .replace(/\r\n/g, '\n');
  fs.writeFileSync(
    path.join(distroStage, 'usr', 'share', 'applications', 'com.ferryssh.Ferry.desktop'),
    desktopEntry,
    'utf8',
  );

  fs.mkdirSync(path.join(distroStage, 'usr', 'share', 'metainfo'), { recursive: true });
  const releaseDate = new Date().toISOString().slice(0, 10);
  const metainfoXml = fs
    .readFileSync(path.join(ROOT_DIR, 'build', 'linux', 'com.ferryssh.Ferry.metainfo.xml'), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/<release version="[^"]+" date="[^"]+"/, `<release version="${version}" date="${releaseDate}"`);
  fs.writeFileSync(
    path.join(distroStage, 'usr', 'share', 'metainfo', 'com.ferryssh.Ferry.metainfo.xml'),
    metainfoXml,
    'utf8',
  );

  const iconPath = resolveIconPath();
  const iconDstDir = path.join(distroStage, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps');
  fs.mkdirSync(iconDstDir, { recursive: true });
  if (iconPath) {
    fs.copyFileSync(iconPath, path.join(iconDstDir, 'com.ferryssh.Ferry.png'));
  } else {
    throw new Error('Missing application icon PNG under build/icon.png, resources/icon.png, or assets/icon.png');
  }

  const artifacts = [tarballPath];

  if (!options.skipNfpm) {
    const nfpmArch = options.arch === 'arm64' ? 'arm64' : 'amd64';
    const rpmArch = options.arch === 'arm64' ? 'aarch64' : 'x86_64';
    const debPath = path.join(options.outDir, `ferry_${version}_${nfpmArch}.deb`);
    const rpmPath = path.join(options.outDir, `ferry-${version}-1.${rpmArch}.rpm`);
    const renderedNfpmPath = path.join(stageRoot, 'nfpm.generated.yaml');
    const renderedNfpm = fs
      .readFileSync(path.join(ROOT_DIR, 'build', 'linux', 'nfpm.yaml'), 'utf8')
      .replaceAll('${FERRY_VERSION}', version)
      .replaceAll('${FERRY_ARCH}', nfpmArch)
      .replaceAll('${FERRY_STAGE_DIR}', distroStage);
    fs.writeFileSync(renderedNfpmPath, renderedNfpm, 'utf8');

    run('nfpm', ['pkg', '--config', renderedNfpmPath, '--packager', 'deb', '--target', debPath]);
    run('nfpm', ['pkg', '--config', renderedNfpmPath, '--packager', 'rpm', '--target', rpmPath]);
    artifacts.push(debPath, rpmPath);
  }

  const checksumLines = artifacts.map((filePath) => `${sha256File(filePath)}  ${path.basename(filePath)}`);
  fs.writeFileSync(
    path.join(options.outDir, `SHA256SUMS-linux-${options.arch}.txt`),
    `${checksumLines.join('\n')}\n`,
    'utf8',
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
