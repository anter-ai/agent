import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".js")) {
      try {
        return nextResolve(specifier.slice(0, -3) + ".ts", context);
      } catch {
        // A dependency specifier that really ends in .js.
      }
    }
    return nextResolve(specifier, context);
  },
});
