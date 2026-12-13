import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

// Fork only: kept apart so the shared bot spec file stays under its line cap.
export function botChatsCloseSpec(botNotes: string[]): CommandSpec {
  return {
    path: ['bot', 'chats', 'close'],
    aliases: [['bot', 'chat', 'close']],
    summary:
      "Close one of a bot's side chats, by the id `orca bot chats` prints; its work goes to the Home Chat",
    usage: 'orca bot chats close <chat-id> [--bot <name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'bot', 'chat'],
    positionalArgs: ['chat'],
    notes: [
      ...botNotes,
      'Stops the chat and closes its tab, as closing the tab does; its history stays (`orca bot chats --all`). Its running workers and waits are handed to the Home Chat.',
      'A Home Chat and the chat you run in are refused. The id may carry its chat: prefix.'
    ],
    examples: ['orca bot chats close chat:orca_session_id:2f9e... --bot ranger']
  }
}
