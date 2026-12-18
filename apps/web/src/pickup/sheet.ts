import type { RefObject } from 'preact';
import { useEffect } from 'preact/hooks';

/** Cierra la ficha al tocar fuera también donde el navegador aún no entiende `closedby="any"`. */
function lightDismissFallback(dialog: HTMLDialogElement): () => void {
  if ('closedBy' in HTMLDialogElement.prototype) return () => {};
  // Se mira la posición del dedo, no el elemento: el propio <dialog> recibe los toques en su relleno.
  const outside = (e: PointerEvent) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  const down = (e: PointerEvent) => {
    pressedOutside = outside(e);
  };
  const up = (e: PointerEvent) => {
    if (pressedOutside && outside(e)) dialog.close();
  };
  dialog.addEventListener('pointerdown', down);
  dialog.addEventListener('pointerup', up);
  return () => {
    dialog.removeEventListener('pointerdown', down);
    dialog.removeEventListener('pointerup', up);
  };
}

/** Abre el `<dialog>` como hoja modal al montarse y lo cierra al desmontarse. */
export function useSheet(ref: RefObject<HTMLDialogElement>): void {
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    d.showModal();
    const undo = lightDismissFallback(d);
    return () => {
      undo();
      if (d.open) d.close();
    };
  }, []);
}
