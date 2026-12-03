import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const configSource = ts.createSourceFile('nuxt.config.ts',
  readFileSync(new URL('../../nuxt.config.ts', import.meta.url), 'utf8'),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const configExport = configSource.statements.find(ts.isExportAssignment)
assert.ok(configExport && ts.isCallExpression(configExport.expression))
const configObject = configExport.expression.arguments[0]
assert.ok(ts.isObjectLiteralExpression(configObject))
const nitroProperty = configObject.properties.find((property) =>
  ts.isPropertyAssignment(property) && property.name.getText(configSource) === 'nitro')
assert.ok(nitroProperty && ts.isPropertyAssignment(nitroProperty))

const loadNitroOptions = (env: Record<string, string>) => runInNewContext(
  `(${nitroProperty.initializer.getText(configSource)})`,
  { process: { env }, ssrInlineLyricPackages: [] }
)

const require = createRequire(import.meta.url)
const nuxtRequire = createRequire(require.resolve('nuxt/package.json'))
const serverRequire = createRequire(nuxtRequire.resolve('@nuxt/nitro-server'))
const nitroPackage = pathToFileURL(serverRequire.resolve('nitropack/package.json'))
const nitroRequire = createRequire(nitroPackage)
const { createNitro } = await import(new URL('./dist/core/index.mjs', nitroPackage).href)
const { getRollupConfig } = await import(new URL('./dist/rollup/index.mjs', nitroPackage).href)
const { rollup } = await import(pathToFileURL(nitroRequire.resolve('rollup')).href)

for (const [preset, env] of [
  ['node-server', {}],
  ['vercel', { VERCEL: '1' }],
  ['netlify', { NETLIFY: 'true' }]
] as const) {
  test(`${preset} 构建的嵌套模块入口可独立加载`, async (t) => {
    const config = loadNitroOptions(env)
    assert.equal(config.preset, preset)
    const rootDir = await mkdtemp(join(tmpdir(), 'voicehub-nitro-timing-'))
    const nitro = await createNitro({
      rootDir, preset, timing: config.timing, dev: false,
      compatibilityDate: '2026-01-30', logLevel: 0, imports: false
    })
    t.after(async () => {
      await nitro.close()
      await rm(rootDir, { recursive: true, force: true })
    })
    // 使用安装版本的计时插件，覆盖根入口与 node_modules 下的嵌套入口。
    const timingPlugins = getRollupConfig(nitro).plugins.flat().filter((plugin) => plugin?.name === 'timing')
    const bundle = await rollup({
      input: ['root-entry', 'vue-entry'],
      plugins: [
        {
          name: 'test-entries',
          resolveId: (id) => id,
          load: (id) => id === 'root-entry' ? 'export const ready = true' : 'export const version = "fixture"'
        },
        ...timingPlugins
      ]
    })
    t.after(() => bundle.close())
    await bundle.write({
      dir: join(rootDir, 'output'), format: 'esm',
      entryFileNames: (chunk) => chunk.name === 'root-entry' ? 'index.mjs' : 'node_modules/vue/index.mjs'
    })
    for (const entry of ['index.mjs', 'node_modules/vue/index.mjs']) {
      const entryUrl = pathToFileURL(join(rootDir, 'output', entry)).href
      const result = spawnSync(process.execPath, ['--input-type=module', '-e',
        `await import(${JSON.stringify(entryUrl)})`], { encoding: 'utf8', timeout: 10000 })
      assert.equal(result.status, 0, `${preset}/${entry}: ${result.error || result.stderr}`)
    }
  })
}
