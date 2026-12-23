import { watch } from 'vue'
import { INVOKE_CHANNELS } from '@shared/contract'
import { invoke } from '../api'
import { useTransferQueueStore } from '../stores/transferQueue.store'

export function useTransferTitle(): void {
  const transfers = useTransferQueueStore()
  watch(
    () => (transfers.activeCount > 0 ? transfers.summary.percent : null),
    (percent) => {
      const title = percent === null ? 'Ferry' : `${percent}% · Ferry`
      void Promise.resolve(invoke<void>(INVOKE_CHANNELS.windowSetTitle, title)).catch(() => {})
    }
  )
}
