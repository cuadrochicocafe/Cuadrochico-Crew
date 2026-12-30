import { type MenuItem, photoFor } from '@cuadrochico/core';

/**
 * Foto de la bebida (`item.image` o la de su nombre en core/photos.ts); si no tiene, colores y el vaso.
 * Solo decoración: el nombre siempre va en texto.
 */
const PALETTE: Record<string, [string, string]> = {
  'cinnamon-banana-latte': ['#f1d9a8', '#c48a4f'],
  'matcha-latte': ['#cfe2b0', '#6f9a48'],
  'chai-latte': ['#ecd0ad', '#a8693a'],
  'cold-brew': ['#b08f74', '#3b271b'],
  'cold-brew-latte': ['#e6cfb4', '#8b5e3c'],
  'cold-brew-jamaica': ['#f0a3ae', '#97243f'],
  'cold-brew-tonic': ['#e3eef0', '#7a5640'],
  'cold-brew-lemonade': ['#f6e7a1', '#8a6a45'],
};
const FALLBACK: [string, string] = ['#e9e1d3', '#13293d'];

export function DrinkArt({ item, size = 'card' }: { item: MenuItem; size?: 'card' | 'sheet' | 'thumb' }) {
  const [light, dark] = PALETTE[item.id] ?? FALLBACK;
  const photo = photoFor(item.name);
  const src = item.image ?? (size === 'thumb' ? photo?.mini : photo?.src);
  if (src)
    return (
      <img
        class={`art art-${size} art-photo`}
        src={src}
        alt=""
        width={size === 'thumb' ? 240 : 800}
        height={size === 'thumb' ? 240 : 600}
        loading="lazy"
        decoding="async"
      />
    );
  return (
    <div
      class={`art art-${size}`}
      style={{ background: `linear-gradient(160deg, ${light} 0%, ${dark} 100%)` }}
      aria-hidden="true"
    >
      <img src="/logo_vaso.svg" alt="" width={56} height={72} />
      <span class="ice" />
    </div>
  );
}
