// ============================================================
// app/api/generate/route.ts
// Mahwous Perfume AI — Image Generation Pipeline v17
//
// STRATEGY (v17): Three-Stage Pipeline — IMAGE STITCHING + KONTEXT PRO
//
// Stage 1: FLUX LoRA (text-to-image)
//   → Generates MAHWOUS_MAN character holding a grey placeholder cylinder
//   → LoRA weights guarantee consistent face/body
//   → Natural holding pose with clear finger grip
//
// Stage 2: IMAGE STITCHING (sharp)
//   → Creates a side-by-side canvas: character (left) + real product (right)
//   → Uploaded to fal.ai storage for Kontext Pro access
//
// Stage 3: FLUX Kontext Pro (product replacement — NO LoRA)
//   → Understands the stitched image context
//   → Replaces placeholder with exact real product bottle
//   → Produces final image with realistic hands + matching lighting
//
// FALLBACK: If Stage 2/3 fails, Stage 1 image is returned
//
// PREVIOUS VERSION: See route.v14.ts for the old Smart Compositing approach
// ============================================================

import { NextRequest, NextResponse } from 'next/server';
import { generateAllFormatsV17 } from '@/lib/mahwousImageEngineV17';
import type { GenerationRequest } from '@/lib/types';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

// ─── Main Handler ────────────────────────────────────────────────────────────
export async function POST(request: NextRequest) {
  try {
    const body: GenerationRequest = await request.json();

    // ── Validate required fields ──────────────────────────────────────────
    if (!body.perfumeData?.name?.trim() || !body.perfumeData?.brand?.trim()) {
      return NextResponse.json(
        { error: 'perfumeData.name and perfumeData.brand are required.' },
        { status: 400 }
      );
    }

    if (!process.env.FAL_KEY) {
      return NextResponse.json(
        { error: 'FAL_KEY is not configured. Please add it to environment variables.' },
        { status: 500 }
      );
    }

    // ── Resolve effective bottle description and product image URL ─────────
    const effectiveBottleDescription =
      body.bottleDescription ||
      body.bottleAnalysis?.description ||
      body.bottleAnalysis?.loraPromptAddition ||
      undefined;

    const effectiveProductImageUrl =
      body.productImageUrl ||
      body.perfumeData?.imageUrl ||
      undefined;

    console.log(`[generate-v17] Pipeline v17 (Image Stitching + Kontext Pro)`);
    console.log(`[generate-v17] Perfume: "${body.perfumeData.name}" by ${body.perfumeData.brand}`);
    console.log(`[generate-v17] Product image: ${effectiveProductImageUrl ? effectiveProductImageUrl.substring(0, 80) : 'NONE — Stage 1 only'}`);
    console.log(`[generate-v17] Mode: ${effectiveProductImageUrl ? 'FULL (Stitch + Kontext Pro)' : 'STAGE 1 ONLY'}`);

    // ── Run the v17 pipeline ─────────────────────────────────────────────
    const results = await generateAllFormatsV17(body.perfumeData, {
      vibe: body.vibe,
      attire: body.attire,
      bottleDescription: effectiveBottleDescription,
      productImageUrl: effectiveProductImageUrl,
    });

    // ── Filter completed images ──────────────────────────────────────────
    const completedImages = results.filter(
      (r) => r.status === 'COMPLETED' && r.url
    );

    if (completedImages.length === 0) {
      return NextResponse.json(
        { error: 'فشل توليد الصور. يرجى التحقق من FAL_KEY والمحاولة مرة أخرى.' },
        { status: 500 }
      );
    }

    console.log(`[generate-v17] Completed: ${completedImages.length}/3 images`);
    completedImages.forEach((img) => {
      console.log(`  ${img.format}: ${img.pipeline}`);
    });

    // ── Return the results ───────────────────────────────────────────────
    return NextResponse.json(
      {
        status: 'completed',
        images: completedImages.map((img) => ({
          format: img.format,
          label: img.label,
          dimensions: img.dimensions,
          url: img.url,
          aspectRatio: img.aspectRatio,
        })),
        pipeline: 'v17_stitching_kontext_pro',
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    console.error('[/api/generate] Error:', error);
    const message =
      error instanceof Error ? error.message : 'Image generation failed.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
