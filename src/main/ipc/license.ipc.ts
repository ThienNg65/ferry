import { handle } from './envelope'
import { requireNonEmptyString, requireObject } from './validation'
import {
  INVOKE_CHANNELS,
  type LicenseActivateRequest,
  type LicenseDeactivateResult,
  type LicenseImportTokenRequest,
  type LicenseStartTrialRequest,
  type LicenseStatus
} from '../../shared/contract'
import { LicenseService } from '../license/LicenseService'

/** Registers the license status/trial/activation handlers (the five `license:*` invoke channels). */
export function registerLicenseHandlers(): void {
  const service = LicenseService.getInstance()
  service.start()

  handle<LicenseStatus>(INVOKE_CHANNELS.licenseGetStatus, () => service.getStatus())

  handle<LicenseStatus>(INVOKE_CHANNELS.licenseStartTrial, (req) => {
    const channel = INVOKE_CHANNELS.licenseStartTrial
    const { email } = requireObject(req, channel) as unknown as LicenseStartTrialRequest
    return service.startTrial(requireNonEmptyString(email, 'email', channel))
  })

  handle<LicenseStatus>(INVOKE_CHANNELS.licenseActivate, (req) => {
    const channel = INVOKE_CHANNELS.licenseActivate
    const { licenseKey } = requireObject(req, channel) as unknown as LicenseActivateRequest
    return service.activate(requireNonEmptyString(licenseKey, 'licenseKey', channel))
  })

  handle<LicenseStatus>(INVOKE_CHANNELS.licenseImportToken, (req) => {
    const channel = INVOKE_CHANNELS.licenseImportToken
    const { token } = requireObject(req, channel) as unknown as LicenseImportTokenRequest
    return service.importOfflineToken(requireNonEmptyString(token, 'token', channel))
  })

  handle<LicenseDeactivateResult>(INVOKE_CHANNELS.licenseDeactivate, () => service.deactivate())
}