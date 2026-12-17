/**
 * Compresión de fotos en el navegador, antes de subirlas a Supabase Storage.
 *
 * Las fotos del iPhone pesan 3-8 MB; reescaladas a 2048 px por el lado largo y
 * guardadas como JPEG al 80 % quedan en ~300-700 KB sin pérdida visible para un
 * anuncio. Así caben muchas más dentro del tope total de la captación.
 *
 * Se procesa UNA foto a la vez y se libera el bitmap y el canvas al terminar:
 * Safari en el iPhone se cae si se decodifican varias fotos grandes a la vez.
 */

export const LADO_MAXIMO_PX = 2048;
const CALIDAD_JPEG = 0.8;

/** Devuelve la foto comprimida en JPEG; si algo falla o no gana peso, la original. */
export async function comprimirImagen(file: File): Promise<File> {
  if (typeof window === 'undefined' || !file.type.startsWith('image/')) return file;

  let fuente: Decodificada | null = null;
  const canvas = document.createElement('canvas');
  try {
    fuente = await decodificar(file);
    const escala = Math.min(1, LADO_MAXIMO_PX / Math.max(fuente.width, fuente.height));
    canvas.width = Math.max(1, Math.round(fuente.width * escala));
    canvas.height = Math.max(1, Math.round(fuente.height * escala));

    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // Fondo blanco: un PNG con transparencia no queda negro al pasar a JPEG.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(fuente.imagen, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', CALIDAD_JPEG),
    );
    if (!blob || blob.size >= file.size) return file;

    const nombre = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], nombre, { type: 'image/jpeg', lastModified: file.lastModified });
  } catch {
    // Formato que el navegador no sabe decodificar: se sube tal cual.
    return file;
  } finally {
    fuente?.liberar();
    canvas.width = 0;
    canvas.height = 0;
  }
}

interface Decodificada {
  imagen: CanvasImageSource;
  width: number;
  height: number;
  liberar: () => void;
}

/**
 * createImageBitmap con 'from-image' respeta la orientación EXIF (fotos del
 * iPhone giradas). Si el navegador no acepta las opciones, se cae a <img>, que
 * también respeta la orientación en Safari y Chrome actuales.
 */
async function decodificar(file: File): Promise<Decodificada> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return { imagen: bitmap, width: bitmap.width, height: bitmap.height, liberar: () => bitmap.close() };
  } catch {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    try {
      await img.decode();
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
    return {
      imagen: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      liberar: () => {
        URL.revokeObjectURL(url);
        img.src = '';
      },
    };
  }
}
