// `orca bot set`: settings of a bot's record that its own chat or its owner's shell may change.
import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from '../automations/automation-caller-chat'
import type { RuntimeStatus } from '../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { BOTS_REPORTS_TO_RUNTIME_CAPABILITY } from '../../shared/bot-runtime-capabilities'
import type { BotRosterEntry } from '../../shared/bot-roster'
import { BOT_REPORTS_TO_CYCLE, BOT_REPORTS_TO_UNKNOWN } from '../../shared/bots/bot-reports-to'
import type { Bot } from '../../shared/bot-types'
import { callBots, findBot } from './bot'

const REFUSALS: Record<string, string> = {
  [BOT_REPORTS_TO_UNKNOWN]: 'No bot on this computer has that id. Nothing was changed.',
  [BOT_REPORTS_TO_CYCLE]:
    'A bot can’t report to itself or to one of its own helpers. Nothing was changed.'
}

/** The bot --bot names, else the bot whose chat runs this. */
async function targetBot(client: Parameters<CommandHandler>[0]['client'], selector?: string) {
  if (selector) {
    return findBot(client, selector)
  }
  const { result } = await client.call<{ bots: BotRosterEntry[] }>('bots.roster', {
    ...callerChat(),
    withoutChats: true
  })
  const self = result.bots.find((entry) => entry.self)
  if (!self) {
    throw new RuntimeClientError('invalid_argument', 'Name the bot with --bot <name>.')
  }
  return self
}

export const BOT_SET_HANDLERS: Record<string, CommandHandler> = {
  'bot set': async ({ flags, client, json }) => {
    const reportsTo = getOptionalStringFlag(flags, 'reports-to')
    const clear = flags.get('no-reports-to') === true
    if (reportsTo !== undefined && clear) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Use --reports-to or --no-reports-to, not both'
      )
    }
    if (reportsTo === undefined && !clear) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Nothing to set: pass --reports-to <bot> or --no-reports-to'
      )
    }
    const status = await client.call<RuntimeStatus>('status.get')
    if (!status.result.capabilities?.includes(BOTS_REPORTS_TO_RUNTIME_CAPABILITY)) {
      throw new RuntimeClientError(
        'incompatible_runtime',
        'This Orca can’t file a bot under another yet. Update Orca on the computer the bots run on. Nothing was changed.'
      )
    }
    const bot = await targetBot(client, getOptionalStringFlag(flags, 'bot'))
    const manager = reportsTo === undefined ? null : await findBot(client, reportsTo)
    const result = await callBots<{ bot: Bot }>(client, 'bots.update', {
      botId: bot.id,
      updates: { reportsTo: manager ? manager.id : null }
    }).catch((error: unknown) => {
      const refusal =
        error instanceof RuntimeClientError
          ? (REFUSALS[error.code] ?? REFUSALS[error.message])
          : undefined
      throw refusal ? new RuntimeClientError('invalid_argument', refusal) : error
    })
    const saved = result.result.bot
    // The host files a helper of a helper under the root, so the name comes from what it saved.
    const root = !saved.reportsTo
      ? null
      : saved.reportsTo === manager?.id
        ? manager.name
        : (await findBot(client, saved.reportsTo)).name
    printResult(result, json, () =>
      root ? `${saved.name} reports to ${root} now.` : `${saved.name} reports to no bot now.`
    )
  }
}
