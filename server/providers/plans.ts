/**
 * Display names for the plan an agent is signed in with ("Max", "Plus", "API key"…), from what
 * each CLI reports. Read-only: nothing here signs in or out.
 */

export interface PlanName {
  /** Display-ready, or undefined when the agent reported nothing useful. */
  plan?: string;
  /** The raw value the agent reported. */
  planId?: string;
  /** The plan word is only its family (see `CLAUDE_FAMILIES`): a name known for the sign-in is kept over it. */
  planFamily?: boolean;
}

const titleCase = (s: string) =>
  s
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

const CLAUDE_PROVIDERS: Record<string, string> = {
  bedrock: 'Amazon Bedrock',
  anthropicAws: 'Amazon Bedrock',
  vertex: 'Google Vertex AI',
  anthropicGoogleCloud: 'Google Vertex AI',
  foundry: 'Microsoft Foundry',
  gateway: 'Enterprise gateway',
};

const CLAUDE_PLANS: Record<string, string> = {
  free: 'Free',
  pro: 'Pro',
  max: 'Max',
  ultra: 'Ultra',
  team: 'Team',
  enterprise: 'Enterprise',
};

/**
 * A family's status word covers more than one plan: `claude auth status --json` says "max" for Max
 * and for Ultra, while the SDK's account ("Claude Ultra") and the status text ("Login method:
 * Claude Ultra account") name the plan itself. Each family lists the plans it also stands for.
 */
const CLAUDE_FAMILIES: Record<string, string[]> = { max: ['ultra'] };

/** A bare status word that cannot name the plan by itself (the SDK's "Claude Max" is a name, "max" is not). */
export const claudeFamilyOnly = (raw: unknown): boolean => typeof raw === 'string' && raw.trim().toLowerCase() in CLAUDE_FAMILIES;

/**
 * A plan read as its family only never replaces the plan's own name known for the same sign-in:
 * "Max" from the status after "Ultra" from the SDK is still Ultra (an account's name flipped
 * between the two with whichever source answered last). Another sign-in, or a name of another
 * family, is taken as read.
 */
export function keepPlanName<T extends PlanName & { email?: string }>(read: T, known?: PlanName & { email?: string }): T {
  if (!read.planFamily) return read;
  const family = read.plan?.toLowerCase();
  const name = known?.plan?.toLowerCase();
  const other = !!read.email && !!known?.email && read.email !== known.email;
  if (!family || !name || other || !CLAUDE_FAMILIES[family]?.includes(name)) return read;
  const { planFamily: _family, ...rest } = read;
  return { ...rest, plan: known!.plan, planId: known!.planId } as T;
}

/**
 * Claude Code: `claude auth status --json` (authMethod, apiProvider, subscriptionType) plus the
 * first line of `claude auth status --text` ("Login method: Claude Max account"), whose wording is
 * the CLI's own name for the plan and wins when present. A plan known by its family word alone
 * says so (`planFamily`).
 */
export function claudePlan(status: { authMethod?: unknown; apiProvider?: unknown; subscriptionType?: unknown }, text?: string): PlanName {
  const raw = typeof status.subscriptionType === 'string' && status.subscriptionType.trim() ? status.subscriptionType.trim() : undefined;
  const method = typeof status.authMethod === 'string' ? status.authMethod.toLowerCase() : '';
  const provider = typeof status.apiProvider === 'string' ? status.apiProvider : undefined;
  if (provider && provider !== 'firstParty') return { plan: CLAUDE_PROVIDERS[provider] ?? titleCase(provider), planId: raw ?? provider };
  const said = text?.match(/Login method:\s*Claude\s+([\w ]{1,24}?)\s+account/i)?.[1]?.trim();
  if (said && !/^(ai|\.ai)$/i.test(said)) return { plan: CLAUDE_PLANS[said.toLowerCase()] ?? titleCase(said), planId: raw ?? said };
  if (raw) {
    const key = raw.replace(/^claude\s+/i, '').toLowerCase();
    return { plan: CLAUDE_PLANS[key] ?? titleCase(key), planId: raw, ...(claudeFamilyOnly(raw) ? { planFamily: true } : {}) };
  }
  if (/api.?key/.test(method)) return { plan: 'API key' };
  if (/console/.test(method)) return { plan: 'Console' };
  if (/oauth.?token|token/.test(method)) return { plan: 'Token' };
  return {};
}

const CODEX_PLANS: Record<string, string> = {
  free: 'Free',
  go: 'Go',
  plus: 'Plus',
  pro: 'Pro',
  prolite: 'Pro Lite',
  promax: 'Pro Max',
  // ChatGPT Team is now called Business.
  team: 'Business',
  business: 'Business',
  self_serve_business_prolite: 'Business',
  self_serve_business_usage_based: 'Business',
  enterprise: 'Enterprise',
  ent26: 'Enterprise',
  enterprise_cbp_automation: 'Enterprise',
  enterprise_cbp_usage_based: 'Enterprise',
  edu: 'Edu',
  edu_plus: 'Edu Plus',
  edu_pro: 'Edu Pro',
  sci: 'Science',
  sci_plus: 'Science Plus',
};

/** Codex: the `account` from `account/read`. */
export function codexPlan(account: { type?: string; planType?: string | null } | null | undefined, customProvider = false): PlanName {
  if (!account) return customProvider ? { plan: 'Custom provider' } : {};
  switch (account.type) {
    case 'chatgpt': {
      const raw = account.planType ?? undefined;
      if (!raw || raw === 'unknown') return { planId: raw };
      return { plan: CODEX_PLANS[raw] ?? titleCase(raw), planId: raw };
    }
    case 'apiKey':
      return { plan: 'API key' };
    case 'amazonBedrock':
      return { plan: 'Amazon Bedrock' };
    case 'gcp':
      return { plan: 'Google Cloud' };
    default:
      return account.type ? { plan: titleCase(account.type) } : {};
  }
}
