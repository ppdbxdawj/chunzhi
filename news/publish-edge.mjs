#!/usr/bin/env node
// Transactional Edge Publisher & Rollback CLI for Chunzhi Data Plane.
// Validates local snapshots, derives RSS/issues/ICS/music.xml and (when music-index.json +
// music-notes.json are published together) public music/* JSON projections via
// ../src/features/music/artifacts.mjs, commits atomically via R2 manifest + onlyIf CAS,
// and performs read-after-write verification.

import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import {
  buildPublishPlan as buildPlanCore,
  sha256HexSync,
} from '../services/publisher/plan.mjs'
import {
  fetchEdgeCurrent,
  fetchEdgeVersion,
  listEdgeVersions,
  publishToEdge,
  rollbackEdge,
} from '../services/publisher/client.mjs'

const MUSIC_ARTIFACTS_MODULE_URL = new URL('../src/features/music/artifacts.mjs', import.meta.url).href

export {
  fetchEdgeCurrent,
  fetchEdgeVersion,
  listEdgeVersions,
  publishToEdge,
  rollbackEdge,
  sha256HexSync,
}

export async function buildPublishPlan(options = {}) {
  return buildPlanCore({
    dir: new URL('.', import.meta.url).pathname,
    musicArtifactsUrl: MUSIC_ARTIFACTS_MODULE_URL,
    ...options,
  })
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      dir: { type: 'string', default: new URL('.', import.meta.url).pathname },
      url: { type: 'string', default: process.env.CHUNZHI_EDGE_URL || '' },
      'lock-file': { type: 'string', default: '' },
      all: { type: 'boolean', default: false },
      'no-derive': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      'max-retries': { type: 'string', default: '2' },
      'list-versions': { type: 'boolean', default: false },
      'inspect-version': { type: 'string', default: '' },
      rollback: { type: 'string', default: '' },
      'confirm-rollback': { type: 'string', default: '' },
      'expected-version': { type: 'string', default: '' },
      'rollback-artifacts': { type: 'string', default: '' },
      reason: { type: 'string', default: '' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
  })

  if (values.help) {
    console.log(
      [
        '用法:',
        '  node publish-edge.mjs [--dir <path>] [--lock-file <file>] [--dry-run] [--all] [--no-derive] [--force] [--max-retries <n>] [--url https://...] [files...]',
        '  node publish-edge.mjs --list-versions [--url https://...]',
        '  node publish-edge.mjs --inspect-version <versionId> [--url https://...]',
        '  node publish-edge.mjs --rollback <targetVersion> --confirm-rollback <targetVersion> --reason "<说明>" [--expected-version <curVer>] [--rollback-artifacts a,b] [--url https://...]',
        '环境变量: CHUNZHI_EDGE_URL, CHUNZHI_PUBLISH_TOKEN (可选 CHUNZHI_ROLLBACK_TOKEN)',
      ].join('\n'),
    )
    return
  }

  const token = process.env.CHUNZHI_PUBLISH_TOKEN || ''

  if (values['list-versions']) {
    const out = await listEdgeVersions({ edgeUrl: values.url, token })
    console.log(JSON.stringify(out, null, 2))
    return
  }

  if (values['inspect-version']) {
    const out = await fetchEdgeVersion({
      edgeUrl: values.url,
      token,
      version: values['inspect-version'],
      verify: true,
    })
    console.log(JSON.stringify(out, null, 2))
    return
  }

  if (values.rollback) {
    const rollbackToken = process.env.CHUNZHI_ROLLBACK_TOKEN || token
    const artifacts = values['rollback-artifacts']
      ? values['rollback-artifacts'].split(',').map((s) => s.trim()).filter(Boolean)
      : null
    const out = await rollbackEdge({
      edgeUrl: values.url,
      token: rollbackToken,
      targetVersion: values.rollback,
      expectedCurrentVersion: values['expected-version'] || '',
      confirm: values['confirm-rollback'] || '',
      reason: values.reason || '',
      artifacts,
    })
    console.log(JSON.stringify(out, null, 2))
    return
  }

  const items = await buildPublishPlan({
    dir: values.dir,
    files: positionals,
    all: values.all,
    derive: !values['no-derive'],
  })

  if (values['dry-run']) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          count: items.length,
          items: items.map(({ name, bytes, stamp, sha256, derived, immutable }) => ({
            name,
            bytes,
            stamp,
            sha256: sha256.slice(0, 16),
            ...(derived ? { derived: true } : {}),
            ...(immutable ? { immutable: true } : {}),
          })),
        },
        null,
        2,
      ),
    )
    return
  }

  let expectedLocks = null
  if (values['lock-file']) {
    expectedLocks = JSON.parse(await readFile(resolve(values['lock-file']), 'utf8'))
  }

  const summary = await publishToEdge({
    edgeUrl: values.url,
    token,
    items,
    expectedLocks,
    force: values.force,
    maxRetries: Number(values['max-retries'] || 2),
  })
  console.log(JSON.stringify(summary, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
}
