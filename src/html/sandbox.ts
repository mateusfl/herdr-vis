import { lookup } from "node:dns/promises"
import { isIP } from "node:net"

function ipv4Number(ip: string): number | null {
  if (isIP(ip) !== 4) return null
  return ip.split(".").reduce((value, part) => ((value << 8) | Number(part)) >>> 0, 0)
}

function inIpv4Range(value: number, start: number, prefix: number): boolean {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
  return (value & mask) >>> 0 === (start & mask) >>> 0
}

function isPrivateIpv4(ip: string): boolean {
  const value = ipv4Number(ip)
  if (value === null) return false
  const ranges: Array<[string, number]> = [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["224.0.0.0", 4],
    ["240.0.0.0", 4],
  ]
  return ranges.some(([base, prefix]) => inIpv4Range(value, ipv4Number(base) as number, prefix))
}

function ipv6Words(ip: string): number[] | null {
  let value = ip.toLowerCase()
  if (value.includes(".")) {
    const splitAt = value.lastIndexOf(":")
    if (splitAt < 0) return null
    const tail = value.slice(splitAt + 1)
    const number = ipv4Number(tail)
    if (number === null) return null
    value = `${value.slice(0, splitAt)}:${((number >>> 16) & 0xffff).toString(16)}:${(number & 0xffff).toString(16)}`
  }
  const halves = value.split("::")
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(":") : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : []
  const missing = 8 - left.length - right.length
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null
  const words = [...left, ...Array.from({ length: missing }, () => "0"), ...right].map((part) =>
    Number.parseInt(part, 16),
  )
  return words.length === 8 && words.every((word) => Number.isFinite(word) && word >= 0 && word <= 0xffff)
    ? words
    : null
}

function isPrivateIpv6(ip: string): boolean {
  const words = ipv6Words(ip)
  if (!words) return false
  if (words.every((word) => word === 0)) return true
  if (words.slice(0, 7).every((word) => word === 0) && words[7] === 1) return true
  if ((words[0] & 0xfe00) === 0xfc00) return true
  if ((words[0] & 0xffc0) === 0xfe80) return true
  if ((words[0] & 0xff00) === 0xff00) return true
  if (words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
    const mappedIpv4 = `${words[6] >>> 8}.${words[6] & 0xff}.${words[7] >>> 8}.${words[7] & 0xff}`
    return isPrivateIpv4(mappedIpv4)
  }
  return false
}

export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) return isPrivateIpv4(ip)
  if (isIP(ip) === 6) return isPrivateIpv6(ip)
  return false
}

export function isBlockedHostname(hostname: string): boolean {
  let host = hostname.trim().toLowerCase().replace(/\.$/, "")
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1)
  if (!host) return true
  if (host === "localhost" || host.endsWith(".localhost")) return true
  if ([".local", ".internal", ".home.arpa"].some((suffix) => host === suffix.slice(1) || host.endsWith(suffix)))
    return true
  return isIP(host) !== 0 && isPrivateIp(host)
}

export interface ClassifyUrlOptions {
  allowedOriginUrl?: string
  offline?: boolean
}

function allowed(reason?: string) {
  return reason ? { allowed: true, reason } : { allowed: true }
}

function blocked(reason: string) {
  return { allowed: false, reason }
}

export async function classifyUrl(
  rawUrl: string,
  options: ClassifyUrlOptions = {},
): Promise<{ allowed: boolean; reason?: string }> {
  if (options.allowedOriginUrl !== undefined && rawUrl === options.allowedOriginUrl) return allowed()

  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return blocked("URL inválida")
  }

  const protocol = url.protocol.toLowerCase()
  if (protocol === "data:" || protocol === "blob:") return allowed()
  if (protocol === "about:" && (url.pathname === "blank" || url.pathname === "srcdoc")) return allowed()
  if (["file:", "chrome:", "chrome-extension:", "devtools:", "ftp:", "javascript:", "ws:", "wss:"].includes(protocol))
    return blocked(`esquema ${protocol.slice(0, -1)} não permitido`)
  if (protocol !== "http:" && protocol !== "https:") return blocked("esquema de URL não permitido")
  if (options.offline) return blocked("modo offline ativo")

  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase()
  if (isBlockedHostname(hostname)) return blocked(`host local ou IP privado bloqueado: ${hostname}`)

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const addresses = await Promise.race([
      lookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), 900)
      }),
    ])
    if (addresses.length === 0) return blocked(`DNS sem endereços para ${hostname}`)
    const privateAddress = addresses.find((address) => isPrivateIp(address.address))
    if (privateAddress) return blocked(`${hostname} resolve para IP privado/local ${privateAddress.address}`)
    return allowed()
  } catch {
    return blocked(`não foi possível verificar o DNS de ${hostname}`)
  } finally {
    if (timer) clearTimeout(timer)
  }
}
