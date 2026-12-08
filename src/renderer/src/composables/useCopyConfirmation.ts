import { reactive, ref } from 'vue'

const HIDE_AFTER_MS = 1800

export const copyConfirmation = reactive({ visible: false, message: '' })
export const copiedKey = ref<string | null>(null)

let hideTimer: ReturnType<typeof setTimeout> | undefined
let keyTimer: ReturnType<typeof setTimeout> | undefined
let lastMessage = ''

export function showCopyConfirmation(text: string): void {
  clearTimeout(hideTimer)
  let message = text
  if (message === lastMessage) message += ' '
  lastMessage = message
  copyConfirmation.message = ''
  copyConfirmation.visible = true
  requestAnimationFrame(() => {
    copyConfirmation.message = message
  })
  hideTimer = setTimeout(() => {
    copyConfirmation.visible = false
    copyConfirmation.message = ''
  }, HIDE_AFTER_MS)
}

export function flashCopied(key: string): void {
  clearTimeout(keyTimer)
  copiedKey.value = key
  keyTimer = setTimeout(() => {
    copiedKey.value = null
  }, HIDE_AFTER_MS)
}
