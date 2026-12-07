// The agents' models and reasoning efforts, in one place. Each role's default is
// here, and the implementer's can be switched for one run with environment
// variables: the comparison arm (README.md). No other file names a model.

/** The roles that call a model. */
export type AgentRole = 'typeClassifier' | 'implementer' | 'reviewer' | 'merger' | 'prWriter';

/** A reasoning effort the Claude provider accepts. */
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

export interface AgentSetting {
  readonly model: string;
  /** The reasoning effort. Unset leaves the agent's own default, recorded as `default`. */
  readonly effort?: Effort;
  /** Runaway guards, applied to each `claude --print` call (each iteration and each follow-up). */
  readonly maxTurns: number;
  /** Claude Code's list-price estimate, not a bill. */
  readonly maxBudgetUsd: number;
}

/** Every role's setting. */
export type AgentSettings = Readonly<Record<AgentRole, AgentSetting>>;

export const DEFAULT_AGENTS: AgentSettings = {
  // Sees one issue title and answers one word: the cheapest model will do.
  // One turn: it needs no tool.
  typeClassifier: { model: 'claude-haiku-5-5', maxTurns: 1, maxBudgetUsd: 0.05 },
  // Implementers run many iterations; a fast, cheap model keeps cost down.
  implementer: { model: 'claude-haiku-5-5', maxTurns: 150, maxBudgetUsd: 5 },
  // Reviewers read one diff each and are the quality gate for Haiku's work.
  reviewer: { model: 'claude-sonnet-5-5', effort: 'high', maxTurns: 80, maxBudgetUsd: 5 },
  // The merger merges one reviewed ticket into its spec branch and resolves any
  // conflict, which takes judgment across two branches' intent.
  merger: { model: 'claude-sonnet-5-5', effort: 'high', maxTurns: 80, maxBudgetUsd: 3 },
  // The PR writer summarises one reviewed branch, the gate's and CI's results. It
  // runs no checks, so it needs few turns.
  prWriter: { model: 'claude-sonnet-5-5', maxTurns: 30, maxBudgetUsd: 1 },
};

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const isEffort = (value: string): value is Effort => (EFFORTS as readonly string[]).includes(value);

/**
 * The agents of one run: the defaults, with the implementer's model and effort
 * replaced by SANDCASTLE_IMPLEMENTER_MODEL and SANDCASTLE_IMPLEMENTER_EFFORT when
 * they are set. An empty variable counts as unset.
 */
export const agentSettings = (
  env: Readonly<Record<string, string | undefined>>,
): AgentSettings => {
  const model = env.SANDCASTLE_IMPLEMENTER_MODEL || undefined;
  const effort = env.SANDCASTLE_IMPLEMENTER_EFFORT || undefined;
  if (model !== undefined && !MODEL.test(model)) {
    throw new Error(`SANDCASTLE_IMPLEMENTER_MODEL must be a model id, got "${model}"`);
  }
  if (effort !== undefined && !isEffort(effort)) {
    throw new Error(
      `SANDCASTLE_IMPLEMENTER_EFFORT must be one of ${EFFORTS.join(', ')}, got "${effort}"`,
    );
  }
  if (model === undefined && effort === undefined) return DEFAULT_AGENTS;
  const base = DEFAULT_AGENTS.implementer;
  return {
    ...DEFAULT_AGENTS,
    implementer: {
      ...base,
      model: model ?? base.model,
      ...(effort === undefined ? {} : { effort }),
    },
  };
};
