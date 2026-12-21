// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount, type VueWrapper } from '@vue/test-utils'
import FerryLogo from '../FerryLogo.vue'
import CompanionTrigger from '../../companion/CompanionTrigger.vue'
import SettingsDialog from '../SettingsDialog.vue'
import CommandPalette from '../CommandPalette.vue'
import { useUiStore } from '../../../stores/ui.store'
import { useLicenseStore } from '../../../stores/license.store'
import { useUpgradeDialog } from '../../../composables/useUpgradeDialog'
import { useCommandPalette } from '../../../composables/useCommandPalette'

vi.mock('@nuxt/ui/components/ColorPicker.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@nuxt/ui/components/Switch.vue', () => ({
  default: {
    props: ['modelValue', 'disabled'],
    template: '<button type="button" role="switch" :aria-checked="Boolean(modelValue)" :disabled="disabled" @click="$emit(\'update:modelValue\', !modelValue)" />'
  }
}))
vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn() })
}))
vi.mock('../../../composables/useConfirm', () => ({ useConfirm: () => vi.fn(async () => true) }))
vi.mock('../../../api', () => ({
  invoke: vi.fn(async () => ({})),
  onEvent: vi.fn(() => () => {})
}))

const stubs = {
  UIcon: true,
  UTooltip: { template: '<div><slot /></div>' },
  UButton: {
    props: ['label'],
    template: '<button type="button" @click="$emit(\'click\', $event)">{{ label }}<slot /></button>'
  },
  USeparator: true,
  UBadge: true,
  UModal: {
    props: ['open'],
    template: '<div v-if="open"><slot name="content" /><slot name="body" /><slot /></div>'
  },
  URadioGroup: true,
  USelect: true,
  UInput: true,
  UInputNumber: true,
  UTextarea: true,
  USwitch: {
    props: ['modelValue', 'ariaLabel'],
    emits: ['update:modelValue'],
    template:
      '<button type="button" role="switch" :aria-label="ariaLabel" :aria-checked="modelValue" @click="$emit(\'update:modelValue\', !modelValue)" />'
  },
  ColorPicker: true,
  LicensePanel: true,
  TerminalAppearanceSettings: true,
  PasswordInput: true,
  HelpTooltip: true,
  ProBadge: true,
  CompanionAvatar: { template: '<span data-companion-avatar />' },
  Teleport: { template: '<div><slot /></div>' }
}

describe('Seasonal theme UI accents and controls', () => {
  const wrappers: VueWrapper[] = []

  function track<T extends VueWrapper>(w: T): T {
    wrappers.push(w)
    return w
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    useUpgradeDialog().close()
    useCommandPalette().isOpen.value = false
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()?.unmount()
    vi.restoreAllMocks()
  })

  it('FerryLogo preserves img[data-ferry-logo] attributes and shows SantaHatBadge only in Christmas season', async () => {
    const ui = useUiStore()
    ui.setGlassUiEnabled(true)
    ui.initSeasonalTheme(Date.parse('2026-12-24T12:00:00Z'))

    const w = track(mount(FerryLogo))
    const img = w.get('img[data-ferry-logo]')
    expect(img.attributes('data-ferry-logo')).toBe('glass')
    expect(img.attributes('src')).toBe('./ferry-glass.svg')
    expect(img.attributes('alt')).toBe('Ferry')
    expect(w.find('[data-santa-hat]').exists()).toBe(true)

    ui.setSeasonalThemeEnabled(false)
    await w.vm.$nextTick()
    expect(w.find('[data-santa-hat]').exists()).toBe(false)
  })

  it('CompanionTrigger renders SantaHatBadge in Christmas season and hides it when disabled', async () => {
    const ui = useUiStore()
    ui.initSeasonalTheme(Date.parse('2026-12-24T12:00:00Z'))

    const w = track(mount(CompanionTrigger, { props: { placement: 'header' }, global: { stubs } }))
    expect(w.find('[data-santa-hat]').exists()).toBe(true)

    ui.setSeasonalThemeEnabled(false)
    await w.vm.$nextTick()
    expect(w.find('[data-santa-hat]').exists()).toBe(false)
  })

  it('SettingsDialog shows un-gated Seasonal theme toggle in season and hides it outside season', async () => {
    const ui = useUiStore()
    const license = useLicenseStore()
    const upgrade = useUpgradeDialog()
    license.status = { ...license.status, tier: 'free', isPro: false }

    ui.initSeasonalTheme(Date.parse('2026-12-24T12:00:00Z'))
    const w = track(mount(SettingsDialog, { props: { open: true }, global: { stubs } }))
    const toggle = w.find('[aria-label="Seasonal theme"]')
    expect(toggle.exists()).toBe(true)
    expect(ui.seasonalThemeEnabled).toBe(true)

    await toggle.trigger('click')
    expect(ui.seasonalThemeEnabled).toBe(false)
    expect(upgrade.isOpen.value).toBe(false)

    ui.initSeasonalTheme(Date.parse('2027-02-01T12:00:00Z'))
    await w.vm.$nextTick()
    expect(w.find('[aria-label="Seasonal theme"]').exists()).toBe(false)
  })

  it('CommandPalette exposes Seasonal theme toggle only during an active season', async () => {
    const ui = useUiStore()
    ui.initSeasonalTheme(Date.parse('2026-12-24T12:00:00Z'))
    useCommandPalette().isOpen.value = true

    const w = track(mount(CommandPalette, { global: { stubs } }))
    expect(w.text()).toContain('Turn off Seasonal theme')

    const btn = w.findAll('button').find((b) => b.text().includes('Turn off Seasonal theme'))
    expect(btn).toBeTruthy()
    await btn!.trigger('click')
    expect(ui.seasonalThemeEnabled).toBe(false)
  })
})
