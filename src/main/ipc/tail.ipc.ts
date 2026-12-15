import { randomUUID } from 'crypto'
import { handle, onSend } from './envelope'
import { failValidation, requireNonEmptyString, requireObject } from './validation'
import {
  INVOKE_CHANNELS,
  SEND_CHANNELS,
  type TailAckEvent,
  type TailClearResult,
  type TailLogLevelFilter,
  type TailRangeRequest,
  type TailRangeResult,
  type TailSearchRequest,
  type TailSearchResult,
  type TailSliceRequest,
  type TailSliceResult,
  type TailStartRequest,
  type TailStartResult,
  type TailStopRequest
} from '../../shared/contract'
import { FREE_MAX_ACTIVE_TAILS } from '../../shared/license'
import { TailManager } from '../tail/TailManager'
import { SshError } from '../ssh/errors'
import { LicenseService } from '../license/LicenseService'

const VALID_LEVELS = new Set<TailLogLevelFilter>(['all', 'error', 'warn'])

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
    if (request.reconnectedMarker) {
      tailManager.start(tailId, sessionId, remotePath, request.historyLines, { reconnectedMarker: true })
    } else {
      tailManager.start(tailId, sessionId, remotePath, request.historyLines)
    }
    return { tailId }
  })

  onSend<TailAckEvent>(SEND_CHANNELS.tailAck, (_event, payload) => {
    if (typeof payload?.tailId !== 'string' || !Number.isFinite(payload.bytes) || payload.bytes < 0) {
      return
    }
    TailManager.getInstance().ack(payload.tailId, payload.bytes)
  })

  handle<void>(INVOKE_CHANNELS.tailStop, (req) => {
    if (typeof req === 'string') {
      return TailManager.getInstance().stop(requireNonEmptyString(req, 'tailId', INVOKE_CHANNELS.tailStop))
    }
    const request = requireObject(req, INVOKE_CHANNELS.tailStop) as unknown as Exclude<TailStopRequest, string>
    const tailId = requireNonEmptyString(request.tailId, 'tailId', INVOKE_CHANNELS.tailStop)
    return TailManager.getInstance().stop(tailId, { discardBuffer: Boolean(request.discardBuffer) })
  })

  handle<TailSliceResult>(INVOKE_CHANNELS.tailSlice, (req) => {
    const request = requireObject(req, INVOKE_CHANNELS.tailSlice) as unknown as TailSliceRequest
    const tailId = requireNonEmptyString(request.tailId, 'tailId', INVOKE_CHANNELS.tailSlice)
    if (typeof request.startOffset !== 'number' || !Number.isFinite(request.startOffset)) {
      failValidation(INVOKE_CHANNELS.tailSlice, `${INVOKE_CHANNELS.tailSlice} requires "startOffset" to be a finite number`)
    }
    if (typeof request.count !== 'number' || !Number.isFinite(request.count)) {
      failValidation(INVOKE_CHANNELS.tailSlice, `${INVOKE_CHANNELS.tailSlice} requires "count" to be a finite number`)
    }
    return TailManager.getInstance().slice(tailId, request.startOffset, request.count, Boolean(request.filtered))
  })

  handle<TailSearchResult>(INVOKE_CHANNELS.tailSearch, (req) => {
    const request = requireObject(req, INVOKE_CHANNELS.tailSearch) as unknown as TailSearchRequest
    const tailId = requireNonEmptyString(request.tailId, 'tailId', INVOKE_CHANNELS.tailSearch)
    if (typeof request.query !== 'string') {
      failValidation(INVOKE_CHANNELS.tailSearch, `${INVOKE_CHANNELS.tailSearch} requires "query" to be a string`)
    }
    if (typeof request.searchGen !== 'number' || !Number.isFinite(request.searchGen)) {
      failValidation(INVOKE_CHANNELS.tailSearch, `${INVOKE_CHANNELS.tailSearch} requires "searchGen" to be a finite number`)
    }
    const levelFilter: TailLogLevelFilter = VALID_LEVELS.has(request.levelFilter) ? request.levelFilter : 'all'
    return TailManager.getInstance().search({
      tailId,
      query: request.query,
      caseSensitive: Boolean(request.caseSensitive),
      isRegex: Boolean(request.isRegex),
      grepMode: Boolean(request.grepMode),
      levelFilter,
      searchGen: request.searchGen
    })
  })

  handle<TailRangeResult>(INVOKE_CHANNELS.tailRange, (req) => {
    const request = requireObject(req, INVOKE_CHANNELS.tailRange) as unknown as TailRangeRequest
    const tailId = requireNonEmptyString(request.tailId, 'tailId', INVOKE_CHANNELS.tailRange)
    if (typeof request.startSeq !== 'number' || !Number.isFinite(request.startSeq)) {
      failValidation(INVOKE_CHANNELS.tailRange, `${INVOKE_CHANNELS.tailRange} requires "startSeq" to be a finite number`)
    }
    if (typeof request.endSeq !== 'number' || !Number.isFinite(request.endSeq)) {
      failValidation(INVOKE_CHANNELS.tailRange, `${INVOKE_CHANNELS.tailRange} requires "endSeq" to be a finite number`)
    }
    return TailManager.getInstance().getRange(tailId, request.startSeq, request.endSeq, request.stripAnsi !== false)
  })

  handle<TailClearResult>(INVOKE_CHANNELS.tailClear, (tailId) => {
    return TailManager.getInstance().clear(requireNonEmptyString(tailId, 'tailId', INVOKE_CHANNELS.tailClear))
  })
}
