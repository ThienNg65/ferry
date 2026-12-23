import { IpcError } from '../api'

export function isRpcTimeout(error: unknown): boolean {
  return !(error instanceof IpcError) && error instanceof Error && /RPC timed out/.test(error.message)
}

export function longOperationError(error: unknown): string {
  if (isRpcTimeout(error)) return 'Still running. Check Activity before trying again.'
  return error instanceof Error ? error.message : String(error)
}
