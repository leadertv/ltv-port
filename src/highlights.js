import { state } from './ui.js'
// Ranges only affect painting. Keep the PTY byte stream and xterm's scrollback untouched.
const levels = new Map()
const keywords = new Map(
  Object.entries({
    danger: 'ERR ERROR FATAL CRITICAL PANIC EMERG FAILURE FAILED FAIL EXCEPTION DENIED ОШИБКА ОШИБКИ СБОЙ',
    warning: 'WARN WARNING ALERT CAUTION TIMEOUT RETRY ПРЕДУПРЕЖДЕНИЕ ВНИМАНИЕ',
    good: 'OK SUCCESS SUCCEEDED PASSED READY CONNECTED DONE УСПЕХ ГОТОВО',
    info: 'INFO NOTICE ИНФО',
    debug: 'DEBUG TRACE VERBOSE',
  }).flatMap(([level, tokens]) => tokens.split(' ').map((word) => [word, level])),
)
if (globalThis.Highlight && CSS.highlights) {
  for (const name of new Set(keywords.values())) {
    const layer = new Highlight()
    CSS.highlights.set('ltv-' + name, layer)
    levels.set(name, layer)
  }
}
function settings() {
  return {
    line: localStorage.lineHighlight !== 'off',
    words: localStorage.logHighlight !== 'off' && levels.size > 0,
  }
}
function watchOutput(s) {
  const term = s.term,
    rows = s.mount.querySelector('.xterm-rows')
  if (!rows) return { schedule() {}, dispose() {} }
  let timer = 0,
    frame = 0,
    last = 0,
    marked = null,
    dead = false
  const tracked = new Map()
  const forget = (row) => {
    const item = tracked.get(row)
    if (!item) return
    for (const [layer, range] of item.ranges) layer.delete(range)
    tracked.delete(row)
  }
  function clear() {
    marked?.classList.remove('input-row')
    marked = null
    for (const row of tracked.keys()) forget(row)
  }
  function scan(row) {
    const text = row.textContent
    const item = tracked.get(row)
    if (
      item &&
      text === item.text &&
      item.first === row.firstChild &&
      item.ranges.every(
        ([, r]) => r.startContainer.nodeType === 3 && r.endContainer.nodeType === 3 && !r.collapsed,
      )
    )
      return
    forget(row)
    const ranges = []
    tracked.set(row, { text, first: row.firstChild, ranges })
    const words = [...text.matchAll(/[\p{L}\d_]+/gu)].filter((m) => keywords.has(m[0].toUpperCase()))
    if (!words.length) return
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode(),
      start = 0
    function seek(offset, atEnd) {
      while (node && (start + node.length < offset || (!atEnd && start + node.length === offset))) {
        start += node.length
        node = walker.nextNode()
      }
      return node
    }
    for (const word of words.slice(0, 32)) {
      if (!seek(word.index, false)) break
      const range = new Range()
      range.setStart(node, word.index - start)
      const end = word.index + word[0].length
      if (!seek(end, true)) break
      range.setEnd(node, end - start)
      const layer = levels.get(keywords.get(word[0].toUpperCase()))
      layer.add(range)
      ranges.push([layer, range])
    }
  }
  function paint() {
    frame = 0
    last = performance.now()
    if (dead) return
    const active = term.buffer.active
    if (active.type !== 'normal' || s.el.hidden || !s.mount.clientHeight) {
      clear()
      return
    }
    const { line, words } = settings()
    const next =
      line && !s.closed && active.viewportY === active.baseY ? rows.children[active.cursorY] : null
    if (marked !== next) {
      marked?.classList.remove('input-row')
      marked = next
    }
    marked?.classList.add('input-row')
    for (const row of tracked.keys()) if (!words || row.parentElement !== rows) forget(row)
    if (words) for (const row of rows.children) scan(row)
  }
  function schedule() {
    if (dead || frame || timer) return
    if (term.buffer.active.type === 'alternate' || s.el.hidden) {
      clear()
      return
    }
    timer = setTimeout(
      () => {
        timer = 0
        frame = requestAnimationFrame(paint)
      },
      Math.max(0, last + 65 - performance.now()),
    )
  }
  const listeners = [
    term.onRender(schedule),
    term.onScroll(schedule),
    term.onCursorMove(schedule),
    term.buffer.onBufferChange(() => {
      clear()
      schedule()
    }),
  ]
  return {
    schedule,
    dispose() {
      dead = true
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      clear()
      listeners.forEach((l) => l.dispose())
    },
  }
}
function refreshHighlights() {
  for (const s of state.sessions) s.highlight?.schedule()
}
export { watchOutput, settings as highlights, refreshHighlights }
