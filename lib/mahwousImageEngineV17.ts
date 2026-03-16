// ============================================================
// lib/mahwousImageEngineV17.ts — Mahwous Image Engine v17
//
// NEW PIPELINE: Image Stitching + Kontext Pro (No LoRA in Stage 3)
//
// Stage 1: Character Generation (fal-ai/flux-lora)
//   → Generates MAHWOUS_MAN holding a placeholder grey cylindrical object
//   → LoRA weights ensure consistent face/body
//   → Natural holding pose with visible fingers wrapped around object
//
// Stage 2: Image Stitching (sharp)
//   → Creates a wide canvas: character image (left) + real product image (right)
//   → The stitched image is converted to base64 data URL
//   → This gives Kontext Pro visual context of both images
//
// Stage 3: Product Replacement (fal-ai/flux-kontext-pro)
//   → Uses the stitched image as input (NO LoRA — pure Kontext Pro)
//   → Prompt instructs: "replace placeholder with the exact bottle on the right"
//   → Produces final image with realistic hands gripping the real product
//   → Lighting on bottle matches the scene automatically
//
// FALLBACK: If Stage 2/3 fails → returns Stage 1 image
// ============================================================

import sharp from 'sharp';
import { buildFluxPromptV17, buildNegativePrompt } from './promptEngine';
import type { PerfumeData } from './types';

// ─── Constants ───────────────────────────────────────────────────────────────

/** MAHWOUS_MAN LoRA weights URL hosted on fal.ai storage */
const MAHWOUS_LORA_URL =
  'https://v3b.fal.media/files/b/0a90eba7/OiQI7NS6N3neTl50fJHcC_pytorch_lora_weights.safetensors';

/** LoRA trigger word — must appear at the start of every Stage 1 prompt */
const MAHWOUS_TRIGGER = 'MAHWOUS_MAN';

/** fal.ai queue API base URL */
const FAL_QUEUE_BASE = 'https://queue.fal.run';

/** Stage 1 model: FLUX with LoRA support for character generation */
const FAL_MODEL_FLUX_LORA = 'fal-ai/flux-lora';

/** Stage 3 model: Kontext Pro (NO LoRA) for context-aware product replacement */
const FAL_MODEL_KONTEXT_PRO = 'fal-ai/flux-kontext-pro';

/** Helper to get the FAL API key from environment */
const FAL_KEY = () => process.env.FAL_KEY ?? '';

// ─── Aspect ratio configurations for each social media format ────────────────

export interface AspectConfig {
  format: 'story' | 'post' | 'landscape';
  label: string;
  dimensions: { width: number; height: number };
  imageSize: { width: number; height: number };
  aspectRatio: string;
  aspectHint: string;
}

export const ASPECT_CONFIGS: AspectConfig[] = [
  {
    format: 'story',
    label: 'Instagram Story (9:16)',
    dimensions: { width: 864, height: 1536 },
    imageSize: { width: 864, height: 1536 },
    aspectRatio: '9:16',
    aspectHint: 'VERTICAL PORTRAIT (9:16 tall format, taller than wide)',
  },
  {
    format: 'post',
    label: 'Post Square (1:1)',
    dimensions: { width: 1072, height: 1072 },
    imageSize: { width: 1072, height: 1072 },
    aspectRatio: '1:1',
    aspectHint: 'SQUARE (1:1 equal width and height)',
  },
  {
    format: 'landscape',
    label: 'Twitter / LinkedIn (16:9)',
    dimensions: { width: 1280, height: 720 },
    imageSize: { width: 1280, height: 720 },
    aspectRatio: '16:9',
    aspectHint: 'HORIZONTAL LANDSCAPE (16:9 wide format, wider than tall)',
  },
];

// ─── Result type for each generated format ───────────────────────────────────

export interface FormatResult {
  format: string;
  label: string;
  dimensions: { width: number; height: number };
  aspectRatio: string;
  url: string | null;
  status: 'COMPLETED' | 'FAILED';
  pipeline: string;
}

// ═══════════════════════════════════════════════════════════════════════════════
// fal.ai Queue Helpers
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Submit a job to the fal.ai queue and return the request ID.
 * @param model - The fal.ai model endpoint (e.g., 'fal-ai/flux-lora')
 * @param input - The input payload for the model
 * @returns The request ID for polling
 */
async function falSubmit(model: string, input: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${FAL_QUEUE_BASE}/${model}`, {
    method: 'POST',
    headers: {
      Authorization: `Key ${FAL_KEY()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ input }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`fal.ai submit error ${res.status}: ${errText}`);
  }
  const data = await res.json();
  const requestId = data?.request_id as string | undefined;
  if (!requestId) throw new Error('fal.ai did not return a request_id');
  return requestId;
}

/**
 * Poll a fal.ai queue job until completion or timeout.
 * @param model - The fal.ai model endpoint
 * @param requestId - The request ID from falSubmit
 * @param timeoutMs - Maximum time to wait (default: 240s)
 * @returns The completed result payload
 */
async function falPoll(
  model: string,
  requestId: string,
  timeoutMs = 240000
): Promise<Record<string, unknown>> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(`${FAL_QUEUE_BASE}/${model}/requests/${requestId}/status`, {
      headers: { Authorization: `Key ${FAL_KEY()}` },
    });
    if (!res.ok) continue;
    const status = await res.json();
    if (status?.status === 'COMPLETED') {
      const resultRes = await fetch(`${FAL_QUEUE_BASE}/${model}/requests/${requestId}`, {
        headers: { Authorization: `Key ${FAL_KEY()}` },
      });
      if (!resultRes.ok) throw new Error(`fal.ai result fetch error ${resultRes.status}`);
      return await resultRes.json();
    }
    if (status?.status === 'FAILED') {
      throw new Error(`fal.ai job failed: ${JSON.stringify(status)}`);
    }
  }
  throw new Error(`fal.ai job timed out after ${timeoutMs}ms`);
}

/**
 * Submit + poll a fal.ai job in one call.
 */
async function falRun(model: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const requestId = await falSubmit(model, input);
  return falPoll(model, requestId);
}

/**
 * Extract the first image URL from a fal.ai result.
 */
function extractImageUrl(result: Record<string, unknown>): string {
  // Kontext Pro returns { images: [{ url }] } or { image: { url } }
  const images = result?.images as Array<{ url: string }> | undefined;
  if (images?.[0]?.url) return images[0].url;

  const image = result?.image as { url: string } | undefined;
  if (image?.url) return image.url;

  throw new Error('No image URL in fal.ai result');
}

/**
 * Upload a buffer to fal.ai storage and return a public URL.
 * Used to upload the stitched image for Stage 3.
 */
async function uploadBufferToFal(buffer: Buffer, filename: string): Promise<string> {
  const falKey = FAL_KEY();
  if (!falKey) throw new Error('FAL_KEY is not set.');
  const formData = new FormData();
  const blob = new Blob([buffer as any], { type: 'image/jpeg' });
  formData.append('file', blob, filename);
  const res = await fetch('https://rest.fal.run/storage/upload', {
    method: 'POST',
    headers: { Authorization: `Key ${falKey}` },
    body: formData,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`fal.ai upload error ${res.status}: ${errText}`);
  }
  const data = await res.json();
  const url = data?.url as string | undefined;
  if (!url) throw new Error('fal.ai upload did not return a URL');
  console.log(`[v17-upload] Uploaded to fal.ai: ${url.substring(0, 80)}`);
  return url;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Image Proxy — fetches remote image as base64 data URI
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Fetch any image URL and convert it to a base64 data URI string.
 * Tries two user-agent strategies to handle CDN restrictions.
 */
async function fetchImageAsBase64(imageUrl: string): Promise<string | null> {
  try {
    const res = await fetch(imageUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MahwousBot/1.0)',
        Accept: 'image/webp,image/jpeg,image/png,image/*',
        Referer: 'https://mahwous.com/',
      },
    });
    if (res.ok) {
      const contentType = res.headers.get('content-type') || 'image/jpeg';
      const buffer = await res.arrayBuffer();
      const base64 = Buffer.from(buffer).toString('base64');
      return `data:${contentType};base64,${base64}`;
    }
    // Fallback with browser-like user agent
    const res2 = await fetch(imageUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'image/webp,image/jpeg,image/png,image/*,*/*',
        Referer: 'https://mahwous.com/',
        Origin: 'https://mahwous.com',
      },
    });
    if (res2.ok) {
      const contentType = res2.headers.get('content-type') || 'image/jpeg';
      const buffer = await res2.arrayBuffer();
      const base64 = Buffer.from(buffer).toString('base64');
      return `data:${contentType};base64,${base64}`;
    }
    return null;
  } catch (err) {
    console.error('[v17-proxy] fetchImageAsBase64 error:', err);
    return null;
  }
}

/**
 * Download an image URL and return it as a Buffer.
 */
async function fetchImageBuffer(imageUrl: string): Promise<Buffer> {
  // Handle data URIs directly
  if (imageUrl.startsWith('data:')) {
    const base64Part = imageUrl.split(',')[1];
    if (!base64Part) throw new Error('Invalid data URI');
    return Buffer.from(base64Part, 'base64');
  }

  const res = await fetch(imageUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; MahwousBot/1.0)',
      Accept: 'image/webp,image/jpeg,image/png,image/*',
      Referer: 'https://mahwous.com/',
    },
  });
  if (!res.ok) {
    // Retry with browser UA
    const res2 = await fetch(imageUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'image/webp,image/jpeg,image/png,image/*,*/*',
        Referer: 'https://mahwous.com/',
        Origin: 'https://mahwous.com',
      },
    });
    if (!res2.ok) throw new Error(`Failed to download image: ${res2.status}`);
    const buf = await res2.arrayBuffer();
    return Buffer.from(buf);
  }
  const buf = await res.arrayBuffer();
  return Buffer.from(buf);
}

// ═══════════════════════════════════════════════════════════════════════════════
// Stage 1: Generate Character with FLUX LoRA
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Stage 1: Generate the MAHWOUS_MAN character holding a placeholder grey
 * cylindrical object. The LoRA weights ensure consistent character appearance.
 *
 * @param perfumeData - The perfume details (name, brand, notes, etc.)
 * @param ac - The aspect ratio configuration for this format
 * @param options - Additional options (attire, vibe, bottleDescription)
 * @returns URL of the generated character image
 */
async function stage1GenerateCharacter(
  perfumeData: PerfumeData,
  ac: AspectConfig,
  options: {
    vibe?: string;
    attire?: string;
    bottleDescription?: string;
    hasProductImage?: boolean;
  } = {}
): Promise<string> {
  const prompt = buildFluxPromptV17({
    perfumeData,
    vibe: options.vibe,
    attire: options.attire,
    aspectHint: ac.aspectHint,
    bottleDescription: options.bottleDescription,
    hasProductImage: options.hasProductImage,
    loraTriggerWord: MAHWOUS_TRIGGER,
  });

  const input: Record<string, unknown> = {
    prompt,
    negative_prompt: buildNegativePrompt(),
    loras: [{ path: MAHWOUS_LORA_URL, scale: 0.85 }],
    image_size: ac.imageSize,
    num_inference_steps: 35,
    guidance_scale: 7.5,
    num_images: 1,
    output_format: 'jpeg',
    enable_safety_checker: false,
  };

  console.log(`[v17-stage1] ${ac.format}: Generating character with FLUX LoRA...`);
  console.log(`[v17-stage1] Prompt (first 200): ${prompt.substring(0, 200)}...`);
  const result = await falRun(FAL_MODEL_FLUX_LORA, input);
  const url = extractImageUrl(result);
  console.log(`[v17-stage1] ${ac.format}: Character generated: ${url.substring(0, 80)}`);
  return url;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2: Image Stitching (using sharp)
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Stage 2: Create a side-by-side stitched image with the character on the left
 * and the real product image on the right. This gives Kontext Pro the visual
 * context it needs to understand which bottle to use as replacement.
 *
 * The stitched image has double the width of the original character image.
 * - Left half: Character holding placeholder object (from Stage 1)
 * - Right half: Real product image (resized to fit, centered vertically)
 *
 * @param characterImageUrl - URL of the Stage 1 character image
 * @param productImageUrl - URL of the real product image from the store
 * @param ac - The aspect ratio configuration
 * @returns base64 data URL of the stitched image, or a fal.ai uploaded URL
 */
async function stage2StitchImages(
  characterImageUrl: string,
  productImageUrl: string,
  ac: AspectConfig
): Promise<string> {
  console.log(`[v17-stage2] ${ac.format}: Stitching character + product images...`);

  // 1. Download both images
  const [charBuffer, productBuffer] = await Promise.all([
    fetchImageBuffer(characterImageUrl),
    fetchImageBuffer(productImageUrl),
  ]);

  // 2. Get character image dimensions
  const charMeta = await sharp(charBuffer).metadata();
  const charWidth = charMeta.width || ac.dimensions.width;
  const charHeight = charMeta.height || ac.dimensions.height;

  // 3. Ensure the character image is the correct size
  const charResized = await sharp(charBuffer)
    .resize(charWidth, charHeight, { fit: 'cover' })
    .jpeg({ quality: 95 })
    .toBuffer();

  // 4. Prepare the product image:
  //    - Resize to fit the right half of the canvas
  //    - Center it vertically with transparent/white background
  const productTargetWidth = charWidth;
  const productTargetHeight = charHeight;

  // Resize product image to fit within the right panel, maintaining aspect ratio
  // Add a white background and center the product
  const productResized = await sharp(productBuffer)
    .resize(
      Math.round(productTargetWidth * 0.7), // 70% of panel width for padding
      Math.round(productTargetHeight * 0.7), // 70% of panel height for padding
      {
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      }
    )
    .jpeg({ quality: 95 })
    .toBuffer();

  // Get the resized product dimensions for centering
  const productMeta = await sharp(productResized).metadata();
  const prodW = productMeta.width || Math.round(productTargetWidth * 0.7);
  const prodH = productMeta.height || Math.round(productTargetHeight * 0.7);

  // Calculate centering offsets for the product in the right panel
  const prodLeft = charWidth + Math.round((productTargetWidth - prodW) / 2);
  const prodTop = Math.round((productTargetHeight - prodH) / 2);

  // 5. Create the wide stitched canvas (double width)
  const stitchedWidth = charWidth * 2;
  const stitchedHeight = charHeight;

  const stitched = await sharp({
    create: {
      width: stitchedWidth,
      height: stitchedHeight,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .composite([
      {
        input: charResized,
        left: 0,
        top: 0,
      },
      {
        input: productResized,
        left: prodLeft,
        top: prodTop,
      },
    ])
    .jpeg({ quality: 90 })
    .toBuffer();

  console.log(`[v17-stage2] ${ac.format}: Stitched image created (${stitchedWidth}x${stitchedHeight})`);

  // 6. Upload the stitched image to fal.ai storage to get a public URL
  //    (Kontext Pro needs a URL, not a data URI for large images)
  const stitchedUrl = await uploadBufferToFal(
    stitched,
    `stitched_${ac.format}_${Date.now()}.jpg`
  );

  console.log(`[v17-stage2] ${ac.format}: Stitched image uploaded: ${stitchedUrl.substring(0, 80)}`);
  return stitchedUrl;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Stage 3: Product Replacement with Kontext Pro
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Build the Kontext Pro prompt for Stage 3.
 * This prompt instructs the model to replace the placeholder object with the
 * real perfume bottle shown on the right side of the stitched image.
 *
 * @param perfumeData - Perfume details for context
 * @param bottleDescription - Optional detailed description of the bottle
 */
function buildKontextProPrompt(
  perfumeData: PerfumeData,
  bottleDescription?: string
): string {
  const bottleName = `${perfumeData.brand} ${perfumeData.name}`.trim();
  const bottleDetails = bottleDescription?.trim()
    ? ` The bottle is: ${bottleDescription.trim()}.`
    : '';

  return (
    `In the image on the left, replace the object held by the man with the exact perfume bottle ` +
    `shown in the image on the right. The perfume is "${bottleName}".${bottleDetails} ` +
    `The final image must ONLY show the man holding the new bottle — do NOT include the right panel. ` +
    `The man's hands must naturally grip the new bottle with realistic finger placement. ` +
    `The lighting on the bottle must match the scene's lighting. ` +
    `Preserve the exact same 3D Pixar/Disney animation style, character appearance, pose, and background. ` +
    `The bottle label with "${perfumeData.brand}" and "${perfumeData.name}" must be clearly visible facing the camera.`
  );
}

/**
 * Stage 3: Use Kontext Pro to replace the placeholder object with the real
 * perfume bottle. This model understands visual context from the stitched image
 * and performs intelligent object replacement.
 *
 * CRITICAL: No LoRA weights are used here — pure Kontext Pro for best results.
 *
 * @param stitchedImageUrl - URL of the stitched image from Stage 2
 * @param perfumeData - Perfume details for the prompt
 * @param ac - Aspect ratio configuration (used for output size)
 * @param bottleDescription - Optional bottle description for better accuracy
 * @returns URL of the final composited image
 */
async function stage3ReplaceProduct(
  stitchedImageUrl: string,
  perfumeData: PerfumeData,
  ac: AspectConfig,
  bottleDescription?: string
): Promise<string> {
  const prompt = buildKontextProPrompt(perfumeData, bottleDescription);

  console.log(`[v17-stage3] ${ac.format}: Replacing product with Kontext Pro...`);
  console.log(`[v17-stage3] Prompt (first 200): ${prompt.substring(0, 200)}...`);

  const input: Record<string, unknown> = {
    image_url: stitchedImageUrl,
    prompt,
    // NOTE: No LoRA weights — Kontext Pro works best without them for this task
    // The stitched image already provides the visual reference
    num_inference_steps: 28,
    guidance_scale: 7,
    num_images: 1,
    output_format: 'jpeg',
    enable_safety_checker: false,
  };

  const result = await falRun(FAL_MODEL_KONTEXT_PRO, input);
  const url = extractImageUrl(result);
  console.log(`[v17-stage3] ${ac.format}: Product replaced: ${url.substring(0, 80)}`);
  return url;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Main Pipeline — Generates one format (story/post/landscape)
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Execute the full v17 pipeline for a single image format.
 * Pipeline: Stage 1 → Stage 2 → Stage 3 (with fallbacks at each stage).
 *
 * @param perfumeData - The perfume information
 * @param ac - The aspect ratio configuration
 * @param options - Additional generation options
 * @returns FormatResult with the generated image URL and metadata
 */
export async function generateFormatV17(
  perfumeData: PerfumeData,
  ac: AspectConfig,
  options: {
    vibe?: string;
    attire?: string;
    bottleDescription?: string;
    productImageUrl?: string;
  } = {}
): Promise<FormatResult> {
  const hasProductImage = !!(options.productImageUrl && options.productImageUrl.trim().length > 10);

  try {
    // ── Stage 1: Generate character with placeholder ──────────────────────
    const stage1Url = await stage1GenerateCharacter(perfumeData, ac, {
      vibe: options.vibe,
      attire: options.attire,
      bottleDescription: options.bottleDescription,
      hasProductImage,
    });
    console.log(`[v17-pipeline] ${ac.format}: Stage 1 DONE`);

    // If no product image, return Stage 1 directly
    if (!hasProductImage) {
      console.log(`[v17-pipeline] ${ac.format}: No product image — returning Stage 1`);
      return {
        format: ac.format,
        label: ac.label,
        dimensions: ac.dimensions,
        aspectRatio: ac.aspectRatio,
        url: stage1Url,
        status: 'COMPLETED',
        pipeline: 'v17_stage1_only',
      };
    }

    // ── Stage 2: Stitch character + product side by side ──────────────────
    try {
      const stitchedUrl = await stage2StitchImages(
        stage1Url,
        options.productImageUrl!,
        ac
      );
      console.log(`[v17-pipeline] ${ac.format}: Stage 2 DONE`);

      // ── Stage 3: Replace placeholder with real product ─────────────────
      try {
        const finalUrl = await stage3ReplaceProduct(
          stitchedUrl,
          perfumeData,
          ac,
          options.bottleDescription
        );
        console.log(`[v17-pipeline] ${ac.format}: Stage 3 DONE — FULL PIPELINE COMPLETE`);
        return {
          format: ac.format,
          label: ac.label,
          dimensions: ac.dimensions,
          aspectRatio: ac.aspectRatio,
          url: finalUrl,
          status: 'COMPLETED',
          pipeline: 'v17_full_stitching_kontext_pro',
        };
      } catch (stage3Err) {
        console.warn(
          `[v17-stage3] ${ac.format}: Kontext Pro FAILED — falling back to Stage 1:`,
          stage3Err
        );
        return {
          format: ac.format,
          label: ac.label,
          dimensions: ac.dimensions,
          aspectRatio: ac.aspectRatio,
          url: stage1Url,
          status: 'COMPLETED',
          pipeline: 'v17_fallback_stage3_failed',
        };
      }
    } catch (stage2Err) {
      console.warn(
        `[v17-stage2] ${ac.format}: Stitching FAILED — falling back to Stage 1:`,
        stage2Err
      );
      return {
        format: ac.format,
        label: ac.label,
        dimensions: ac.dimensions,
        aspectRatio: ac.aspectRatio,
        url: stage1Url,
        status: 'COMPLETED',
        pipeline: 'v17_fallback_stage2_failed',
      };
    }
  } catch (err) {
    console.error(`[v17-pipeline] ${ac.format}: ENTIRE PIPELINE FAILED:`, err);
    return {
      format: ac.format,
      label: ac.label,
      dimensions: ac.dimensions,
      aspectRatio: ac.aspectRatio,
      url: null,
      status: 'FAILED',
      pipeline: 'v17_failed',
    };
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Batch Generator — Generates all 3 formats in parallel
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Generate images for all three formats (story, post, landscape) in parallel.
 * Each format runs the full v17 pipeline independently.
 *
 * @param perfumeData - The perfume information
 * @param options - Additional generation options
 * @returns Array of FormatResult for all formats
 */
export async function generateAllFormatsV17(
  perfumeData: PerfumeData,
  options: {
    vibe?: string;
    attire?: string;
    bottleDescription?: string;
    productImageUrl?: string;
  } = {}
): Promise<FormatResult[]> {
  console.log(`[v17] Starting pipeline for "${perfumeData.name}" by ${perfumeData.brand}`);
  console.log(`[v17] Product image: ${options.productImageUrl ? options.productImageUrl.substring(0, 80) : 'NONE'}`);
  console.log(`[v17] Mode: ${options.productImageUrl ? 'FULL PIPELINE (Stitch + Kontext Pro)' : 'STAGE 1 ONLY'}`);

  const results = await Promise.all(
    ASPECT_CONFIGS.map((ac) => generateFormatV17(perfumeData, ac, options))
  );

  const completed = results.filter((r) => r.status === 'COMPLETED' && r.url);
  console.log(`[v17] Completed: ${completed.length}/${results.length} formats`);
  results.forEach((r) => console.log(`  ${r.format}: ${r.pipeline}`));

  return results;
}
