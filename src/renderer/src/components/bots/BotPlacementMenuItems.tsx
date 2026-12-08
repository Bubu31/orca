import React from 'react'
import { CornerDownRight, CornerLeftUp, Eye, EyeOff } from 'lucide-react'
import { toast } from 'sonner'
import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot, useBots } from '@/lib/bot-catalog'
import { useBotHostHas } from '@/lib/bot-host-status'
import { BOTS_REPORTS_TO_RUNTIME_CAPABILITY } from '../../../../shared/bot-runtime-capabilities'
import { botErrorMessage } from './bot-presentation'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { botSidebarEntryKey } from './bot-sidebar-entry-keys'

/** A bot row's menu items: file it under the bot it reports to (on its host, every device), or hide
 *  it from this device's list. */
export function BotPlacementMenuItems({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const key = botSidebarEntryKey(bot)
  const placement = useAppStore((s) => s.botSidebarPlacements[key])
  const setPlacement = useAppStore((s) => s.setBotSidebarPlacement)
  const showHiddenBots = useAppStore((s) => s.botSidebarView.showHiddenBots)
  const setView = useAppStore((s) => s.setBotSidebarView)
  const bots = useBots()
  // A teammate's shared bot is filed by its owner; an older host can't keep the field.
  const canFile = useBotHostHas(bot.hostId, BOTS_REPORTS_TO_RUNTIME_CAPABILITY) && !bot.shareViewer
  const parent = bot.reportsTo
    ? bots.find((candidate) => candidate.hostId === bot.hostId && candidate.id === bot.reportsTo)
    : undefined
  const file = (reportsTo: string | null): void => {
    void updateBot(bot, { reportsTo }).catch((error: unknown) =>
      toast.error(botErrorMessage(error))
    )
  }
  const hide = (): void => {
    setPlacement(key, { hidden: true })
    if (!showHiddenBots) {
      toast(
        t('bots.placement.hiddenToast', '{{name}} is hidden from the list.', { name: bot.name }),
        {
          action: {
            label: t('bots.placement.showHidden', 'Show hidden bots'),
            onClick: () => setView({ showHiddenBots: true })
          }
        }
      )
    }
  }
  return (
    <>
      {!canFile ? null : bot.reportsTo ? (
        <ContextMenuItem onSelect={() => file(null)}>
          <CornerLeftUp className="size-3.5" />
          {parent
            ? t('bots.placement.moveOut', 'Move out of {{name}}', { name: parent.name })
            : t('bots.placement.moveToTop', 'Move to top level')}
        </ContextMenuItem>
      ) : (
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <CornerDownRight className="size-3.5" />
            {t('bots.placement.moveUnder', 'Move under')}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-48">
            {/* The sub-content can't take a scrollbar class itself, so long bot lists scroll here. */}
            <div className="scrollbar-sleek max-h-72 overflow-y-auto">
              <BotPlacementMainChoices bot={bot} bots={bots} onPick={(main) => file(main.id)} />
            </div>
          </ContextMenuSubContent>
        </ContextMenuSub>
      )}
      {placement?.hidden ? (
        <ContextMenuItem onSelect={() => setPlacement(key, { hidden: false })}>
          <Eye className="size-3.5" />
          {t('bots.placement.unhide', 'Show in list')}
        </ContextMenuItem>
      ) : (
        <ContextMenuItem onSelect={hide}>
          <EyeOff className="size-3.5" />
          {t('bots.placement.hide', 'Hide from list')}
        </ContextMenuItem>
      )}
    </>
  )
}

/** Bots this one can report to: another bot on its host that reports to no bot and isn't its helper. */
function BotPlacementMainChoices({
  bot,
  bots,
  onPick
}: {
  bot: Bot
  bots: readonly Bot[]
  onPick: (main: Bot) => void
}): React.JSX.Element {
  const t = useTranslate()
  const choices = bots.filter(
    (candidate) =>
      candidate.hostId === bot.hostId &&
      candidate.id !== bot.id &&
      !candidate.reportsTo &&
      !candidate.shareViewer
  )
  if (choices.length === 0) {
    return (
      <ContextMenuItem disabled>{t('bots.placement.noMainBots', 'No other bots')}</ContextMenuItem>
    )
  }
  return (
    <>
      {choices.map((candidate) => (
        <ContextMenuItem key={botSidebarEntryKey(candidate)} onSelect={() => onPick(candidate)}>
          <span className="truncate">{candidate.name}</span>
        </ContextMenuItem>
      ))}
    </>
  )
}
