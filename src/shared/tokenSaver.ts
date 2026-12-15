/**
 * What agents do to spend less of the usage limit. Every request sends the
 * whole conversation again, so the levers are: smaller tool outputs, shorter
 * replies, a conversation summarised before it grows huge, lighter sub-agents.
 */
export interface TokenSaver {
  /** Shell commands go through RTK, which condenses their output (when `rtk` is installed). */
  rtk: boolean
  /** Terse replies, after Caveman: no filler, same technical content. */
  caveman: boolean
  /** Context size past which the conversation is summarised; 0 leaves it to Claude Code, near the full window. */
  compactAt: number
  /** Sub-agents of an Opus or Fable agent run on Sonnet. */
  lightSubagents: boolean
  /** Long command and MCP outputs land in a file; the agent gets a preview and the path. */
  capOutputs: boolean
  /** Tokens a single turn may send before the agent is paused for the user to confirm; 0 never pauses. */
  turnBudget: number
}

/** 0 is Claude Code's own threshold: with a 1M window, conversations grow to several hundred thousand tokens. */
export const COMPACT_AT_CHOICES = [100_000, 200_000, 400_000, 0]

/** A turn of 10M tokens is several percent of a session's limit: "go" once read 27M. */
export const TURN_BUDGET_CHOICES = [5_000_000, 10_000_000, 25_000_000, 0]

/** Bash output kept inline, against Claude Code's 30,000 characters. */
export const BASH_OUTPUT_MAX_CHARS = 12_000
/** MCP output kept inline, against Claude Code's 25,000 tokens. */
export const MCP_OUTPUT_MAX_TOKENS = 10_000

export const DEFAULT_TOKEN_SAVER: TokenSaver = {
  rtk: true,
  caveman: false,
  compactAt: 200_000,
  lightSubagents: true,
  capOutputs: true,
  turnBudget: 10_000_000
}

/** Something in the user's setup that spends the limit faster; `account` is null for the default login. */
export type UsageAdvice =
  /** A plugin that makes every reply longer, explaining and teaching. */
  | { code: 'output_style'; account: string | null; plugin: string }
  /** The account's default effort, used by agents started without one. */
  | { code: 'high_effort'; account: string | null; level: string }
  /** A model picked anew at each turn starts the prompt cache over each time it changes. */
  | { code: 'model_switching'; account: string | null }
  | { code: 'no_rtk'; account: string | null }
  | { code: 'unlimited_parallel' }

/** Where the gauge is full: the summary threshold, or the whole window when Claude Code decides. */
export function contextShare(tokens: number, compactAt: number, windowTokens: number | null): number | null {
  const full = compactAt > 0 ? compactAt : windowTokens
  return full ? Math.min(100, Math.round((tokens / full) * 100)) : null
}

/** As stored; anything missing or malformed takes its default. */
export function normalizeTokenSaver(raw: unknown): TokenSaver {
  const v = (raw ?? {}) as Partial<Record<keyof TokenSaver, unknown>>
  const bool = (x: unknown, d: boolean) => (typeof x === 'boolean' ? x : d)
  return {
    rtk: bool(v.rtk, DEFAULT_TOKEN_SAVER.rtk),
    caveman: bool(v.caveman, DEFAULT_TOKEN_SAVER.caveman),
    compactAt: COMPACT_AT_CHOICES.includes(v.compactAt as number) ? (v.compactAt as number) : DEFAULT_TOKEN_SAVER.compactAt,
    lightSubagents: bool(v.lightSubagents, DEFAULT_TOKEN_SAVER.lightSubagents),
    capOutputs: bool(v.capOutputs, DEFAULT_TOKEN_SAVER.capOutputs),
    turnBudget: TURN_BUDGET_CHOICES.includes(v.turnBudget as number) ? (v.turnBudget as number) : DEFAULT_TOKEN_SAVER.turnBudget
  }
}

/** Condensed from Caveman (github.com/JuliusBrussee/caveman, MIT), "full" level. */
export const CAVEMAN_PROMPT = `# Terse replies
Respond terse like smart caveman. All technical substance stay. Only fluff die.
Drop: articles, filler (just/really/basically/actually/simply), pleasantries (sure/certainly/happy to), hedging. Fragments OK. Short synonyms (big not extensive, fix not "implement a solution for"). Technical terms exact. Errors quoted exact.
Pattern: \`[thing] [action] [reason]. [next step].\`
Not: "Sure! I'd be happy to help you with that. The issue you're experiencing is likely caused by..."
Yes: "Bug in auth middleware. Token expiry check use \`<\` not \`<=\`. Fix:"
Write normally for: code, commit messages, PR descriptions, files, security warnings, confirmations of irreversible actions, and when the user asks to clarify. Reply in the user's language.`
