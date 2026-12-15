import { COMPANION_AI_PROVIDERS, type CompanionAiProvider } from '../../shared/contract'
import { isMacAppStoreBuild } from '../host/distribution'

declare const __FERRY_BUILTIN_GEMINI_KEY__: string | undefined

export function getBuiltinGeminiKey(): string {
  if (typeof __FERRY_BUILTIN_GEMINI_KEY__ === 'string' && __FERRY_BUILTIN_GEMINI_KEY__.trim()) {
    return __FERRY_BUILTIN_GEMINI_KEY__.trim()
  }
  if (typeof process !== 'undefined' && process.env.VITEST && process.env.FERRY_TEST_BUILTIN_GEMINI_KEY) {
    return process.env.FERRY_TEST_BUILTIN_GEMINI_KEY.trim()
  }
  return ''
}

export function hasBuiltinGeminiKey(): boolean {
  return Boolean(getBuiltinGeminiKey())
}

/**
 * Companion AI providers this build offers. The Mac App Store build drops Ferry Pro Managed AI: its
 * access token is bought outside Apple's In-App Purchase, which App Review Guideline 3.1.1 rejects.
 */
export function availableCompanionAiProviders(): CompanionAiProvider[] {
  const mas = isMacAppStoreBuild()
  const hasBuiltin = hasBuiltinGeminiKey()
  return COMPANION_AI_PROVIDERS.filter((p) => {
    if (mas && (p === 'ferry-pro' || p === 'ferry-builtin')) return false
    if (p === 'ferry-builtin' && !hasBuiltin) return false
    return true
  })
}

export function isCompanionAiProviderAvailable(provider: CompanionAiProvider): boolean {
  return availableCompanionAiProviders().includes(provider)
}
