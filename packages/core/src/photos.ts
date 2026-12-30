/*
 * Fotos de las bebidas para los dos menús (mayoreo y menú en línea). Se enlazan por el nombre del producto
 * (sin acentos ni mayúsculas), no por su id del POS: así sobreviven a que se recree un producto en PoloTab.
 * Una misma foto puede servir para varios productos que se ven parecidos.
 *
 * Los archivos están en apps/web/public/fotos: `<foto>.webp` (4:3, 800×600) y `<foto>-mini.webp` (cuadrada, 240×240).
 * Para agregar una: sube los dos archivos y agrega el nombre del producto abajo.
 */

export const PHOTO_FILES = [
  'americano',
  'capuchino',
  'chai-latte',
  'chocolate',
  'cinnamon-banana-latte',
  'cold-brew-jamaica',
  'cold-brew-latte',
  'cold-brew-tonic',
  'espresso',
  'espresso-granada',
  'espresso-orange',
  'jamaica',
  'latas',
  'latte',
  'latte-frio',
  'long-black',
  'matcha-latte',
  'matcha-tonic',
  'metodos',
  'one-and-one',
  'strawberry-matcha',
  'te-caliente',
] as const;

export type PhotoFile = (typeof PHOTO_FILES)[number];

/** Nombre del producto (como en el POS o en menu.json) → foto. */
const BY_NAME: Record<string, PhotoFile> = {
  // Clásicas
  'espresso americano': 'americano',
  americano: 'americano',
  capuchino: 'capuchino',
  latte: 'latte',
  'flat white': 'latte',
  espresso: 'espresso',
  cortado: 'one-and-one',
  'one & one': 'one-and-one',
  'long black': 'long-black',
  // Especiales
  'cold brew': 'cold-brew-tonic',
  'cold brew tonic': 'cold-brew-tonic',
  'espresso tonic': 'cold-brew-tonic',
  'cold brew latte': 'cold-brew-latte',
  'cold brew jamaica': 'cold-brew-jamaica',
  'cold brew lemonade': 'cold-brew-tonic',
  'espresso orange': 'espresso-orange',
  'espresso lemonade': 'cold-brew-tonic',
  'espresso granada': 'espresso-granada',
  'cinnamon banana latte': 'cinnamon-banana-latte',
  'strawberry matcha': 'strawberry-matcha',
  // Barra de té
  'matcha latte': 'matcha-latte',
  'matcha tonic': 'matcha-tonic',
  'matcha lemonade': 'matcha-tonic',
  'chai latte': 'chai-latte',
  // Tés sin foto propia (el dueño eligió estas): calientes en taza, servicio en jarra, fríos en vaso.
  sensei: 'te-caliente',
  chai: 'te-caliente',
  'oolong sakura': 'metodos',
  'dark unicorn': 'cold-brew-tonic',
  flatcha: 'matcha-latte',
  // Sin café
  jamaica: 'jamaica',
  chocolate: 'chocolate',
  // Métodos
  'seleccion cc': 'metodos',
  'reserva cc': 'metodos',
};

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export interface Photo {
  /** 4:3, para la tarjeta y la ficha. */
  src: string;
  /** Cuadrada, para listas. */
  mini: string;
}

export const photoUrl = (file: PhotoFile): Photo => ({
  src: `/fotos/${file}.webp`,
  mini: `/fotos/${file}-mini.webp`,
});

/** La foto de un producto por su nombre, o null si todavía no tiene. */
export function photoFor(name: string): Photo | null {
  const file = BY_NAME[plain(name)];
  return file ? photoUrl(file) : null;
}
