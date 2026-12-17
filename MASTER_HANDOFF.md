# NEXORA AI â€” Master Handoff & Complete Five-System Architecture

This package contains the complete, self-contained **NEXORA AI** platform (`NEXORA_AI_FINAL_UPGRADED.zip`) integrating **five production systems** alongside multilingual chat, research, coding, documents, writing/translation, education, business, notes, full JSON backup/restore, and SQLite account sync.

---

## Included Five Core Systems

1. **System 1 â€” Professional Image Studio (`src/components/studios/ImageStudio.tsx`, `src/components/ConfirmModal.tsx`)**
   - Upload images (rejects 0-byte, >25MB, or undecodable files; downscales >2400px images safely for mobile speed), crop (free + aspect presets), resize, rotate (`90Â°` + straighten `-45Â°..45Â°`), flip H/V, zoom.
   - Real-time canvas adjustments: brightness, contrast, saturation, unsharp convolution sharpness, blur, hue-rotate, sepia, grayscale, vignette, invert, plus quick preset filters.
   - Text & bilingual watermark layers (`X`, `Y`, `Font Size`, `Opacity`, color, drop shadow, backdrop scrim).
   - Built-in transparent SVG sticker presets (`src/utils/stickerPresets.ts`) + custom logo/sticker upload (`X`, `Y`, `Scale`, `Opacity`).
   - Free client-side Chroma Key background removal (corner color picker + tolerance + edge feather), plus optional server-proxied `REMOVEBG_API_KEY`.
   - Undo / Redo (`Ctrl+Z` / `Ctrl+Y`), Compare Original toggle, PNG / JPEG / WebP export, IndexedDB in-place Save/Update + Save Copy (`src/utils/mediaProjectStore.ts`),¶»§q«^