// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { INVOKE_CHANNELS, type ImportedSessionCandidate, type Site } from '@shared/contract'
import { useSitesStore } from '../../../stores/sites.store'

const invokeMock = vi.fn()

vi.mock('../../../api', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args)
}))

vi.mock('@nuxt/ui/components/Checkbox.vue', () => ({
  default: { name: 'UCheckbox', template: '<input type="checkbox" />' }
}))

import ImportSessionsDialog from '../ImportSessionsDialog.vue'

const stubs = {
  UModal: {
    props: ['open'],
    template: '<div v-if="open"><slot name="body" /><slot name="footer" /></div>'
  },
  UAlert: {
    props: ['title', 'description'],
    template: '<div>{{ title }} {{ description }}</div>'
  },
  UBadge: { template: '<span><slot /></span>' },
  UButton: {
    props: ['label', 'disabled', 'loading'],
    template: '<button :disabled="disabled"><slot>{{ label }}</slot></button>'
  },
  HelpTooltip: true
}

function candidate(
  source: ImportedSessionCandidate['source'],
  name: string,
  group?: string
): ImportedSessionCandidate {
  return { source, name, host: `${name}.example.test`, port: 22, username: 'deploy', group }
}

function respond(responses: Record<string, unknown>): void {
  invokeMock.mockImplementation(async (channel: string) => {
    if (channel === INVOKE_CHANNELS.sitesImportScan || channel === INVOKE_CHANNELS.sitesList) return []
    if (channel === INVOKE_CHANNELS.dialogPickFile) return '/tmp/export'
    return responses[channel]
  })
}

async function openDialog(): Promise<VueWrapper> {
  const wrapper = mount(ImportSessionsDialog, { props: { open: true }, global: { stubs } })
  await flushPromises()
  return wrapper
}

async function click(wrapper: VueWrapper, label: string): Promise<void> {
  await wrapper.findAll('button').find((b) => b.text().trim() === label)!.trigger('click')
  await flushPromises()
}

function createdSites(): [string, string][] {
  return invokeMock.mock.calls
    .filter(([channel]) => channel === INVOKE_CHANNELS.sitesCreate)
    .map(([, input]) => [input.name, input.group])
}

describe('ImportSessionsDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    invokeMock.mockReset()
  })

  it('shows the skip summary and folders, and saves the folder as the group', async () => {
    respond({
      [INVOKE_CHANNELS.sitesImportSessionFile]: {
        candidates: [candidate('mobaxterm', 'db', 'Clients/Acme'), candidate('mobaxterm', 'web')],
        skipped: { RDP: 3, VNC: 1, malformed: 2 }
      }
    })
    const wrapper = await openDialog()

    await click(wrapper, 'MobaXterm (.mxtsessions)…')

    expect(invokeMock).toHaveBeenCalledWith(INVOKE_CHANNELS.sitesImportSessionFile, 'mobaxterm', '/tmp/export')
    expect(wrapper.text()).toContain('MobaXterm: 2 SSH/SFTP sites ready. Skipped 3 RDP, 1 VNC, 2 malformed.')
    expect(wrapper.find('ul').text()).toContain('Clients/Acme')

    await click(wrapper, 'Import 2 selected')

    expect(createdSites()).toEqual([
      ['db', 'Clients/Acme'],
      ['web', 'Imported from MobaXterm']
    ])
  })

  it('falls back to the Termius group and replaces the rows of an earlier Termius file', async () => {
    respond({
      [INVOKE_CHANNELS.sitesImportSessionFile]: { candidates: [candidate('termius', 'web')], skipped: {} }
    })
    const wrapper = await openDialog()

    await click(wrapper, 'Termius (CSV)…')
    await click(wrapper, 'Termius (CSV)…')

    expect(wrapper.findAll('li')).toHaveLength(1)
    expect(wrapper.text()).toContain('Termius: 1 SSH/SFTP site ready.')
    expect(wrapper.text()).not.toContain('Skipped')

    await click(wrapper, 'Import 1 selected')

    expect(createdSites()).toEqual([['web', 'Imported from Termius']])
  })

  it('separates the folder from the already saved mark', async () => {
    respond({
      [INVOKE_CHANNELS.sitesImportSessionFile]: { candidates: [candidate('mobaxterm', 'db', 'Clients/Acme')], skipped: {} }
    })
    useSitesStore().sites = [{ host: 'db.example.test', port: 22, username: 'deploy' } as Site]
    const wrapper = await openDialog()

    await click(wrapper, 'MobaXterm (.mxtsessions)…')

    expect(wrapper.find('li').text()).toContain('Clients/Acme (already saved)')
  })

  it('does not mark a server behind another gateway as already saved', async () => {
    const via = (name: string, gateway?: string): ImportedSessionCandidate => ({
      ...candidate('mobaxterm', 'db'),
      name,
      jumpHosts: gateway ? [{ host: gateway, port: 22, username: 'jump', authMethod: 'password' }] : undefined
    })
    respond({
      [INVOKE_CHANNELS.sitesImportSessionFile]: {
        candidates: [via('same', 'gw1.example.test'), via('other', 'gw2.example.test'), via('direct')],
        skipped: {}
      }
    })
    useSitesStore().sites = [
      {
        host: 'db.example.test',
        port: 22,
        username: 'deploy',
        jumpHosts: [{ host: 'GW1.example.test', port: 22, username: 'jump', authMethod: 'password' }]
      } as Site
    ]
    const wrapper = await openDialog()

    await click(wrapper, 'MobaXterm (.mxtsessions)…')

    expect(wrapper.findAll('li').map((li) => li.text().includes('(already saved)'))).toEqual([true, false, true])
  })

  it('keeps the FileZilla notice and grouping', async () => {
    respond({
      [INVOKE_CHANNELS.sitesImportFileZilla]: {
        candidates: [candidate('filezilla', 'Work/web')],
        skippedNonSftp: 0
      }
    })
    const wrapper = await openDialog()

    await click(wrapper, 'FileZilla (sitemanager.xml)…')

    expect(wrapper.text()).toContain('FileZilla: 1 SFTP site(s) found.')

    await click(wrapper, 'Import 1 selected')

    expect(createdSites()).toEqual([['Work/web', 'Imported from FileZilla']])
  })
})
