# VortixTV Windows Rules
- Standalone Windows x64 Electron app in the repo root (React + TypeScript + Vite + Tailwind, NO Angular).
- Keep code direct and modular—do not over-engineer abstractions, DI containers, or unused layers.
- `_ref/` is strictly read-only temporary reference material (gitignored, deleted in Prompt 4). Never import from `_ref/` or commit it.
- Strictly VortixTV branding/icons only (IPTVnator's code is MIT; its name and logo are trademarked).
- `localProxy.ts` is a pure pass-through HTTP proxy only—never add FFmpeg or TS-to-HLS remuxing.
- Always run `npx tsc --noEmit` and unit tests before finishing any phase.