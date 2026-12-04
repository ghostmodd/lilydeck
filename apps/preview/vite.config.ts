import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

/**
 * Static SvelteKit app (12-preview-app.md). The policy forbids everything except own
 * scripts and styles, images from `blob:`/`data:` and inline styles in attributes:
 * renderSlide output carries its styles in `style` attributes only (07-render.md).
 */
export default defineConfig({
  plugins: [
    sveltekit({
      adapter: adapter({ pages: "dist", strict: true }),
      compilerOptions: { runes: true },
      csp: {
        mode: "hash",
        directives: {
          "default-src": ["none"],
          "script-src": ["self"],
          "style-src": ["self"],
          "style-src-attr": ["unsafe-inline"],
          "img-src": ["blob:", "data:"],
          "worker-src": ["self"],
          "connect-src": ["self"],
          "manifest-src": ["self"],
          "base-uri": ["none"],
          "form-action": ["none"],
          "object-src": ["none"],
        },
      },
    }),
  ],
  worker: { format: "es" },
});
