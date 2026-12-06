# ElevenLabs (Sound Effects and text to speech)

Status: no ElevenLabs output is in the game yet. Nothing may be generated for the game until the account is on a plan with commercial rights.

## What the official pages say (read 2026-12-06)

- Billing (elevenlabs.io/docs/overview/administration/billing): "When generating content on our paid plans, you get commercial rights to use that content." On the free plan, content may be used non-commercially with attribution. The full license is in the ElevenLabs Terms of Service.
- Pricing (elevenlabs.io/pricing): the Starter plan and every plan above it list a "Commercial License"; the Free plan does not.
- Pay as you go (elevenlabs.io/docs/overview/administration/pay-as-you-go): a prepaid top-up feature available on every self-serve plan, including Free. Turning it on shows "Pay As You Go" instead of "Free", but the plan tier and its limits stay the same unless the account is upgraded.
- API pricing (elevenlabs.io/pricing/api): Sound Effects are described as royalty free.

## The account (plan check of the generator, 2026-12-06)

`GET /v1/user/subscription` reported the tier `payg` (pay as you go on the free tier), 10,000 credits a month, no overage, a voice limit of 3, and no voice cloning. The generator treats this as not commercial and stopped before any paid request.

## Rules for this repository

- Generate only on a paid plan with commercial rights (Starter or above). The generator checks the plan before every run (`tools/asset-pipeline/src/elevenlabs/plan.ts`).
- Voices: ElevenLabs premade voices only, never a cloned voice (the generator refuses any other category). A Voice Library voice needs its own terms checked and recorded here before use.
- Eleven Music is not used (CLAUDE.md section 3.4).
- When files are generated, record in `CREDITS.md`: source ElevenLabs, product (Sound Effects or text to speech), plan, and generation dates; the per file record (prompt or text, voice, date) is `tools/asset-pipeline/audio-report.json`. Save a snapshot of the plan's terms page here at that time.
