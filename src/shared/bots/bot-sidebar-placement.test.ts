import { describe, expect, it } from 'vitest'
import {
  nestBotSidebarEntries,
  normalizeBotSidebarPlacements,
  withBotSidebarPlacement
} from './bot-sidebar-placement'

const bot = (id: string) => ({ id, kind: 'bot' as const })
const ids = (entries: readonly { id: string }[]) => entries.map(({ id }) => id)
/** Each bot's reportsTo, as its host keeps it. */
const reportingTo = (reportsTo: Record<string, string>) => (entry: { id: string }) =>
  reportsTo[entry.id]

describe('nestBotSidebarEntries', () => {
  it('lists every bot once, never losing one to a cycle or a missing main bot', () => {
    const arranged = ['a', 'b', 'c', 'd', 'e', 'f'].map(bot)
    const placements = normalizeBotSidebarPlacements({
      d: { helpersOpen: true },
      f: { helpersOpen: true }
    })
    const { entries, parentOf } = nestBotSidebarEntries(arranged, placements, {
      showHidden: false,
      keep: () => false,
      mainOf: reportingTo({ a: 'b', b: 'a', c: 'gone', d: 'f', e: 'd' })
    })
    expect(ids(entries)).toEqual(['a', 'b', 'c', 'e', 'f', 'd'])
    expect([...parentOf]).toEqual([['d', 'f']])
  })

  it('folds helpers by default and leaves hidden bots out unless shown or open', () => {
    const arranged = ['main', 'helper', 'hidden'].map(bot)
    const placements = { hidden: { hidden: true as const } }
    const mainOf = reportingTo({ helper: 'main' })
    const folded = nestBotSidebarEntries(arranged, placements, {
      showHidden: false,
      keep: () => false,
      mainOf
    })
    expect(ids(folded.entries)).toEqual(['main'])
    expect(ids(folded.helpers.get('main') ?? [])).toEqual(['helper'])
    const open = nestBotSidebarEntries(arranged, placements, {
      showHidden: false,
      keep: (id) => id === 'helper' || id === 'hidden',
      mainOf
    })
    expect(ids(open.entries)).toEqual(['main', 'helper', 'hidden'])
    const shown = nestBotSidebarEntries(arranged, placements, {
      showHidden: true,
      keep: () => false,
      mainOf
    })
    expect(ids(shown.entries)).toEqual(['main', 'hidden'])
  })

  it('never folds a helper under a hidden main bot, even one listed because it is open', () => {
    const arranged = ['main', 'helper'].map(bot)
    const placements = { main: { hidden: true as const } }
    const { entries, helpers } = nestBotSidebarEntries(arranged, placements, {
      showHidden: false,
      keep: (id) => id === 'main',
      mainOf: reportingTo({ helper: 'main' })
    })
    expect(ids(entries)).toEqual(['main', 'helper'])
    expect(helpers.size).toBe(0)
  })
})

describe('bot sidebar placements', () => {
  it('drops cleared, malformed and per-device parent placements so a round trip keeps only real choices', () => {
    let placements = withBotSidebarPlacement({}, 'x', { hidden: true, helpersOpen: true })
    placements = withBotSidebarPlacement(placements, 'x', { hidden: false })
    expect(placements).toEqual({ x: { helpersOpen: true } })
    expect(
      normalizeBotSidebarPlacements({ ...placements, bad: 'yes', old: { parent: 'x' } })
    ).toEqual({ x: { helpersOpen: true } })
    expect(withBotSidebarPlacement(placements, 'x', { helpersOpen: false })).toEqual({})
  })
})
