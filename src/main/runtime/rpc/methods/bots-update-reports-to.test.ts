import { describe, expect, it, vi } from 'vitest'
import type { RpcContext } from '../core'
import { BOT_REPORTS_TO_OWNER_ONLY, updateBot } from './bots-update'

type Caller = Pick<RpcContext, 'caller' | 'callerScope'>

// Only the owner files a bot under another: a bot's CLI and a teammate are refused before anything is saved.
function call(caller: Caller) {
  const update = vi.fn(async () => ({ id: 'b1', name: 'Helper', reportsTo: 'b0' }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a reportsTo update reads only these runtime fields.
  const runtime = { bots: { update, list: () => [] } } as unknown as RpcContext['runtime']
  const run = updateBot({ botId: 'b1', updates: { reportsTo: 'b0' } }, { runtime, ...caller })
  return { run, update }
}

const refused: [string, Caller][] = [
  ['a bot’s CLI', { caller: { kind: 'local-cli' } }],
  [
    'an agent on a paired device',
    { caller: { kind: 'paired-device', deviceId: 'd1', agent: true } }
  ],
  [
    'a teammate',
    {
      caller: { kind: 'desktop' },
      callerScope: { kind: 'bot-share', botId: 'b1', accountId: 'mate', workspaceTier: true }
    }
  ]
]
const allowed: [string, Caller][] = [
  ['the owner’s Orca', { caller: { kind: 'desktop' } }],
  ['the owner’s paired phone', { caller: { kind: 'paired-device', deviceId: 'd1' } }]
]

describe('bots.update reportsTo', () => {
  it.each(refused)('refuses %s', async (_who, caller) => {
    const { run, update } = call(caller)
    await expect(run).rejects.toThrow(BOT_REPORTS_TO_OWNER_ONLY)
    expect(update).not.toHaveBeenCalled()
  })

  it.each(allowed)('saves from %s', async (_who, caller) => {
    const { run, update } = call(caller)
    await expect(run).resolves.toMatchObject({ bot: { reportsTo: 'b0' } })
    expect(update).toHaveBeenCalledOnce()
  })
})
