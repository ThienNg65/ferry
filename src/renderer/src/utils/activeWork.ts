import { useConfirm } from '../composables/useConfirm'
import { useEditorDialog } from '../composables/useEditorDialog'
import { useEditSessionsStore } from '../stores/editSessions.store'
import { useOperationsStore } from '../stores/operations.store'
import { useTransferQueueStore } from '../stores/transferQueue.store'

export function listActiveWork(sessionIds?: ReadonlySet<string>): string[] {
  const inScope = (sessionId: string | undefined): boolean =>
    !sessionIds || (sessionId !== undefined && sessionIds.has(sessionId))
  const items: string[] = []

  const transfers = useTransferQueueStore().list.filter(
    (t) =>
      inScope(t.sessionId) &&
      (t.state === 'queued' || t.state === 'started' || t.state === 'progress' || t.state === 'paused')
  ).length
  if (transfers > 0) {
    items.push(`${transfers} active transfer${transfers === 1 ? '' : 's'} will be interrupted`)
  }

  const operationsStore = useOperationsStore()
  const operations = sessionIds
    ? operationsStore.list.filter((o) => inScope(o.sessionId) && (o.state === 'started' || o.state === 'progress')).length
    : operationsStore.runningCount
  if (operations > 0) {
    items.push(`${operations} running operation${operations === 1 ? '' : 's'} will be interrupted`)
  }

  const edits = useEditSessionsStore().edits
  const unsaved = new Set(edits.filter((e) => e.dirty && inScope(e.sessionId)).map((e) => `edit:${e.editId}`))
  for (const key of useEditorDialog().unsavedKeys.value) {
    if (inScope(edits.find((e) => key === `edit:${e.editId}`)?.sessionId)) unsaved.add(key)
  }
  if (unsaved.size > 0) {
    items.push(`${unsaved.size} open file edit${unsaved.size === 1 ? ' has' : 's have'} unsaved changes`)
  }

  return items
}

export function askToEndWork(title: string, confirmLabel: string, items: string[]): Promise<boolean> {
  return useConfirm()({
    title,
    body: 'This work is not finished:',
    items,
    confirmLabel,
    cancelLabel: 'Keep open',
    confirmColor: 'error',
    destructive: true
  })
}
