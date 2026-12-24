import { useEffect, useLayoutEffect, useRef, useState } from 'react'

const DELAY_MS = 250
const GAP = 6

/** One for the whole window. Shows the data-tip of the element under the pointer or with the keyboard focus. */
export function Tooltip() {
  const [target, setTarget] = useState<{ text: string; box: DOMRect } | null>(null)
  const tip = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let current: Element | null = null
    const hide = (): void => { clearTimeout(timer); current = null; setTarget(null) }
    const show = (e: Event): void => {
      const el = (e.target as Element).closest?.('[data-tip]') ?? null
      if (el === current) return
      hide()
      const text = el?.getAttribute('data-tip')
      if (!el || !text || (e.type === 'focusin' && !el.matches(':focus-visible'))) return
      current = el
      timer = setTimeout(() => { if (el.isConnected) setTarget({ text, box: el.getBoundingClientRect() }) }, DELAY_MS)
    }
    const events = [['pointerover', show], ['focusin', show], ['pointerdown', hide], ['keydown', hide], ['wheel', hide], ['focusout', hide]] as const
    events.forEach(([name, f]) => document.addEventListener(name, f, { passive: true }))
    return () => events.forEach(([name, f]) => document.removeEventListener(name, f))
  }, [])

  useLayoutEffect(() => {
    if (!target || !tip.current) return
    const { width, height } = tip.current.getBoundingClientRect()
    const { box } = target
    const below = box.bottom + GAP + height < innerHeight
    tip.current.style.left = `${Math.min(innerWidth - width - GAP, Math.max(GAP, box.left + box.width / 2 - width / 2))}px`
    tip.current.style.top = `${below ? box.bottom + GAP : box.top - GAP - height}px`
  }, [target])

  return target && <div ref={tip} className="tooltip" role="tooltip">{target.text}</div>
}
