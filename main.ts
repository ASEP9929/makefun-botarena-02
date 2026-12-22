// BotArena entry program (Node 22, standard library only).
//
// Copies the static app (game/) and its screenshots (screenshots/) into
// the output directory and writes dossier.json there with buildDossier
// from the vendored make.fun game library, unchanged.
//
// Output directory: first CLI argument, else $OUTPUT_DIR, else /output.
// The copy is sorted and content-only, so two runs write identical bytes.

import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const repoDir = dirname(fileURLToPath(import.meta.url));
const outputDir = process.argv[2] || process.env.OUTPUT_DIR || '/output';

// Caps from the competition gate: dossier text, screenshots, game tree.
const DOSSIER_CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 256 * 1024 },
  game_max_files: 993,
  game_max_bytes: 48 * 1024 * 1024,
  game_path_max_bytes: 1000,
};

function listFilesSorted(dir: string): string[] {
  const found: string[] = [];
  const walk = (current: string): void => {
    const entries = readdirSync(current, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) found.push(full);
    }
  };
  walk(dir);
  return found;
}

function copyTree(sourceDir: string, targetDir: string): number {
  let copied = 0;
  for (const source of listFilesSorted(sourceDir)) {
    const target = join(targetDir, relative(sourceDir, source));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    copied++;
  }
  return copied;
}

function main(): void {
  for (const required of ['game/index.html', 'screenshots']) {
    if (!existsSync(join(repoDir, required))) {
      throw new Error(`BotArena: missing ${required} in the repository`);
    }
  }
  mkdirSync(outputDir, { recursive: true });
  // Start from a clean slate so stale files can never leak into output.
  for (const stale of ['game', 'screenshots', 'dossier.json']) {
    rmSync(join(outputDir, stale), { recursive: true, force: true });
  }
  const gameFiles = copyTree(join(repoDir, 'game'), join(outputDir, 'game'));
  const shots = copyTree(join(repoDir, 'screenshots'), join(outputDir, 'screenshots'));
  const dossier = buildDossier(outputDir, DOSSIER_CAPS);
  writeFileSync(join(outputDir, 'dossier.json'), dossier);
  const dossierBytes = statSync(join(outputDir, 'dossier.json')).size;
  console.log(`BotArena: wrote ${gameFiles} game files, ${shots} screenshots, dossier.json (${dossierBytes} bytes) to ${outputDir}`);
}

main();
