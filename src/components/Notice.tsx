import type { ReactNode } from 'react'

/** 课表上方的一行提示:出了问题、用户需要知道或处理时才出现 */
export default function Notice({ err, children }: { err?: boolean; children: ReactNode }) {
  return (
    <div role={err ? 'alert' : 'status'} style={{ padding: '4px 12px', fontSize: 12, lineHeight: 1.7, color: err ? 'var(--red)' : 'var(--text-soft)' }}>
      {children}
    </div>
  )
}
