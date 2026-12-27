// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { computed } from 'vue'
import { INVOKE_CHANNELS, type Site } from '@shared/contract'

const invokeMock = vi.fn()

vi.mock('../../../api', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  onEvent: () => () => {}
}))
vi.mock('../../../composables/useNotify', () => ({ useNotify: () => ({ success: vi.fn(), error: vi.fn() }) }))
vi.mock('../../../composables/useConfirm', () => ({ useConfirm: () => vi.fn() }))

vi.mock('@nuxt/ui/components/Switch.vue', () => ({
  default: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<input type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked)" />'
  }
}))
vi.mock('@nuxt/ui/components/Collapsible.vue', () => ({
  default: { template: '<div><slot /><slot name="content" /></div>' }
}))

import SiteFormDialog from '../SiteFormDialog.vue'
import { useLicenseStore } from '../../../stores/license.store'
import { useSitesStore } from '../../../stores/sites.store'

const field = {
  props: ['modelValue'],
  emits: ['update:modelValue'],
  inject: { fieldError: { default: '' } },
  template: '<input :value="modelValue" :aria-invalid="fieldError ? \'true\' : undefined" @input="$emit(\'update:modelValue\', $event.target.value)" />'
}

const stubs = {
  UModal: {
    props: ['open', 'title', 'description'],
    template: '<div v-if="open"><h2>{{ title }}</h2><slot name="body" /><slot name="footer" /></div>'
  },
  UFormField: {
    props: ['label', 'hint', 'error'],
    provide(this: { error?: string }) {
      return { fieldError: computed(() => this.error ?? '') }
    },
    template: '<div :data-field="label"><slot name="label">{{ label }}</slot><i>{{ hint }}</i><slot /></div>'
  },
  UInput: field,
  UInputMenu: { ...field, props: ['modelValue', 'items', 'mode'] },
  USelect: { props: ['modelValue', 'items'], template: '<select />' },
  UButton: { template: '<button><slot /></button>' },
  UAlert: { props: ['title'], template: '<div role="alert">{{ title }}</div>' },
  URadioGroup: true, UIcon: true, UTooltip: true, HelpTooltip: true, ProBadge: true,
  PasswordInput: true, JumpHostHopEditor: true, GenerateKeyDialog: true
}

const FULL_SITE: Site = {
  id: 's1',
  name: 'Shop',
  host: 'web.example.test',
  port: 2222,
  username: 'deploy',
  authMethod: 'password',
  privateKeyPath: '/keys/id',
  agentPath: 'pageant',
  forwardAgent: true,
  remoteInitialPath: '/var/www',
  localInitialPath: 'C:/shop',
  webBaseUrl: 'https://shop.example.test',
  webRootPath: '/var/www/html',
  hasPassword: true,
  hasPassphrase: true,
  jumpHosts: [
    { host: 'bastion.example.test', port: 22, username: 'jump', authMethod: 'password', hasPassword: false, hasPassphrase: false }
  ],
  proxyMode: 'custom',
  proxy: { type: 'socks5', host: 'proxy.example.test', port: 1080, username: 'px', hasPassword: false },
  group: 'Work',
  environment: 'prod',
  terminalHighlightProfile: 'network',
  tunnels: [
    {
      id: 't1',
      name: 'Postgres',
      type: 'local',
      bindHost: '127.0.0.1',
      bindPort: 5432,
      targetHost: '127.0.0.1',
      targetPort: 5432,
      autoStart: true
    }
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

const mounted: VueWrapper[] = []

async function mountForm(props: Record<string, unknown> = {}): Promise<VueWrapper> {
  const wrapper = mount(SiteFormDialog, {
    props: { open: true, ...props },
    global: { stubs },
    attachTo: document.body
  })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}

async function submit(wrapper: VueWrapper): Promise<void> {
  await wrapper.find('#ferry-site-form').trigger('submit')
  await flushPromises()
}

describe('SiteFormDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    invokeMock.mockReset()
    invokeMock.mockImplementation(async (channel: string) => {
      if (channel === INVOKE_CHANNELS.sitesList) return []
      if (channel === INVOKE_CHANNELS.sitesCreate || channel === INVOKE_CHANNELS.sitesUpdate) return FULL_SITE
      return undefined
    })
  })

  afterEach(() => {
    mounted.splice(0).forEach((wrapper) => wrapper.unmount())
    vi.restoreAllMocks()
  })

  it.each(['password', 'privateKey', 'agent'] as const)('saves every field of an untouched %s site', async (authMethod) => {
    const wrapper = await mountForm({ site: { ...FULL_SITE, authMethod } })
    await submit(wrapper)
    const call = invokeMock.mock.calls.find(([channel]) => channel === INVOKE_CHANNELS.sitesUpdate)!
    expect(call[1]).toBe('s1')
    expect(call[2]).toEqual({
      name: 'Shop', host: 'web.example.test', port: 2222, username: 'deploy', authMethod,
      privateKeyPath: authMethod === 'privateKey' ? '/keys/id' : undefined,
      agentPath: authMethod === 'agent' ? 'pageant' : undefined,
      forwardAgent: true, remoteInitialPath: '/var/www', localInitialPath: 'C:/shop',
      webBaseUrl: 'https://shop.example.test', webRootPath: '/var/www/html',
      jumpHosts: [{ host: 'bastion.example.test', port: 22, username: 'jump', authMethod: 'password', sourceIndex: 0 }],
      proxyMode: 'custom', proxy: { type: 'socks5', host: 'proxy.example.test', port: 1080, username: 'px' },
      group: 'Work', environment: 'prod', terminalHighlightProfile: 'network',
      tunnels: [{ id: 't1', name: 'Postgres', type: 'local', bindHost: '127.0.0.1', bindPort: 5432, targetHost: '127.0.0.1', targetPort: 5432, autoStart: true }]
    })
  })

  it('drops the optional hints', async () => {
    expect((await mountForm()).text()).not.toContain('Optional')
  })

  it('saves a new group name', async () => {
    const wrapper = await mountForm({ site: FULL_SITE })
    await wrapper.find('[data-field="Group"] input').setValue('Clients')
    await submit(wrapper)
    expect(invokeMock.mock.calls.find(([c]) => c === INVOKE_CHANNELS.sitesUpdate)![2].group).toBe('Clients')
  })

  it('offers existing groups as suggestions', async () => {
    useSitesStore().sites = [FULL_SITE]
    const menu = (await mountForm()).findComponent(stubs.UInputMenu)
    expect(menu.props('items')).toEqual(['Work'])
    expect(menu.props('mode')).toBe('autocomplete')
  })

  it('saves the chosen environment', async () => {
    const wrapper = await mountForm({ site: FULL_SITE })
    await wrapper.find('input[name="site-form-environment"][value="staging"]').trigger('change')
    await submit(wrapper)
    expect(invokeMock.mock.calls.find(([c]) => c === INVOKE_CHANNELS.sitesUpdate)![2].environment).toBe('staging')
  })

  it('returns to the previous proxy choice every time the Pro guard refuses', async () => {
    const guard = vi.spyOn(useLicenseStore(), 'guard').mockReturnValue(false)
    const wrapper = await mountForm()
    const radio = (v: string) => wrapper.find<HTMLInputElement>(`input[name="site-form-proxy-mode"][value="${v}"]`)
    for (const times of [1, 2]) {
      radio('custom').element.click()
      await flushPromises()
      expect(guard).toHaveBeenCalledTimes(times)
      expect(radio('custom').element.checked).toBe(false)
      expect(radio('inherit').element.checked).toBe(true)
    }
  })
})
