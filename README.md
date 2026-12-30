# Remove Page Title

Remove Page Title removes a duplicate Markdown H1 when it is the first content in a note and exactly matches Obsidian’s inline title. It removes the blank lines around that heading so the following content begins immediately below the frontmatter, or at the start of the note.

## Install

Requires Obsidian 1.16.0 or later. The plugin uses Obsidian APIs on desktop and mobile. Mobile runtime verification is pending.

1. Run `npm ci` and `npm run build` from the project directory.
2. Copy `main.js` and `manifest.json` into your vault’s `.obsidian/plugins/remove-page-title/` directory, or run `npm run install:vault -- --vault /path/to/vault`.
3. Enable **Remove Page Title** under **Settings → Community plugins**. Turn on **Show inline title** under **Settings → Appearance**.

## Use

Turn off **Automatic removal** under **Settings → Remove Page Title** to use the plugin manually. Automatic removal is on by default.

- The plugin checks a note when you open or edit it. While you edit the heading itself, it waits for you to move the cursor out of the heading.
- Obsidian Web Clipper and other new-note saves are checked even when they leave the note closed. The plugin uses the filename as the inline title and watches for follow-up saves during the first 30 seconds after creation.
- To check the active note immediately, click the **Remove matching H1** ribbon button (H1 icon) or run **Remove Page Title: Remove matching H1** from the command palette.
- To restore the last manual removal, click the **Undo last manual removal** ribbon button (curved arrow) or use the corresponding command palette action.
- The match is case- and punctuation-sensitive. For example, a note named `Field Notes.md` matches `# Field Notes` after its frontmatter. `# Field notes` stays in the file.
- Headings containing Obsidian-specific markup such as wikilinks, comments, or block IDs are skipped.

## Data and recovery

This plugin changes the note’s Markdown. If the heading is a link destination, removing it may break links that target that heading. Frontmatter and the content following the deleted heading are preserved.

Use **Remove Page Title: Undo last manual removal** to restore the exact heading and blank lines from the most recent successful manual run in this session. It restores the original note in either editing mode or Reading view, even if you have switched notes. Undo skips files that have changed since the removal. Automatic checks leave the restored heading in place for the rest of the session, as long as that heading and its spacing remain the same.

For automatic edits in Live Preview or Source mode, use Obsidian’s Undo. That leaves the heading in place until you reopen the note. For automatic edits in Reading view or to a closed note, use a backup or an Obsidian File recovery snapshot if available.

The plugin runs locally. It uses no accounts, network services, or telemetry.

## Development

Run `npm test`, `npm run lint`, and `npm run build` to verify changes. Use `npm run dev` for a watch build. The project follows the [official Obsidian sample plugin](https://github.com/obsidianmd/obsidian-sample-plugin) TypeScript and esbuild setup.

Maintained by Chris Zappa. Licensed under the [MIT License](LICENSE). Bundled dependencies are listed in [Third-party notices](THIRD_PARTY_NOTICES.txt).

## Disclaimer

Use at your own risk. Things might go sideways, hard. I'm not responsible for any data loss or damage. You have been warned.

Always back up your data. Seriously.
