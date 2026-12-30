import {
  buildSession,
  convert,
  decodeBasic,
  encodeBasic,
  encodeURL,
  generateCode,
  InputError,
  validate,
} from './index.mjs'

const help = `PeakProxy | Offline proxy toolkit

Pipe UTF-8 data to node cli.mjs COMMAND. Keep credentials out of arguments.

  validate                    Check lines, report errors, warnings and duplicates
  convert [FORMAT] [--unique] Convert proxy lines, optionally removing exact duplicates
  encode basic                JSON {user, pass} to Proxy-Authorization header
  encode url                  JSON {host, port, user, pass, protocol?} to URL
  decode                      Basic header or token to JSON
  session [FORMAT]            One JSON configuration to a session string
  code LANGUAGE               One credential-free endpoint to a configuration snippet

FORMAT    url (default), colon, auth, host, server, tsv, json, playwright
LANGUAGE  javascript, python, playwright, curl, go, rust

Only validate, code, convert host and convert server omit credentials.
Protect input and output. See README.md for session settings and examples.`

async function readInput() {
  if (process.stdin.isTTY) throw new InputError('Pipe input from a private file or another process.')
  let size = 0
  const chunks = []
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > 4 * 1024 * 1024) throw new InputError('Input exceeds 4 MiB.')
    chunks.push(chunk)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } catch {
    throw new InputError('Input must be UTF-8.')
  }
}

function readConfig(input, keys) {
  let config
  try {
    config = JSON.parse(input)
  } catch {
    throw new InputError('Supply one valid JSON object.')
  }
  if (
    !config ||
    Array.isArray(config) ||
    typeof config !== 'object' ||
    Object.keys(config).some((key) => !keys.includes(key))
  ) {
    throw new InputError('Check the JSON object and field names in README.md.')
  }
  return config
}

const fields = ['user', 'pass', 'protocol', 'host', 'port']

async function run([command, option, extra, ...rest]) {
  if (!command || command === '--help' || command === '-h') return help
  if (rest.length || (extra && (command !== 'convert' || extra !== '--unique'))) {
    throw new InputError('Unexpected argument. See --help.')
  }
  switch (command) {
    case 'validate': {
      if (option) break
      const rows = validate(await readInput())
      if (rows.some(({ status }) => status === 'error')) process.exitCode = 1
      return rows
        .map(({ line, status, message }) => [line, status, message].filter(Boolean).join('\t'))
        .join('\n')
    }
    case 'convert':
      return convert(await readInput(), option === '--unique' ? 'url' : option, {
        unique: !!extra || option === '--unique',
      })
    case 'encode':
      if (option === 'basic') {
        const { user, pass } = readConfig(await readInput(), ['user', 'pass'])
        return encodeBasic(user, pass)
      }
      if (option === 'url') return encodeURL(readConfig(await readInput(), fields))
      break
    case 'decode':
      if (!option) return JSON.stringify(decodeBasic(await readInput()))
      break
    case 'session':
      return buildSession(
        readConfig(await readInput(), [
          ...fields,
          'plan',
          'country',
          'state',
          'city',
          'asn',
          'session',
          'minutes',
        ]),
        option,
      )
    case 'code':
      if (option) return generateCode((await readInput()).replace(/\r?\n$/, ''), option)
  }
  throw new InputError('Check the command and arguments with --help.')
}

try {
  const output = await run(process.argv.slice(2))
  process.stdout.write(output + '\n')
} catch (error) {
  process.stderr.write((error instanceof InputError ? error.message : 'Unable to process input.') + '\n')
  process.exitCode = 2
}
