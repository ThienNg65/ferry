import { useSessionsStore } from '../stores/sessions.store'
import { useUpdateStore } from '../stores/update.store'
import { askToEndWork, listActiveWork } from './activeWork'

export async function confirmWindowClose(): Promise<boolean> {
  if (useUpdateStore().installing || useSessionsStore().sidecarDisconnectedReason) return true
  const work = listActiveWork()
  return work.length === 0 || askToEndWork('Close Ferry?', 'Close anyway', work)
}
