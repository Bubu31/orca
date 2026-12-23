// `bots.chats.close`: closes one of a bot's side chats as its tab's close does, so its active Runs and
// waits hand over to the Home Chat. The Home Chat and the asking chat are refused.
import { botHomeOfSession } from '../../../../shared/bots/bot-home-of'
import { BOT_CHAT_ID_PREFIX } from '../../../../shared/bots/bot-chat-row'
import { isOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import { BotChatClose } from '../../../../shared/rpc-contract/bots-params'
import { LOOK_AROUND_REFUSAL } from '../../../bots/bot-look-around-policy'
import { closeStructuredAgentSessionChild } from '../../agent-session/lifecycle/structured-agent-session-close'
import { createCanonicalOrcaSessionResolver } from '../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import { readAgentSessionRecordStore } from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import { namedOrCallerBot } from './bots-caller-bot'
import { botChatTakingMail, botNamed } from './bots-chats'
import { defineMethod, InvalidArgumentError, notShared } from '../core'

export const BOT_CHATS_CLOSE_METHOD = defineMethod({
  name: 'bots.chats.close',
  ...notShared('workspace'),
  params: BotChatClose,
  handler: async (params, context) => {
    const { runtime } = context
    const { bot, caller } = params.bot
      ? { bot: botNamed(runtime, params.bot), caller: undefined }
      : namedOrCallerBot(params, context)
    const asking =
      caller ?? (context.pairedDeviceId === undefined ? params.callerSessionId : undefined)
    if (asking && runtime.lookAround?.botOfLook(asking)) {
      throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
    }
    const raw = params.chatId.trim()
    const chatId = raw.startsWith(BOT_CHAT_ID_PREFIX) ? raw.slice(BOT_CHAT_ID_PREFIX.length) : raw
    const chat = await botChatTakingMail(runtime, bot, chatId)
    if (!chat) {
      throw new InvalidArgumentError(
        `${bot.name} has no open chat ${chatId}. \`orca bot chats --bot ${bot.name}\` lists them.`
      )
    }
    const store = readAgentSessionRecordStore()
    const resolve = store ? createCanonicalOrcaSessionResolver(store) : null
    const rootOf = (id: string) => (resolve && isOrcaSessionId(id) ? resolve(id) : id)
    if (botHomeOfSession(bot, chat.sessionId, rootOf) !== null) {
      throw new InvalidArgumentError(
        `That is a Home Chat of ${bot.name}, which stays open. To start fresh, its person asks for \`orca bot new-chat\`.`
      )
    }
    if (asking && rootOf(asking) === rootOf(chat.sessionId)) {
      throw new InvalidArgumentError(
        'That is the chat you are running in; nothing was closed. Your owner can close its tab.'
      )
    }
    const outcome = await closeStructuredAgentSessionChild(chat.sessionId, {
      evictedBy: 'tab-close',
      runtime
    })
    return {
      bot: bot.name,
      chatId,
      title: chat.title,
      closed: outcome.stopped,
      ...(outcome.reason ? { reason: outcome.reason } : {})
    }
  }
})
