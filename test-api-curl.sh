#!/bin/bash
# ============================================================
# test-api-curl.sh — Test the v17 API endpoints via curl
#
# Usage:
#   1. Start the dev server: npm run dev
#   2. In another terminal: bash test-api-curl.sh
# ============================================================

BASE_URL="${1:-http://localhost:3000}"
echo "╔════════════════════════════════════════════════════════════╗"
echo "║   Mahwous v17 API Test — D&G The One Royal Night          ║"
echo "║   Server: $BASE_URL"
echo "╚════════════════════════════════════════════════════════════╝"
echo ""

# ─── TEST 1: Scrape Product ─────────────────────────────────────
echo "═══ TEST 1: Scraping product from mahwous.com ═══"
SCRAPE_RESULT=$(curl -s -X POST "$BASE_URL/api/scrape" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://mahwous.com/%D8%B9%D8%B7%D8%B1-%D8%AF%D9%88%D9%84%D8%AA%D8%B4%D9%8A-%D8%A2%D9%86%D8%AF-%D8%BA%D8%A7%D8%A8%D8%A7%D9%86%D8%A7-%D8%B0%D8%A7-%D9%88%D9%86-%D8%B1%D9%88%D9%8A%D8%A7%D9%84-%D9%86%D8%A7%D9%8A%D8%AA-100-%D9%85%D9%84-%D9%84%D9%84%D8%B1%D8%AC%D8%A7%D9%84/p674130024"
  }')
echo "$SCRAPE_RESULT" | python3 -m json.tool 2>/dev/null || echo "$SCRAPE_RESULT"
echo ""

# Extract data from scrape
PRODUCT_NAME=$(echo "$SCRAPE_RESULT" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('product',{}).get('name','ذا ون رويال نايت'))" 2>/dev/null || echo "ذا ون رويال نايت")
PRODUCT_BRAND=$(echo "$SCRAPE_RESULT" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('product',{}).get('brand','Dolce & Gabbana'))" 2>/dev/null || echo "Dolce & Gabbana")
PRODUCT_IMAGE=$(echo "$SCRAPE_RESULT" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('product',{}).get('imageUrl',''))" 2>/dev/null || echo "")
VIBE=$(echo "$SCRAPE_RESULT" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('recommendation',{}).get('vibe','royal_luxury'))" 2>/dev/null || echo "royal_luxury")
ATTIRE=$(echo "$SCRAPE_RESULT" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('recommendation',{}).get('attire','black_suit_gold_details'))" 2>/dev/null || echo "black_suit_gold_details")

echo "Product: $PRODUCT_NAME by $PRODUCT_BRAND"
echo "Image: $PRODUCT_IMAGE"
echo "Vibe: $VIBE | Attire: $ATTIRE"
echo ""

# ─── TEST 2: Generate Images (v17 Pipeline) ─────────────────────
echo "═══ TEST 2: Generating images (v17 pipeline — may take 2-5 minutes) ═══"
echo "Starting..."
IMAGE_RESULT=$(curl -s --max-time 600 -X POST "$BASE_URL/api/generate" \
  -H "Content-Type: application/json" \
  -d "{
    \"perfumeData\": {
      \"name\": \"$PRODUCT_NAME\",
      \"brand\": \"$PRODUCT_BRAND\",
      \"notes\": \"blood orange, green mandarin, cardamom, myrrh, oud, patchouli, amber, musk\",
      \"imageUrl\": \"$PRODUCT_IMAGE\"
    },
    \"vibe\": \"$VIBE\",
    \"attire\": \"$ATTIRE\",
    \"productImageUrl\": \"$PRODUCT_IMAGE\"
  }")

echo "$IMAGE_RESULT" | python3 -m json.tool 2>/dev/null || echo "$IMAGE_RESULT"
echo ""

# Extract image URLs
STORY_URL=$(echo "$IMAGE_RESULT" | python3 -c "import sys,json; d=json.load(sys.stdin); [print(i['url']) for i in d.get('images',[]) if i['format']=='story']" 2>/dev/null)
POST_URL=$(echo "$IMAGE_RESULT" | python3 -c "import sys,json; d=json.load(sys.stdin); [print(i['url']) for i in d.get('images',[]) if i['format']=='post']" 2>/dev/null)
LANDSCAPE_URL=$(echo "$IMAGE_RESULT" | python3 -c "import sys,json; d=json.load(sys.stdin); [print(i['url']) for i in d.get('images',[]) if i['format']=='landscape']" 2>/dev/null)

echo "═══ IMAGE RESULTS ═══"
echo "Story (9:16):     $STORY_URL"
echo "Post (1:1):       $POST_URL"
echo "Landscape (16:9): $LANDSCAPE_URL"
echo ""

# ─── TEST 3: Generate Video ─────────────────────────────────────
echo "═══ TEST 3: Generating videos (may take 2-5 minutes) ═══"
VIDEO_RESULT=$(curl -s --max-time 600 -X POST "$BASE_URL/api/generate-video" \
  -H "Content-Type: application/json" \
  -d "{
    \"perfumeData\": {
      \"name\": \"$PRODUCT_NAME\",
      \"brand\": \"$PRODUCT_BRAND\",
      \"notes\": \"blood orange, green mandarin, cardamom, myrrh, oud, patchouli, amber, musk\"
    },
    \"imageUrl\": \"$STORY_URL\",
    \"landscapeImageUrl\": \"$LANDSCAPE_URL\"
  }")

echo "$VIDEO_RESULT" | python3 -m json.tool 2>/dev/null || echo "$VIDEO_RESULT"
echo ""

# ─── TEST 4: Generate Captions ──────────────────────────────────
echo "═══ TEST 4: Generating captions ═══"
CAPTION_RESULT=$(curl -s --max-time 120 -X POST "$BASE_URL/api/captions" \
  -H "Content-Type: application/json" \
  -d "{
    \"perfumeData\": {
      \"name\": \"$PRODUCT_NAME\",
      \"brand\": \"$PRODUCT_BRAND\",
      \"notes\": \"blood orange, green mandarin, cardamom, myrrh, oud, patchouli, amber, musk\"
    },
    \"productUrl\": \"https://mahwous.com/p674130024\"
  }")

echo "$CAPTION_RESULT" | python3 -m json.tool 2>/dev/null || echo "$CAPTION_RESULT"
echo ""

echo "═══════════════════════════════════════════════════════════════"
echo "✅ ALL TESTS COMPLETED"
echo ""
echo "📋 CHECKLIST — Verify these in the generated images:"
echo "   □ MAHWOUS_MAN character is consistent (same face/suit)"
echo "   □ Product bottle is the REAL D&G Royal Night bottle"
echo "   □ Bottle is NOT distorted or AI-hallucinated"
echo "   □ Character's hand naturally grips the bottle"
echo "   □ Lighting on bottle matches scene lighting"
echo "   □ 3 formats generated: story (9:16), post (1:1), landscape (16:9)"
echo ""
echo "📋 CHECKLIST — Verify videos:"
echo "   □ Arabic voiceover text in Riyadh dialect"
echo "   □ Strong hook in first 1.5 seconds"
echo "   □ Character matches image generation"
echo "   □ Vertical (9:16) + Horizontal (16:9) formats"
echo "═══════════════════════════════════════════════════════════════"
