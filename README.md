# gitropolis

**Watch your git history grow into a city, in your terminal.**

![The history of Express playing as a pixel-art city](site/img/demo.gif)

Folders rise as towers, files light up as windows, and the people who wrote the code fly in to build it. Reverts strike lightning, big deletions bring floors down, and every repo gets its own chapters and a closing recap.

[Try the live demo](https://gitropolis.thehardik.in/), which runs the same engine in your browser.

- No npm dependencies, no AI, no account
- It only reads your history, and nothing leaves your machine

## Install

You need Node 22 or newer, git, and a terminal with full colour (Ghostty, iTerm2, Kitty, WezTerm, Windows Terminal).

Try it without installing:

```bash
cd ~/code/my-repo
npx github:hardik-143/gitropolis
```

Or keep it as a command:

```bash
git clone https://github.com/hardik-143/gitropolis.git
cd gitropolis && npm link
gitropolis ~/code/my-repo
```

Saving videos also needs ffmpeg (`brew install ffmpeg`).

## Usage

```bash
gitropolis                                    # this repo, whole history
gitropolis REPO --year 2026                   # one year (or --since 2026-03-01)
gitropolis REPO --branch main                 # another branch, no checkout needed
gitropolis REPO --all                         # every branch, unmerged work included
gitropolis ~/code --author me --year 2026     # your commits across a folder of repos
gitropolis REPO --versus OTHER_REPO           # race two repos from day one
gitropolis REPO --live                        # leave it open, new commits fly in
gitropolis REPO --sprint 14                   # short film of the last 14 days
gitropolis REPO --risk                        # which folders depend on one person
gitropolis REPO --theme diwali                # neon, cyberpunk, day, gameboy, diwali
```

| Key | Does |
|---|---|
| `space` | Pause, then `←` `→` walk between towers |
| `←` `→` | Previous or next chapter |
| `↑` `↓` | Faster or slower |
| `t` / `v` | Change theme / risk view |
| `e` / `r` / `q` | Recap / start again / quit |

### Save and share

```bash
gitropolis REPO --export film.mp4                  # 1920x1080 with a generated soundtrack
gitropolis REPO --export film.gif
gitropolis REPO --export phone.mp4 --size 90x80    # vertical, 1080x1920
gitropolis REPO --poster city.png                  # 3840x2160 picture
gitropolis REPO --private --title "My 2026" --export film.mp4
```

`--private` hides people, commit messages, and repo, branch, folder and file names. Dates, counts and the shape of the city stay. Existing files are never overwritten. Run `gitropolis --help` for every option.

## How to read the city

| You see | It means |
|---|---|
| Tower | A folder. More lines of code, more floors |
| Window | A file. It lights up when someone edits it |
| Drone | A person, beaming a commit onto a tower |
| Lightning | A revert |
| Explosion | A big deletion |
| Rain, fog, snow | Fixes piling up, quiet weeks, December |
| Vines | Nobody has touched the folder for a year |
| Red or amber tower (risk view) | One person made every change, or 80% or more |

![Two repos racing side by side in the cyberpunk theme](site/img/versus.png)

## How it works

- **Pixels made of text.** Every character cell is a half block (`▀`) with separate top and bottom colours, which doubles the vertical resolution. Lighting, glow, weather and reflections are computed per pixel at 30 frames a second, and only changed cells are sent.
- **Line counts you can check.** Adding up diffs overcounts when parallel branches repeat a change, so the last edit to each file is corrected to its real size in git.
- **Stories from rules.** 32 rules look for what was unusual in each stretch of history and pick from 137 chapter titles. The same repo always tells the same story.
- **Untrusted input.** Commit messages can contain terminal escape codes. Text from a repo is stripped before it is drawn.
- **One engine.** The terminal, the video export and the website all run `src/city.mjs`.

| File | Job |
|---|---|
| `gitropolis.mjs` | Command line and terminal player |
| `src/git.mjs` | Reads history from git |
| `src/story.mjs` | Chapters, events, weather and city plan |
| `src/city.mjs` | Simulation and drawing |
| `src/versus.mjs`, `src/themes.mjs` | Two-repo race, colour themes |
| `src/export.mjs`, `src/sound.mjs` | Video, GIF, poster and soundtrack |
| `site/`, `index.html` | Landing page |

## Good to know

- Branches are read as they are on your machine, so run `git fetch` first. Live mode never fetches for you.
- Merge commits, lockfiles, minified files, source maps, `dist`, `.next` and `node_modules` are not counted.
- In a folder of repos, extra clones of one remote are skipped, and history shared by forks counts once.

## Development

```bash
npm test                              # self-check, builds throwaway repos
python3 -m http.server                # landing page at localhost:8000
node scripts/demo-data.mjs REPO site/demo.json
node scripts/media.mjs EXPRESS KOA FOLDER_OF_REPOS
```

The demo uses the public history of [Express](https://github.com/expressjs/express), [Koa](https://github.com/koajs/koa) and other expressjs repos. They are not affiliated with this project.

## Licence

[MIT](LICENSE). Bundled fonts are under the SIL Open Font License: see `src/font-LICENSE.txt` and `site/fonts/LICENSE.txt`.
