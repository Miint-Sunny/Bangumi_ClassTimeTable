import type { ReactNode } from 'react'

interface Props {
  err?: boolean
  action: string
  onAction: () => void
  disabled?: boolean
  children: ReactNode
}

/** 课表上方的一条提示:出了问题、用户需要知道或处理时才出现,右侧是处理它的按钮 */
export default function Notice({ err, action, onAction, disabled, children }: Props) {
  return (
    <div className={`notice${err ? ' err' : ''}`} role={err ? 'alert' : 'status'}>
      <span>{children}</span>
      <button onClick={onAction} disabled={disabled}>
        {action}
      </button>
    </div>
  )
}
