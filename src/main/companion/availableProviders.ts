import { COMPANION_AI_PROVIDERS, type CompanionAiProvider } from '../../shared/contract'
import { isMacAppStoreBuild } from '../host/distribution'

/**
 * Companion AI providers this build offers. The Mac App Store build drops Ferry Pro Managed AI: its
 * access token is bought outside Apple's In-App Purchase, which App Review Guideline 3.1.1 rejects.
 */
export function availableCompanionAiProviders(): CompanionAiProvider[] {
  return isMacAppStoreBuild()
    ? COMPANION_AI_PROVIDERS.filter((p) => p !== 'ferry-pro')
    : [...COMPANION_AI_PROVIDERS]
}

export function isCompanionAiProviderAvailable(provider: CompanionAiProvider): boolean {
  return availableCompanionAiProviders().includes(provider)
}
