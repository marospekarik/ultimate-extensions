import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { validSize } from './device.ts'
import type { DeviceClass, Sizes } from './device.ts'

const devices: DeviceClass[] = ['phone', 'tablet', 'desktop']

const file = (userHome: string) => join(userHome, '.ultimate/text-size.json')

export const readSizes = async (userHome: string): Promise<Sizes> => {
  let stored: Record<string, unknown> = {}
  try {
    stored = JSON.parse(await readFile(file(userHome), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const sizes = { phone: null, tablet: null, desktop: null } as Sizes
  for (const device of devices) sizes[device] = validSize(stored[device]) ? stored[device] : null
  return sizes
}

export const writeSize = async (userHome: string, device: DeviceClass, size: number | null) => {
  if (!devices.includes(device)) throw new Error(`Not a device class: ${String(device)}`)
  if (size !== null && !validSize(size)) throw new Error(`Not a text size: ${String(size)}`)
  const sizes = await readSizes(userHome)
  sizes[device] = size
  const path = file(userHome)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(`${path}.tmp`, JSON.stringify(sizes))
  await rename(`${path}.tmp`, path)
}
