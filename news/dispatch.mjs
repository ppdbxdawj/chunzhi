#!/usr/bin/env node
import { pathToFileURL } from 'node:url'
import { main } from '../services/notification/dispatch.mjs'
export { routes, radarRoutes, dispatch, dispatchRadar } from '../services/notification/dispatch.mjs'

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main()
