# Mahwous Perfume AI — v17 Changelog

## 🔴 Image Pipeline v17 (TOP PRIORITY — COMPLETE)

### Problem Solved
The old v14 pipeline used hardcoded coordinates (`BOTTLE_CONFIG`) to paste the product image on top of the character, resulting in "floating" bottles that didn't account for hand position, grip angle, or character pose.

### New 3-Stage Pipeline

| Stage | Tool | Purpose |
|-------|------|---------|
| **Stage 1** | `fal-ai/flux-lora` | Generate MAHWOUS_MAN holding a **grey placeholder cylinder** (not a labeled bottle) |
| **Stage 2** | `sharp` (Node.js) | **Stitch** character image (left) + real product image (right) into a single wide canvas |
| **Stage 3** | `fal-ai/flux-kontext-pro` (**NO LoRA**) | Replace the placeholder with the **exact real bottle** from the right panel |

### Key Design Decisions
- **Stage 1 prompt** explicitly describes a "simple grey cylindrical object" so Kontext Pro has a clear target to replace
- **Stage 2** uploads the stitched image to fal.ai storage (not base64) to avoid URL length limits
- **Stage 3** uses Kontext Pro **without LoRA weights** — the model works best for context-aware transfer without them
- **Robust fallbacks**: Stage 3 failure → return Stage 1 image; Stage 2 failure → return Stage 1 image

### Files
- **NEW**: `lib/mahwousImageEngineV17.ts` — Complete v17 pipeline engine
- **NEW**: `app/api/generate/route.ts` — Updated API route using v17
- **PRESERVED**: `app/api/generate/route.v14.ts` — Old v14 route (renamed)
- **PRESERVED**: `app/api/composite/route.v14.ts` — Old composite route backup
- **MODIFIED**: `lib/promptEngine.ts` — Added `buildFluxPromptV17()` function
- **MODIFIED**: `app/api/composite/route.ts` — Added deprecation notice

---

## 🟡 Video Engine v7 (ENHANCED)

### New Scenarios Added
- **12 new vertical scenarios** (27-38): GRWM, POV Street, Spray Test, Tier List, Dupe Check, Mood Setting, Glow Up, etc.
- **10 new horizontal scenarios** (16-25): Science Behind Scent, Top 5 Ranking, Full Day Test, Podcast Format, Virtual Tour, etc.
- **Total: 63 scenarios** (was 41) — 38 vertical + 25 horizontal

### Enhanced Prompt Engineering
- Every new scenario includes **specific camera movement** descriptions (dolly, crane, arc shot, orbital, etc.)
- Every new scenario includes **camera angles** (low angle, eye-level, overhead bird's-eye, dutch angle)
- Every new scenario includes **speed/timing** instructions (0.25x slow-motion, speed ramps, 24fps)
- Color grading instructions added to composition blocks

### Dynamic Text Generation
- **`dynamicNoteDesc()`** — Detects fragrance family from notes (oud/woody, floral, citrus/aquatic, amber/oriental, leather) and generates matching Arabic descriptions
- **`dynamicSeasonDesc()`** — Recommends seasons based on note analysis
- Both vertical and horizontal prompts now include `PERFUME CONTEXT` block with note-aware descriptions
- Voiceover text is enriched with `riyadhDesc()` calls that are context-aware

### Files
- **MODIFIED**: `lib/mahwousVideoEngine.ts` — v7 with 63 scenarios + dynamic text
- **PRESERVED**: `lib/mahwousVideoEngine.v6.ts` — Previous v6 backup
- **PRESERVED**: `lib/mahwousVideoEngine.ts.bak` — Original backup

---

## 🟢 Compliance Notes
- ✅ No files deleted — all old code preserved with `.v14.ts` or `.v6.ts` suffixes
- ✅ JSDoc comments on all new functions
- ✅ No hardcoded API keys — all use `process.env`
- ✅ Follows existing project structure (`lib/` for logic, `app/api/` for endpoints)
- ✅ TypeScript types maintained and compatible
