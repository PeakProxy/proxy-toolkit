import { isIP } from 'node:net'
import { randomBytes } from 'node:crypto'

const protocols = ['http', 'https', 'socks4', 'socks4a', 'socks5', 'socks5h']
const control = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u

// All messages are static or derived from line numbers, never from input values.
export class InputError extends Error {}

function credentials(user, pass) {
  if (
    typeof user !== 'string' ||
    typeof pass !== 'string' ||
    (!user && pass) ||
    control.test(user) ||
    control.test(pass)
  ) {
    throw new InputError('Use plain text credentials and supply a username with the password.')
  }
  return { user, pass }
}

function normalize({ protocol = 'http', host, port, user = '', pass = '' }) {
  if (typeof protocol !== 'string' || !protocols.includes(protocol.toLowerCase())) {
    throw new InputError('Unsupported protocol.')
  }
  if (typeof host !== 'string' || !host.length || host.length > 253 || host.includes('%')) {
    throw new InputError('Invalid host.')
  }
  if (isIP(host) === 6) {
    host = new URL(`http://[${host}]`).hostname.slice(1, -1)
  } else if (!isIP(host)) {
    const labels = host.split('.')
    if (
      /^(?:[0-9]+|0x[\da-f]+)$/i.test(labels.at(-1)) ||
      labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
    ) {
      throw new InputError('Invalid hostname or IP address.')
    }
  }
  if (!['number', 'string'].includes(typeof port) || !/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535) {
    throw new InputError('Expected a decimal port from 1 to 65535.')
  }
  return {
    protocol: protocol.toLowerCase(),
    host: host.toLowerCase(),
    port: Number(port),
    ...credentials(user, pass),
  }
}

function decodeField(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    throw new InputError('Invalid percent encoding in credentials.')
  }
}

function encodeField(value) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  )
}

export function parseProxy(line) {
  if (typeof line !== 'string' || !line || line.length > 8192) {
    throw new InputError('Expected a proxy line up to 8192 characters.')
  }
  if (line.includes('\t')) {
    const fields = line.split('\t')
    if (![2, 4].includes(fields.length)) throw new InputError('Use two or four tab-separated fields.')
    const [host, port, user, pass] = fields
    return normalize({ host, port, user, pass })
  }

  const prefix = /^([a-z][a-z0-9+.-]*):\/\//i.exec(line)
  const protocol = prefix?.[1] ?? 'http'
  let authority = line.slice(prefix?.[0].length ?? 0)
  let user = ''
  let pass = ''
  const at = authority.indexOf('@')
  if (at >= 0) {
    const auth = authority.slice(0, at)
    const colon = auth.indexOf(':')
    if (
      !auth ||
      at !== authority.lastIndexOf('@') ||
      /[\/\\?#\s]/.test(auth) ||
      colon === 0 ||
      colon !== auth.lastIndexOf(':')
    ) {
      throw new InputError('Percent-encode special characters in URL credentials.')
    }
    user = decodeField(colon < 0 ? auth : auth.slice(0, colon))
    if (colon >= 0) pass = decodeField(auth.slice(colon + 1))
    authority = authority.slice(at + 1)
  }
  const match = /^(?:\[([^\]]+)\]|([^:[\]]+)):([^:]+)(?::([^:]+):([^:]*))?$/.exec(authority)
  if (!match || (match[1] && isIP(match[1]) !== 6) || (match[4] && (prefix || at >= 0))) {
    throw new InputError('Expected host:port. Use brackets around IPv6 and omit paths.')
  }
  if (match[4]) {
    user = match[4]
    pass = match[5]
  }
  return normalize({ protocol, host: match[1] ?? match[2], port: match[3], user, pass })
}

function lines(input) {
  const values = []
  let start = 0
  for (let line = 1; start < input.length; line++) {
    const newline = input.indexOf('\n', start)
    const end = newline < 0 ? input.length : newline
    const text = input.slice(start, end).replace(/\r$/, '')
    start = end + 1
    if (!text.trim()) continue
    if (values.length >= 10000) throw new InputError('Supply at most 10000 nonblank proxy lines.')
    values.push({ text, line })
  }
  if (!values.length) throw new InputError('Supply at least one proxy line.')
  return values
}

function localAddress(host) {
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    host === '::' ||
    /^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(host) ||
    (isIP(host) === 4 &&
      /^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(
        host,
      ))
  )
}

export function validate(input) {
  const seen = new Set()
  return lines(input).map(({ text, line }) => {
    try {
      const row = parseProxy(text)
      const key = JSON.stringify(row)
      if (seen.has(key)) return { line, status: 'duplicate' }
      seen.add(key)
      if (localAddress(row.host)) return { line, status: 'warning', message: 'Local or shared address.' }
      return { line, status: 'valid' }
    } catch (error) {
      if (!(error instanceof InputError)) throw error
      return { line, status: 'error', message: error.message }
    }
  })
}

function endpoint({ host, port }) {
  return `${host.includes(':') ? '[' + host + ']' : host}:${port}`
}

function render(rows, format) {
  if (format === 'json') return JSON.stringify(rows, null, 2)
  if (format === 'playwright') {
    return JSON.stringify(
      rows.map((row) => ({
        server: `${row.protocol}://${endpoint(row)}`,
        ...(row.user && { username: row.user, password: row.pass }),
      })),
      null,
      2,
    )
  }
  return rows
    .map((row) => {
      const { protocol, host, port, user, pass } = row
      const address = endpoint(row)
      const info = user ? `${encodeField(user)}:${encodeField(pass)}@` : ''
      switch (format) {
        case 'url':
          return `${protocol}://${info}${address}`
        case 'server':
          return `${protocol}://${address}`
        case 'host':
          return address
        case 'auth':
          return info + address
        case 'tsv':
          return [host, port, user, pass].join('\t')
        case 'colon':
          if (/[:@]/.test(user + pass))
            throw new InputError('Use URL or TSV for credentials containing : or @.')
          return user ? `${address}:${user}:${pass}` : address
        default:
          throw new InputError('Unknown format. See --help.')
      }
    })
    .join('\n')
}

export function convert(input, format = 'url', { unique = false } = {}) {
  const rows = []
  const seen = new Set()
  for (const { text, line } of lines(input)) {
    try {
      const row = parseProxy(text)
      if (unique) {
        const key = JSON.stringify(row)
        if (seen.has(key)) continue
        seen.add(key)
      }
      rows.push(row)
    } catch (error) {
      if (!(error instanceof InputError)) throw error
      throw new InputError(`Line ${line}. ${error.message}`)
    }
  }
  return render(rows, format)
}

export function encodeBasic(user, pass) {
  credentials(user, pass)
  if (!user || user.includes(':')) throw new InputError('Basic requires a username without a colon.')
  return 'Proxy-Authorization: Basic ' + Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')
}

export function decodeBasic(header) {
  const token = header.trim().replace(/^(?:proxy-authorization:[ \t]*)?basic[ \t]+/i, '')
  const bytes = Buffer.from(token, 'base64')
  const text = bytes.toString('utf8')
  const colon = text.indexOf(':')
  if (colon < 1 || bytes.toString('base64') !== token || !Buffer.from(text).equals(bytes)) {
    throw new InputError('Expected UTF-8 username:password in canonical Basic Base64.')
  }
  return credentials(text.slice(0, colon), text.slice(colon + 1))
}

export function encodeURL(config) {
  return render([normalize(config)], 'url')
}

// These values mirror the public session builder, including its preset duration ranges.
const presets = new Map([
  ['residential', ['standard.peakproxy.io', 6969, 9696, 3, 10080]],
  ['premium-residential', ['premium.peakproxy.io', 9000, 11000, 3, 1440]],
  ['mobile', ['mobile.peakproxy.io', 8080, 1080, 1, 60]],
  ['isp-rotating', ['isp.peakproxy.io', 30, 31, 0, 0]],
  ['custom', [undefined, undefined, undefined, 1, 10080]],
])

export function buildSession(config, format = 'url') {
  const {
    plan = 'custom',
    protocol = 'http',
    user,
    pass,
    country,
    state,
    city,
    asn,
    minutes,
    session,
  } = config
  if (!presets.has(plan) || !['http', 'socks5'].includes(protocol))
    throw new InputError('Unknown plan or session protocol.')
  const [gateway, http, socks, min, max] = presets.get(plan)
  if (gateway && (config.host !== undefined || config.port !== undefined)) {
    throw new InputError('Select custom to set your own host and port.')
  }
  const host = gateway ?? config.host
  const port = (protocol === 'http' ? http : socks) ?? config.port
  credentials(user, pass)
  if (!user || /-(?:country|state|city|asn|session|lifetime)-/i.test(user))
    throw new InputError('Supply a base username without routing fields.')
  const parts = [user]
  if (country !== undefined) {
    if (
      typeof country !== 'string' ||
      !/^[a-z]{2}$/i.test(country) ||
      (plan === 'isp-rotating' && country.toLowerCase() !== 'us')
    ) {
      throw new InputError('Use a two-letter country code. ISP Rotating uses US.')
    }
    parts.push('country', country.toLowerCase())
  }
  if ([state, city, asn].some((v) => v !== undefined) && !['premium-residential', 'custom'].includes(plan)) {
    throw new InputError('Only Premium or custom accepts state, city or ASN.')
  }
  if (state !== undefined && city !== undefined) throw new InputError('Choose a state or city.')
  if (city !== undefined && !country) throw new InputError('A city requires a country.')
  if (state !== undefined || city !== undefined) {
    const place = state ?? city
    if (typeof place !== 'string' || !/^[a-z0-9]{1,40}$/i.test(place))
      throw new InputError('Use a place slug of 1 to 40 letters or digits.')
    parts.push(state ? 'state' : 'city', place.toLowerCase())
  }
  if (asn !== undefined) {
    if (!Number.isInteger(asn) || asn < 1 || asn > 4294967295)
      throw new InputError('Expected an ASN from 1 to 4294967295.')
    parts.push('asn', asn)
  }
  if (minutes !== undefined || session !== undefined) {
    if (!max) throw new InputError('This preset does not support sticky sessions.')
    if (!Number.isInteger(minutes) || minutes < min || minutes > max) {
      throw new InputError(`Supply whole minutes from ${min} to ${max} for this preset.`)
    }
    const token = session ?? 'sess' + randomBytes(4).toString('hex')
    if (typeof token !== 'string' || !/^[a-z0-9]{1,28}$/i.test(token))
      throw new InputError('Use 1 to 28 letters or digits for the session ID.')
    parts.push('session', token, 'lifetime', minutes + 'm')
  }
  return render([normalize({ protocol, host, port, user: parts.join('-'), pass })], format)
}

export function generateCode(line, language) {
  const row = parseProxy(line)
  if (row.user) throw new InputError('Use a credential-free server address for code generation.')
  const server = render([row], 'server')
  const quoted = JSON.stringify(server)
  switch (language) {
    case 'javascript':
      return `const proxy = new URL(${quoted})`
    case 'python':
      return `proxy = ${quoted}\nproxies = {"http": proxy, "https": proxy}`
    case 'playwright':
      return `const launchOptions = { proxy: { server: ${quoted} } }`
    case 'curl':
      return `proxy = ${quoted}`
    case 'go':
      return `const proxyURL = ${quoted}`
    case 'rust':
      return `const PROXY_URL: &str = ${quoted};`
    default:
      throw new InputError('Unknown language. See --help.')
  }
}
