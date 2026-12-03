import * as path from 'path'

export function resolveWindowsSystemBinary(
  relativePath: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  const rawRoot = env.SystemRoot?.trim() || env.SYSTEMROOT?.trim() || 'C:\\Windows'
  const normalizedRoot = rawRoot.replace(/[\\/]+$/, '')
  const segments = relativePath.split(/[\\/]+/).filter(Boolean)
  return path.win32.join(normalizedRoot, 'System32', ...segments)
}

export function resolveWindowsPowerShellPath(env: NodeJS.ProcessEnv = process.env): string {
  return resolveWindowsSystemBinary('WindowsPowerShell\\v1.0\\powershell.exe', env)
}

export function resolveWindowsRegPath(env: NodeJS.ProcessEnv = process.env): string {
  return resolveWindowsSystemBinary('reg.exe', env)
}
