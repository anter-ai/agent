/** Invalid agent, tool, or skill configuration. Thrown before a run starts. */
export class AgentConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentConfigError";
  }
}
