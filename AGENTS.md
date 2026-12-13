# Working on Suno Artifact Cleaner

Start at the affected command or control. No particular model, skill pack or external service is required.

- CLI: `cli/index.ts` handles arguments and JSON; `cli/readAudio.ts` owns local FFmpeg I/O. Keep stdout machine-readable, diagnostics on stderr, decoded-size limits intact and outputs exclusive.
- Browser: start at `src/app/page.tsx` or the affected component. Keep audio on the device.
- Shared behavior belongs in `src/lib/audio/`. Keep repair, mastering and stem handling distinct. Test with synthetic audio, never commit user tracks or generated exports.

Use the narrowest useful check first: `npm run test:cli` for the CLI (requires FFmpeg), `npm test` for shared audio, `npm run typecheck` and a browser check for UI changes. Run both audio suites for shared DSP changes. Distinguish measured changes from listening impressions. See [README](README.md#checks) for pre-release checks; a change is not permission to publish or deploy.
