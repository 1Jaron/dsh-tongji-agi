const MODEL_KEY = 'TONGJI_API_KEY'
const INTERVAL = 6 * 60 * 60_000
const FRESH = 60_000
const blank = (status) => ({ status, models: [], added: [], lastSuccessAt: null })

// OpenAI 目录通常只返回 id。优先排除明确的非对话能力，再处理只带 id 的模型。
const NON_CHAT = /(?:^|[-_.:/\s])(?:embed(?:ding)?s?|re[-_]?rank(?:er|ing)?|tts|asr|whisper|speech|transcription|moderation|image|video|dall-e|stable-diffusion)(?:$|[-_.:/\s])/i

function chatModels(rows, presets, key) {
  const models = new Map()
  const defaults = new Map(presets?.map((entry) => [entry.id, entry]))
  for (const row of rows) {
    const id = row?.id
    if (typeof id !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N}._:+/@-]{0,199}$/u.test(id)) continue
    if (models.has(id) || id === key || row.capabilities?.chat === false || row.enabled === false) continue
    const output = row.output_modalities ?? row.architecture?.output_modalities
    if (Array.isArray(output) && output.length && !output.includes('text')) continue
    if ([id, row.type, row.model_type, row.task].some((value) => typeof value === 'string' && NON_CHAT.test(value))) continue
    // 预设只维护在 bundle；陌生模型只信任可验证的容量和输入类型。
    const model = { id }
    const context = row.context_window ?? row.context_length ?? row.contextWindow ?? row.max_input_tokens
    const max = row.max_output_tokens ?? row.max_completion_tokens ?? row.maxTokens
    const input = row.input_modalities ?? row.architecture?.input_modalities ?? row.input
    if (Number.isSafeInteger(context) && context > 0) model.contextWindow = context
    if (Number.isSafeInteger(max) && max > 0 && (!model.contextWindow || max <= context)) model.maxTokens = max
    if (Array.isArray(input) && input.includes('text')) model.input = input.includes('image') ? ['text', 'image'] : ['text']
    models.set(id, defaults.get(id) ?? model)
  }
  return models
}

function failure({ status, body }) {
  const detail = [body?.error?.message, body?.message].join(' ')
  if (status === 403 && /网络环境|网段|ip (?:address |range )?(?:not allowed|restricted)/i.test(detail)) {
    return { status: 'network_restricted' }
  }
  if (status === 401 || (status === 403 && /密钥|api[ _-]?key/i.test(detail))) return { status: 'invalid_key' }
  return { status: 'request_failed', httpStatus: status || null }
}

function route(settings) {
  const row = settings.describe({ redactSecrets: true }).find((item) => item.ns === 'llm-pi-ai')
  const current = row?.value?.providers?.tongji
  const provider = current ?? row?.base?.providers?.tongji
  if (provider?.api !== 'openai-completions' || provider.apiKeyEnv !== MODEL_KEY ||
      provider.baseURL?.replace(/\/+$/, '') !== 'https://agi.tongji.edu.cn/v1' ||
      !Array.isArray(provider.models) || !Number.isInteger(row.revision)) throw new Error('unsupported route')
  return { row, provider, restore: !current }
}

// 用宿主的版本检查和数组追加保留原始配置，避免把已解析的用户字段整体写回。
async function register(ctx, settings, target, catalog, manual, signal) {
  const models = [...catalog.keys()]
  for (let attempt = 0; ; attempt++) {
    const { row, provider, restore } = target
    if (restore && !manual) throw new Error('inactive route')
    const known = new Set(provider.models.map((model) => model.id))
    const added = models.filter((id) => !known.has(id))
    const path = ['providers', 'tongji']
    const ops = added.map((id, i) => ({
      op: 'set', path: [...path, 'models', String(provider.models.length + i)], value: catalog.get(id),
    }))
    if (restore) ops.unshift({ op: 'set', path, value: provider })
    signal.throwIfAborted()
    try {
      if (ops.length) await settings.mutate(row.ns, ops, row.revision)
    } catch (error) {
      if (attempt || error?.code !== 'SETTINGS_CONFLICT') throw error
      target = route(settings)
      continue
    }
    if (restore && route(settings).restore) throw new Error('inactive route')
    if (!models.length) return added
    const active = new Set((await ctx.get('llm').listModels('tongji')).map((model) => model.id))
    if (models.some((id) => !active.has(id))) throw new Error('inactive model')
    return added
  }
}

export class ModelSync {
  constructor(ctx, fetchModels, notify) {
    this.ctx = ctx
    this.fetchModels = fetchModels
    this.notify = notify
    this.result = blank('configured')
    this.session = new AbortController()
    const timer = setInterval(() => this.sync(), INTERVAL)
    timer.unref?.()
    ctx.on('credentials/reference-updated', (ref) => {
      if (ref !== MODEL_KEY || this.session.signal.aborted) return
      this.session.abort()
      this.session = new AbortController()
      this.pending = undefined
      this.publish(blank('configured'))
      void this.sync()
    })
    ctx.effect(() => () => {
      clearInterval(timer)
      this.session.abort()
    }, 'dsh-tongji-agi: model discovery')
    void this.sync()
  }

  publish(result) {
    this.result = Object.freeze(result)
    this.notify(this.result)
    return this.result
  }

  check(probe) {
    return probe === true ? this.sync(true) : this.pending ?? this.result
  }

  afterLogin() {
    if (Date.now() - this.attemptedAt >= FRESH) void this.sync()
  }

  sync(manual = false) {
    const { signal } = this.session
    if (signal.aborted) return this.result
    if (this.pending) {
      this.manual ||= manual
      return this.pending
    }
    this.manual = manual
    this.attemptedAt = Date.now()
    this.pending = this.run(signal)
      .catch(() => ({ status: 'request_failed' }))
      .then((result) => signal.aborted ? this.result : this.publish({ ...this.result, httpStatus: null, ...result }))
      .finally(() => { if (!signal.aborted) this.pending = undefined })
    return this.pending
  }

  async run(signal) {
    // 启动阶段由宿主加载器等待各路由就绪，余额服务本身不阻塞。
    await this.ctx.get('loader')?.await()
    signal.throwIfAborted()
    const key = (await this.ctx.credentials.resolve(MODEL_KEY))?.value
    if (!key && !this.manual) return blank('missing_key')
    const settings = this.ctx.get('settings')
    if (!settings || (key && !this.ctx.get('llm'))) return { status: 'registration_failed' }
    let target
    try {
      target = route(settings)
      // 首装被全局配置遮蔽时，先恢复预设，用户才能在模型设置里填写 Key。
      if (!key) {
        if (target.restore) await register(this.ctx, settings, target, new Map(), true, signal)
        return blank('missing_key')
      }
    } catch {
      return { status: 'registration_failed' }
    }
    signal.throwIfAborted()
    const response = await this.fetchModels(key, signal)
    const data = response.body?.data
    if (response.status !== 200 || !Array.isArray(data)) return failure(response)
    const catalog = chatModels(data, target.row.base?.providers?.tongji?.models, key)
    if (!catalog.size) return { status: 'model_unavailable' }
    try {
      const added = await register(this.ctx, settings, target, catalog, this.manual, signal)
      return { status: 'ready', models: [...catalog.keys()], added, lastSuccessAt: Date.now() }
    } catch {
      return { status: 'registration_failed' }
    }
  }
}
