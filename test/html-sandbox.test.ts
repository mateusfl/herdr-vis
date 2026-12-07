import { describe, expect, test } from "bun:test"
import { classifyUrl, isBlockedHostname, isPrivateIp } from "../src/html/sandbox.ts"

describe("isPrivateIp", () => {
  test("detecta faixas privadas, reservadas, multicast e de link local IPv4", () => {
    const blocked = [
      "0.1.2.3",
      "10.1.2.3",
      "100.64.0.1",
      "100.127.255.254",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.254",
      "192.0.0.8",
      "192.168.1.1",
      "198.18.0.1",
      "198.19.255.254",
      "224.0.0.1",
      "239.255.255.255",
      "240.0.0.1",
      "255.255.255.255",
    ]
    for (const ip of blocked) expect(isPrivateIp(ip)).toBe(true)
    for (const ip of ["8.8.8.8", "1.1.1.1", "192.0.2.1", "203.0.113.1"]) expect(isPrivateIp(ip)).toBe(false)
    expect(isPrivateIp("not-an-ip")).toBe(false)
  })

  test("detecta endereços IPv6 locais, multicast e IPv4 mapeado", () => {
    const blocked = [
      "::",
      "::1",
      "fc00::1",
      "fd12:3456:789a::1",
      "fe80::1",
      "febf::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:10.0.0.1",
      "::ffff:a9fe:a9fe",
    ]
    for (const ip of blocked) expect(isPrivateIp(ip)).toBe(true)
    for (const ip of ["2001:4860:4860::8888", "2606:4700:4700::1111", "2001:db8::1"])
      expect(isPrivateIp(ip)).toBe(false)
    expect(isPrivateIp("2001:not-ip::1")).toBe(false)
  })
})

describe("isBlockedHostname", () => {
  test("bloqueia nomes locais e literais de IP privado", () => {
    for (const host of [
      "localhost",
      "printer.localhost",
      "router.local",
      "api.internal",
      "nas.home.arpa",
      "127.0.0.1",
      "10.2.3.4",
      "[::1]",
      "[::ffff:7f00:1]",
    ])
      expect(isBlockedHostname(host)).toBe(true)
    for (const host of ["example.com", "cdn.example.net", "8.8.8.8", "2001:4860:4860::8888"])
      expect(isBlockedHostname(host)).toBe(false)
  })
})

describe("classifyUrl", () => {
  test("permite URLs de documento e conteúdo embutido", async () => {
    for (const url of ["data:text/plain,hello", "blob:https://example.com/id", "about:blank", "about:srcdoc"]) {
      expect(await classifyUrl(url)).toEqual({ allowed: true })
    }
    const artifact = "http://127.0.0.1:43210/nonce/index.html"
    expect(await classifyUrl(artifact, { allowedOriginUrl: artifact, offline: true })).toEqual({ allowed: true })
  })

  test("bloqueia esquemas externos e destinos locais", async () => {
    const blocked = [
      "file:///etc/passwd",
      "chrome://settings",
      "chrome-extension://abc/index.html",
      "devtools://devtools/bundled/inspector.html",
      "ftp://example.com/file",
      "javascript:alert(1)",
      "ws://example.com/socket",
      "wss://example.com/socket",
      "http://localhost/",
      "http://service.local/",
      "http://127.0.0.1:9/secret",
      "http://10.1.2.3/",
      "http://172.16.0.1/",
      "http://192.168.1.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
    ]
    for (const url of blocked) expect((await classifyUrl(url)).allowed).toBe(false)
    const metadata = await classifyUrl("http://169.254.169.254/latest/meta-data/")
    expect(metadata.reason).toContain("privado")
  })

  test("bloqueia HTTP e HTTPS no modo offline", async () => {
    expect(await classifyUrl("https://example.com/chart.js", { offline: true })).toEqual({
      allowed: false,
      reason: "modo offline ativo",
    })
    expect(await classifyUrl("http://example.com/", { offline: true })).toEqual({
      allowed: false,
      reason: "modo offline ativo",
    })
  })
})
