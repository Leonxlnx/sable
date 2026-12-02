/**
 * The profile as one conversation was started with, held for that conversation.
 *
 * The profile goes into every chat's prompt (Claude Code's appended system prompt, Codex's developer
 * instructions), and it changes without the person's doing: any chat's agent may add a fact with
 * `remember_about_user`. Sable lets a chat's agent process go (idle, a capability, a restart) and the
 * next one resumes the conversation; a prompt that is not the same bytes as before makes that resume
 * read the whole conversation again at the full price instead of from the provider's prompt cache.
 * So a conversation keeps the profile it began with for as long as it lives in this run: a fact
 * learned meanwhile reaches the next new conversation. Turned off, the profile goes at once (the
 * person asked). In memory only and bounded: after a restart of Sable the conversation takes the
 * profile as it is then.
 */

const MAX = 500;
const pins = new Map<string, { conv?: string; text: string }>();

/**
 * The profile text for chat `chat` whose conversation is `conv` (undefined: not begun yet), given
 * what it is `now`. The first ask of a conversation pins `now`; later asks get the pinned text. A
 * conversation that is not the pinned one (the chat began another) is pinned anew.
 */
export function pinnedProfile(chat: string | undefined, conv: string | undefined, now: string): string {
  if (!chat) return now;
  if (!now) {
    pins.delete(chat);
    return now;
  }
  const pin = pins.get(chat);
  if (pin && (pin.conv === conv || (pin.conv === undefined && conv !== undefined))) {
    pins.delete(chat);
    pins.set(chat, { conv: conv ?? pin.conv, text: pin.text });
    return pin.text;
  }
  pins.delete(chat);
  pins.set(chat, { conv, text: now });
  while (pins.size > MAX) pins.delete(pins.keys().next().value!);
  return now;
}

/** For tests. */
export function resetPinnedProfiles() {
  pins.clear();
}
