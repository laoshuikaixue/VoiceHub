import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transform } from 'esbuild'
import { compileScript, parse } from 'vue/compiler-sfc'
import * as Vue from 'vue'
import { getBeijingDateString } from '../../app/utils/timeUtils.ts'
import * as zh from '../../app/utils/locale/zh-CN.ts'
import * as en from '../../app/utils/locale/en-US.ts'

const file = new URL('../../app/components/year-review/YearReviewPrompt.vue', import.meta.url)
const descriptor = parse(readFileSync(file, 'utf8')).descriptor
const compiled = compileScript(descriptor, { id: 'year-review-prompt', inlineTemplate: true })
const { code } = await transform(compiled.content, { loader: 'js', format: 'cjs' })
const flush = async () => {
  for (let i = 0; i < 8; i++) await Vue.nextTick()
}

function storage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value)
  }
}

class Node {
  props: Record<string, any> = {}
  style: Record<string, string> = {}
  children: Node[] = []
  parent: Node | null = null
  text = ''
  type: string
  document: any
  constructor(type: string, document: any) {
    this.type = type
    this.document = document
    Vue.markRaw(this)
  }
  get isConnected(): boolean {
    return this.type === 'body' || this.type === 'root' || this.parent?.isConnected === true
  }
  focus() {
    this.document.activeElement = this
  }
  querySelectorAll() {
    return walk(this).filter(
      (node) => node.type === 'button' || (node.type === 'a' && node.props.href)
    )
  }
}
const walk = (node: Node): Node[] => [node, ...node.children.flatMap(walk)]

function harness(t: any, options: Record<string, any> = {}) {
  let now = options.now || '2026-12-19T00:00:00Z'
  const local = options.local || storage()
  const session = options.session || storage()
  const props = Vue.reactive({ userId: 7, ready: true, blocked: false, ...options.props })
  const notification = Vue.ref(null)
  const loading = Vue.ref(false)
  const closing = Vue.ref(false)
  const legal = Vue.ref(false)
  const locale = Vue.ref(options.language === 'en' ? en.yearReview : zh.yearReview)
  const listeners = new Map<string, () => void>()
  let mutation = () => {}
  const timers = new Map<number, () => void>()
  let timerId = 0
  const doc: any = {
    visibilityState: 'visible',
    activeElement: null,
    addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
    querySelector: () => (otherModal ? new Node('dialog', doc) : null)
  }
  doc.body = new Node('body', doc)
  doc.body.style.overflow = 'auto'
  const previousFocus = new Node('button', doc)
  previousFocus.parent = doc.body
  doc.activeElement = previousFocus
  let otherModal = false
  const renderer = Vue.createRenderer<Node, Node>({
    createElement: (type) => new Node(type, doc),
    createText: (text) => Object.assign(new Node('text', doc), { text }),
    createComment: () => new Node('comment', doc),
    setText: (node, text) => {
      node.text = text
    },
    setElementText: (node, text) => {
      node.text = text
    },
    parentNode: (node) => node.parent,
    nextSibling: (node) => node.parent?.children[node.parent.children.indexOf(node) + 1] || null,
    patchProp: (node, key, _old, value) => {
      node.props[key] = value
    },
    querySelector: () => doc.body,
    insert(node, parent, anchor) {
      if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
      node.parent = parent
      const i = anchor ? parent.children.indexOf(anchor) : -1
      if (i < 0) parent.children.push(node)
      else parent.children.splice(i, 0, node)
    },
    remove(node) {
      if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
      node.parent = null
    }
  })
  const module = { exports: {} as any }
  const context = vm.createContext({
    module,
    exports: module.exports,
    document: doc,
    window: { localStorage: local, sessionStorage: session },
    MutationObserver: class {
      constructor(fn: () => void) {
        mutation = fn
      }
      observe() {}
      disconnect() {
        mutation = () => {}
      }
    },
    setTimeout: (fn: () => void) => {
      timers.set(++timerId, fn)
      return timerId
    },
    clearTimeout: (id: number) => timers.delete(id),
    setInterval: () => 1,
    clearInterval: () => {},
    require(name: string) {
      if (name === 'vue')
        return {
          ...Vue,
          Transition: {
            inheritAttrs: false,
            setup: (_: any, ctx: any) => () => ctx.slots.default?.()
          }
        }
      if (name.endsWith('Icon.vue'))
        return { __esModule: true, default: { render: () => Vue.h('svg') } }
      if (name.endsWith('useImportantNotification'))
        return { useImportantNotification: () => ({ notification, loading, closing }) }
      if (name.endsWith('useLegalConsentPrompt'))
        return { useLegalConsentPrompt: () => ({ visible: legal }) }
      if (name.endsWith('useSyncedTime')) return { getSyncedDate: () => new Date(now) }
      if (name.endsWith('timeUtils')) return { getBeijingDateString }
      if (name.endsWith('useLocaleText'))
        return {
          useLocaleText: () => ({ format: (value: any, _: string, year: number) => value(year) })
        }
      if (name.endsWith('/locale'))
        return { useLocale: () => ({ yearReview: locale, common: Vue.ref({ close: '关闭' }) }) }
      throw new Error(`未隔离的依赖：${name}`)
    }
  })
  new vm.Script(code).runInContext(context)
  const root = new Node('root', doc)
  const app = renderer.createApp({ setup: () => () => Vue.h(module.exports.default, props) })
  app.component('NuxtLink', {
    props: ['to'],
    setup: (props: any, ctx: any) => () => Vue.h('a', { href: props.to }, ctx.slots.default?.())
  })
  app.mount(root)
  let mounted = true
  const unmount = () => {
    if (mounted) {
      mounted = false
      app.unmount()
    }
  }
  t.after(unmount)
  const nodes = () => [...walk(root), ...walk(doc.body)]
  const find = (cls: string) =>
    nodes().find((node) =>
      String(node.props.class || '')
        .split(' ')
        .includes(cls)
    )
  const fire = async () => {
    await flush()
    for (const [id, fn] of [...timers]) {
      timers.delete(id)
      fn()
    }
    await flush()
  }
  const click = async (cls: string) => {
    const node = find(cls)
    assert.ok(node, cls)
    node.props.onClick()
    await flush()
  }
  return {
    props,
    notification,
    loading,
    legal,
    locale,
    local,
    session,
    doc,
    previousFocus,
    find,
    fire,
    click,
    unmount,
    listeners,
    setDate: async (value: string) => {
      now = value
      listeners.get('visibilitychange')?.()
      await flush()
    },
    setOtherModal: async (value: boolean) => {
      otherModal = value
      mutation()
      await flush()
    }
  }
}

test('12 月登录用户在首页就绪后自动提示，未登录和加载中不显示', async (t) => {
  const f = harness(t, { props: { userId: null, ready: false } })
  await f.fire()
  assert.equal(f.find('review-entry'), undefined)
  assert.equal(f.find('review-dialog'), undefined)
  f.props.userId = 7
  await f.fire()
  assert.equal(f.find('review-entry'), undefined)
  f.props.ready = true
  await f.fire()
  assert.ok(f.find('review-entry'))
  assert.ok(f.find('review-dialog'))
  assert.equal(f.find('review-view')?.props.href, '/year-review')
  assert.equal(f.doc.body.style.overflow, 'hidden')
  assert.equal(f.doc.activeElement, f.find('review-view'))
})

test('非 12 月只显示手动报告入口，北京时间月界决定自动提示', async (t) => {
  const f = harness(t, { now: '2026-11-30T15:59:59Z' })
  await f.fire()
  assert.ok(f.find('review-entry'))
  assert.equal(f.find('review-dialog'), undefined)
  await f.setDate('2026-11-30T16:00:00Z')
  await f.fire()
  assert.ok(f.find('review-dialog'))
})

test('稍后再看仅记住本会话，返回首页仍可通过入口查看', async (t) => {
  const f = harness(t)
  await f.fire()
  await f.click('review-later')
  assert.equal(f.find('review-dialog'), undefined)
  assert.ok(f.find('entry-link'))
  assert.equal(f.session.getItem('voicehub_year_review_hint:7:2026'), 'true')
  assert.equal(f.local.getItem('voicehub_year_review_hint:7:2026'), null)
  assert.equal(f.doc.body.style.overflow, 'auto')
  assert.equal(f.doc.activeElement, f.previousFocus)
  f.unmount()
  const returned = harness(t, { local: f.local, session: f.session })
  await returned.fire()
  assert.equal(returned.find('review-dialog'), undefined)
})

test('今年不再提示与查看报告按账号、年份持久化，旧全站标记不影响新报告', async (t) => {
  const local = storage()
  local.setItem('voicehub_year_review_hint_shown', 'true')
  const f = harness(t, { local })
  await f.fire()
  assert.ok(f.find('review-dialog'))
  await f.click('review-dismiss')
  assert.equal(local.getItem('voicehub_year_review_hint:7:2026'), 'true')
  f.unmount()
  const returned = harness(t, { local })
  await returned.fire()
  assert.equal(returned.find('review-dialog'), undefined)
  returned.props.userId = 8
  await returned.fire()
  assert.ok(returned.find('review-dialog'))
  await returned.click('review-view')
  assert.equal(local.getItem('voicehub_year_review_hint:8:2026'), 'true')
  await returned.setDate('2027-12-01T00:00:00Z')
  await returned.fire()
  assert.ok(returned.find('review-dialog'))
})

test('重要通知、条款、其他弹窗和密码提示优先，结束后再显示年度提示', async (t) => {
  const f = harness(t, { props: { blocked: true } })
  await f.fire()
  assert.equal(f.find('review-dialog'), undefined)
  f.props.blocked = false
  f.loading.value = true
  await f.fire()
  assert.equal(f.find('review-dialog'), undefined)
  f.loading.value = false
  f.legal.value = true
  await f.fire()
  assert.equal(f.find('review-dialog'), undefined)
  f.legal.value = false
  await f.setOtherModal(true)
  await f.fire()
  assert.equal(f.find('review-dialog'), undefined)
  await f.setOtherModal(false)
  await f.fire()
  assert.ok(f.find('review-dialog'))
  f.notification.value = { id: 1 } as any
  await flush()
  assert.equal(f.find('review-dialog'), undefined)
  assert.equal(f.doc.body.style.overflow, 'auto')
  f.notification.value = null
  await f.fire()
  assert.ok(f.find('review-dialog'))
})

test('退出登录关闭提示，存储不可用时仍可关闭，卸载恢复页面状态', async (t) => {
  const broken = {
    getItem() {
      throw new Error('blocked')
    },
    setItem() {
      throw new Error('blocked')
    }
  }
  const f = harness(t, { local: broken, session: broken })
  await f.fire()
  await f.click('review-close')
  await f.fire()
  assert.equal(f.find('review-dialog'), undefined)
  f.props.userId = 8
  await f.fire()
  assert.ok(f.find('review-dialog'))
  f.props.userId = null
  await flush()
  assert.equal(f.find('review-entry'), undefined)
  assert.equal(f.find('review-dialog'), undefined)
  f.props.userId = 9
  await f.fire()
  f.unmount()
  assert.equal(f.doc.body.style.overflow, 'auto')
  assert.equal(f.listeners.size, 0)
})

test('任一种存储失败时另一种仍能记忆关闭状态', async (t) => {
  const broken = {
    getItem() {
      throw new Error('blocked')
    },
    setItem() {
      throw new Error('blocked')
    }
  }
  const session = storage()
  session.setItem('voicehub_year_review_hint:7:2026', 'true')
  const f = harness(t, { local: broken, session })
  await f.fire()
  assert.equal(f.find('review-dialog'), undefined)
  f.unmount()
  const local = storage()
  const g = harness(t, { local, session: broken })
  await g.fire()
  await g.click('review-dismiss')
  assert.equal(local.getItem('voicehub_year_review_hint:7:2026'), 'true')
})

test('提示支持键盘关闭与焦点循环，双语动态年份保持一致', async (t) => {
  const f = harness(t, { language: 'en' })
  await f.fire()
  const title = walk(f.doc.body).find((node) => node.props.id === 'year-review-prompt-title')
  assert.equal(title?.text, en.yearReview.hintTitle(2026))
  f.locale.value = zh.yearReview as any
  await flush()
  assert.equal(title?.text, zh.yearReview.hintTitle(2026))
  const keys = Object.keys(zh.yearReview)
    .filter((key) => key.startsWith('hint'))
    .sort()
  assert.deepEqual(
    keys,
    Object.keys(en.yearReview)
      .filter((key) => key.startsWith('hint'))
      .sort()
  )
  const elements = f.find('review-dialog')!.querySelectorAll()
  const overlay = f.find('review-overlay')!
  let prevented = 0
  elements[elements.length - 1].focus()
  overlay.props.onKeydown({ key: 'Tab', preventDefault: () => prevented++ })
  assert.ok(f.doc.activeElement === elements[0])
  overlay.props.onKeydown({ key: 'Tab', shiftKey: true, preventDefault: () => prevented++ })
  assert.ok(f.doc.activeElement === elements[elements.length - 1])
  overlay.props.onKeydown({
    key: 'Escape',
    preventDefault: () => prevented++,
    stopPropagation() {}
  })
  await flush()
  assert.equal(f.find('review-dialog'), undefined)
  assert.equal(prevented, 3)
})
