# Repository Guidelines

## Project Structure

This CG portfolio uses the Next.js 16 App Router. `app/page.tsx` loads gallery data for `components/home-client.tsx`. Put handlers in `app/api/**/route.ts`, shared logic in `lib/`, static assets in `public/`, and fonts in `app/fonts/`.

Follow the guides for [work pages](app/work/AGENTS.md) and [admin components](components/admin/AGENTS.md). See [maintenance notes](docs/maintenance.md) for caching, authentication, and uploads.

## Development and Build

With Node.js 20.9+, run `npm ci` to install locked dependencies. Configure `.env.local` from `.env.example` with development credentials. Never commit secrets.

- `npm run dev` defaults to port 3000. Select a free port with `npm run dev -- --port 3100`.
- `npm run lint` runs ESLint. `npm run typecheck` checks strict TypeScript.
- `npm run test:schema` verifies that `lib/db.ts` and `scripts/push-schema.ts` import `lib/schema.ts`.
- `npm run build` creates the production build. `npm start` serves it.

## Coding Style

Indent with two spaces. Use double quotes, semicolons, English identifiers, PascalCase components, camelCase functions, and kebab-case filenames such as `theme-toggle.tsx`. Avoid inline comments. Keep database and R2 clients server-side.

## Testing

Install Chromium with `npx playwright install chromium`. Run `npm run test:e2e` after building. Playwright starts its own server with an isolated SQLite database. Set `PLAYWRIGHT_PORT` if 3000 is busy.

Add regression tests to `e2e/<feature>.spec.ts`. Run one suite with `npx playwright test e2e/home-gallery.spec.ts`. CI sets no coverage threshold.

## Commits and Pull Requests

Prefix imperative subjects with a type (`feat`, `fix`, `test`, `docs`), e.g. `fix: preserve gallery filters after refresh`. Agents commit locally and request approval before pushing.

In PRs, explain what changed and why, link related issues, list checks run, and attach screenshots for UI changes.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
