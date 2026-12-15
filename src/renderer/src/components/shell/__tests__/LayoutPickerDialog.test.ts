// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import LayoutPickerDialog from '../LayoutPickerDialog.vue'
import { useUiStore } from '../../../stores/ui.store'
import { clearDirtyUiPrefs } from '../../../utils/uiPref'

describe('LayoutPickerDialog', () => {
  beforeEach(() => {
    localStorage.clear()
    clearDirtyUiPrefs()
    setActivePinia(createPinia())
  })

  function mountDialog(open = true, firstRun = true) {
    return mount(LayoutPickerDialog, {
      props: { open, firstRun },
      global: {
        stubs: {
          UIcon: true,
          UModal: {
            props: ['open', 'title', 'description'],
            emits: ['update:open'],
            template:
              '<div v-if="open" role="dialog" @keydown.esc="$emit(\'update:open\', false)"><h1>{{ title }}</h1><p>{{ description }}</p><slot name="body" /><slot name="footer" /></div>'
          },
          UButton: {
            props: ['ariaLabel', 'label'],
            template: '<button type="button" :aria-label="ariaLabel"><slot />{{ label }}</button>'
          }
        }
      }
    })
  }

  it('renders 3 radio cards with SVG wireframes and hides Custom toggles until Custom is selected', () => {
    const w = mountDialog(true)
    const group = w.get('[role="radiogroup"]')
    const radios = group.findAll('[role="radio"]')
    expect(radios).toHaveLength(3)
    expect(w.text()).toContain('Modern Workbench')
    expect(w.text()).toContain('Classic')
    expect(w.text()).toContain('Custom')
    expect(group.findAll('svg')).toHaveLength(3)
    expect(w.find('[data-custom-toggles]').exists()).toBe(false)
  })

  it('previews Classic live and restores pre-open snapshot including upgrading prefs on Cancel', async () => {
    const ui = useUiStore()
    ui.setShowLocalPane(false)
    ui.setToolPlacement('right')

    const w = mountDialog(false)
    await w.setProps({ open: true })

    await w.get('[role="radio"][data-preset="classic"]').trigger('click')
    expect(ui.layoutPreset).toBe('classic')
    expect(ui.showActivityRail).toBe(false)
    expect(ui.showLocalPane).toBe(true)

    await w.get('button[data-cancel-layout]').trigger('click')
    expect(ui.layoutPreset).toBe('workbench')
    expect(ui.showActivityRail).toBe(true)
    expect(ui.showLocalPane).toBe(false)
    expect(ui.toolPlacement).toBe('right')
    expect(ui.layoutPickerSeen).toBe(true)
  })

  it('reveals 4 Quick Toggles inline when Custom is selected on Pro and confirms custom layout on CTA', async () => {
    const { useLicenseStore } = await import('../../../stores/license.store')
    useLicenseStore().status = { ...useLicenseStore().status, tier: 'personal', isPro: true }
    const ui = useUiStore()
    const w = mountDialog(false)
    await w.setProps({ open: true })

    await w.get('[role="radio"][data-preset="custom"]').trigger('click')
    expect(w.find('[data-custom-toggles]').exists()).toBe(true)

    await w.get('button[data-custom-file-panes="remote"]').trigger('click')
    await w.get('button[data-custom-tool-placement="full"]').trigger('click')

    expect(ui.layoutPreset).toBe('custom')
    expect(ui.showLocalPane).toBe(false)
    expect(ui.toolPlacement).toBe('full')

    await w.get('button[data-apply-layout]').trigger('click')
    expect(ui.layoutPreset).toBe('custom')
    expect(ui.layoutPickerSeen).toBe(true)
    expect(w.emitted('update:open')?.at(-1)).toEqual([false])
  })

  it('restores snapshot and marks layoutPickerSeen on Esc dismissal', async () => {
    const ui = useUiStore()
    const w = mountDialog(false)
    await w.setProps({ open: true })

    await w.get('[role="radio"][data-preset="classic"]').trigger('click')
    expect(ui.layoutPreset).toBe('classic')

    await w.get('[role="dialog"]').trigger('keydown', { key: 'Escape' })
    expect(ui.layoutPreset).toBe('workbench')
    expect(ui.layoutPickerSeen).toBe(true)
  })

  it('captures initialSnapshot when mounted directly with open=true and restores it on Cancel', async () => {
    const ui = useUiStore()
    ui.setToolPlacement('right')

    const w = mountDialog(true)
    await w.get('[role="radio"][data-preset="classic"]').trigger('click')
    expect(ui.layoutPreset).toBe('classic')
    expect(ui.toolPlacement).toBe('bottom')

    await w.get('button[data-cancel-layout]').trigger('click')
    expect(ui.layoutPreset).toBe('workbench')
    expect(ui.toolPlacement).toBe('right')
  })
})
