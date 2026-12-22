import { Component, type ReactNode } from 'react'
import { t } from '../lib/i18n'

interface Props {
  children: ReactNode
  onBack?: () => void
}

/** 兜底:某一块出错、或文件没下载下来时,只坏这一块并给出下一步,而不是整页空白 */
export default class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="error-box">
        {t('这一页没能打开,可能是网站刚更新,或者网络断了。')}
        <div className="error-actions">
          <button className="iconbtn accent" onClick={() => location.reload()}>
            {t('刷新')}
          </button>
          {this.props.onBack && (
            <button className="iconbtn" onClick={this.props.onBack}>
              {t('返回课表')}
            </button>
          )}
        </div>
      </div>
    )
  }
}
