# Sound effects and voices with ElevenLabs

This runbook covers the audio that Deep Pull generates with ElevenLabs: sound effects (PRD section 16) through the Sound Effects API, and the characters' spoken lines through text to speech. The inventory of what the game needs lives in data: sound effects, barks, and ambience in `tools/asset-pipeline/src/elevenlabs/sfx-inventory.ts` (prompts, lengths, loops, variations), spoken lines in `packages/game-data/src/voice-lines.ts` (`VOICE_LINES`, built from the dialogue), voices in `tools/asset-pipeline/src/elevenlabs/voice-cast.ts`. The tables of sections 3.2 and 5 mirror them for reading. Nothing has been generated yet (section 4.1): no audio file exists, and `AVAILABLE_SOUNDS` in `apps/web/src/assets/manifest.ts` is empty, so every slot plays silence.

## 1. The API key

1. Open the `.env` at the repository root (git ignored; the template is the committed root `.env.example`, ADR 0012). If it does not exist yet: `Copy-Item .env.example .env`.
2. Paste the key after `ELEVENLABS_API_KEY=` on one line, with no quotes and no spaces.
3. Save. Every script of `@deeppull/asset-pipeline` loads its settings from this file at start (`src/env.ts`, which finds the root through `pnpm-workspace.yaml`); a variable already set in the shell wins, and an empty value counts as not set. The pipeline loads only its own names, never the bot's wallet keys.

Never commit the key, never paste it into a chat, a log, an issue, or a `package.json` script. `git check-ignore -v .env` must name the `.env` rule of the root `.gitignore`. The key has no `VITE_` prefix, so Vite never exposes it to the game client, and the web build fails if its value ever shows up in the bundle.

The same file holds `FFMPEG_PATH`, `BLENDER_PATH`, and `TOKTX_PATH` (and the settings of the web client and the demo bot). If FFmpeg is updated through winget, its folder name changes with the version: update `FFMPEG_PATH` or clear it to use the `ffmpeg` on PATH.

## 2. Rules (CLAUDE.md sections 3.4, 10, 14; PRD section 16)

- **Sound effects**: ElevenLabs Sound Effects on the paid plan is allowed. Use the API's loop option for continuous sounds. Frequent sounds get 3 or 4 variations, picked at random at runtime (`pickVariation` in `apps/web/src/systems/audio/slots.ts`).
- **Music**: CC0 only (FreePD, Kenney Music Jingles, OpenGameArt filtered to CC0). Eleven Music is not used unless the account is on the Pro plan or higher. The seven music slots in section 6 are not generated with ElevenLabs.
- **Where files go**: raw ElevenLabs output goes to `assets-src/audio/sfx/` (ambience loops to `assets-src/audio/ambience/`, voice lines to `assets-src/audio/voice/`, downloaded music to `assets-src/audio/music/`). Raw files are never shipped directly.
- **Processing**: the asset pipeline converts every file to MP3 at 44.1 kHz and normalizes it with FFmpeg `loudnorm`: SFX are peak normalized (true peaks at -1.5 dBTP, under the -1 dBTP ceiling, so a quiet tick stays quieter than a crash), ambience around -20 LUFS integrated (under the SFX), voice lines and barks around -16 LUFS, music around -16 LUFS; every file keeps its true peak at or below -1 dBTP after MP3 encoding (`src/elevenlabs/process.ts` measures the encoded file and lowers the gain if it overshoots). One-shots are trimmed of leading and trailing silence; loops are left whole so they loop as the API made them.
- **Output**: the pipeline writes to `apps/web/public/assets/audio/<sfx|ambience|voice|music>/`, named by slot: `<id>.mp3`, or `<id>-1.mp3` to `<id>-N.mp3` for a slot with variations (`SOUND_SLOTS` in `manifest.ts`), and lists the complete ids in `apps/web/src/assets/available-sounds.generated.json`.
- **Credits**: every generated file gets a line in `CREDITS.md` (source ElevenLabs, generation date, plan, product: Sound Effects or text to speech) and its license notes go to `assets-src/licenses/elevenlabs.md`.
- **Privacy rule** (CLAUDE.md section 9): a sound may follow only public state or the player's own decrypted result. `systems/audio/cues.ts` already keeps to it; new triggers must too.
- **Prompt style** (confirmed by the developer, 2026-12-06): every SFX prompt ends with `Realistic, clean, close-miked, dry, no music, no speech, game ready.`; the barks drop `no speech`; the musical stingers (the six tier jingles, the plaque and mission fanfares, the set and badge chimes) end with `Short, warm, acoustic, clean, dry, no speech, game ready.` (`STYLE_SUFFIX` in `sfx-inventory.ts`).

## 3. Character voices

The developer decided (2026-12-05) that characters are voiced in two parts:

1. **Barks**: short non-verbal sounds (a hum, a "hm?", a chuckle, a whistle, a small greeting sound) from the Sound Effects API, played when the player walks up to a character. They are the `bark-*` rows of the inventory.
2. **Spoken lines**: every subtitle line of `packages/game-data/src/dialogue.ts` is spoken in full through ElevenLabs text to speech, with one consistent voice per character (the same voice id for all of that character's lines).

The developer confirmed (2026-12-06) realistic voices and a separate voice channel. Open points before any voice ships:

- **Terms**: commercial rights come only with a paid plan (section 4.1 and `assets-src/licenses/elevenlabs.md`). Only premade voices are used; the generator refuses any voice of another category, and never clones one.
- **ADR and PRD**: PRD section 16 lists only SFX and music sources, and CLAUDE.md section 10 asks for an ADR for anything that is not CC0 beyond what is already specified. Spoken lines need an ADR (`docs/adr/0011-...`) and a PRD 16 update before they ship.
- **Volume channel**: a fourth `voice` channel with its own Settings slider (developer decision, 2026-12-06; a PRD section 14 change made with the wiring).
- **Wiring**: no voice playback exists in the client yet. The subtitle code needs to play the line's file when it shows the line.

### 3.1 Cast

The seven characters of `apps/web/src/entities/characters/roster.ts` (PRD 5.4). The voice descriptions guided the pick of one ElevenLabs premade voice each (`VOICE_CAST` in `voice-cast.ts`, genders from the character models): Merchant Callum, Mechanic Matilda, Fuel attendant Will, Curator George, Street vendor Laura, Kid Jessica (the premade set has no child voice: the nearest young, bright voice, a little faster; a Voice Library child voice can replace it), Angler Bill.

| Character      | Where                   | Suggested voice                                                                                                                      |
| -------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Merchant       | Scrap and antiques shop | A trader in their late fifties, warm and gravelly, a little theatrical about rare finds ("In thirty years..."), unhurried, wry.      |
| Mechanic       | Workshop and garage     | Thirties to forties, upbeat and practical, clear mid voice, the confidence of someone who fixes things all day.                      |
| Fuel attendant | Fuel station            | Relaxed and friendly, easygoing small town tone, medium pace, light humor.                                                           |
| Curator        | Museum                  | Older (grey hair, glasses), precise and refined, soft spoken, quietly enthusiastic ("Splendid work").                                |
| Street vendor  | Market stall            | Bright and cheerful seller's voice, quick and inviting, a smile in every line.                                                       |
| Kid            | Notice board            | A child of ten to twelve, eager and energetic, clear diction. Use a voice the provider designates as a child or young voice.         |
| Angler         | Village Pond jetty      | Older (grey hair, bucket hat), calm, slow, patient mentor; low and gentle, never loud. The tutorial's main guide, so the most lines. |

### 3.2 Lines to voice

Every line of `DIALOGUE` and `TUTORIAL_SCRIPT` in `packages/game-data/src/dialogue.ts`, with the values the code fills in (zone names, the 15 minute cooldown). **71 lines** in all: Merchant 12, Mechanic 12, Fuel attendant 6, Curator 7, Street vendor 4, Kid 10, Angler 8, and the tutorial 12 (Angler 10, Mechanic 1, Curator 1). By voice: Angler 18, Merchant 12, Mechanic 13, Kid 10, Curator 8, Fuel attendant 6, Street vendor 4. The generator reads them from `VOICE_LINES` of `@deeppull/game-data`, not from this table, and regenerates a line whose text, voice, or settings changed.

| ID                        | Character      | When                        | Text                                                                |
| ------------------------- | -------------- | --------------------------- | ------------------------------------------------------------------- |
| `vo-mer-greeting`         | Merchant       | Greeting (first talk)       | Scrap or treasure, I buy it all. Let's see that hold.               |
| `vo-mer-idle-1`           | Merchant       | Idle line                   | Rust sells. Gold sells better.                                      |
| `vo-mer-idle-2`           | Merchant       | Idle line                   | Every bolt in that pond has a story. Some stories pay.              |
| `vo-mer-idle-3`           | Merchant       | Idle line                   | Permits for the other lakes are on my shelf.                        |
| `vo-mer-idle-4`           | Merchant       | Idle line                   | Quarry Lake is shared. Get there before the others do.              |
| `vo-mer-sold-junk`        | Merchant       | Sale, best tier junk        | Junk, mostly. It still pays for the drive.                          |
| `vo-mer-sold-common`      | Merchant       | Sale, best tier common      | Honest scrap. Fair coins for it.                                    |
| `vo-mer-sold-uncommon`    | Merchant       | Sale, best tier uncommon    | Now that is a decent haul.                                          |
| `vo-mer-sold-rare`        | Merchant       | Sale, best tier rare        | Rare pieces. Collectors will fight over these.                      |
| `vo-mer-sold-epic`        | Merchant       | Sale, best tier epic        | Epic finds. I need to sit down.                                     |
| `vo-mer-sold-legendary`   | Merchant       | Sale, best tier legendary   | Legendary. In thirty years I have seen two of these.                |
| `vo-mer-first-sale-tip`   | Merchant       | Before the first sale       | Open every chest first. A closed one sells for nothing.             |
| `vo-mec-greeting`         | Mechanic       | Greeting (first talk)       | Need more pull? You came to the right garage.                       |
| `vo-mec-idle-1`           | Mechanic       | Idle line                   | A stronger magnet lifts what the pond kept from you.                |
| `vo-mec-idle-2`           | Mechanic       | Idle line                   | Longer cable, deeper water, bigger finds.                           |
| `vo-mec-idle-3`           | Mechanic       | Idle line                   | The crane truck stays off the old bridge. Too heavy.                |
| `vo-mec-idle-4`           | Mechanic       | Idle line                   | Paint does not lift a thing. It still looks great.                  |
| `vo-mec-upgrade-vehicle`  | Mechanic       | Purchase settled: vehicle   | The keys are yours. Mind the weight limits out there.               |
| `vo-mec-upgrade-magnet`   | Mechanic       | Purchase settled: magnet    | Fresh magnet. That stuck one is coming up now.                      |
| `vo-mec-upgrade-cable`    | Mechanic       | Purchase settled: cable     | More cable. The deeper cells are in reach.                          |
| `vo-mec-upgrade-cargo`    | Mechanic       | Purchase settled: cargo     | Bigger hold. Fewer trips back to Town.                              |
| `vo-mec-upgrade-detector` | Mechanic       | Purchase settled: detector  | Sweep before you cast. It beeps for metal.                          |
| `vo-mec-upgrade-bomb-kit` | Mechanic       | Purchase settled: bombKit   | Kit packed. Old shells pay a bounty now, not a fine.                |
| `vo-mec-upgrade-cosmetic` | Mechanic       | Purchase settled: cosmetic  | Looks sharp. Everyone in Town will see it.                          |
| `vo-fue-greeting`         | Fuel attendant | Greeting (first talk)       | Fill her up? The big trucks drink a lot.                            |
| `vo-fue-idle-1`           | Fuel attendant | Idle line                   | The starter car runs on fumes and good luck.                        |
| `vo-fue-idle-2`           | Fuel attendant | Idle line                   | Check the gauge before a long drive.                                |
| `vo-fue-idle-3`           | Fuel attendant | Idle line                   | Quarry Lake is the longest road. Fill up first.                     |
| `vo-fue-low-fuel`         | Fuel attendant | Tank low                    | Your tank is low. Fill up before you head out.                      |
| `vo-fue-tow`              | Fuel attendant | After a tow home            | Towed you in. Fill up before the next trip.                         |
| `vo-cur-greeting`         | Curator        | Greeting (first talk)       | Welcome to the museum. Every find tells the story of a lake.        |
| `vo-cur-idle-1`           | Curator        | Idle line                   | Register a find and the whole town sees it.                         |
| `vo-cur-idle-2`           | Curator        | Idle line                   | Show a piece first and your name goes on a plaque.                  |
| `vo-cur-idle-3`           | Curator        | Idle line                   | A full tier on the wall earns a bonus.                              |
| `vo-cur-idle-4`           | Curator        | Idle line                   | Open a container before you register it.                            |
| `vo-cur-first-discovery`  | Curator        | First discovery registered  | A first discovery. Your name goes on the plaque.                    |
| `vo-cur-set-completed`    | Curator        | Tier set completed          | That completes a whole tier. Splendid work.                         |
| `vo-ven-greeting`         | Street vendor  | Greeting (first talk)       | Hats, vests, boots. Look the part by the water.                     |
| `vo-ven-idle-1`           | Street vendor  | Idle line                   | Waders keep the pond out of your socks.                             |
| `vo-ven-idle-2`           | Street vendor  | Idle line                   | Everyone at the lake can see your hat.                              |
| `vo-ven-idle-3`           | Street vendor  | Idle line                   | Bright vests are back this season.                                  |
| `vo-kid-greeting`         | Kid            | Greeting (first talk)       | Hi! I pin new jobs on the board every day.                          |
| `vo-kid-idle-1`           | Kid            | Idle line                   | When I grow up I want the crane truck.                              |
| `vo-kid-idle-2`           | Kid            | Idle line                   | New jobs go up at midnight.                                         |
| `vo-kid-mission-0`        | Kid            | Mission 0 of the day        | Job of the day: make 20 casts!                                      |
| `vo-kid-mission-1`        | Kid            | Mission 1 of the day        | Cast 10 times out in the Mid or Deep zone today!                    |
| `vo-kid-mission-2`        | Kid            | Mission 2 of the day        | Fish in two different lakes today!                                  |
| `vo-kid-mission-3`        | Kid            | Mission 3 of the day        | Drive to a lake and back three times today!                         |
| `vo-kid-mission-4`        | Kid            | Mission 4 of the day        | Buy something today. Fuel does not count!                           |
| `vo-kid-mission-5`        | Kid            | Mission 5 of the day        | Register a find at the museum today!                                |
| `vo-kid-claim`            | Kid            | Mission claimed             | You did it! The coins are yours.                                    |
| `vo-ang-greeting`         | Angler         | Greeting (first talk)       | Pull up a crate. The pond is calm today.                            |
| `vo-ang-idle-1`           | Angler         | Idle line                   | Patience. The good stuff sits in the deep cells.                    |
| `vo-ang-tip-zones`        | Angler         | Tip: zones                  | Shore, Mid, Deep. A longer cable reaches farther out.               |
| `vo-ang-tip-strain`       | Angler         | Tip: strain                 | Stuck means too heavy. The strain says how much stronger to go.     |
| `vo-ang-tip-cooldown`     | Angler         | Tip: cooldown               | A cast stirs the mud. That cell stays murky for 15 minutes.         |
| `vo-ang-tip-cargo`        | Angler         | Tip: cargo                  | When the hold is full, catches slip back. Sell in Town.             |
| `vo-ang-tip-containers`   | Angler         | Tip: containers             | Open chests before you sell. Closed ones are worth nothing.         |
| `vo-ang-tip-hazards`      | Angler         | Tip: hazards                | Old shells lurk down there. A bomb kit turns them into a bounty.    |
| `vo-tut-drive-1`          | Angler         | Tutorial step 5, drive      | Over here at Village Pond! Open the map and drive down.             |
| `vo-tut-first-casts-1`    | Angler         | Tutorial step 6, firstCasts | Pick a cell on the grid and cast.                                   |
| `vo-tut-first-casts-2`    | Angler         | Tutorial step 6, firstCasts | Shore is close. Mid and Deep need a longer cable.                   |
| `vo-tut-first-casts-3`    | Angler         | Tutorial step 6, firstCasts | A cast cell stays murky for 15 minutes, so move around.             |
| `vo-tut-caught-1`         | Angler         | Tutorial step 6, caught     | A catch! It rides in your hold until you sell it.                   |
| `vo-tut-empty-1`          | Angler         | Tutorial step 6, empty      | Empty. Happens to all of us. Try another cell.                      |
| `vo-tut-strain-1`         | Angler         | Tutorial step 7, strain     | Stuck! Something down there is too heavy.                           |
| `vo-tut-strain-2`         | Angler         | Tutorial step 7, strain     | Almost, Heavy, Immovable: how far your magnet fell short.           |
| `vo-tut-strain-3`         | Angler         | Tutorial step 7, strain     | The marker keeps the spot. Come back with a stronger magnet.        |
| `vo-tut-sell-1`           | Angler         | Tutorial step 8, sell       | That haul buys your first upgrade. Sell it to the merchant in Town. |
| `vo-tut-upgrade-1`        | Mechanic       | Tutorial step 9, upgrade    | Magnet level 2 lifts heavier finds. Come see me in the workshop.    |
| `vo-tut-museum-1`         | Curator        | Tutorial step 10, museum    | Bring me your best find. Registered pieces go on the wall.          |

## 4. Generation script

Built in `tools/asset-pipeline/src/elevenlabs/` (`api.ts` client on Node `fetch`, `plan.ts`, `manifest.ts` jobs and report, `process.ts` FFmpeg, `run.ts`, `cli.ts`; tests in `test/elevenlabs.test.ts`). From the repository root:

```powershell
pnpm --filter @deeppull/asset-pipeline audio:plan                       # plan tier, credit balance, commercial use
pnpm --filter @deeppull/asset-pipeline sfx:generate -- --dry-run        # plan and credit estimate, calls nothing
pnpm --filter @deeppull/asset-pipeline sfx:generate                     # sound effects, barks, ambience
pnpm --filter @deeppull/asset-pipeline voice:generate                   # the 71 spoken lines
pnpm --filter @deeppull/asset-pipeline audio:build                      # FFmpeg into apps/web/public/assets/audio/
```

Every command takes `--only <ids>` (slot ids, file names such as `splash-2`, or voice line ids), `--force`, and `--dry-run`.

- **Plan check first**: before any paid request the generator reads `GET /v1/user/subscription` and stops (exit code 2) when the plan does not license commercial use (Free, or pay as you go on the free tier) or when the estimate of the batch exceeds the remaining credits. It prints only the tier, the balance, and the commercial flag.
- **Costs** (ElevenLabs docs, read 2026-12-06): Sound Effects 40 credits per second of requested duration (capabilities page; the API takes 0.5 to 30 s, so shorter targets are requested at 0.5 s and trimmed), text to speech 1 credit per character on `eleven_multilingual_v2` (help center). The run logs the running estimate and reads the account counter before and after.
- **Models**: `eleven_text_to_sound_v3` (v2 is deprecated), prompt influence 0.5, output `mp3_44100_128`; `eleven_multilingual_v2` with a fixed seed and settings per voice.
- **Idempotent**: `tools/asset-pipeline/audio-report.json` records every paid file with a hash of its prompt or text, settings, voice, and model; a file whose hash matches and whose raw file exists is skipped, so a crash or a quota stop resumes where it was without paying twice. 429 and 5xx are retried with backoff (and `retry-after`); 401, 403, and quota errors stop the run. The key is only ever in the request header; every printed error is redacted.
- **Raw output**: `assets-src/audio/<sfx|ambience|voice>/<file>.mp3` (untracked). The build writes `apps/web/public/assets/audio/<channel>/<file>.mp3` (untracked) and the committed list `apps/web/src/assets/available-sounds.generated.json`.
- **Review**: the developer listens to every file before it is marked available (the same rule as the visual review of models).

### 4.1 Plan check of 2026-12-06: stopped before generating

The account's plan reads `payg` (pay as you go on the free tier): 10,000 credits a month, 0 used, no overage allowed, voice limit 3. ElevenLabs' billing docs give commercial rights only on paid plans (the Free plan: non-commercial use with attribution), and pay as you go keeps the underlying tier. The whole batch is estimated at about 25,700 credits: 245 sound effect files (22,440) and 71 spoken lines (3,256 characters). So nothing was generated and no credit was spent. To go on: a paid plan with commercial rights and enough credits (Starter has 30,000 a month, Creator 121,000), then run the commands above; the generator checks again by itself.

## 5. Sound inventory

One row per sound. **Slot**: `Wired` means the slot exists in `NAMED_SOUNDS` and the game already plays it, so it sounds as soon as its files land; `Ready` means the slot exists but nothing triggers it yet; `New` means both the slot and its trigger still have to be added. **File**: no file exists for any row yet. Prompts are drafts, before the style suffix of section 2. Seconds are targets for the generation request.

### 5.1 Character barks (Sound Effects API, non-verbal)

| ID                    | Trigger                               | Draft prompt                                                                                             | Seconds | Type     | Var. | Slot | File |
| --------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------- | -------- | ---- | ---- | ---- |
| `bark-merchant`       | Player walks up to the merchant       | Older male trader clears his throat and gives a pleased "hmm!", no words                                 | 1.0     | One-shot | 3    | New  | No   |
| `bark-mechanic`       | Player walks up to the mechanic       | Woman mechanic in her thirties gives a short friendly "hey" grunt and wipes her hands on a rag, no words | 1.0     | One-shot | 3    | New  | No   |
| `bark-fuel-attendant` | Player walks up to the fuel attendant | Relaxed man gives a short whistle and a friendly "mm-hm", no words                                       | 1.0     | One-shot | 3    | New  | No   |
| `bark-curator`        | Player walks up to the curator        | Soft spoken older man, a polite delighted "oh!" and a small hum, no words                                | 1.0     | One-shot | 3    | New  | No   |
| `bark-street-vendor`  | Player walks up to the street vendor  | Cheerful woman street seller, a bright inviting hum and a short laugh, no words                          | 1.0     | One-shot | 3    | New  | No   |
| `bark-kid`            | Player walks up to the kid            | Boy of eleven, an excited little gasp and giggle, no words                                               | 1.0     | One-shot | 3    | New  | No   |
| `bark-angler`         | Player walks up to the angler         | Calm older angler, a low content "hm" and a slow exhale, no words                                        | 1.2     | One-shot | 3    | New  | No   |

### 5.2 Player and people

| ID                  | Trigger                                         | Draft prompt                                                  | Seconds | Type     | Var. | Slot  | File |
| ------------------- | ----------------------------------------------- | ------------------------------------------------------------- | ------- | -------- | ---- | ----- | ---- |
| `footstep-asphalt`  | Walk and run on roads and Town paving           | Single footstep, work boot on dry asphalt                     | 0.4     | One-shot | 4    | New   | No   |
| `footstep-gravel`   | Walk and run on gravel tracks and lake areas    | Single footstep, boot crunching on loose gravel               | 0.4     | One-shot | 4    | New   | No   |
| `footstep-grass`    | Walk and run on grass and soil                  | Single footstep, boot on soft grass and earth                 | 0.4     | One-shot | 4    | New   | No   |
| `footstep-wood`     | Walk and run on jetties, docks, the bridge deck | Single footstep, boot on hollow wooden planks over water      | 0.4     | One-shot | 4    | New   | No   |
| `footstep-interior` | Walk in the museum and shop interiors           | Single footstep, boot on polished stone floor in a quiet hall | 0.4     | One-shot | 4    | New   | No   |
| `player-effort`     | Heavy pull: strain Heavy or Immovable           | Adult grunt of effort pulling a heavy rope, no words          | 1.0     | One-shot | 3    | New   | No   |
| `player-cheer`      | Own catch of tier Rare or better                | Short delighted "yes!" exclamation, outdoors                  | 1.0     | One-shot | 3    | New   | No   |
| `player-sigh`       | Own cast comes up empty                         | Short disappointed sigh, outdoors                             | 1.0     | One-shot | 2    | New   | No   |
| `player-startled`   | Hazard alarm, a bump by a car                   | Short startled gasp, no words                                 | 0.8     | One-shot | 2    | New   | No   |
| `water-entry`       | Player goes into the water (`swim-step.ts`)     | Person stepping and dropping into a lake, splash              | 1.2     | One-shot | 3    | Ready | No   |
| `water-wade`        | Wading through shallow water                    | Legs wading through knee deep lake water, steady sloshing     | 4.0     | Loop     | 1    | Ready | No   |
| `swim-stroke`       | Each swim stroke                                | One freestyle swim stroke, hand cutting the water             | 0.8     | One-shot | 3    | Ready | No   |
| `water-climb-out`   | `climb_out` at a dock                           | Person hauling out of the water onto wooden planks, dripping  | 1.5     | One-shot | 1    | Ready | No   |
| `foliage-rustle`    | Running or driving through bushes and reeds     | Body brushing through a leafy bush, leaves rustling           | 1.0     | One-shot | 3    | Wired | No   |

### 5.3 Vehicles

| ID                     | Trigger                                                    | Draft prompt                                                                | Seconds | Type     | Var. | Slot  | File |
| ---------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------- | ------- | -------- | ---- | ----- | ---- |
| `engine-starter-car`   | Driving the starter car (class 1)                          | Small old petrol hatchback engine running at steady mid revs, interior view | 6.0     | Loop     | 1    | Wired | No   |
| `engine-pickup`        | Driving the pickup (class 2)                               | V6 pickup truck engine running steadily, mid revs                           | 6.0     | Loop     | 1    | Wired | No   |
| `engine-heavy-truck`   | Driving the heavy truck (class 3)                          | Large diesel truck engine idling to mid revs, deep rumble                   | 6.0     | Loop     | 1    | Wired | No   |
| `engine-crane-truck`   | Driving the crane truck (class 4)                          | Heavy diesel crane truck engine, low rumble with hydraulic whine underneath | 6.0     | Loop     | 1    | Wired | No   |
| `engine-start`         | Getting in and starting the vehicle                        | Car ignition: key turn, starter motor cranks, engine catches and settles    | 2.0     | One-shot | 2    | New   | No   |
| `engine-stop`          | Getting out                                                | Car engine switched off, ticks of cooling metal                             | 1.5     | One-shot | 1    | New   | No   |
| `vehicle-door-open`    | `enter_vehicle` and `exit_vehicle` clips, door node swings | Car door handle and latch, door opening                                     | 0.8     | One-shot | 2    | New   | No   |
| `vehicle-door-close`   | Door closes after boarding or exiting                      | Car door shutting with a solid thunk                                        | 0.8     | One-shot | 2    | New   | No   |
| `gear-shift`           | Automatic upshift (`powertrain.ts` power cut)              | Short mechanical gear change clunk inside a car, brief rev drop             | 0.6     | One-shot | 2    | New   | No   |
| `handbrake`            | Handbrake (no handbrake control exists yet)                | Car handbrake lever pulled up, ratchet clicks                               | 0.8     | One-shot | 1    | New   | No   |
| `horn`                 | Player horn, traffic honks (`car-brain.ts`)                | Short car horn honk, single beep                                            | 0.8     | One-shot | 1    | Wired | No   |
| `brakes`               | Hard braking                                               | Car brakes squealing briefly to a stop                                      | 1.5     | One-shot | 1    | Ready | No   |
| `tire-skid`            | Sliding at the grip limit in a hard turn                   | Tires skidding on asphalt, short screech                                    | 1.2     | One-shot | 2    | New   | No   |
| `tires-asphalt`        | Rolling road noise on asphalt, by speed                    | Tires rolling on smooth asphalt at moderate speed, steady hiss              | 4.0     | Loop     | 1    | New   | No   |
| `tires-gravel`         | Rolling on gravel tracks                                   | Tires rolling over loose gravel, steady crunch                              | 4.0     | Loop     | 1    | Ready | No   |
| `tires-mud`            | Rolling on grass and soft ground                           | Tires rolling through soft mud and wet grass, squelch                       | 4.0     | Loop     | 1    | Ready | No   |
| `vehicle-impact`       | Hitting a tree, wall, or rock (`crash.ts`)                 | Car crashing into a solid wall, crunching metal and breaking plastic        | 1.5     | One-shot | 3    | Wired | No   |
| `vehicle-hit-car`      | Ramming an ambient car (`traffic-physics.ts`)              | Two cars colliding, metal on metal crunch, glass tinkle                     | 1.5     | One-shot | 3    | New   | No   |
| `vehicle-hit-fence`    | Driving into a road fence                                  | Car smashing through a wooden post and rail fence, splintering wood         | 1.5     | One-shot | 2    | New   | No   |
| `vehicle-hit-post`     | Hitting a lamp post or sign post                           | Car hitting a metal lamp post, hollow metallic bang and wobble              | 1.2     | One-shot | 2    | New   | No   |
| `vehicle-hit-animal`   | Knocking an animal out of the hull (`animal-bodies.ts`)    | Soft heavy thump against a car bumper, no gore                              | 0.8     | One-shot | 2    | New   | No   |
| `vehicle-hit-person`   | A car bumps the player or a resident on foot               | Soft thud of a slow car bumper against a person, no gore                    | 0.8     | One-shot | 2    | New   | No   |
| `vehicle-scrape`       | Sliding along a wall, fence, or railing                    | Car body scraping along a concrete wall, grinding metal                     | 2.0     | Loop     | 1    | New   | No   |
| `vehicle-water-splash` | Driving into water (`water-drag.ts`)                       | Car driving into a shallow river, big splash and wash                       | 1.5     | One-shot | 2    | New   | No   |
| `traffic-pass`         | An ambient car passes close                                | A single car passing by at 50 km/h, doppler whoosh                          | 2.5     | One-shot | 3    | New   | No   |
| `refuel`               | Refuel at the fuel station                                 | Fuel pump nozzle clicks in, petrol flowing into a tank, pump stops          | 3.0     | One-shot | 1    | Ready | No   |
| `low-fuel-chime`       | Tank low                                                   | Car dashboard low fuel warning chime, two soft tones                        | 1.0     | One-shot | 1    | Ready | No   |
| `tow-truck`            | Tow home when out of fuel                                  | Tow truck winch and engine pulling a car, chains rattling                   | 6.0     | Loop     | 1    | Wired | No   |

### 5.4 Fishing

| ID                  | Trigger                                                   | Draft prompt                                                          | Seconds | Type     | Var. | Slot  | File |
| ------------------- | --------------------------------------------------------- | --------------------------------------------------------------------- | ------- | -------- | ---- | ----- | ---- |
| `throw-charge`      | Holding the throw to wind up the power arc                | Rope magnet swung in slow circles overhead, rope whirring             | 2.0     | Loop     | 1    | New   | No   |
| `rope-swing`        | Class 1 cast, preparing                                   | Rope magnet thrown hard, rope whooshing through the air               | 1.0     | One-shot | 3    | Wired | No   |
| `splash`            | Magnet hits the water (every class), other anglers' casts | Heavy magnet plunging into a calm lake, deep plop and splash          | 1.2     | One-shot | 4    | Wired | No   |
| `bubbles`           | Magnet sinking                                            | Bubbles rising from a sinking object in a lake, gentle gurgle         | 4.0     | Loop     | 1    | Wired | No   |
| `reel-hand`         | Class 1 pull, hand over hand                              | Wet rope pulled hand over hand through gloves, dripping               | 4.0     | Loop     | 1    | Wired | No   |
| `winch-motor`       | Class 2 and 3 payout and pull                             | Small electric winch motor winding steel cable                        | 4.0     | Loop     | 1    | Wired | No   |
| `hydraulic-pump`    | Class 3 and 4 preparing                                   | Hydraulic pump whining steadily, valves hissing                       | 4.0     | Loop     | 1    | Wired | No   |
| `cable-strain`      | Class 2 to 4, cable tightens                              | Steel cable tightening under load, creaking and twanging              | 1.5     | One-shot | 3    | Wired | No   |
| `crane-creak`       | Class 4 crane arm moves                                   | Large crane boom creaking as it swings, metal groan                   | 2.0     | One-shot | 3    | Wired | No   |
| `electromagnet-hum` | Class 4 magnet energized                                  | Industrial electromagnet humming with power, deep electrical buzz     | 4.0     | Loop     | 1    | Wired | No   |
| `metal-clang`       | Class 4 catch comes up                                    | Heavy steel object slamming onto an electromagnet, deep clang         | 1.2     | One-shot | 3    | Wired | No   |
| `magnet-latch`      | Magnet grabs something underwater (start of the pull)     | Muffled underwater clank of a magnet snapping onto metal              | 0.8     | One-shot | 3    | New   | No   |
| `magnet-switch`     | Q changes the magnet                                      | Magnet unclipped and a carabiner snapped onto a rope                  | 0.8     | One-shot | 1    | New   | No   |
| `item-surface`      | Caught: the item breaks the surface                       | Heavy wet object pulled out of a lake, water pouring off              | 1.5     | One-shot | 3    | Wired | No   |
| `item-drip`         | The item hangs on the magnet before it goes to the hold   | Water dripping from a rusty metal object onto the lake surface        | 2.0     | One-shot | 2    | New   | No   |
| `cargo-drop`        | The catch goes into the hold                              | Wet metal object dropped into a pickup truck bed, thunk               | 0.8     | One-shot | 3    | New   | No   |
| `magnet-empty`      | Empty result                                              | Bare magnet lifted out of water, light drip, a dull empty clink       | 1.2     | One-shot | 3    | Wired | No   |
| `cargo-full`        | Cargo full: the catch slips back                          | Truck dashboard buzzer, two short low buzzes                          | 1.0     | One-shot | 1    | Wired | No   |
| `strain-almost`     | Stuck, strain Almost                                      | Rope straining under load, light creak, it almost gives               | 1.5     | One-shot | 1    | Wired | No   |
| `strain-heavy`      | Stuck, strain Heavy                                       | Rope and gear straining hard, loud creaking                           | 1.8     | One-shot | 1    | Wired | No   |
| `strain-immovable`  | Stuck, strain Immovable                                   | Cable at breaking strain, deep groaning, something that will not move | 2.0     | One-shot | 1    | Wired | No   |
| `cable-snap`        | After a strain: the line snaps back                       | Taut rope released and snapping back, whip crack                      | 0.8     | One-shot | 1    | Wired | No   |

### 5.5 Containers, detector, hazards

| ID                  | Trigger                                 | Draft prompt                                                          | Seconds | Type     | Var. | Slot  | File |
| ------------------- | --------------------------------------- | --------------------------------------------------------------------- | ------- | -------- | ---- | ----- | ---- |
| `container-rattle`  | Opening a container, the lock is broken | Rusty metal box rattled and pried open with a crowbar                 | 1.5     | One-shot | 3    | Wired | No   |
| `hinge-creak`       | Chest lid opens                         | Old rusty chest hinge creaking open                                   | 1.2     | One-shot | 1    | Wired | No   |
| `safe-door`         | Safe door opens                         | Heavy steel safe door unlocking and swinging open                     | 1.8     | One-shot | 1    | Wired | No   |
| `jingle-junk`       | Content of tier Junk                    | Tiny plain two note pluck on a muted guitar                           | 1.0     | One-shot | 1    | Wired | No   |
| `jingle-common`     | Content of tier Common                  | Short warm three note acoustic guitar figure, same root note          | 1.2     | One-shot | 1    | Wired | No   |
| `jingle-uncommon`   | Content of tier Uncommon                | Short bright marimba rising figure on the same root note              | 1.5     | One-shot | 1    | Wired | No   |
| `jingle-rare`       | Content of tier Rare                    | Short glockenspiel and strings rising flourish on the same root note  | 2.0     | One-shot | 1    | Wired | No   |
| `jingle-epic`       | Content of tier Epic                    | Short brass and strings rising fanfare on the same root note          | 2.5     | One-shot | 1    | Wired | No   |
| `jingle-legendary`  | Content of tier Legendary               | Grand short orchestral fanfare with choir swell on the same root note | 3.0     | One-shot | 1    | Wired | No   |
| `map-unfold`        | Treasure map opened or used             | Old paper map unfolded, crinkling parchment                           | 1.2     | One-shot | 1    | Wired | No   |
| `detector-sweep`    | Detector scan in progress               | Metal detector sweeping, soft electronic warble                       | 4.0     | Loop     | 1    | Wired | No   |
| `detector-metal`    | Own scan signal: metal                  | Metal detector beep, mid tone                                         | 0.6     | One-shot | 1    | Wired | No   |
| `detector-valuable` | Own scan signal: valuable               | Metal detector rising high double beep                                | 0.8     | One-shot | 1    | Wired | No   |
| `detector-empty`    | Own scan signal: nothing                | Metal detector single soft low tick                                   | 0.4     | One-shot | 1    | Wired | No   |
| `detector-ready`    | Detector charge ready                   | Small electronic device charged, short rising chirp                   | 0.6     | One-shot | 1    | Ready | No   |
| `hazard-alarm`      | Hazard result (old shell on the magnet) | Short urgent warning klaxon, two blasts                               | 1.5     | One-shot | 1    | Wired | No   |
| `hazard-explosion`  | Hazard not defused                      | Small underwater explosion, muffled boom and water spout              | 2.0     | One-shot | 1    | Wired | No   |
| `hazard-defuse`     | Hazard defused with a bomb kit          | Small mechanical click of a fuse removed, then a relieved exhale      | 1.5     | One-shot | 1    | Wired | No   |

### 5.6 Town and museum

| ID               | Trigger                                        | Draft prompt                                                         | Seconds | Type     | Var. | Slot  | File |
| ---------------- | ---------------------------------------------- | -------------------------------------------------------------------- | ------- | -------- | ---- | ----- | ---- |
| `building-door`  | Entering or leaving the shop, workshop, museum | Wooden shop door opening and closing on a spring                     | 1.2     | One-shot | 2    | New   | No   |
| `door-bell`      | Entering a shop or the workshop                | Small brass shop door bell tinkling                                  | 1.0     | One-shot | 1    | Wired | No   |
| `scale`          | Sell pending: the haul is weighed              | Metal items set on an old weighing scale, needle settles             | 1.5     | One-shot | 1    | Wired | No   |
| `sell`           | Sale done                                      | Coins counted onto a wooden counter, cash drawer closes              | 1.5     | One-shot | 1    | Wired | No   |
| `buy`            | Purchase done                                  | Coins handed over and a paper receipt torn off                       | 1.2     | One-shot | 1    | Wired | No   |
| `level-up`       | Magnet, cable, or detector level up            | Short satisfying mechanical upgrade sound, ratchet and a bright ping | 1.5     | One-shot | 1    | Ready | No   |
| `cosmetic-equip` | Wearable or paint equipped                     | Fabric rustle and a zipper pulled up                                 | 1.0     | One-shot | 1    | Wired | No   |
| `board-pin`      | Notice board, a mission pinned or read         | Paper pinned to a cork board with a thumbtack                        | 0.8     | One-shot | 1    | Ready | No   |
| `stamp`          | Museum exhibit registered                      | Rubber stamp pressed firmly onto paper                               | 0.6     | One-shot | 1    | Wired | No   |
| `case-glass`     | Find placed in the display case                | Glass display case door closed gently, soft glass ring               | 1.0     | One-shot | 1    | Wired | No   |
| `plaque-fanfare` | First discovery of an item in the season       | Short proud brass fanfare, three notes                               | 2.0     | One-shot | 1    | Ready | No   |
| `set-complete`   | A whole tier set completed                     | Warm chime cascade with a soft gong at the end                       | 2.5     | One-shot | 1    | Ready | No   |

### 5.7 Interface

| ID                 | Trigger                             | Draft prompt                                     | Seconds | Type     | Var. | Slot  | File |
| ------------------ | ----------------------------------- | ------------------------------------------------ | ------- | -------- | ---- | ----- | ---- |
| `ui-click`         | Button press                        | Soft short wooden UI click                       | 0.2     | One-shot | 3    | Wired | No   |
| `ui-hover`         | Pointer over a button               | Very soft short tick                             | 0.15    | One-shot | 1    | Wired | No   |
| `ui-denied`        | A refused throw or a blocked action | Short low muted double knock, "not allowed"      | 0.4     | One-shot | 1    | New   | No   |
| `toast`            | HUD hint or toast appears           | Gentle single soft pop                           | 0.3     | One-shot | 1    | New   | No   |
| `waypoint-set`     | Map waypoint placed                 | Map pin pushed in, soft click with a small chime | 0.5     | One-shot | 1    | New   | No   |
| `tx-success`       | A chain action done (no own sound)  | Short bright positive two note chime             | 0.6     | One-shot | 1    | Wired | No   |
| `tx-failed`        | A chain action failed               | Short soft descending two note tone              | 0.6     | One-shot | 1    | Wired | No   |
| `panel-open`       | A panel opens                       | Paper card sliding out, soft whoosh              | 0.4     | One-shot | 1    | Wired | No   |
| `panel-close`      | A panel closes                      | Paper card sliding back in, soft whoosh          | 0.4     | One-shot | 1    | Wired | No   |
| `badge-unlocked`   | Badge unlocked                      | Small celebratory sparkle chime                  | 1.2     | One-shot | 1    | Wired | No   |
| `mission-complete` | Mission claimed                     | Cheerful short three note jingle on a ukulele    | 1.5     | One-shot | 1    | Wired | No   |

### 5.8 Animals (every species of `entities/animals/species.ts`)

| ID                      | Trigger                                       | Draft prompt                                                | Seconds | Type     | Var. | Slot  | File |
| ----------------------- | --------------------------------------------- | ----------------------------------------------------------- | ------- | -------- | ---- | ----- | ---- |
| `animal-duck`           | Duck flees or is bumped                       | A mallard duck quacking a few times, outdoors by a pond     | 1.5     | One-shot | 3    | Wired | No   |
| `animal-chicken`        | Chicken bumped, idle clucking near the player | Hen clucking calmly in a farmyard                           | 1.5     | One-shot | 3    | Wired | No   |
| `animal-chicken-squawk` | Chicken hit or flees                          | Startled hen squawking and flapping                         | 1.2     | One-shot | 2    | New   | No   |
| `animal-buffalo`        | Water buffalo flees or is bumped              | Water buffalo low grunt and snort                           | 1.5     | One-shot | 1    | Wired | No   |
| `animal-dog`            | Dog idle bark near the player                 | Medium sized dog barking twice, outdoors                    | 1.2     | One-shot | 3    | New   | No   |
| `animal-dog-yelp`       | Dog hit or bumped (it is silent today)        | A dog's short startled yelp, no injury sounds               | 0.8     | One-shot | 2    | New   | No   |
| `animal-cat`            | Cat idle near the player                      | House cat meowing once                                      | 1.0     | One-shot | 3    | New   | No   |
| `animal-cat-hiss`       | Cat bumped or startled                        | Cat hissing and a short angry yowl                          | 1.0     | One-shot | 1    | New   | No   |
| `animal-deer`           | Deer startles                                 | Deer alarm bark in a forest                                 | 1.0     | One-shot | 2    | New   | No   |
| `animal-mouse-deer`     | Mouse deer startles                           | Tiny forest animal squeak and a quick scurry through leaves | 0.8     | One-shot | 2    | New   | No   |
| `animal-eagle`          | Eagle overhead or bumped                      | An eagle's high piercing call echoing over a valley         | 1.5     | One-shot | 2    | New   | No   |
| `animal-macaque`        | Macaque flees (uses `bird-calls` today)       | Macaque monkey chattering and a short screech               | 1.5     | One-shot | 2    | New   | No   |
| `animal-kingfisher`     | Kingfisher near Bridge Creek                  | A kingfisher's sharp high whistle call over a stream        | 1.0     | One-shot | 2    | New   | No   |
| `bird-calls`            | Songbirds in trees                            | A few songbirds chirping in a tree                          | 2.0     | One-shot | 3    | Wired | No   |
| `wing-flaps`            | A bird takes off                              | Bird taking off, quick wing flaps                           | 1.0     | One-shot | 1    | Wired | No   |
| `twig-snap`             | A deer or mouse deer bolts                    | Twig snapping under a hoof, rustle of leaves                | 0.6     | One-shot | 1    | Wired | No   |

### 5.9 Ambience and weather

| ID                      | Trigger                                   | Draft prompt                                                           | Seconds | Type     | Var. | Slot  | File |
| ----------------------- | ----------------------------------------- | ---------------------------------------------------------------------- | ------- | -------- | ---- | ----- | ---- |
| `ambience-town`         | In Town                                   | Small town square, light street bustle, distant voices, a bicycle bell | 20      | Loop     | 1    | Wired | No   |
| `ambience-village-pond` | At Village Pond                           | Countryside pond, chickens far off, gentle breeze, water lapping       | 20      | Loop     | 1    | Wired | No   |
| `ambience-forest-lake`  | At Forest Lake                            | Forest lake, birdsong, insects buzzing, leaves in the wind             | 20      | Loop     | 1    | Wired | No   |
| `ambience-city-river`   | At City River                             | Wide river flowing past a quay, distant city hum                       | 20      | Loop     | 1    | Wired | No   |
| `ambience-quarry-lake`  | At Quarry Lake                            | Cold wind in a stone quarry, faint echoes, loose gravel trickling      | 20      | Loop     | 1    | Wired | No   |
| `ambience-interior`     | Shop and workshop interiors               | Small workshop room, faint tools clinking, ticking clock               | 20      | Loop     | 1    | Wired | No   |
| `ambience-museum`       | Museum                                    | Quiet museum hall, soft room tone, distant footsteps                   | 20      | Loop     | 1    | Wired | No   |
| `ambience-night`        | Night, everywhere outdoors                | Warm summer night, crickets and frogs                                  | 20      | Loop     | 1    | Wired | No   |
| `ambience-rain`         | Rain, scaled by drizzle, rain, heavy rain | Steady rain falling on grass and leaves                                | 20      | Loop     | 1    | Wired | No   |
| `rain-cabin`            | Rain while seated in a vehicle            | Rain drumming on a car roof and windshield from inside                 | 15      | Loop     | 1    | New   | No   |
| `thunder`               | Heavy rain, now and then                  | Distant rolling thunder                                                | 5.0     | One-shot | 3    | New   | No   |
| `wind-gust`             | Open hills and Quarry Lake, now and then  | Single gust of wind through grass and trees                            | 4.0     | One-shot | 3    | New   | No   |
| `waterfall`             | Positional at the Forest Lake waterfall   | Small waterfall pouring into a pool, steady close roar                 | 15      | Loop     | 1    | Wired | No   |
| `quarry-crusher`        | Positional at the Quarry Lake crusher     | Old idle rock crusher machine humming and clanking slowly              | 10      | Loop     | 1    | New   | No   |

### 5.10 Counts

| Group                                 | Rows    | Wired  | Ready  | New    |
| ------------------------------------- | ------- | ------ | ------ | ------ |
| Character barks                       | 7       | 0      | 0      | 7      |
| Player and people                     | 14      | 1      | 4      | 9      |
| Vehicles                              | 28      | 7      | 5      | 16     |
| Fishing                               | 22      | 17     | 0      | 5      |
| Containers, detector, hazards         | 18      | 17     | 1      | 0      |
| Town and museum                       | 12      | 7      | 4      | 1      |
| Interface                             | 11      | 8      | 0      | 3      |
| Animals                               | 16      | 6      | 0      | 10     |
| Ambience and weather                  | 14      | 10     | 0      | 4      |
| **Total (generated with ElevenLabs)** | **142** | **73** | **14** | **55** |

Plus 71 spoken lines (section 3.2) and the seven music slots below.

## 6. Music (not ElevenLabs)

`music-town`, `music-village-pond`, `music-forest-lake`, `music-city-river`, `music-quarry-lake`, `music-interior`, `music-museum`: loops from CC0 sources only (PRD 16.3 gives the mood per area). Download into `assets-src/audio/music/`, store the license proof in `assets-src/licenses/`, and list each file in `CREDITS.md`.
