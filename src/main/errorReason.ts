const SFTP_REASONS: Record<number, string> = {
  2: 'No such file or folder',
  3: 'You do not have permission',
  4: 'The server refused the request',
  6: 'The connection was lost',
  7: 'The connection was lost',
  8: 'The server does not support this'
}

const LOCAL_REASONS: Record<string, string> = {
  EACCES: 'You do not have permission',
  EPERM: 'You do not have permission',
  ENOENT: 'No such file or folder',
  EEXIST: 'A file with that name already exists',
  EBUSY: 'The file is in use by another program',
  ENOSPC: 'The disk is full'
}

export function sftpReason(error: Error, mayExist = false): string {
  const code = (error as { code?: unknown }).code
  if (typeof code !== 'number' || !SFTP_REASONS[code]) return error.message
  const reason = code === 4 && mayExist ? 'The server refused it. A file with that name may already exist' : SFTP_REASONS[code]
  return `${reason} (${error.message})`
}

export function localReason(error: unknown): string {
  const { code, message } = error as NodeJS.ErrnoException
  const reason = code ? LOCAL_REASONS[code] : undefined
  return reason ? `${reason} (${message})` : message
}
