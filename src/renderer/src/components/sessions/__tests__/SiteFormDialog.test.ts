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

import SiteFormDialog from '../SiteFormDialog.vue'
import { SITE_FORM_SECTIONS } from '../../../utils/siteFormSections'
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
  UInputMenu: { ...field, props: ['modelValue', 'items', 'mode', 'ignoreFilter'] },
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

function tab(wrapper: VueWrapper, id: string) {
  return wrapper.find(`#site-form-tab-${id}`)
}

function selected(wrapper: VueWrapper): string | undefined {
  return wrapper.find('[role="tab"][aria-selected="true"]').attributes('id')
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
    const wrapper = await mountForm()
    for (const { id } of SITE_FORM_SECTIONS) {
      await tab(wrapper, id).trigger('click')
      expect(wrapper.text()).not.toContain('Optional')
    }
  })

  it('saves a new group name', async () => {
    const wrapper = await mountForm({ site: FULL_SITE })
    await wrapper.find('[data-field="Group"] input').setValue('Clients')
    await submit(wrapper)
    expect(invokeMock.mock.calls.find(([c]) => c === INVOKE_CHANNELS.sitesUpdate)![2].group).toBe('Clients')
  })

  it('lists every group until the user types, and again when the list reopens', async () => {
    const wrapper = await mountForm({ site: FULL_SITE })
    const menu = wrapper.findComponent(stubs.UInputMenu)
    expect(menu.props('ignoreFilter')).toBe(true)
    await menu.trigger('input')
    expect(menu.props('ignoreFilter')).toBe(false)
    menu.vm.$emit('update:open', true)
    await flushPromises()
    expect(menu.props('ignoreFilter')).toBe(true)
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
    await tab(wrapper, 'network').trigger('click')
    const radio = (v: string) => wrapper.find<HTMLInputElement>(`input[name="site-form-proxy-mode"][value="${v}"]`)
    for (const times of [1, 2]) {
      radio('custom').element.click()
      await flushPromises()
      expect(guard).toHaveBeenCalledTimes(times)
      expect(radio('custom').element.checked).toBe(false)
      expect(radio('inherit').element.checked).toBe(true)
    }
  })

  it('opens on Connection, or on Tunnels when asked', async () => {
    expect(selected(await mountForm())).toBe('site-form-tab-connection')
    expect(selected(await mountForm({ site: FULL_SITE, initialTab: 'tunnels' }))).toBe('site-form-tab-tunnels')
  })

  it('shows agent forwarding on the navigation', async () => {
    const site = { ...FULL_SITE, jumpHosts: [], proxyMode: 'inherit', proxy: undefined, tunnels: [], terminalHighlightProfile: 'inherit' }
    const wrapper = await mountForm({ site })
    expect(tab(wrapper, 'terminal').text()).toContain('On')
    expect(tab(wrapper, 'network').text()).not.toContain('On')
  })

  it.each([
    ['connection', { host: '' }],
    ['network', { jumpHosts: [{ ...FULL_SITE.jumpHosts![0], host: '' }] }],
    ['network', { proxy: { ...FULL_SITE.proxy!, host: '' } }],
    ['tunnels', { tunnels: [{ ...FULL_SITE.tunnels![0], targetHost: '' }] }]
  ])('opens and marks %s when it blocks saving', async (id, change) => {
    const wrapper = await mountForm({ site: { ...FULL_SITE, ...change } })
    await tab(wrapper, 'files').trigger('click')
    expect(wrapper.text()).not.toContain('Needs attention')
    await submit(wrapper)
    expect(selected(wrapper)).toBe(`site-form-tab-${id}`)
    expect(tab(wrapper, id).text()).toContain('Needs attention')
    expect(invokeMock).not.toHaveBeenCalledWith(INVOKE_CHANNELS.sitesUpdate, expect.anything(), expect.anything())
  })

  it('opens the first invalid section and focuses its first invalid field', async () => {
    const wrapper = await mountForm({ site: { ...FULL_SITE, host: '', tunnels: [{ ...FULL_SITE.tunnels![0], targetHost: '' }] } })
    await tab(wrapper, 'files').trigger('click')
    await submit(wrapper)
    expect(selected(wrapper)).toBe('site-form-tab-connection')
    expect(document.activeElement).toBe(wrapper.find('[data-field="Host"] input').element)
  })

  it('stays on the open section when it is also invalid', async () => {
    const wrapper = await mountForm({ site: { ...FULL_SITE, host: '', tunnels: [{ ...FULL_SITE.tunnels![0], targetHost: '' }] } })
    await tab(wrapper, 'tunnels').trigger('click')
    await submit(wrapper)
    expect(selected(wrapper)).toBe('site-form-tab-tunnels')
  })

  it('clears the marker once the field is valid', async () => {
    const wrapper = await mountForm({ site: { ...FULL_SITE, host: '' } })
    await submit(wrapper)
    await wrapper.find('[data-field="Host"] input').setValue('ok.example.test')
    expect(tab(wrapper, 'connection').text()).not.toContain('Needs attention')
  })

  it('keeps values and starts each section at the top', async () => {
    const wrapper = await mountForm()
    await wrapper.find('[data-field="Host"] input').setValue('kept.example.test')
    wrapper.find('[role="tabpanel"]').element.scrollTop = 120
    await tab(wrapper, 'tunnels').trigger('click')
    expect(wrapper.find('[role="tabpanel"]').element.scrollTop).toBe(0)
    await tab(wrapper, 'connection').trigger('click')
    expect(wrapper.find<HTMLInputElement>('[data-field="Host"] input').element.value).toBe('kept.example.test')
  })

  it('returns from Generate key to the same form', async () => {
    const wrapper = await mountForm({ site: { ...FULL_SITE, authMethod: 'privateKey' } })
    await wrapper.findAll('button').find((b) => b.text() === 'Generate')!.trigger('click')
    expect(wrapper.find('[role="tablist"]').exists()).toBe(false)
    wrapper.findComponent({ name: 'GenerateKeyDialog' }).vm.$emit('update:open', false)
    await flushPromises()
    expect(selected(wrapper)).toBe('site-form-tab-connection')
    expect(wrapper.find<HTMLInputElement>('[data-field="Host"] input').element.value).toBe('web.example.test')
  })

  it('shows a save failure outside the scrolling section', async () => {
    const wrapper = await mountForm({ site: FULL_SITE, initialTab: 'tunnels' })
    invokeMock.mockRejectedValueOnce(new Error('Disk full'))
    await submit(wrapper)
    expect(wrapper.find('[role="alert"]').text()).toBe('Disk full')
    expect(wrapper.find('[role="tabpanel"] [role="alert"]').exists()).toBe(false)
  })

  it('uses a section picker with the badge text in a narrow window', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    } as unknown as MediaQueryList)
    const wrapper = await mountForm({ site: { ...FULL_SITE, jumpHosts: [{ ...FULL_SITE.jumpHosts![0], host: '' }] } })
    expect(wrapper.find('[role="tablist"]').exists()).toBe(false)
    const picker = () => wrapper.findAllComponents(stubs.USelect).find((s) => s.attributes('aria-label') === 'Section')!
    expect(picker().props('items').map((i: { label: string }) => i.label)).toEqual([
      'Connection', 'Folders and web links', 'Jump host and proxy (on)', 'Terminal and agent (on)', 'Tunnels (1)'
    ])
    await submit(wrapper)
    expect(picker().props('modelValue')).toBe('network')
    expect(picker().props('items')[2].label).toBe('Jump host and proxy (needs attention)')
  })
})
