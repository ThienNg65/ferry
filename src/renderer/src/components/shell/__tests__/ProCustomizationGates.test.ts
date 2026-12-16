// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import TerminalAppearanceSettings from '../TerminalAppearanceSettings.vue'
import EditorCustomizePopover from '../../files/editor/EditorCustomizePopover.vue'
import { useLicenseStore } from '../../../stores/license.store'
import { useUiStore } from '../../../stores/ui.store'
import { useEditorPrefsStore } from '../../../stores/editorPrefs.store'
import { useUpgradeDialog } from '../../../composables/useUpgradeDialog'
import { CUSTOM_FONT_ID } from '../../../utils/terminalAppearance'

vi.mock('../../../api', () => ({
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))

const stubs = {
  UIcon: true,
  HelpTooltip: true,
  ProBadge: true,
  USeparator: true,
  UButton: {
    props: ['label'],
    template: '<button type="button" @click="$emit(\'click\', $event)">{{ label }}<slot /></button>'
  },
  UPopover: {
    template: '<div><slot /><slot name="content" /></div>'
  },
  USelect: {
    props: ['id', 'modelValue', 'items'],
    emits: ['update:modelValue'],
    template:
      '<select :id="id" :value="modelValue" @change="$emit(\'update:modelValue\', isNaN(Number($event.target.value)) ? $event.target.value : Number($event.target.value))"><option v-for="it in (items || [])" :key="typeof it === \'object\' ? it.value : it" :value="typeof it === \'object\' ? it.value : it">{{ typeof it === \'object\' ? it.label : it }}</option></select>'
  },
  UInputNumber: {
    props: ['id', 'modelValue'],
    emits: ['update:modelValue'],
    template: '<input :id="id" type="number" :value="modelValue" @input="$emit(\'update:modelValue\', Number($event.target.value))" />'
  },
  UInput: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
  },
  USwitch: {
    props: ['id', 'modelValue'],
    emits: ['update:modelValue'],
    template: '<input :id="id" type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />'
  }
}

describe('Pro customization gates', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    useUpgradeDialog().close()
  })

  it('gates Pro terminal schemes (including repeat clicks), custom fonts, and >5k scrollback on Free, and unlocks on Pro', async () => {
    const license = useLicenseStore()
    const ui = useUiStore()
    const upgrade = useUpgradeDialog()

    const w = mount(TerminalAppearanceSettings, { global: { stubs } })

    const draculaRadio = w.get('input[type="radio"][value="dracula"]')
    await draculaRadio.setValue(true)
    expect(ui.terminalScheme).toBe('ferry')
    expect(upgrade.isOpen.value).toBe(true)
    expect(upgrade.feature.value).toBe('terminal_customization')
    expect((draculaRadio.element as HTMLInputElement).checked).toBe(false)

    // Repeat click still triggers the upgrade dialog because native checked state was reset.
    upgrade.close()
    await draculaRadio.setValue(true)
    expect(upgrade.isOpen.value).toBe(true)

    // 5000 scrollback stays Free; 10000 gates to Pro.
    upgrade.close()
    const scrollback = w.get('#terminal-scrollback')
    await scrollback.setValue('1000')
    expect(ui.terminalScrollback).toBe(1000)
    expect(upgrade.isOpen.value).toBe(false)

    await scrollback.setValue('10000')
    expect(ui.terminalScrollback).toBe(1000)
    expect(upgrade.isOpen.value).toBe(true)
    expect(upgrade.feature.value).toBe('terminal_customization')

    // Custom font gates to Pro.
    upgrade.close()
    await w.get('#terminal-font').setValue(CUSTOM_FONT_ID)
    expect(upgrade.isOpen.value).toBe(true)
    expect(upgrade.feature.value).toBe('terminal_customization')

    // Pro unlocks all of them.
    upgrade.close()
    license.status = { ...license.status, tier: 'personal', isPro: true }
    await draculaRadio.setValue(true)
    await scrollback.setValue('10000')
    expect(ui.terminalScheme).toBe('dracula')
    expect(ui.terminalScrollback).toBe(10000)
    expect(upgrade.isOpen.value).toBe(false)

    w.unmount()
  })

  it('keeps normal editor controls Free while gating power editor customization to Pro', async () => {
    const license = useLicenseStore()
    const prefs = useEditorPrefsStore()
    const upgrade = useUpgradeDialog()

    const w = mount(EditorCustomizePopover, { global: { stubs } })

    // Normal editing control (Word Wrap switch) stays Free.
    const switches = w.findAll('input[type="checkbox"]')
    const wordWrapSwitch = switches[5]!
    const initialWrap = prefs.config.wordWrap
    await wordWrapSwitch.setValue(!initialWrap)
    expect(prefs.config.wordWrap).toBe(!initialWrap)
    expect(upgrade.isOpen.value).toBe(false)

    // Power editor customization (custom.css button) gates to Pro.
    const customCssBtn = w.findAll('button').find((b) => b.text().includes('custom.css'))!
    await customCssBtn.trigger('click')
    expect(upgrade.isOpen.value).toBe(true)
    expect(upgrade.feature.value).toBe('editor_power_customization')

    // Pro unlocks custom.css.
    upgrade.close()
    license.status = { ...license.status, tier: 'personal', isPro: true }
    await customCssBtn.trigger('click')
    expect(upgrade.isOpen.value).toBe(false)

    w.unmount()
  })
})
