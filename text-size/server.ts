import { defineExtension } from '@earendil-works/pi-durable'
import type { DeviceClass } from './device.ts'
import { readSizes, writeSize } from './store.ts'

type Host = { userHome: string }

export const actions = {
  get: (_args: null, { host }: { host: Host }) => readSizes(host.userHome),
  async set(args: { device: DeviceClass; size: number | null }, { host }: { host: Host }) {
    await writeSize(host.userHome, args.device, args.size)
    return null
  },
}

export default defineExtension({ name: 'text-size' })
