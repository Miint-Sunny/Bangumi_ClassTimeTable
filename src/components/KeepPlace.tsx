import { Component, createRef, type ReactNode } from 'react'
import { measureStickyOffset, observeStickyOffset } from '../lib/stickyOffset'

interface Props {
  on: readonly unknown[] // 这几个值一变,行数、行高或列宽就会变
  anchor?: number | null // 侧栏正在显示的番剧:它在屏幕上时以它为准
  children: ReactNode
}

interface Place {
  sel: string // 以哪个元素为准
  m: number // 那一行的时刻;那一行没有了,就用它后面最近的一行
  y: number // 它离滚动区顶边多远
}

const SLIDE = 300 // 侧栏开合的过渡时长,略放宽

/**
 * 课表的滚动区。筛选会增减行、开合侧栏会改变列宽和行高,直接换内容时整张表会上下跳。
 * 换之前记下一个位置:被点的那部番剧 → 当前时间线 → 屏幕上最上面一行,换完把它放回原处;
 * 侧栏开合有过渡,过渡期间每一帧都放一次。
 * 内容变短、放不回去时尽量靠近,之后换回来仍回到原来的位置。
 */
export default class KeepPlace extends Component<Props> {
  private box = createRef<HTMLDivElement>()
  private held: (Place & { top: number }) | null = null
  private pin: Place | null = null
  private timer = 0
  private ro?: ResizeObserver
  private sticky?: ReturnType<typeof observeStickyOffset>

  componentDidMount() {
    this.sticky = observeStickyOffset(this.box.current!)
    this.ro = new ResizeObserver(() => this.pin && this.put(this.pin))
    this.ro.observe(this.box.current!)
  }
  componentWillUnmount() {
    this.sticky?.disconnect()
    this.ro?.disconnect()
    clearTimeout(this.timer)
  }

  private y = (el: Element) => el.getBoundingClientRect().top - this.box.current!.getBoundingClientRect().top
  private seen = (el: Element) => {
    const box = this.box.current!
    const y = this.y(el)
    return y >= measureStickyOffset(box).top && y < box.clientHeight
  }
  private rows = () => [...this.box.current!.querySelectorAll<HTMLElement>('[data-m]')]

  private put(p: Place) {
    const box = this.box.current!
    const rows = this.rows()
    const el = box.querySelector(p.sel) ?? rows.find((r) => Number(r.dataset.m) >= p.m) ?? rows.at(-1)
    if (el) box.scrollTop += this.y(el) - p.y
  }

  getSnapshotBeforeUpdate(prev: Props): Place | null {
    const box = this.box.current
    if (!box || this.props.on.every((x, i) => x === prev.on[i])) return null
    const id = this.props.anchor ?? prev.anchor
    const card = id == null ? null : box.querySelector(`[data-id="${id}"]`)
    if (card && this.seen(card)) return { sel: `[data-id="${id}"]`, m: 0, y: this.y(card) }
    if (this.held && Math.abs(box.scrollTop - this.held.top) < 1) return this.held // 上次放好后没再滚动过
    const visible = this.rows().filter(this.seen)
    const pool = visible.length ? visible : this.rows().filter((r) => this.y(r) >= 0 && this.y(r) < box.clientHeight)
    const row = pool.sort((a, b) => Number(!!b.dataset.now) - Number(!!a.dataset.now))[0]
    return row ? { sel: row.dataset.now ? '[data-now]' : `[data-m="${row.dataset.m}"]`, m: Number(row.dataset.m), y: this.y(row) } : null
  }

  componentDidUpdate(_prev: Props, _state: unknown, place: Place | null) {
    this.sticky?.sync()
    if (!place) return
    this.put(place)
    this.pin = place
    this.held = { ...place, top: this.box.current!.scrollTop }
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => {
      this.pin = null
      if (this.held && this.box.current) this.held.top = this.box.current.scrollTop
    }, SLIDE)
  }

  render() {
    return (
      <div className="view-area" ref={this.box} onWheel={() => (this.pin = null)} onTouchMove={() => (this.pin = null)}>
        {this.props.children}
      </div>
    )
  }
}
