import { randomUUID } from 'crypto'
import { handle, onSend } from './envelope'
import { failValidation, requireNonEmptyString, requireObject } from './validation'
import {
  INVOKE_CHANNELS,
  SEND_CHANNELS,
  type TailAckEvent,
  type TailStartRequest,
  type TailStartResult
} from '../../shared/contract'
import { FREE_MAX_ACTIVE_TAILS } from '../../shared/license'
import { TailManager } from '../tail/TailManager'
import { SshError } from '../ssh/errors'
import { LicenseService } from '../license/LicenseService'

/** Registers handlers for starting/stopping a remote `tail -F` stream. */
export function registerTailHandlers(): void {
  handle<TailStartResult>(INVOKE_CHANNELS.tailStart, (req) => {
    const request = requireObject(req, INVOKE_CHANNELS.tailStart) as unknown as TailStartRequest
    const sessionId = requireNonEmptyString(request.sessionId, 'sessionId', INVOKE_CHANNELS.tailStart)
    const remotePath = requireNonEmptyString(request.remotePath, 'remotePath', INVOKE_CHANNELS.tailStart)
    if (request.historyLines !== undefined && (typeof request.historyLines !== 'number' || !Number.isFinite(request.historyLines))) {
      failValidation(INVOKE_CHANNELS.tailStart, `${INVOKE_CHANNELS.tailStart} requires "historyLines" to be a finite number`)
    }
    const tailManager = TailManager.getInstance()
    const active = tailManager.activeCount()
    if (!LicenseService.getInstance().isPro() && active >= FREE_MAX_ACTIVE_TAILS) {
      throw new SshError(
        'PRO_REQUIRED',
        `${active} of ${FREE_MAX_ACTIVE_TAILS} free live logs are running. Stop one or unlock Ferry Pro.`,
        false,
        undefined,
        'log_tail'
      )
    }
    const tailId = randomUUID()
    tailManager.start(tailId, sessionId, remotePath, request.historyLines)
    return { tailId }
  })

  onSend<TailAckEvent>(SEND_CHANNELS.tailAck, (_event, payload) => {
    if (
      typeof payload?.tailId !== 'string' ||
      payload.tailId.trim().length === 0 ||
      !Number.isFinite(payload.lines) ||
      payload.lines <= 0
    ) {
      return
    }
    const generation =
      payload.generation !== undefined && Number.isInteger(payload.generation) && payload.generation >= 1
        ? payload.generation
        : undefined
    TailManager.getInstance().ack(payload.tailId, Math.trunc(payload.lines), generation)
  })

  handle<void>(INVOKE_CHANNELS.tailStop, (tailId) => {
    TailManager.getInstance().stop(requireNonEmptyString(tailId, 'tailId', INVOKE_CHANNELS.tailStop))
  })
}
