import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  buildSession,
  convert,
  decodeBasic,
  encodeBasic,
  encodeURL,
  generateCode,
  InputError,
  parseProxy,
  validate,
} from '../index.mjs'

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url))
const run = (input, ...args) => spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' })
const config = { user: 'demo', pass: 'example' }

test('URL fields round-trip without double encoding or losing default ports', () => {
  const values = { protocol: 'https', host: '2001:db8::1', port: 443, user: 'ä@a', pass: "x: /%#?!'()*" }
  const url = encodeURL(values)
  assert.equal(url, 'https://%C3%A4%40a:x%3A%20%2F%25%23%3F%21%27%28%29%2A@[2001:db8::1]:443')
  assert.deepEqual(parseProxy(url), values)
  assert.equal(convert(url), url)
  assert.equal(convert(url, 'host'), '[2001:db8::1]:443')
  assert.equal(convert(url, 'server'), 'https://[2001:db8::1]:443')
  assert.throws(() => convert(url, 'colon'), InputError)
})

test('normalizes mixed formats, deduplicating only complete matches', () => {
  const input = 'p.test:80:a:b\r\nhttp://a:b@P.test:80\np.test\t80\ta\tc\n'
  const output = convert(input, 'url', { unique: true })
  assert.equal(output, 'http://a:b@p.test:80\nhttp://a:c@p.test:80')
  assert.equal(convert(output, 'auth'), 'a:b@p.test:80\na:c@p.test:80')
  assert.equal(convert(convert(output, 'tsv')), output)
  assert.equal(convert('socks5://[::1]:9', 'colon'), '[::1]:9')
  assert.deepEqual(JSON.parse(convert('a:b@p.test:80', 'playwright')), [
    { server: 'http://p.test:80', username: 'a', password: 'b' },
  ])
  assert.equal(JSON.parse(convert(input, 'json')).length, 3)
})

test('invalid hosts, ports, protocol, URL syntax and control characters are rejected', () => {
  for (const input of [
    'x:0',
    'x:65536',
    'x:1.5',
    'x\t0',
    'x:1/path',
    'x:1?query',
    'x:1#frag',
    'http://a:b@c@x:2',
    'ftp://x:1',
    '123.0.0.256:1',
    '2001:db8::1:80',
    '[abc]:80',
    'x:1:missing',
    'x:1\n',
    '-x:1',
    'x..test:1',
    'http://a:%ff@x:1',
    'a:%0D%0A@x:1',
    'a:%1b@x:1',
    'x:1\t2\t3',
    'x:8080:user:pass@p:1234',
    'a:b:c@x:80',
    'x:1:demo:b\nc',
  ])
    assert.throws(() => parseProxy(input), InputError, input)
  assert.equal(parseProxy('socks5h://x:65535').port, 65535)
  assert.throws(() => validate('x:80\n'.repeat(10001)), InputError)
})

test('validator keeps physical line numbers and never returns input rows', () => {
  const report = validate('a:example@x:80\n\nx:80:a:example\nlocalhost:8080\nx:example')
  assert.deepEqual(
    report.map(({ line, status }) => [line, status]),
    [
      [1, 'valid'],
      [3, 'duplicate'],
      [4, 'warning'],
      [5, 'error'],
    ],
  )
  assert.doesNotMatch(JSON.stringify(report), /example/)
})

test('blank lines retain their numbers without consuming the entry limit', () => {
  const input = '\n'.repeat(100000) + 'p.test:8080\r\n'
  assert.deepEqual(validate(input), [{ line: 100001, status: 'valid' }])
  assert.throws(() => validate(' \r\n\t'), InputError)
})

test('UTF-8 Basic headers preserve colons inside the password', () => {
  const header = encodeBasic('é', 'x:y')
  assert.deepEqual(decodeBasic(header), { user: 'é', pass: 'x:y' })
  assert.deepEqual(decodeBasic(header.split(' ').pop()), { user: 'é', pass: 'x:y' })
  for (const input of ['Basic YQ==', 'Basic YTpi!', 'Basic YTr/', 'YTpiCg==']) {
    assert.throws(() => decodeBasic(input), InputError)
  }
  assert.throws(() => encodeBasic('a:b', 'c'), InputError)
})

test('session presets apply routing fields in the documented order', () => {
  const premium = {
    ...config,
    plan: 'premium-residential',
    protocol: 'socks5',
    country: 'US',
    city: 'Boston',
    asn: 64496,
    minutes: 3,
    session: 'demo1',
  }
  assert.equal(
    buildSession(premium),
    'socks5://demo-country-us-city-boston-asn-64496-session-demo1-lifetime-3m:example@premium.peakproxy.io:11000',
  )
  assert.match(
    buildSession({ ...config, plan: 'mobile', minutes: 60 }),
    /-session-sess[0-9a-f]{8}-lifetime-60m/,
  )
  assert.equal(
    buildSession({ ...config, plan: 'residential' }, 'server'),
    'http://standard.peakproxy.io:6969',
  )
  assert.equal(buildSession({ ...config, host: '::1', port: 80 }), 'http://demo:example@[::1]:80')
  for (const invalid of [
    { ...premium, state: 'ma' },
    { ...premium, country: undefined },
    { ...premium, minutes: 1441 },
    { plan: 'mobile', minutes: 61 },
    { plan: 'residential', minutes: 2 },
    { plan: 'mobile', asn: 1 },
    { plan: 'isp-rotating', minutes: 1 },
    { plan: 'custom' },
    { plan: 'mobile', session: 'foo' },
  ])
    assert.throws(() => buildSession({ ...config, ...invalid }), InputError)
})

test('code outputs local configuration only', () => {
  for (const lang of ['curl', 'python', 'javascript', 'playwright', 'go', 'rust']) {
    assert.match(generateCode('p.test:3128', lang), /"http:\/\/p\.test:3128"/)
    assert.throws(() => generateCode('a:b@p.test:1', lang), InputError)
  }
})

test('CLI pipes data through all five tools without making requests', () => {
  const session = run(JSON.stringify({ ...config, plan: 'mobile' }), 'session')
  assert.equal(session.status, 0)
  assert.equal(run(session.stdout, 'validate').stdout.trim(), '1\tvalid')
  const endpoint = run(session.stdout, 'convert', 'server')
  assert.equal(
    run(endpoint.stdout, 'code', 'curl').stdout.trim(),
    'proxy = "http://mobile.peakproxy.io:8080"',
  )
  const header = run(JSON.stringify(config), 'encode', 'basic')
  assert.deepEqual(JSON.parse(run(header.stdout, 'decode').stdout), config)
})

test('CLI reports errors without leaking input or partial converted output', () => {
  const invalid = 'x:80:a:example\np.test:example'
  const report = run(invalid, 'validate')
  assert.equal(report.status, 1)
  assert.doesNotMatch(report.stdout + report.stderr, /example/)
  for (const result of [
    run(invalid, 'convert'),
    run('example', 'session'),
    run('', 'decode', 'example'),
    run('{"pass":"example","unrecognized":true}', 'encode', 'basic'),
    run(Buffer.from([0xff]), 'convert'),
  ]) {
    assert.equal(result.status, 2)
    assert.equal(result.stdout, '')
    assert.doesNotMatch(result.stderr, /example|\.mjs:\d+/)
  }
})
