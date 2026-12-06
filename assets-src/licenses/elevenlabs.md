# ElevenLabs (Sound Effects and text to speech)

Status: generated on 2026-12-06 on the Creator plan, which carries commercial rights, in two runs: 431 sound effect files (242 slots) and 71 spoken lines ship in the game (ADR 0013).

## What the official pages say (read 2026-12-06)

- Billing (elevenlabs.io/docs/overview/administration/billing): "When generating content on our paid plans, you get commercial rights to use that content." On the free plan, content may be used non-commercially with attribution. The full license is in the ElevenLabs Terms of Service.
- Pricing (elevenlabs.io/pricing): the Starter plan and every plan above it list a "Commercial License"; the Free plan does not.
- Pay as you go (elevenlabs.io/docs/overview/administration/pay-as-you-go): a prepaid top-up feature available on every self-serve plan, including Free. Turning it on shows "Pay As You Go" instead of "Free", but the plan tier and its limits stay the same unless the account is upgraded.
- API pricing (elevenlabs.io/pricing/api): Sound Effects are described as royalty free.

## The account (plan checks of the generator, 2026-12-06)

**Second check, before the generation.** `GET /v1/user/subscription` reported tier `creator`, status `active`, a monthly allowance of 131,000 credits (44,644 used), and usage-based billing off (`max_credit_limit_extension` 0). Creator is above Starter, so it carries the "Commercial License" of the pricing page. The response is recorded without secrets, email, or ids in `tools/asset-pipeline/test/fixtures/subscription-creator.json`. The quotes of the section above, read the same day, are the snapshot of the terms at generation time. The generation used about 7,260 credits:

- Sound Effects (`eleven_text_to_sound_v3`): 245 files for the 142 slots of `tools/asset-pipeline/src/elevenlabs/sfx-inventory.ts` (barks, effects, ambience loops).
- Text to speech (`eleven_multilingual_v2`): the 71 lines of `VOICE_LINES`, one premade voice per character: Merchant Callum, Mechanic Matilda, Fuel attendant Will, Curator George, Street vendor Laura, Kid Jessica, Angler Bill. The generator checked that all seven are in the premade category before it spoke.

**Third check, the audio v2 run (same day, about 03:35 UTC).** Tier `creator`, status `active`, 52,293 of 131,000 credits used (78,707 left), usage-based billing off. The run generated 229 sound effect files with `eleven_text_to_sound_v3`: 186 for the 100 new slots (engine sets, tire rolls, traffic, impacts, player, fishing, nature, Town life) and 43 that replace files of 28 slots of the first run. The account counter moved from 52,293 to 61,020 (8,727 credits). No voice was generated in this run.

**First check, earlier the same day.** The plan read the tier `payg` (pay as you go on the free tier), 10,000 credits a month, no overage, a voice limit of 3, and no voice cloning. The generator treats this as not commercial and stopped before any paid request.

## Rules for this repository

- Generate only on a paid plan with commercial rights (Starter or above). The generator checks the plan before every run (`tools/asset-pipeline/src/elevenlabs/plan.ts`).
- Voices: ElevenLabs premade voices only, never a cloned voice (the generator refuses any other category). A Voice Library voice needs its own terms checked and recorded here before use.
- Eleven Music is not used (CLAUDE.md section 3.4).
- When files are generated, record in `CREDITS.md`: source ElevenLabs, product (Sound Effects or text to speech), plan, and generation dates; the per file record (prompt or text, voice, date) is `tools/asset-pipeline/audio-report.json`. Save a snapshot of the plan's terms page here at that time.
