export interface StickerPreset {
  id: string;
  label: string;
  svg: string;
  dataUrl: string;
}

const RAW_STICKERS: Array<{ id: string; label: string; svg: string }> = [
  {
    id: 'star',
    label: 'Gold Star',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><polygon points="64,10 80,45 118,50 90,76 97,114 64,96 31,114 38,76 10,50 48,45" fill="#facc15" stroke="#ca8a04" stroke-width="6" stroke-linejoin="round"/></svg>`,
  },
  {
    id: 'verified',
    label: 'Verified',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><circle cx="64" cy="64" r="54" fill="#2563eb"/><polyline points="38,65 56,83 92,45" fill="none" stroke="#ffffff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  },
  {
    id: 'sale',
    label: 'SALE Badge',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 80"><rect x="4" y="4" width="172" height="72" rx="16" fill="#dc2626" stroke="#ffffff" stroke-width="4"/><text x="90" y="51" font-family="system-ui,sans-serif" font-weight="800" font-size="34" fill="#ffffff" text-anchor="middle">SALE 50%</text></svg>`,
  },
  {
    id: 'heart',
    label: 'Heart',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><path d="M64 110 C20 82 10 52 16 32 C22 14 46 12 64 32 C82 12 106 14 112 32 C118 52 108 82 64 110 Z" fill="#ef4444" stroke="#991b1b" stroke-width="5"/></svg>`,
  },
  {
    id: 'seal-ur',
    label: 'Ù†ÛŒÚ©Ø³ÙˆØ±Ø§ Badge',
    svg: `<svg xmlns="h¶»§q«^