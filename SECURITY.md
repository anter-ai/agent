# Security policy

Security fixes target the latest supported SDK snapshot. Include the exact Git commit from your lockfile in reports so maintainers can identify the affected build.

## Report a vulnerability

Email [security@anter.ai](mailto:security@anter.ai). Use this private channel for vulnerabilities and suspected disclosure of sensitive data.

Include the affected commit, Node.js and AI SDK versions, impact, and a minimal reproduction using synthetic data. Remove API keys, credentials, customer data, and confidential prompts from material you share. Maintainers will coordinate disclosure and credit with you.

## Trust boundaries

Your application provides the model, tools, and skill loaders. Grant only the capabilities required for a task and enforce authorization and resource boundaries inside their callbacks. Standalone `permission: "ask"` blocks execution before the tool callback. An application implementing approval inside a permitted callback must enforce the human decision before the action and handle cancellation and any persistence itself. The terminal example demonstrates this with a simulated action. An integration invoking a graph binding's executable function is responsible for its own authorization and approval checks.

Stream tool-call inputs redact recognized sensitive field names. Treat tool outputs, provider and tool errors, skill content, and other event data as potentially sensitive when sharing telemetry.
