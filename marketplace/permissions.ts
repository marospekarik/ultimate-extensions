/** Plain words for a manifest permission. */
export function permissionText(permission: string): string {
  if (permission.startsWith('secrets:')) return `Reads the secret ${permission.slice(8)}`
  switch (permission) {
    case 'network':
      return 'Connects to the internet'
    case 'shell':
      return 'Runs programs on your computer'
    case 'files':
      return 'Reads and writes your files'
    case 'models':
      return 'Calls AI models, which can cost money'
    default:
      return permission
  }
}
