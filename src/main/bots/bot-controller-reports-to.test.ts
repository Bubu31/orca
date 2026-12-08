import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import type { Store } from '../persistence/loading-store/store'
import { RuntimeProjectGroupController } from '../runtime/repositories/runtime-project-group-controller'
import { BotController } from './bot-controller'
import { botHomeFolder, botsRootFolder, localBotHomeFilesystem } from './bot-home'

const osHome = vi.hoisted(() => ({ dir: '' }))
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  homedir: () => osHome.dir
}))
vi.mock('electron', () => ({ app: { getPath: () => testState.dir } }))
vi.mock('../ssh/config/ssh-config-parser', () => ({
  loadUserSshConfig: vi.fn(() => []),
  sshConfigHostsToTargets: vi.fn(() => [])
}))
vi.mock('../telemetry/client', () => ({ track: vi.fn() }))

describe('BotController reportsTo', () => {
  let store: Store
  let bots: BotController

  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-bots-profile-'))
    osHome.dir = mkdtempSync(join(tmpdir(), 'orca-bots-home-'))
    store = createStore()
    const projectGroups = new RuntimeProjectGroupController({
      getStore: () => store,
      resolveRepo: vi.fn(),
      notifyReposChanged: vi.fn(),
      resolveFolderConnectionId: () => null,
      teardownFolderWorkspacePtys: vi.fn(async () => undefined),
      acquireFileWatcherRemoval: vi.fn(async () => ({ finish: async () => undefined })),
      cleanupRemovedFolderWorkspaceState: vi.fn(),
      emitWorktreeLifecycle: vi.fn()
    })
    bots = new BotController({
      getStore: () => store,
      notifyBotsWritten: vi.fn(),
      createFolderWorkspace: async (input) =>
        (await projectGroups.createFolderWorkspace(input)).folderWorkspace,
      deleteFolderWorkspace: vi.fn(async () => undefined),
      deleteBotAutomations: vi.fn(async () => undefined),
      leaveBotGroups: vi.fn(async () => {}),
      botsRoot: () => botsRootFolder(),
      slackIconsRoot: () => join(testState.dir, 'bot-slack-icons'),
      filesystem: localBotHomeFilesystem,
      forgetBot: vi.fn()
    })
  })

  afterEach(async () => {
    await closeTestStores()
    rmSync(testState.dir, { recursive: true, force: true })
    rmSync(osHome.dir, { recursive: true, force: true })
  })

  const reportsTo = (id: string) => store.getBots().find((bot) => bot.id === id)?.reportsTo
  /** What the bot's agent reads in its home's bot.json. */
  const homeReportsTo = (id: string): unknown => {
    const bot = store.getBots().find((entry) => entry.id === id)!
    return JSON.parse(readFileSync(join(botHomeFolder(bot), 'bot.json'), 'utf8')).reportsTo
  }

  it('keeps every team one level deep, refuses cycles and unknown ids, and moves helpers up on delete', async () => {
    const lead = await bots.create({ name: 'Lead' })
    const helper = await bots.create({ name: 'Helper' })
    const sub = await bots.create({ name: 'Sub' })
    const other = await bots.create({ name: 'Other' })

    await bots.update(helper.id, { reportsTo: lead.id })
    // A helper of a helper is filed under the root.
    expect((await bots.update(sub.id, { reportsTo: helper.id })).reportsTo).toBe(lead.id)

    await expect(bots.update(lead.id, { reportsTo: lead.id })).rejects.toThrow(
      'bot_reports_to_cycle'
    )
    await expect(bots.update(lead.id, { reportsTo: helper.id })).rejects.toThrow(
      'bot_reports_to_cycle'
    )
    await expect(bots.update(lead.id, { reportsTo: 'missing' })).rejects.toThrow(
      'bot_reports_to_unknown'
    )
    expect(reportsTo(lead.id)).toBeUndefined()

    // A main bot filed under another takes its helpers along.
    await bots.update(lead.id, { reportsTo: other.id })
    expect([reportsTo(lead.id), reportsTo(helper.id), reportsTo(sub.id)]).toEqual([
      other.id,
      other.id,
      other.id
    ])
    // Moved helpers' homes say so too, for their agents.
    expect([homeReportsTo(lead.id), homeReportsTo(helper.id)]).toEqual([other.id, other.id])

    await bots.update(sub.id, { reportsTo: null })
    expect(reportsTo(sub.id)).toBeUndefined()

    await bots.delete({ botId: other.id, deleteFolder: false })
    expect([reportsTo(lead.id), reportsTo(helper.id)]).toEqual([undefined, undefined])
    expect([homeReportsTo(lead.id), homeReportsTo(helper.id)]).toEqual([undefined, undefined])
  })

  it('files a bot made from an offer only under the main bot the owner left ticked', async () => {
    const lead = await bots.create({ name: 'Lead' })
    const helper = await bots.create({ name: 'Helper' })
    await bots.update(helper.id, { reportsTo: lead.id })

    // The card names the proposer (a helper): the host files it under that helper's main bot.
    const filed = await bots.createFromOffer({
      name: 'Filed',
      fromOffer: { botId: helper.id, offerId: 'offer-1', reportsTo: helper.id }
    })
    expect(filed.bot?.reportsTo).toBe(lead.id)
    expect(homeReportsTo(filed.bot!.id)).toBe(lead.id)

    // Unticked, or an older card that never sends the choice: not filed.
    const free = await bots.createFromOffer({
      name: 'Free',
      fromOffer: { botId: helper.id, offerId: 'offer-2' }
    })
    expect(free.bot?.reportsTo).toBeUndefined()
    expect(homeReportsTo(free.bot!.id)).toBeUndefined()

    await expect(
      bots.createFromOffer({
        name: 'Lost',
        fromOffer: { botId: helper.id, offerId: 'offer-3', reportsTo: 'gone' }
      })
    ).rejects.toThrow('bot_reports_to_unknown')
  })
})
