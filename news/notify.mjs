#!/usr/bin/env node
import { pathToFileURL } from 'node:url'
import { main, NoticeError } from '../services/notification/notify.mjs'
export { notify, testBinding, parseNotifyArgs } from '../services/notification/notify.mjs'

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => {
    console.error(e instanceof NoticeError ? e.message : '投递未完成，请检查私有目录和本地配置。')
    process.exitCode = 1
  })
}
