// Resolves the `@/` alias and bare packages against an Ultimate clone, so tests import server.ts as Ultimate loads it.
import { register } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const clone = process.env.ULTIMATE_CLONE ?? join(homedir(), 'Projects/ultimate')
register(`data:text/javascript,${encodeURIComponent(`
const web = ${JSON.stringify(pathToFileURL(join(clone, 'web/src/')).href)}
const root = ${JSON.stringify(pathToFileURL(join(clone, 'package.json')).href)}
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('@/')) return next(new URL(specifier.slice(2), web).href, context)
  try {
    return await next(specifier, context)
  } catch (error) {
    if (/^[.\\/]|^[a-z]+:/.test(specifier)) throw error
    return next(specifier, { ...context, parentURL: root })
  }
}`)}`)
