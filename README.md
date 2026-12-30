# PeakProxy proxy toolkit

Validate and convert proxy lists, encode credentials, build session strings and generate configuration snippets on your own machine. This Node.js CLI and JavaScript library runs offline without a server, dependencies or an account.

## Try the online tools

| Online tool                                                                 | Local command         |
| --------------------------------------------------------------------------- | --------------------- |
| [Proxy Format Converter](https://peakproxy.io/tools/proxy-format-converter) | `convert`             |
| [Proxy Code Generator](https://peakproxy.io/tools/proxy-code-generator)     | `code`                |
| [Proxy Syntax Validator](https://peakproxy.io/tools/proxy-syntax-validator) | `validate`            |
| [Proxy Auth Encoder](https://peakproxy.io/tools/proxy-auth-encoder)         | `encode` and `decode` |
| [Proxy Session Builder](https://peakproxy.io/tools/proxy-session-builder)   | `session`             |

## Run locally

Install [Node.js](https://nodejs.org/) 22.16 or later. Download and extract this repository, or clone it with Git. The commands below work in Windows PowerShell, macOS Terminal and Linux shells.

```sh
git clone https://github.com/PeakProxy/proxy-toolkit.git
cd proxy-toolkit
node --version
npm start
npm test
```

`npm start` displays help. No dependency installation, configuration file or environment variables are required. If you downloaded a ZIP, open the extracted folder in a terminal and start at `node --version`.

### Windows PowerShell

```powershell
'proxy.example:8080', 'proxy.example:8080' | node cli.mjs validate
'socks5://proxy.example:1080' | node cli.mjs convert json
'{"user":"demo","pass":"example"}' | node cli.mjs encode basic | node cli.mjs decode
```

### macOS and Linux

```sh
printf '%s\n' 'proxy.example:8080' 'proxy.example:8080' | node cli.mjs validate
printf '%s\n' 'socks5://proxy.example:1080' | node cli.mjs convert json
printf '%s\n' '{"user":"demo","pass":"example"}' | node cli.mjs encode basic | node cli.mjs decode
```

You should see one valid row and one duplicate, a JSON array with a SOCKS5 endpoint, then the original example fields.

**Use only configurations you own.** The examples contain invented values. For real data, pipe a private file or another local process into stdin. Shell history can retain literal values. The CLI writes results to stdout. Converted lists, session strings, Basic headers and decoded JSON can contain credentials. Keep them out of terminal recordings, shared logs, source control and spreadsheets. Use `convert server` to strip credentials first. Errors and validation reports omit input values.

## Work with a list

Use one entry per line in any of these forms.

```text
proxy.example:8080
proxy.example:8080:demo:example
demo:example@proxy.example:8080
https://demo:p%40ss%3Aword@proxy.example:443
socks5://[2001:db8::1]:1080
```

Tab-separated `host, port` or `host, port, user, pass` fields also work. Protocol defaults to HTTP. Explicit schemes are `http`, `https`, `socks4`, `socks4a`, `socks5` and `socks5h`. Enter an explicit port, ASCII hostname or IP address, and no path. Use brackets around IPv6 in proxy strings and bare IPv6 in JSON or TSV.

- `node cli.mjs validate` reports the physical line number and `valid`, `duplicate`, `warning` or `error`. Warnings flag common local and shared addresses. This heuristic cannot determine reachability.
- `node cli.mjs convert url --unique` writes normalized URLs. The first complete match wins. Differences in protocol, username or password are preserved.
- `node cli.mjs convert FORMAT` keeps input order. Choose `url` for encoded URLs, `server` for scheme and endpoint only, `host` for endpoint only, `auth` for `user:pass@host:port`, `colon` for `host:port:user:pass`, `tsv` for four columns, `json` for records or `playwright` for a JSON array of proxy settings. Formats without a scheme lose protocol information. Use URL or TSV if a credential contains `:` or `@`.

To check a private list, run `Get-Content -Raw -Encoding utf8 .\private\list.txt | node cli.mjs validate` in PowerShell 7 or `node cli.mjs validate < private/list.txt` on macOS and Linux.

## Encode credentials

Pipe a single JSON object into `node cli.mjs encode url`. Supply raw values so the tool can percent-encode each field exactly once.

```json
{ "protocol": "http", "host": "proxy.example", "port": 8080, "user": "demo", "pass": "a@b:c" }
```

The result is `http://demo:a%40b%3Ac@proxy.example:8080`. For `encode basic` supply only `user` and `pass`. A Basic username cannot contain a colon. Pipe a generated header, `Basic` value or padded Base64 token into `node cli.mjs decode` to recover UTF-8 fields as JSON. Anyone with the token can read the credentials.

## Build a session

Pipe one JSON object into `node cli.mjs session`. For example, save this synthetic configuration in `session.local`.

```json
{
  "plan": "custom",
  "host": "proxy.example",
  "port": 8080,
  "user": "demo",
  "pass": "example",
  "country": "US",
  "minutes": 15,
  "session": "qa1"
}
```

Run `Get-Content -Raw session.local | node cli.mjs session` on Windows or `node cli.mjs session < session.local` on macOS and Linux. The result is `http://demo-country-us-session-qa1-lifetime-15m:example@proxy.example:8080`.

Specify `http` or `socks5` as `protocol`. Use a base username. Omit both `minutes` and `session` for rotating configuration. Supply integer `minutes` to add a sticky session with a generated ID, or include your own 1 to 28 letter or digit ID. Each run builds one record. The optional format argument accepts the converter formats.

| Public builder preset | Sticky minutes | Fields                                                           |
| --------------------- | -------------- | ---------------------------------------------------------------- |
| `custom` (default)    | 1 to 10080     | Requires `host` and `port`. Supports country, state or city, ASN |
| `residential`         | 3 to 10080     | Country, best-effort stickiness                                  |
| `premium-residential` | 3 to 1440      | Country, state or city, ASN                                      |
| `mobile`              | 1 to 60        | Country                                                          |
| `isp-rotating`        | Unavailable    | US                                                               |

Preset gateways and ranges follow the online builder. Use two-letter country codes, alphanumeric place slugs and integer `asn` values. Choose either a state or city. A city requires a country. The toolkit does not verify availability, create a session on a gateway or determine whether a provider accepts these fields.

## Generate a configuration snippet

Pipe a single credential-free endpoint into `node cli.mjs code LANGUAGE`. Use `javascript`, `python`, `playwright`, `curl` (configuration file), `go` or `rust`. For example, `proxy.example:8080` with `code python` produces the following configuration.

```python
proxy = "http://proxy.example:8080"
proxies = {"http": proxy, "https": proxy}
```

The snippets only declare settings. The toolkit never opens a connection, resolves a hostname or runs generated code. Verify protocol support in your own client.

## JavaScript library

Import the functions from an ES module in the repository directory.

```js
import { convert, validate } from './index.mjs'

const input = 'proxy.example:8080\nhttp://proxy.example:8080'
const report = validate(input)
const servers = convert(input, 'server', { unique: true })
```

Additional exports include `parseProxy(line)`, `encodeURL(config)`, `encodeBasic(user, pass)`, `decodeBasic(header)`, `buildSession(config, format)`, `generateCode(line, language)` and `InputError`.

## Troubleshooting

- **No output yet**. Pipe data into stdin and close the input stream. Use `node cli.mjs --help` to check arguments.
- **Invalid credentials**. Percent-encode delimiters in URL input or use raw fields with `encode url`. Control characters, invalid UTF-8 and malformed percent escapes are rejected.
- **Conversion stopped**. Run `validate` to identify invalid lines. Conversion fails as a whole. Split CLI input over 4 MiB or 10,000 nonblank entries into smaller batches. Each proxy line is limited to 8,192 characters.
- **Exit codes**. Zero indicates success, including duplicates and warnings. One indicates validation errors. Two indicates invalid input or command usage.

[All PeakProxy tools](https://peakproxy.io/tools) · [Documentation](https://docs.peakproxy.io/) · [PeakProxy](https://peakproxy.io/)
