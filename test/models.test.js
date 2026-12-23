import assert from 'node:assert/strict'
import { test } from 'node:test'
import TongjiBalance from '../index.js'
import { ModelSync } from '../lib/models.js'

const listing = (...data) => ({ status: 200, body: { data } })
const keyRef = 'TONGJI_API_KEY'

function host(t) {
  const profile = {
    api: 'openai-completions', apiKeyEnv: keyRef, baseURL: 'https://agi.tongji.edu.cn/v1',
    models: [{ id: 'Base', name: 'My model', maxTokens: 321 }],
  }
  const row = {
    ns: 'llm-pi-ai', revision: 1, base: { providers: { tongji: structuredClone(profile) } },
    value: { providers: { tongji: profile, other: { untouched: true } } },
  }
  const settings = {
    describe: () => [structuredClone(row)],
    mutate(ns, ops, revision) {
      assert.equal(ns, row.ns)
      if (revision !== row.revision) throw Object.assign(new Error(), { code: 'SETTINGS_CONFLICT' })
      for (const { path, value } of ops) {
        const target = path.slice(0, -1).reduce((v, k) => v[k], row.value)
        target[path.at(-1)] = value
      }
      row.revision++
    },
  }
  const llm = { listModels: () => row.value.providers.tongji.models }
  const ctx = {
    key: 'fake-key', calls: 0, row, profile, llm,
    credentials: { resolve: (ref) => ({ value: ref === keyRef && ctx.key }), readRecord: () => undefined },
    get: (name) => ({ settings, llm })[name],
    on: (_, callback) => { ctx.changed = callback },
    effect: (init) => { ctx.dispose = init(); t.after(ctx.dispose) },
  }
  return ctx
}

function setup(t, fetch = () => listing({ id: 'Chat' })) {
  const ctx = host(t)
  ctx.sync = new ModelSync(ctx, (...args) => { ctx.calls++; return fetch(...args) }, () => {})
  return ctx
}

test('严格注入下可启用余额服务，等宿主就绪后自动同步，支持手动同步与卸载', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const fixture = host(t)
  const startup = Promise.withResolvers()
  const services = { loader: { await: () => startup.promise } }
  const disposers = []
  const ctx = new Proxy({
    get: (name) => services[name],
    provide: (name, service) => { services[name] = service },
    on: fixture.on,
    effect: (init) => disposers.push(init()),
  }, {
    get(target, name) {
      if (Object.hasOwn(target, name)) return target[name]
      if (TongjiBalance.inject.includes(name)) return fixture[name]
      throw new Error(`cannot get property "${String(name)}" without inject`)
    },
  })
  const plugin = new TongjiBalance(ctx)
  assert.equal(services.tongjiBalance, plugin)
  plugin.models.fetchModels = async () => listing({ id: 'Model-' + ++fixture.calls })
  assert.equal((await plugin.refreshBalance()).status, 'unconfigured')
  assert.equal(fixture.calls, 0)
  services.settings = fixture.get('settings')
  services.llm = fixture.llm
  startup.resolve()
  assert.deepEqual((await plugin.checkModelConnection(false)).added, ['Model-1'])
  assert.deepEqual((await plugin.checkModelConnection(true)).added, ['Model-2'])
  assert.deepEqual(services.llm.listModels().map((m) => m.id), ['Base', 'Model-1', 'Model-2'])
  assert.deepEqual(plugin.state.modelConnection.models, ['Model-2'])
  delete services.llm
  assert.equal((await plugin.checkModelConnection(true)).status, 'registration_failed')
  assert.equal((await plugin.refreshBalance()).status, 'unconfigured')
  services.llm = fixture.llm
  for (const dispose of disposers) dispose()
  t.mock.timers.tick(6 * 60 * 60_000)
  fixture.changed(keyRef)
  await plugin.checkModelConnection(true)
  assert.equal(fixture.calls, 2)
  assert.ok(plugin.accountSession.signal.aborted)
  assert.ok(plugin.models.session.signal.aborted)
})

test('启动时筛选对话模型、去重、继承预设，仅追加授权的新条目', async (t) => {
  const preset = { id: 'Qwen4-35B-A3B', input: ['text', 'image'], contextWindow: 1000000 }
  const ctx = setup(t, () => listing(
    { id: 'Base', maxTokens: 123 }, { id: preset.id }, { id: preset.id },
    { id: 'Vendor/New', context_length: 16384, max_output_tokens: 2048, input_modalities: ['text', 'image', 'audio'] },
    { id: 'Unknown', context_window: -5, max_output_tokens: 1.5, headers: { unsafe: true } },
    { id: 'Qwen3-Embedding' }, { id: 'Qwen3-Reranker' }, { id: 'TTS' }, { id: 'X', type: 'embedding' },
    { id: 'Y', output_modalities: ['image'] }, { id: 'Z', capabilities: { chat: false } },
    { id: ' ' }, { id: 'bad\nid' }, { id: 'fake-key' }, null,
  ))
  ctx.row.base.providers.tongji.models.push(preset)
  const first = await ctx.sync.check(false)
  assert.deepEqual(first.added, [preset.id, 'Vendor/New', 'Unknown'])
  assert.deepEqual(ctx.profile.models, [
    { id: 'Base', name: 'My model', maxTokens: 321 }, preset,
    { id: 'Vendor/New', input: ['text', 'image'], contextWindow: 16384, maxTokens: 2048 }, { id: 'Unknown' },
  ])
  assert.deepEqual((await ctx.sync.check(true)).added, [])
  assert.equal(ctx.row.revision, 2)
})

test('网络或平台错误保留同一凭据最近成功结果，不回显服务端内容', async (t) => {
  let reply = listing({ id: 'Chat' })
  const ctx = setup(t, () => reply)
  const first = await ctx.sync.check(false)
  for (const [status, message, expected] of [
    [403, '当前网络环境不支持', 'network_restricted'], [403, 'API密钥不存在', 'invalid_key'],
    [401, 'fake-key', 'invalid_key'], [500, 'fake-key', 'request_failed'], [200, '', 'request_failed'],
  ]) {
    reply = { status, body: { message } }
    const result = await ctx.sync.check(true)
    assert.equal(result.status, expected)
    assert.deepEqual(result.models, ['Chat'])
    assert.equal(result.lastSuccessAt, first.lastSuccessAt)
    assert.ok(!JSON.stringify(result).includes('fake-key'))
  }
  reply = listing({ id: 'embedding' })
  assert.equal((await ctx.sync.check(true)).status, 'model_unavailable')
  assert.equal(ctx.row.revision, 2)
})

test('后台不重建被遮蔽的路由；缺少密钥也可手动恢复预设', async (t) => {
  const ctx = setup(t)
  ctx.key = undefined
  delete ctx.row.value.providers.tongji
  assert.equal((await ctx.sync.check(false)).status, 'missing_key')
  assert.equal(ctx.row.revision, 1)
  assert.equal((await ctx.sync.check(true)).status, 'missing_key')
  assert.equal(ctx.calls, 0)
  assert.deepEqual(ctx.row.value.providers, { tongji: ctx.profile, other: { untouched: true } })
  ctx.key = 'other-key'
  ctx.changed(keyRef)
  assert.equal((await ctx.sync.check(false)).status, 'ready')
})

test('同名自定义端点不请求、不写入', async (t) => {
  const ctx = setup(t)
  ctx.profile.baseURL = 'https://other.example/v1'
  assert.equal((await ctx.sync.check(true)).status, 'registration_failed')
  assert.equal(ctx.calls, 0)
  assert.equal(ctx.row.revision, 1)
})

test('并发编辑触发版本冲突时重新读取；模型未在宿主生效则不报成功', async (t) => {
  const ctx = setup(t, () => {
    ctx.row.revision++
    ctx.profile.models.push({ id: 'User' })
    return listing({ id: 'Chat' })
  })
  ctx.llm.listModels = () => []
  assert.equal((await ctx.sync.check(false)).status, 'registration_failed')
  assert.deepEqual(ctx.profile.models.map((m) => m.id), ['Base', 'User', 'Chat'])
})

test('合并并发请求，删除凭据时丢弃旧请求结果', async (t) => {
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const ctx = setup(t, (_, signal) => { started.resolve(signal); return finish.promise })
  const signal = await started.promise
  const pending = ctx.sync.check(true)
  assert.equal(ctx.sync.check(true), pending)
  ctx.key = undefined
  ctx.changed(keyRef)
  assert.equal(signal.aborted, true)
  assert.equal((await ctx.sync.check(false)).status, 'missing_key')
  finish.resolve(listing({ id: 'Stale' }))
  await pending
  assert.equal(ctx.calls, 1)
  assert.equal(ctx.row.revision, 1)
  assert.deepEqual(ctx.sync.result.models, [])
})

test('定时检查无需客户端，近期登录不重复查询，卸载后停止', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const ctx = setup(t)
  await ctx.sync.check(false)
  ctx.sync.afterLogin()
  assert.equal(ctx.calls, 1)
  t.mock.timers.tick(60_000)
  ctx.sync.afterLogin()
  await ctx.sync.check(false)
  t.mock.timers.tick(6 * 60 * 60_000)
  await ctx.sync.check(false)
  assert.equal(ctx.calls, 3)
  ctx.dispose()
  t.mock.timers.tick(6 * 60 * 60_000)
  await ctx.sync.check(false)
  assert.equal(ctx.calls, 3)
})
