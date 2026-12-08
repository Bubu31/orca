// Which bot a helper reports to: one level deep, on this host. A helper of a helper is filed under
// the root, so a team is always a main bot and its helpers.
import type { Bot } from '../bot-types'

export const BOT_REPORTS_TO_UNKNOWN = 'bot_reports_to_unknown'
export const BOT_REPORTS_TO_CYCLE = 'bot_reports_to_cycle'

type Filed = Pick<Bot, 'id' | 'reportsTo'>

/** The bot `bot` reports to, or null: a reportsTo naming no bot here (an older host's leftover) reads as none. */
export function botManagerOf<B extends Filed>(bot: Filed, bots: readonly B[]): B | null {
  if (!bot.reportsTo || bot.reportsTo === bot.id) {
    return null
  }
  return bots.find((entry) => entry.id === bot.reportsTo) ?? null
}

/** The bots that report to `botId`, in list order. */
export function botReportsOf<B extends Filed>(botId: string, bots: readonly B[]): B[] {
  return bots.filter((entry) => entry.id !== botId && botManagerOf(entry, bots)?.id === botId)
}

export type BotReportsToPlan = {
  /** What `botId` now reports to; undefined clears it. */
  reportsTo: string | undefined
  /** Its own helpers, moved under the same root so the team stays one level deep. */
  moved: string[]
}

/** A reportsTo change, checked against the bots as saved: null clears it. Throws BOT_REPORTS_TO_UNKNOWN
 *  for an id naming no bot, BOT_REPORTS_TO_CYCLE when the target is the bot itself or one of its helpers. */
export function planBotReportsTo(
  bots: readonly Filed[],
  botId: string,
  target: string | null
): BotReportsToPlan {
  if (target === null) {
    return { reportsTo: undefined, moved: [] }
  }
  const named = bots.find((entry) => entry.id === target)
  if (!named) {
    throw new Error(BOT_REPORTS_TO_UNKNOWN)
  }
  const root = botManagerOf(named, bots) ?? named
  if (root.id === botId) {
    throw new Error(BOT_REPORTS_TO_CYCLE)
  }
  return { reportsTo: root.id, moved: botReportsOf(botId, bots).map((entry) => entry.id) }
}
