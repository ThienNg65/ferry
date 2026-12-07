import { readFileSync } from 'fs'
import * as path from 'path'
import { describe, expect, it } from 'vitest'
import {
  resolveWindowsPowerShellPath,
  resolveWindowsRegPath,
  resolveWindowsSystemBinary
} from './windowsSystemBinary'

const UNQUALIFIED_NSIS_EXEC_RE =
  /nsExec::Exec\s+["'](?:\$\\"|["'])*(?:powershell|cmd)(?:\.exe)?\b/i

describe('windowsSystemBinary', () => {
  it('resolves absolute System32 paths using SystemRoot', () => {
    const env = { SystemRoot: 'D:\\Windows\\' } as NodeJS.ProcessEnv
    expect(resolveWindowsPowerShellPath(env)).toBe('D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(resolveWindowsRegPath(env)).toBe('D:\\Windows\\System32\\reg.exe')
    expect(resolveWindowsSystemBinary('cmd.exe', env)).toBe('D:\\Windows\\System32\\cmd.exe')
  })

  it('falls back to C:\\Windows when SystemRoot is unset', () => {
    const env = {} as NodeJS.ProcessEnv
    expect(resolveWindowsPowerShellPath(env)).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(resolveWindowsRegPath(env)).toBe('C:\\Windows\\System32\\reg.exe')
  })

  it('forbids unqualified powershell.exe, cmd.exe, and reg invocations in host and NSIS installer', () => {
    const repoRoot = path.resolve(__dirname, '../../..')
    const dpapi = readFileSync(path.join(repoRoot, 'src/main/host/dpapiKey.ts'), 'utf8')
    const winWindow = readFileSync(path.join(repoRoot, 'src/main/host/windowsWindow.ts'), 'utf8')
    const importer = readFileSync(path.join(repoRoot, 'src/main/sites/SessionImporter.ts'), 'utf8')
    const nsi = readFileSync(path.join(repoRoot, 'build/neutralino-installer.nsi'), 'utf8')

    expect(dpapi).not.toMatch(/execFileSync\(\s*['"]powershell\.exe['"]/)
    expect(winWindow).not.toMatch(/execFileAsync\(\s*['"]powershell\.exe['"]/)
    expect(importer).not.toMatch(/execFileAsync\(\s*['"]reg['"]/)
    expect(nsi).not.toMatch(UNQUALIFIED_NSIS_EXEC_RE)
    expect(nsi).toContain('Sysnative\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(nsi).toContain('$SYSDIR\\WindowsPowerShell\\v1.0\\powershell.exe')

    expect(UNQUALIFIED_NSIS_EXEC_RE.test('nsExec::Exec \'"powershell.exe" -NoProfile\'')).toBe(true)
    expect(UNQUALIFIED_NSIS_EXEC_RE.test('nsExec::Exec "cmd.exe /c dir"')).toBe(true)
    expect(UNQUALIFIED_NSIS_EXEC_RE.test('nsExec::Exec "$\\"$R9$\\" -NoProfile"')).toBe(false)
  })
})
