import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { build } from 'esbuild'
import { ref } from 'vue'

const require = createRequire(import.meta.url)
const root = path.resolve(import.meta.dirname, '../..')

async function loadSiteConfig() {
  const state = {
    organizationLabels: ref<Record<string, unknown>>({}),
    fetch: async () => ({ ok: true, json: async () => ({}) }) as Response
  }
  const mocks: Record<string, string> = {
    '~/utils/oauth': 'export const getAggregateOAuthLoginTypesOrDefault=()=>[];export const getProviderDisplayName=()=>""',
    '~/utils/esaCaptcha': 'export const parseEsaCaptchaScenes=()=>[]',
    '~/composables/useTheme': 'export const useTheme=()=>({isDark:{value:false}});export const applyThemeConfig=()=>{};export const clearSsrAccentLink=()=>{}',
    '~/utils/locale': 'export const useOrganizationLabelConfig=()=>__state.organizationLabels'
  }
  const bundle = await build({
    entryPoints: [path.join(root, 'app/composables/useSiteConfig.js')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['vue'],
    plugins: [{
      name: '站点配置依赖替身',
      setup(builder) {
        builder.onResolve({ filter: /^~\// }, args => ({ path: args.path, namespace: 'mock' }))
        builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'js' }))
      }
    }]
  })
  const module = { exports: {} as { useSiteConfig: () => any } }
  const context = vm.createContext({
    module,
    exports: module.exports,
    require,
    __state: state,
    fetch: (...args: unknown[]) => state.fetch(...args),
    console: { log() {}, warn() {}, error() {} }
  })
  new vm.Script(bundle.outputFiles[0]!.text).runInContext(context)
  return { api: module.exports.useSiteConfig(), state }
}

test('站点配置刷新失败时组织显示名称同步回退默认值', async () => {
  const { api, state } = await loadSiteConfig()
  state.fetch = async () => ({
    ok: true,
    json: async () => ({ siteTitle: '自定义站点', organizationLabelZh: '部门', organizationLabelEn: 'Department' })
  }) as Response
  await api.fetchSiteConfig()
  assert.deepEqual({ ...state.organizationLabels.value }, { organizationLabelZh: '部门', organizationLabelEn: 'Department' })

  state.fetch = async () => { throw new Error('模拟刷新失败') }
  await api.fetchSiteConfig()
  assert.deepEqual({ ...state.organizationLabels.value }, {})
  assert.equal(api.siteTitle.value, '校园广播站点歌系统')

  api.setSiteConfigData({ siteTitle: '新配置未包含组织名称' })
  assert.deepEqual({ ...state.organizationLabels.value }, { organizationLabelZh: '', organizationLabelEn: '' })
})
