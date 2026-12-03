import { SshError } from '../ssh/errors'
import { buildPosixShCommand } from '../ssh/shellEscape'

const MODE_PATTERN = /^[0-7]{3,4}$/
const NAME_PATTERN = /^([a-z_][a-z0-9_.-]*|\d+)$/i

export function buildChmodCommand(targetPath: string, mode: string, recursive: boolean): string {
  if (!MODE_PATTERN.test(mode)) {
    throw new SshError('VALIDATION', `Invalid permission mode "${mode}" - expected an octal string like "755"`)
  }
  return buildPosixShCommand(`chmod ${recursive ? '-R ' : ''}${mode} -- "$target"`, { target: targetPath })
}

export function buildChownCommand(targetPath: string, owner: string, group: string, recursive: boolean): string {
  if ((owner && !NAME_PATTERN.test(owner)) || (group && !NAME_PATTERN.test(group))) {
    throw new SshError('VALIDATION', 'Invalid owner or group name')
  }
  if (!owner && !group) {
    throw new SshError('VALIDATION', 'Enter an owner, a group, or both')
  }
  const spec = group ? `${owner}:${group}` : owner
  return buildPosixShCommand(`chown ${recursive ? '-R ' : ''}${spec} -- "$target"`, { target: targetPath })
}
