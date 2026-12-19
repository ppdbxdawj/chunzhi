#!/usr/bin/env node
import { pathToFileURL } from 'node:url'
import { main } from '../services/agent/agent.mjs'
export { readFeed, answer } from '../services/agent/agent.mjs'

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message)
    process.exitCode = 1
  })
