// link: 安装没有独立依赖。类型标识和方法顺序与 lib/client.js 的描述符保持一致。
const PACKAGE = 'dsh-tongji-agi'

function codec(name) {
  const schema = { parse: (value) => value }
  return { mode: 'strict', typeSymbol: `${PACKAGE}#${name}`, schema, create: () => schema }
}

const state = codec('BalanceState')
const string = codec('String')
const param = (name, codec = string) => ({ name, wire: name, source: 'json', codec })

function remote(method, parameters = [], result = state) {
  return {
    id: `${PACKAGE}#tongjiBalance/${method}`,
    service: 'tongjiBalance', namespace: 'tongji', method,
    invocation: { kind: 'direct' }, parameters, result,
  }
}

export const TYPERT = {
  package: PACKAGE,
  face: 'host',
  schemas: [],
  model: { services: [], events: [], objects: [] },
  invocations: [
    remote('snapshot'),
    remote('refreshBalance'),
    remote('checkModelConnection', [param('probe', codec('Boolean'))], codec('ModelConnection')),
    { ...remote('watch'), mode: 'stream', cancellation: { parameter: 'signal' } },
    remote('configure', [param('username'), param('password')]),
    remote('forget'),
    remote('submitCode', [param('code')]),
    remote('resendCode'),
    remote('refreshUsage'),
  ],
}

export default TYPERT
