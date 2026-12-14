export type DeviceClass = 'phone' | 'tablet' | 'desktop'
export type Sizes = Record<DeviceClass, number | null>

export const MIN = 14
export const MAX = 22

export const deviceClass = (coarse: boolean, wide: boolean): DeviceClass =>
  coarse ? (wide ? 'tablet' : 'phone') : 'desktop'

export const validSize = (value: unknown): value is number =>
  typeof value === 'number' && value >= MIN && value <= MAX
