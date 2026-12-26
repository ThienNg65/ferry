import type { RecursiveChmodScope } from '../../shared/contract'
import { SshError } from '../ssh/errors'
import { buildPosixShCommand } from '../ssh/shellEscape'

const MODE_PATTERN = /^[0-7]{3,4}$/
const NAME_PATTERN = /^([a-z_][a-z0-9_.-]*|\d+)$/i

function buildScopedCommand(
  binary: 'chmod' | 'chown',
  arg: string,
  targetPath: string,
  recursive: boolean,
  scope: RecursiveChmodScope
): string {
  if (!recursive) {
    return buildPosixShCommand(`${binary} ${arg} -- "$target"`, { target: targetPath })
  }
  if (scope === 'filesOnly') {
    return buildPosixShCommand(`find "$target" -type f -exec ${binary} ${arg} -- {} +`, { target: targetPath })
  }
  if (scope === 'dirsOnly') {
    return buildPosixShCommand(`find "$target" -type d -exec ${binary} ${arg} -- {} +`, { target: targetPath })
  }
  return buildPosixShCommand(`${binary} -R ${arg} -- "$target"`, { target: targetPath })
}

export function buildChmodCommand(
  targetPath: string,
  mode: string,
  recursive: boolean,
  scope: RecursiveChmodScope = 'all'
): string {
  if (!MODE_PATTERN.test(mode)) {
    throw new SshError('VALIDATION', `Invalid permission mode "${mode}" - expected an octal string like "755"`)
  }
  return buildScopedCommand('chmod', mode, targetPath, recursive, scope)
}

export function buildChownCommand(
  targetPath: string,
  owner: string,
  group: string,
  recursive: boolean,
  scope: RecursiveChmodScope = 'all'
): string {
  if ((owner && !NAME_PATTERN.test(owner)) || (group && !NAME_PATTERN.test(group))) {
    throw new SshError('VALIDATION', 'Invalid owner or group name')
  }
  if (!owner && !group) {
    throw new SshError('VALIDATION', 'Enter an owner, a group, or both')
  }
  const spec = group ? `${owner}:${group}` : owner
  return buildScopedCommand('chown', spec, targetPath, recursive, scope)
}
