// Checks BotController runs inside its queue, against the bots as saved.
import type { BotHostUpdates } from '../../shared/rpc-contract/bots-params'
import { botReportsOf, planBotReportsTo } from '../../shared/bots/bot-reports-to'
import type { BotStore } from './bot-controller-store'
import type { Bot } from '../../shared/bot-types'
import { assertBotNameFree } from './bot-free-name'
import { readBotHomePicture } from './bot-avatar-revision'
import { type BotHomeFilesystem, botHomeFolder, writeBotHome } from './bot-home'

type Homes = { filesystem: BotHomeFilesystem; botsRoot: () => string }

/** Refuses a taken name or a bad reportsTo. Returns the update with its reportsTo filed under the root,
 *  and its save, which moves the bot's own helpers along. */
export function checkBotUpdate(
  store: BotStore,
  homes: Homes,
  botId: string,
  updates: BotHostUpdates
): { updates: BotHostUpdates; save: (bot: Bot) => Promise<void> } {
  if (updates.name !== undefined) {
    assertBotNameFree(store.getBotsIncludingPending?.() ?? store.getBots(), updates.name, botId)
  }
  if (updates.reportsTo === undefined) {
    return { updates, save: async (bot) => store.saveBot(bot) }
  }
  const plan = planBotReportsTo(store.getBots(), botId, updates.reportsTo)
  return {
    updates: { ...updates, reportsTo: plan.reportsTo ?? null },
    save: async (bot) => {
      store.saveBot(bot)
      await refileBotReports(store, homes, plan.moved, plan.reportsTo)
    }
  }
}

/** Removes the bot; its helpers move up to the top level rather than keep a reportsTo naming no bot. */
export async function removeBotReleasingReports(
  store: BotStore,
  homes: Homes,
  bot: Bot
): Promise<void> {
  const reports = botReportsOf(bot.id, store.getBots()).map((entry) => entry.id)
  store.removeBot(bot)
  await refileBotReports(store, homes, reports)
}

/** Each helper as an update saves it: from its home's picture, so a revision only bot.json kept is
 *  not lowered, then its bot.json rewritten for its agent. The record decides; a home that can't be
 *  written keeps its old bot.json until the bot's next write. */
async function refileBotReports(
  store: BotStore,
  homes: Homes,
  botIds: readonly string[],
  reportsTo?: string
): Promise<void> {
  const now = Date.now()
  for (const id of botIds) {
    const helper = store.getBots().find((entry) => entry.id === id)
    if (!helper) {
      continue
    }
    const home = await readBotHomePicture(homes, helper).catch(() => null)
    const { reportsTo: _previous, ...rest } = home?.bot ?? helper
    const next: Bot = { ...rest, ...(reportsTo ? { reportsTo } : {}), updatedAt: now }
    store.saveBot(next)
    if (home?.known) {
      await writeBotHome(homes.filesystem, botHomeFolder(next, homes.botsRoot()), next).catch(
        (error: unknown) => console.warn('[bots] could not rewrite a helper home', { id, error })
      )
    }
  }
}
