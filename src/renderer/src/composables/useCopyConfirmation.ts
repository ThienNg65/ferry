import { reactive } from 'vue'

const HIDE_AFTER_MS = 1800

export const copyConfirmation = reactive({ visible: false, message: '' })

let hideTimer: ReturnType<typeof setTimeout> | undefined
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
