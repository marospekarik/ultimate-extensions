import { actionRef } from '@/sdk/solid'
import type { DeviceClass, Sizes } from './device.ts'

export const TextSizesAction = actionRef<null, Sizes>('text-size', 'get')
export const SetTextSizeAction = actionRef<{ device: DeviceClass; size: number | null }, null>(
  'text-size',
  'set',
)
