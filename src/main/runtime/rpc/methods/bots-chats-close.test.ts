import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { agentSessionRecordFixture } from '../../../native-chat/testing/agent-session-record-test-fixture'
import {
  closeTestAgentSessionDatabase,
  openTestAgentSessionRecordStore
} from '../../agent-session/records/agent-session-record-store-test-harness'
import { seedTestAgentSessionRecordStore } from '../../agent-session/records/agent-session-record-store-persistence.test-fixture'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { RpcDispatcher } from '../dispatcher'
import { BOT_CHATS_CLOSE_METHOD } from './bots-chats-close'

const close = vi.hoisted(() => vi.fn(async () => ({ stopped: true, closeAttempted: true })))
vi.mock('../../agent-session/lifecycle/structured-agent-session-close', () => ({
  closeStructuredAgentSessionChild: close
}))

const HOME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SIDE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

it('closes a side chat but never the Home Chat or the asking chat', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orca-bot-chat-close-'))
  const db = new OrchestrationDb(':memory:')
  const bot: Pick<Bot, 'id' | 'name' | 'folderWorkspaceId' | 'chatSessionId'> = {
    id: 'bot-1',
    name: 'ranger',
    folderWorkspaceId: 'bot-home',
    chatSessionId: HOME
  }
  const location = { workspaceId: folderWorkspaceKey(bot.folderWorkspaceId) }
  try {
    await seedTestAgentSessionRecordStore(directory, {
      records: [
        agentSessionRecordFixture({ sessionId: HOME, location }),
        agentSessionRecordFixture({ sessionId: SIDE, location })
      ],
      sessionTabs: [
        { tabId: 'tab-home', sessionId: HOME },
        { tabId: 'tab-side', sessionId: SIDE }
      ]
    })
    const store = await openTestAgentSessionRecordStore(directory)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the record store is read.
    setStructuredAgentSessionHost({ deps: { store } } as unknown as StructuredAgentSessionHost)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method reads only these fields.
    const runtime = {
      bots: { list: () => [bot], assertEnabled: () => {} },
      getRuntimeId: () => 'test-runtime',
      ensureStructuredAgentSessionHost: async () => {},
      getOrchestrationDb: () => db,
      getExternalConversationSeam: () => ({ conversationTurn: () => true }),
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null }
    } as unknown as OrcaRuntimeService
    const dispatcher = new RpcDispatcher({ runtime, methods: [BOT_CHATS_CLOSE_METHOD] })
    const send = (chatId: string, callerSessionId: string) =>
      dispatcher.dispatch({
        id: 'request',
        authToken: 'test',
        method: 'bots.chats.close',
        params: { botId: bot.id, chatId, callerSessionId }
      })

    expect(await send(HOME, SIDE)).toMatchObject({ ok: false })
    expect(await send(SIDE, SIDE)).toMatchObject({ ok: false })
    expect(close).not.toHaveBeenCalled()
    expect(await send(SIDE, HOME)).toMatchObject({ ok: true, result: { closed: true } })
    expect(close).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledWith(SIDE, { evictedBy: 'tab-close', runtime })
  } finally {
    setStructuredAgentSessionHost(null)
    db.close()
    await closeTestAgentSessionDatabase(directory)
    await rm(directory, { recursive: true, force: true })
  }
})
