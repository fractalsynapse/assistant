export function delegateVoiceText(text: string): string | undefined {
  return /^(?:please\s+)?(?:start (?:a )?(?:codex )?task(?: to)?|(?:ask|tell) codex to|have codex)\b[\s,:]+(.+)/is
    .exec(text)?.[1]?.trim();
}
