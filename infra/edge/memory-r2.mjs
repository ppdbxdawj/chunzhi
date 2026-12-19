// Realistic offline in-memory Cloudflare R2 bucket simulator for tests.
// Supports:
//   - Quoted MD5 httpEtag + unquoted etag (matching real Cloudflare R2 semantics)
//   - Conditional puts via options.onlyIf ({ etagMatches, etagDoesNotMatch }) returning null on precondition failure
//   - head / get / put / list / delete
//   - Operation counters (get/head/put/list/putRejectedOnlyIf) for GET-frequency regression tests
//   - Failure injection & beforePut/beforeGet race hooks for concurrency and crash-consistency tests

import { createHash } from 'node:crypto'

function stripQuotes(value) {
  return String(value || '').trim().replace(/^W\//, '').replace(/^"(.*)"$/, '$1')
}

function toUint8Array(value) {
  if (value instanceof Uint8Array) return value.slice()
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0))
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength))
  }
  return new Uint8Array(Buffer.from(String(value ?? ''), 'utf8'))
}

function evaluateOnlyIf(onlyIf, existing) {
  if (!onlyIf || typeof onlyIf !== 'object') return true
  if (onlyIf.etagMatches != null) {
    if (!existing) return false
    const expected = stripQuotes(onlyIf.etagMatches)
    if (expected !== '*' && expected !== existing.etag) return false
  }
  if (onlyIf.etagDoesNotMatch != null) {
    const forbidden = stripQuotes(onlyIf.etagDoesNotMatch)
    if (forbidden === '*') {
      if (existing) return false
    } else if (existing && forbidden === existing.etag) {
      return false
    }
  }
  return true
}

export class MemoryR2Bucket {
  constructor({ beforePut = null, beforeGet = null } = {}) {
    this.store = new Map()
    this.beforePut = beforePut
    this.beforeGet = beforeGet
    this.stats = {
      get: 0,
      head: 0,
      put: 0,
      putRejectedOnlyIf: 0,
      list: 0,
      delete: 0,
      getKeys: [],
      headKeys: [],
      putKeys: [],
    }
  }

  resetStats() {
    this.stats = {
      get: 0,
      head: 0,
      put: 0,
      putRejectedOnlyIf: 0,
      list: 0,
      delete: 0,
      getKeys: [],
      headKeys: [],
      putKeys: [],
    }
  }

  async head(key) {
    this.stats.head++
    this.stats.headKeys.push(key)
    const entry = this.store.get(key)
    if (!entry) return null
    return {
      key,
      size: entry.bytes.byteLength,
      etag: entry.etag,
      httpEtag: entry.httpEtag,
      httpMetadata: { ...entry.httpMetadata },
      customMetadata: { ...entry.customMetadata },
    }
  }

  async get(key) {
    this.stats.get++
    this.stats.getKeys.push(key)
    if (typeof this.beforeGet === 'function') {
      await this.beforeGet(key, this)
    }
    const entry = this.store.get(key)
    if (!entry) return null
    const copy = entry.bytes.slice()
    return {
      key,
      size: copy.byteLength,
      etag: entry.etag,
      httpEtag: entry.httpEtag,
      httpMetadata: { ...entry.httpMetadata },
      customMetadata: { ...entry.customMetadata },
      body: copy.buffer,
      async text() {
        return new TextDecoder().decode(copy)
      },
      async json() {
        return JSON.parse(new TextDecoder().decode(copy))
      },
      async arrayBuffer() {
        return copy.buffer
      },
    }
  }

  async put(key, value, options = {}) {
    this.stats.put++
    this.stats.putKeys.push(key)
    if (typeof this.beforePut === 'function') {
      await this.beforePut(key, value, options, this)
    }
    const existing = this.store.get(key) || null
    if (!evaluateOnlyIf(options.onlyIf, existing)) {
      this.stats.putRejectedOnlyIf++
      return null
    }
    const u8 = toUint8Array(value)
    const md5 = createHash('md5').update(u8).digest('hex')
    const httpEtag = `"${md5}"`
    const record = {
      bytes: u8,
      etag: md5,
      httpEtag,
      httpMetadata: { ...(options.httpMetadata || {}) },
      customMetadata: { ...(options.customMetadata || {}) },
    }
    this.store.set(key, record)
    return {
      key,
      size: u8.byteLength,
      etag: md5,
      httpEtag,
      httpMetadata: { ...record.httpMetadata },
      customMetadata: { ...record.customMetadata },
    }
  }

  async list({ prefix = '', limit = 1000 } = {}) {
    this.stats.list++
    const objects = []
    for (const [key, entry] of [...this.store.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (prefix && !key.startsWith(prefix)) continue
      objects.push({
        key,
        size: entry.bytes.byteLength,
        etag: entry.etag,
        httpEtag: entry.httpEtag,
        httpMetadata: { ...entry.httpMetadata },
        customMetadata: { ...entry.customMetadata },
      })
      if (objects.length >= limit) break
    }
    return { objects, truncated: false }
  }

  async delete(key) {
    this.stats.delete++
    this.store.delete(key)
  }
}

export function createMemoryR2Bucket(opts = {}) {
  return new MemoryR2Bucket(opts)
}
