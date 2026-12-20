import { AgentDoc, defineExtension, hook, ToolTask } from '@earendil-works/pi-durable'
import { inLiveFolder, refusal } from './guard.ts'

export default function liveFolderGuard(host: { userHome: string }) {
  return defineExtension({
    name: 'live-folder-guard',
    hooks: [
      hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          if (call.name !== 'write' && call.name !== 'edit') return undefined
          const path = typeof call.arguments.path === 'string' ? call.arguments.path : ''
          const cwd = (await api.snapshot(AgentDoc, api.conversationId, context))?.cwd ?? host.userHome
          return inLiveFolder(path, cwd, host.userHome) ? { block: refusal } : undefined
        },
      }),
    ],
  })
}
