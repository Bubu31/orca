// Checks BotController runs inside its queue, against the bots as saved.
import type { BotHostUpdates } from '../../shared/rpc-contract/bots-params'
import { botReportsOf, planBotReportsTo } from '../../shared/bots/bot-reports-to'
import type { BotStore } from './bot-controller-store'
import type { Bot } from '../../shared/bot-types'
import { assertBotNameFree } from './bot-free-name'

/** Refuses a taken name or a bad reportsTo. Returns the update with its reportsTo filed under the root,
 *  and its save, which moves the bot's own helpers along. */
export function checkBotUpdate(
  store: BotStore,
  botId: string,
  updates: BotHostUpdates
): { updates: BotHostUpdates; save: (bot: Bot) => void } {
  if (updates.name !== undefined) {
    assertBotNameFree(store.getBotsIncludingPending?.() ?? store.getBots(), updates.name, botId)
  }
  if (updates.reportsTo === undefined) {
    return { updates, save: (bot) => store.saveBot(bot) }
  }
  const plan = planBotReportsTo(store.getBots(), botId, updates.reportsTo)
  return {
    updates: { ...updates, reportsTo: plan.reportsTo ?? null },
    save: (bot) => {
      store.saveBot(bot)
      refileBotReports(store, plan.moved, plan.reportsTo)
    }
  }
}

/** Removes the bot; its helpers move up to the top level rather than keep a reportsTo naming no bot. */
export function removeBotReleasingReports(store: BotStore, bot: Bot): void {
  const reports = botReportsOf(bot.id, store.getBots()).map((entry) => entry.id)
  store.removeBot(bot)
  refileBotReports(store, reports)
}

function refileBotReports(store: BotStore, botIds: readonly string[], reportsTo?: string): void {
  const now = Date.now()
  for (const id of botIds) {
    const helper = store.getBots().find((entry) => entry.id === id)
    if (helper) {
      const { reportsTo: _previous, ...rest } = helper
      store.saveBot({ ...rest, ...(reportsTo ? { reportsTo } : {}), updatedAt: now })
    }
  }
}
