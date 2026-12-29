import Icon from './Icon'
import { useEffect, useId, useRef, useState } from 'react'
import Dropdown from './Dropdown'
import type { BgmAccount, Settings } from '../types'
import { clearApiCache } from '../lib/api'
import { downloadBackup, readBackup, restoreBackup } from '../lib/backup'
import { friendErrorText, type FriendError } from '../lib/friends'
import { LANGS, t, wdFull } from '../lib/i18n'
import { useDialogFocus } from '../lib/useDialogFocus'
import { THEMES, type Persisted } from '../lib/store'
import type { SyncState } from '../lib/sync'
import type { Conflict } from '../lib/reconcile'
import { conflictField, conflictValue, syncLines } from '../lib/syncText'
import type { OauthConf } from '../lib/oauth'

/** Bangumi 各域名登录互不相通,按自己常用的点 */
export const BGM_DOMAINS = ['bgm.tv', 'bangumi.tv', 'chii.in']

interface Props {
  settings: Settings
  friendErrors: Record<string, FriendError['kind']>
  account: BgmAccount | null
  focusAccount?: boolean // 从同步提示的“查看”进来:定位到账号一栏
  sync: SyncState
  nameOf: (id: number) => string
  backup: Persisted // 当前内存里的数据:浏览器存不下时,导出的也是最新的
  oauth: OauthConf | null
  onOauthLogin: () => void
  onLogin: (token: string) => Promise<void>
  onLogout: () => void
  onSyncNow: () => void
  onResolve: (c: Conflict, side: 'local' | 'remote') => void
  onResolveAll: (side: 'local' | 'remote') => void
  onChange: (patch: Partial<Settings>) => void
  onExportIcs: () => void
  onAbout: () => void
  onClose: () => void
}

export default function SettingsPanel({
  settings,
  friendErrors,
  account,
  focusAccount,
  sync,
  nameOf,
  backup,
  oauth,
  onOauthLogin,
  onLogin,
  onLogout,
  onSyncNow,
  onResolve,
  onResolveAll,
  onChange,
  onExportIcs,
  onAbout,
  onClose,
}: Props) {
  const accountRef = useRef<HTMLHeadingElement>(null)
  const dialogRef = useDialogFocus(onClose, focusAccount ? accountRef : undefined)
  const titleId = useId()
  useEffect(() => {
    if (!focusAccount) return
    accountRef.current?.scrollIntoView({ block: 'start' })
    accountRef.current?.focus({ preventScroll: true })
  }, [focusAccount])
  const [name, setName] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const [token, setToken] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [loginErr, setLoginErr] = useState('')

  const resolveAll = (side: 'local' | 'remote') => {
    const ask =
      side === 'local'
        ? '全部保留本机？{n} 项记录将以本机内容覆盖 Bangumi，无法撤销。'
        : '全部保留 Bangumi？{n} 项记录将以 Bangumi 内容覆盖本机，无法撤销。'
    if (window.confirm(t(ask, { n: sync.conflicts.length }))) onResolveAll(side)
  }

  const addFriend = () => {
    const n = name.trim()
    if (!n || settings.friends.includes(n)) return
    onChange({ friends: [...settings.friends, n] })
    setName('')
  }

  const doLogin = async () => {
    const tok = token.trim()
    if (!tok || verifying) return
    setVerifying(true)
    setLoginErr('')
    try {
      await onLogin(tok)
      setToken('')
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      setLoginErr(
        /40[13]/.test(msg)
          ? t('令牌无效或已过期')
          : /HTTP 5\d\d/.test(msg)
            ? t('Bangumi 服务暂不可用，请稍后重试')
            : t('无法验证令牌，请检查网络连接后重试'),
      )
    } finally {
      setVerifying(false)
    }
  }

  const importBackup = async (file: File) => {
    try {
      const b = readBackup(await file.text())
      const owner = b.data.tracking.owner
      const n = Object.keys(b.data.tracking.status).length
      if (account && owner && owner !== account.username)
        throw new Error(t('备份属于账号 @{a}，当前登录的账号是 @{b}。请先退出登录，再导入。', { a: owner, b: account.username }))
      const ask = account
        ? '导入追番数据？本机现有的追番记录和设置将被覆盖。导入后与 Bangumi 收藏逐项比较，保留较新的一方。备份中包含 {n} 部番剧的追番状态。'
        : '导入追番数据？本机现有的追番记录和设置将被覆盖，且无法恢复。备份中包含 {n} 部番剧的追番状态。'
      if (!window.confirm(t(ask, { n }))) return
      if (!restoreBackup(b, account?.username)) throw new Error(t('浏览器存储空间不足'))
      location.reload()
    } catch (e) {
      window.alert(t('无法导入追番数据：{e}', { e: e instanceof Error ? e.message : String(e) }))
    }
  }

  return (
    <div className="overlay" ref={dialogRef} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <button className="close" onClick={onClose} aria-label={t('关闭')}>
          <Icon name="close" />
        </button>
        <h2 className="modal-t" id={titleId}>
          {t('设置')}
        </h2>

        <h3 className="set-h" ref={accountRef} tabIndex={-1}>
          {t('账号')}
        </h3>
        <div className="set-row">
          <span className="lbl">Bangumi</span>
          {account && !account.invalid ? (
            <span className="bgm-acc">
              {account.avatar && <img src={account.avatar} alt="" />}
              <b>{account.nickname}</b>
              <span className="dim">@{account.username}</span>
              <button className="iconbtn" disabled={sync.busy} onClick={onSyncNow}>
                {t(sync.busy ? '正在同步…' : '立即同步')}
              </button>
              <button className="iconbtn" onClick={onLogout}>
                {t('退出登录')}
              </button>
            </span>
          ) : (
            <span className="friend-add">
              {oauth && (
                <>
                  <button className="iconbtn accent" onClick={onOauthLogin}>
                    {t('使用 Bangumi 登录')}
                  </button>
                  <span className="or">{t('或')}</span>
                </>
              )}
              <input
                type="password"
                value={token}
                aria-label={t('访问令牌')}
                placeholder={t('访问令牌')}
                onChange={(e) => setToken(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && doLogin()}
              />
              <button className="iconbtn" disabled={verifying || !token.trim()} onClick={doLogin}>
                {t(verifying ? '正在验证…' : '登录')}
              </button>
            </span>
          )}
        </div>
        {account?.invalid && sync.error?.kind !== 'login' && (
          <div className="set-sub err" role="alert">
            {t(account.kind === 'oauth' ? '登录已过期，请重新登录' : '令牌已失效，请重新生成令牌后登录')}
          </div>
        )}
        {loginErr && (
          <div className="set-sub err" role="alert">
            {loginErr}
          </div>
        )}
        {((account && !account.invalid) || sync.error?.kind === 'login' || sync.error?.kind === 'room') &&
          syncLines(sync, nameOf).map((l) => (
            <div key={l.text} className={`set-sub${l.err ? ' err' : ''}`} role={l.err ? 'alert' : 'status'}>
              {l.text}
              {l.detail && (
                <details>
                  <summary>{t('详细信息')}</summary>
                  {l.detail}
                </details>
              )}
            </div>
          ))}
        {account && sync.conflicts.length > 0 && (
          <div className="sync-choose">
            {/* 旧版本升级后的首次同步可能列出几十项:超过 3 项给批量按钮,列表限高滚动 */}
            {sync.conflicts.length > 3 && (
              <div className="bgm-acc sync-all">
                <span>{t('{n} 项记录需要选择', { n: sync.conflicts.length })}</span>
                {(['local', 'remote'] as const).map((side) => (
                  <button key={side} className="iconbtn" onClick={() => resolveAll(side)}>
                    {t(side === 'local' ? '全部保留本机' : '全部保留 Bangumi')}
                  </button>
                ))}
              </div>
            )}
            <div className="sync-list">
              {sync.conflicts.map((c) => (
                <div key={`${c.id}-${c.field}`} className="sync-item">
                  <div>{t('《{name}》的{field}不一致：', { name: nameOf(c.id), field: conflictField(c) })}</div>
                  <div className="bgm-acc">
                    {(['local', 'remote'] as const).map((side) => (
                      <button key={side} className="iconbtn" onClick={() => onResolve(c, side)}>
                        {t(side === 'local' ? '保留本机：{v}' : '保留 Bangumi：{v}', { v: conflictValue(c, side) })}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {!account && (
          <div className="set-sub">
            {oauth && <>{t('使用 Bangumi 登录时，需先在 bgm.tv 域名下登录。')}</>}
            {t('访问令牌的生成页面：')}{' '}
            <a href="https://next.bgm.tv/demo/access-token" target="_blank" rel="noreferrer">
              next.bgm.tv/demo/access-token
            </a>
            <br />
            {t(
              '令牌仅保存在本机浏览器中，不会写入备份文件。登录后，追番状态和进度与 Bangumi 收藏双向同步；两边不一致时逐项比较，保留较新的内容，无法判断时由你选择。在本站取消追番不会删除 Bangumi 收藏。Bangumi 中标为“搁置”的番剧不会显示在“我的课表”中。',
            )}
          </div>
        )}

        <h3 className="set-h">{t('显示')}</h3>
        <div className="set-row">
          <span className="lbl">{t('主题')}</span>
          <span className="seg small" role="group" aria-label={t('主题')}>
            {THEMES.map(([k, label]) => (
              <button key={k} className={settings.theme === k ? 'on' : ''} aria-pressed={settings.theme === k} onClick={() => onChange({ theme: k })}>
                {t(label)}
              </button>
            ))}
          </span>
        </div>

        <div className="set-row">
          <span className="lbl">{t('语言')}</span>
          <span className="seg small" role="group" aria-label={t('语言')}>
            {LANGS.map(([k, label]) => (
              <button key={k} className={settings.lang === k ? 'on' : ''} aria-pressed={settings.lang === k} onClick={() => onChange({ lang: k })}>
                {label}
              </button>
            ))}
          </span>
        </div>

        <div className="set-row">
          <span className="lbl">{t('每周起始日')}</span>
          <span className="seg small" role="group" aria-label={t('每周起始日')}>
            <button className={settings.weekStart === 1 ? 'on' : ''} aria-pressed={settings.weekStart === 1} onClick={() => onChange({ weekStart: 1 })}>
              {wdFull(1)}
            </button>
            <button className={settings.weekStart === 7 ? 'on' : ''} aria-pressed={settings.weekStart === 7} onClick={() => onChange({ weekStart: 7 })}>
              {wdFull(7)}
            </button>
          </span>
        </div>

        <div className="set-row">
          <span className="lbl">{t('凌晨时段')}</span>
          <span className="seg small" role="group" aria-label={t('凌晨时段')}>
            <button
              className={settings.lateNightCutoff > 0 ? 'on' : ''}
              aria-pressed={settings.lateNightCutoff > 0}
              onClick={() => settings.lateNightCutoff === 0 && onChange({ lateNightCutoff: 2 })}
            >
              {t('计入前一天')}
            </button>
            <button
              className={settings.lateNightCutoff === 0 ? 'on' : ''}
              aria-pressed={settings.lateNightCutoff === 0}
              onClick={() => onChange({ lateNightCutoff: 0 })}
            >
              {t('按实际日期')}
            </button>
          </span>
          {settings.lateNightCutoff > 0 && (
            <Dropdown
              className="cut-sel"
              title={t('计入前一天的截止时间')}
              value={String(settings.lateNightCutoff)}
              onChange={(v) => onChange({ lateNightCutoff: +v })}
              groups={[{ options: [1, 2, 3, 4, 5, 6].map((h) => ({ value: String(h), label: t('{h}:00 之前（最晚显示为 {e}:59）', { h, e: 23 + h }) })) }]}
            />
          )}
        </div>

        <h3 className="set-h">{t('好友')}</h3>
        <div className="set-row">
          <span className="lbl">{t('用户名')}</span>
          <span className="friend-add">
            <input
              value={name}
              aria-label={t('Bangumi 用户名')}
              placeholder={t('Bangumi 用户名')}
              title={t('用户名为个人主页链接的末段')}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addFriend()}
            />
            <button className="iconbtn" onClick={addFriend}>
              {t('添加')}
            </button>
          </span>
        </div>
        {settings.friends.map((f) => (
          <div key={f} className="friend-item">
            <button className="rm" aria-label={t('移除好友 {name}', { name: f })} onClick={() => onChange({ friends: settings.friends.filter((x) => x !== f) })}>
              ✕
            </button>
            <span>{f}</span>
            {friendErrors[f] && (
              <span className="err" role="alert">
                {t(friendErrorText(friendErrors[f]))}
              </span>
            )}
          </div>
        ))}

        <h3 className="set-h">{t('数据')}</h3>
        <div className="set-row">
          <span className="lbl">{t('导出')}</span>
          <button className="iconbtn" onClick={onExportIcs}>
            {t('导出追番日历（.ics）')}
          </button>
        </div>

        <div className="set-row">
          <span className="lbl">{t('备份')}</span>
          {/* 换浏览器、清除缓存前先导出 */}
          <button className="iconbtn" onClick={() => downloadBackup(backup)}>
            {t('导出追番数据')}
          </button>
          <button className="iconbtn" onClick={() => fileRef.current?.click()}>
            {t('导入追番数据…')}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            aria-label={t('导入追番数据…')}
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) importBackup(f)
              e.target.value = ''
            }}
          />
        </div>

        <div className="set-row">
          <span className="lbl">{t('缓存')}</span>
          <button
            className="iconbtn"
            onClick={() => {
              void clearApiCache().then(() => location.reload())
            }}
          >
            {t('清除缓存并刷新')}
          </button>
        </div>

        <div className="set-row">
          <span className="lbl">{t('更多')}</span>
          <button className="iconbtn" onClick={onAbout}>
            {t('关于')}
          </button>
          {BGM_DOMAINS.map((d) => (
            <a key={d} className="iconbtn" href={`https://${d}`} target="_blank" rel="noreferrer">
              {d}
            </a>
          ))}
        </div>

        <div className="set-note">
          {t('数据来自 Bangumi、bangumi-data、yuc.wiki 和')}{' '}
          <a href="https://bgm.wiki" target="_blank" rel="noreferrer">
            番組維基 bgm.wiki
          </a>
          {t('。yuc.wiki 的季度新番表经 AI 和人工复核后导入。')}
          <br />
          {t('追番记录保存在本机浏览器中，清除浏览器数据后将丢失。登录 Bangumi 后可同步。')}
          <br />
          {t('好友进度来自对方在 Bangumi 公开的“在看”收藏，最多延迟 1 小时。')}
        </div>
      </div>
    </div>
  )
}
